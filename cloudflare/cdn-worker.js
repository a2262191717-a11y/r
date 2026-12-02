/**
 * Cloudflare Workers Free Plan CDN Reverse Proxy + Direct NukiBooks Base64 Edge Worker
 *
 * 1. Standalone Direct NukiBooks Edge Base64 API (`/api/cf/nukibooks/*`):
 *    - Cloudflare Workers directly fetches NukiBooks HTML & manga page images at the edge,
 *      converts images to Base64 Data URLs (`data:image/...;base64,...`), caches them in
 *      Cloudflare's Cache API (`caches.default`), and returns ONLY the JSON + Base64 result.
 *    - Works both standalone (without RENDER_ORIGIN) and alongside Render.
 *
 * 2. Render Origin CDN Reverse Proxy (`/api/cdn/*`, `/api/image-proxy`, `/assets/*`, etc.):
 *    - Caches heavy binary media & hashed assets on Cloudflare's global edge network.
 */

const EDGE_TTL_MEDIA_SEC = 60 * 60 * 24 * 7; // 7 days
const EDGE_TTL_ASSETS_SEC = 60 * 60 * 24 * 365; // 1 year (hashed files)
const EDGE_TTL_FILE_SEC = 60 * 60 * 24; // 1 day
const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB safety cap for Base64 conversion
const DEFAULT_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isCacheableMediaPath(pathname, method) {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (pathname.startsWith('/api/cdn/manga/')) return true;
  if (pathname.startsWith('/api/cdn/image.')) return true;
  if (pathname.startsWith('/api/cdn/media/')) return true;
  if (pathname === '/api/image-proxy') return true;
  if (pathname.startsWith('/assets/')) return true;
  if (/^\/api\/download-jobs\/[^/]+\/(file|[^/]+\.mp4)$/.test(pathname)) return true;
  if (pathname === '/api/hls-proxy') return true; // checked dynamically against query/response
  return false;
}

function resolveEdgeTtl(pathname, url) {
  if (pathname.startsWith('/assets/')) return EDGE_TTL_ASSETS_SEC;
  if (/^\/api\/download-jobs\/[^/]+\//.test(pathname)) return EDGE_TTL_FILE_SEC;
  if (pathname === '/api/hls-proxy') {
    const ext = (url.searchParams.get('ext') || '').toLowerCase();
    const target = (url.searchParams.get('url') || '').toLowerCase();
    if (ext === '.m3u8' || target.includes('.m3u8')) return 0;
  }
  return EDGE_TTL_MEDIA_SEC;
}

function buildCorsHeaders(baseHeaders) {
  const headers = new Headers(baseHeaders);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set(
    'Access-Control-Expose-Headers',
    'Content-Type, Content-Length, Content-Range, Accept-Ranges, ETag, CF-Cache-Status, X-StreamLens-Cache, X-StreamLens-Edge',
  );
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  return headers;
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  const headers = buildCorsHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  return new Response(JSON.stringify(payload), { status, headers });
}

function getEdgeCache() {
  try {
    if (typeof caches !== 'undefined' && caches && caches.default) {
      return caches.default;
    }
  } catch {
    // Ignore when Cache API is unavailable
  }
  return null;
}

// --- SSRF Guard & URL Validation ---

function isBlockedIpv4(host) {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (parts.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isBlockedHostname(hostname) {
  const clean = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!clean) return true;
  if (
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal')
  ) {
    return true;
  }
  if (isBlockedIpv4(clean)) return true;
  if (
    clean === '::' ||
    clean === '::1' ||
    clean.startsWith('fc') ||
    clean.startsWith('fd') ||
    clean.startsWith('fe80') ||
    clean.includes('::ffff:')
  ) {
    return true;
  }
  return false;
}

function validateExternalUrl(rawUrl, opts = {}) {
  const input = String(rawUrl || '').trim();
  if (!input || input.length > 2048) {
    throw new Error('無効な URL です');
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error('URL の形式が正しくありません');
  }
  if (parsed.username || parsed.password) {
    throw new Error('認証情報付き URL は許可されていません');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('HTTP / HTTPS 以外のプロトコルは許可されていません');
  }
  if (opts.requireHttps && parsed.protocol !== 'https:') {
    throw new Error('HTTPS URL のみ許可されています');
  }
  if (isBlockedHostname(parsed.hostname)) {
    throw new Error('ローカルまたはプライベートネットワークへのアクセスは禁止されています');
  }
  if (Array.isArray(opts.allowedHosts) && opts.allowedHosts.length > 0) {
    const host = parsed.hostname.toLowerCase();
    const matched = opts.allowedHosts.コードをここのチャットに貼ってsome((allowed) => {
      const a = allowed.toLowerCase();
      return host === a || host.endsWith(`.${a}`);
    });
    if (!matched) {
      throw new Error(`許可されていないドメインです: ${host}`);
    }
  }
  return parsed;
}

// --- Binary -> Base64 Helpers ---

function detectImageMime(bytes, rawContentType) {
  if (!bytes || bytes.length < 4) return null;
  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // AVIF: ....ftypavif / ....ftypavis
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'avif' || brand === 'avis') {
      return 'image/avif';
    }
  }

  const ct = String(rawContentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (/^image\/(jpeg|jpg|png|webp|gif|avif)$/.test(ct)) {
    return ct === 'image/jpg' ? 'image/jpeg' : ct;
  }
  return null;
}

function uint8ToBase64(bytes) {
  const CHUNK_SIZE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    binary += String.fromCharCode.apply(null, sub);
  }
  return btoa(binary);
}

// --- Zero-Dependency NukiBooks HTML Parsers ---

function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlTags(rawHtml) {
  return decodeHtmlEntities(String(rawHtml || '').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function getAttr(attrString, attrName) {
  if (!attrString) return '';
  const re = new RegExp(
    `(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  );
  const m = attrString.match(re);
  if (!m) return '';
  return decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function toAbsoluteNukibooksUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || s.startsWith('data:') || s.startsWith('javascript:')) return '';
  try {
    return new URL(s, 'https://nukibooks.com').toString();
  } catch {
    return '';
  }
}

function isSafeHttpUrl(rawUrl) {
  try {
    const u = validateExternalUrl(rawUrl, {});
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractElementInnerHtmlByClass(html, className) {
  const openRe = new RegExp(
    `<([a-z0-9]+)\\b[^>]*\\bclass\\s*=\\s*["'][^"']*\\b${className}\\b[^"']*["'][^>]*>`,
    'i',
  );
  const openMatch = openRe.exec(html);
  if (!openMatch) return '';

  const tagName = openMatch[1].toLowerCase();
  const contentStart = openMatch.index + openMatch[0].length;
  const tagScanRe = new RegExp(`<(\/?)${tagName}\\b[^>]*>`, 'gi');
  tagScanRe.lastIndex = contentStart;

  let depth = 1;
  let m;
  while ((m = tagScanRe.exec(html)) !== null) {
    const isClosing = m[1] === '/';
    const isSelfClosing = !isClosing && /\/\s*>$/.test(m[0]);
    if (isClosing) {
      depth--;
      if (depth === 0) {
        return html.slice(contentStart, m.index);
      }
    } else if (!isSelfClosing) {
      depth++;
    }
  }
  return html.slice(contentStart);
}

function parseNukibooksListHtml(html, currentPage = 1) {
  const items = [];
  const seen = new Set();

  const cardRe =
    /<a\b([^>]*\bclass\s*=\s*["'][^"']*\bgallery-item\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = cardRe.exec(html)) !== null) {
    const attrs = match[1] || '';
    const inner = match[2] || '';
    const rawHref = getAttr(attrs, 'href');
    const absUrl = toAbsoluteNukibooksUrl(rawHref);
    if (!absUrl || !isSafeHttpUrl(absUrl)) continue;

    const idMatch = absUrl.match(/\/articles\/(\d+)/);
    const id = idMatch ? idMatch[1] : `nuki-${items.length + 1}`;
    if (seen.has(id)) continue;

    const imgMatch = inner.match(/<img\b([^>]*)>/i);
    const imgAttrs = imgMatch ? imgMatch[1] : '';
    const rawThumb =
      getAttr(imgAttrs, 'data-src') ||
      getAttr(imgAttrs, 'data-original') ||
      getAttr(imgAttrs, 'data-lazy-src') ||
      getAttr(imgAttrs, 'src');
    const thumbAbs = toAbsoluteNukibooksUrl(rawThumb);
    const validThumb = thumbAbs && isSafeHttpUrl(thumbAbs) ? thumbAbs : '';

    const ttlMatch = inner.match(
      /<(div|p|span|h[1-6])\b[^>]*\bclass\s*=\s*["'][^"']*\bgallery-item-ttl\b[^"']*["'][^>]*>([\s\S]*?)<\/\1>/i,
    );
    const ttlText = ttlMatch ? stripHtmlTags(ttlMatch[2]) : '';
    const altText = getAttr(imgAttrs, 'alt').replace(/\s+/g, ' ').trim();
    const title = (ttlText || altText || `作品 #${id}`).replace(/\s+/g, ' ').trim();

    seen.add(id);
    items.push({
      id,
      title,
      thumbnail: validThumb,
      url: absUrl,
      label: `#${id}`,
    });
  }

  const pagHtml = extractElementInnerHtmlByClass(html, 'pagination');
  let hasNext = /\bclass\s*=\s*["'][^"']*\bnext\b[^"']*["']/i.test(pagHtml);
  let maxPage = currentPage;

  const pageLinkRe = /<a\b([^>]*)>/gi;
  let pmMatch;
  while ((pmMatch = pageLinkRe.exec(pagHtml)) !== null) {
    const href = getAttr(pmMatch[1], 'href');
    const pm = href.match(/[?&]page=(\d+)/);
    if (pm) {
      const p = Number.parseInt(pm[1], 10);
      if (p > maxPage) maxPage = p;
      if (p > currentPage) hasNext = true;
    }
  }

  return {
    items,
    pagination: {
      currentPage,
      hasNext,
      hasPrev: currentPage > 1,
      totalPages: maxPage > currentPage ? maxPage : undefined,
    },
  };
}

function parseNukibooksDetailHtml(html, sourceUrl) {
  const pageUrls = [];
  const seen = new Set();

  const pageListHtml = extractElementInnerHtmlByClass(html, 'article-page-list');
  const imgRe = /<img\b([^>]*)>/gi;
  let imgMatch;
  while ((imgMatch = imgRe.exec(pageListHtml)) !== null) {
    const attrs = imgMatch[1] || '';
    const raw =
      getAttr(attrs, 'data-src') ||
      getAttr(attrs, 'data-original') ||
      getAttr(attrs, 'data-lazy-src') ||
      getAttr(attrs, 'src');
    if (!raw || raw.startsWith('data:')) continue;
    const abs = toAbsoluteNukibooksUrl(raw);
    if (!abs || !isSafeHttpUrl(abs)) continue;
    if (abs.toLowerCase().includes('nukibooks.png')) continue;
    if (!seen.has(abs)) {
      seen.add(abs);
      pageUrls.push(abs);
    }
  }

  const h1Detail = html.match(
    /<h1\b[^>]*\bclass\s*=\s*["'][^"']*\bdetail-ttl\b[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i,
  );
  const h1Any = h1Detail || html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const ogTitleMatch =
    html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["']/i) ||
    html.match(/<meta\b[^>]*content=["']([^"']*)["'][^>]*property=["']og:title["']/i);
  const rawTitle =
    (h1Any ? stripHtmlTags(h1Any[1]) : '') ||
    (ogTitleMatch ? decodeHtmlEntities(ogTitleMatch[1]).trim() : '') ||
    'NukiBooks';

  const title = rawTitle
    .replace(/\s*[-|]\s*NukiBooks.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  const tagsContainerHtml = extractElementInnerHtmlByClass(html, 'detail-tags');
  const artists = [];
  const tags = [];

  const tagLinkRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let tlMatch;
  while ((tlMatch = tagLinkRe.exec(tagsContainerHtml)) !== null) {
    const attrs = tlMatch[1] || '';
    const inner = tlMatch[2] || '';
    const href = getAttr(attrs, 'href');
    const cls = getAttr(attrs, 'class');
    const nameMatch = inner.match(
      /<[^>]*\bclass\s*=\s*["'][^"']*\bname\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i,
    );
    const nameText = nameMatch ? stripHtmlTags(nameMatch[1]) : stripHtmlTags(inner);
    if (!nameText || nameText === 'N/A') continue;

    if ((href.includes('/artists/') || href.includes('/circles/')) && !artists.includes(nameText)) {
      artists.push(nameText);
    }
    if (/\btag\b/i.test(cls) && !tags.includes(nameText) && tags.length < 24) {
      tags.push(nameText);
    }
  }

  return {
    title,
    url: sourceUrl,
    artist: artists.length > 0 ? artists.slice(0, 4).join(', ') : undefined,
    tags,
    pageUrls,
    referer: 'https://nukibooks.com/',
  };
}

// --- Direct Cloudflare Edge Fetchers (HTML + Base64 Images) ---

function readClientOverrides(request, env) {
  const customUa = (request.headers.get('x-custom-ua') || '').trim();
  const customCookie = (request.headers.get('x-custom-cookie') || '').trim();
  const headerSolver = (request.headers.get('x-flaresolverr-url') || '').trim();
  const envSolver = String((env && env.FLARESOLVERR_URL) || '').trim();
  return {
    userAgent: customUa || DEFAULT_BROWSER_UA,
    cookie: customCookie,
    flareSolverrUrl: headerSolver || envSolver,
  };
}

function isCloudflareChallenge(status, html, headers) {
  const cfMitigated = (headers.get('cf-mitigated') || '').toLowerCase();
  if (cfMitigated === 'challenge') return true;
  if (status !== 403 && status !== 503 && status !== 429) return false;
  const sample = String(html || '').slice(0, 8192);
  return (
    sample.includes('Just a moment') ||
    sample.includes('cf-browser-verification') ||
    sample.includes('/cdn-cgi/challenge-platform') ||
    sample.includes('_cf_chl_opt') ||
    sample.includes('Attention Required! | Cloudflare')
  );
}

async function fetchViaFlareSolverr(flareSolverrUrl, targetUrl) {
  try {
    validateExternalUrl(flareSolverrUrl, {});
  } catch {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch(flareSolverrUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cmd: 'request.get',
        url: targetUrl,
        maxTimeout: 40000,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.status === 'ok' && data.solution && typeof data.solution.response === 'string') {
      return {
        ok: true,
        html: data.solution.response,
        finalUrl: data.solution.url || targetUrl,
      };
    }
  } catch {
    // Ignore FlareSolverr transport failure
  } finally {
    clearTimeout(timer);
  }
  return null;
}

async function fetchNukibooksHtmlEdge(targetUrl, request, env) {
  const validated = validateExternalUrl(targetUrl, {
    allowedHosts: ['nukibooks.com', 'www.nukibooks.com'],
    requireHttps: true,
  });
  const overrides = readClientOverrides(request, env);

  const reqHeaders = new Headers({
    'User-Agent': overrides.userAgent,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
    Referer: 'https://nukibooks.com/',
  });
  if (overrides.cookie) {
    reqHeaders.set('Cookie', overrides.cookie);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(validated.toString(), {
      method: 'GET',
      headers: reqHeaders,
      redirect: 'follow',
      signal: controller.signal,
    });
    const html = await res.text();
    const blocked = isCloudflareChallenge(res.status, html, res.headers);
    if (!res.ok || blocked) {
      if (blocked && overrides.flareSolverrUrl) {
        const solved = await fetchViaFlareSolverr(overrides.flareSolverrUrl, validated.toString());
        if (solved) return solved;
      }
      if (blocked) {
        return {
          ok: false,
          cloudflareBlocked: true,
          error:
            'nukibooks.com が Cloudflare 保護によりアクセスを制限しています（設定で cf_clearance Cookie または FlareSolverr URL を指定してください）',
        };
      }
      return {
        ok: false,
        cloudflareBlocked: false,
        error: `HTTP ${res.status} (nukibooks.com)`,
      };
    }

    return {
      ok: true,
      html,
      finalUrl: res.url || validated.toString(),
    };
  } catch (err) {
    return {
      ok: false,
      cloudflareBlocked: false,
      error: err instanceof Error ? err.message : 'nukibooks.com への接続に失敗しました',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchImageBase64Edge(imageUrl, referer, opts, ctx) {
  const validated = validateExternalUrl(imageUrl, {});
  const safeReferer = referer || 'https://nukibooks.com/';
  const cache = getEdgeCache();
  const cacheKeyUrl = `https://edge-cache.streamlens.internal/cf-nukibooks-b64?url=${encodeURIComponent(
    validated.toString(),
  )}&ref=${encodeURIComponent(safeReferer)}`;
  const cacheKey = new Request(cacheKeyUrl, { method: 'GET' });

  if (cache && !opts.refresh) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      try {
        const hitJson = await cached.json();
        if (hitJson && typeof hitJson.base64 === 'string' && hitJson.base64.startsWith('data:image/')) {
          return {
            ok: true,
            url: imageUrl,
            base64: hitJson.base64,
            edgeCache: 'HIT',
          };
        }
      } catch {
        // Ignore corrupt cache entry
      }
    }
  }

  const reqHeaders = new Headers({
    'User-Agent': opts.userAgent || DEFAULT_BROWSER_UA,
    Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
    'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
    Referer: safeReferer,
  });
  if (opts.cookie) {
    reqHeaders.set('Cookie', opts.cookie);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const upstream = await fetch(validated.toString(), {
      method: 'GET',
      headers: reqHeaders,
      redirect: 'follow',
      signal: controller.signal,
      cf: {
        cacheEverything: true,
        cacheTtl: EDGE_TTL_MEDIA_SEC,
      },
    });
    if (!upstream.ok) {
      return {
        ok: false,
        url: imageUrl,
        base64: '',
        error: `HTTP ${upstream.status}`,
      };
    }

    const buf = await upstream.arrayBuffer();
    if (!buf || buf.byteLength === 0 || buf.byteLength > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        url: imageUrl,
        base64: '',
        error: '画像サイズが無効または上限超過です',
      };
    }

    const bytes = new Uint8Array(buf);
    const mime = detectImageMime(bytes, upstream.headers.get('content-type'));
    if (!mime) {
      return {
        ok: false,
        url: imageUrl,
        base64: '',
        error: '有効な画像データではありません',
      };
    }

    const dataUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;

    if (cache) {
      const payloadToCache = new Response(JSON.stringify({ url: imageUrl, base64: dataUrl }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=86400, s-maxage=${EDGE_TTL_MEDIA_SEC}`,
        },
      });
      const putPromise = cache.put(cacheKey, payloadToCache);
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(putPromise);
      } else {
        await putPromise;
      }
    }

    return {
      ok: true,
      url: imageUrl,
      base64: dataUrl,
      edgeCache: 'MISS',
    };
  } catch (err) {
    return {
      ok: false,
      url: imageUrl,
      base64: '',
      error: err instanceof Error ? err.message : '画像取得エラー',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchImagesBase64BatchEdge(urls, referer, opts, ctx, concurrency = 6) {
  const uniqueUrls = [];
  const seen = new Set();
  for (const raw of urls) {
    const u = String(raw || '').trim();
    if (!u || seen.has(u)) continue;
    seen.add(u);
    uniqueUrls.push(u);
  }

  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < uniqueUrls.length) {
      const idx = cursor++;
      const target = uniqueUrls[idx];
      try {
        const r = await fetchImageBase64Edge(target, referer, opts, ctx);
        if (r.ok && r.base64) {
          results[idx] = { url: target, base64: r.base64, edgeCache: r.edgeCache };
        }
      } catch {
        // Skip invalid / unreachable image
      }
    }
  }

  const workers = [];
  const count = Math.min(concurrency, uniqueUrls.length);
  for (let i = 0; i < count; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results.filter(Boolean);
}

// --- Cloudflare Direct NukiBooks Route Handler ---

async function handleCloudflareNukibooksRoute(request, reqUrl, env, ctx) {
  const pathname = reqUrl.pathname;
  const overrides = readClientOverrides(request, env);
  const refresh = reqUrl.searchParams.get('refresh') === '1';
  const fetchOpts = { ...overrides, refresh };

  // Health / Capability check
  if (pathname === '/api/cf/health' && request.method === 'GET') {
    return jsonResponse({
      ok: true,
      worker: 'streamlens-cdn',
      nukibooksBase64Edge: true,
      hasOrigin: Boolean(String((env && env.RENDER_ORIGIN) || '').trim()),
    });
  }

  // 1. Single or Multi Image -> Base64 ONLY JSON
  if (
    (pathname === '/api/cf/nukibooks/image' || pathname === '/api/cf/nukibooks/base64') &&
    request.method === 'GET'
  ) {
    const singleUrl = (reqUrl.searchParams.get('url') || '').trim();
    const referer = (reqUrl.searchParams.get('ref') || 'https://nukibooks.com/').trim();
    if (!singleUrl) {
      return jsonResponse({ ok: false, error: 'url クエリパラメータを指定してください' }, 400);
    }
    try {
      validateExternalUrl(singleUrl, {});
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '無効な URL です' },
        400,
      );
    }

    const r = await fetchImageBase64Edge(singleUrl, referer, fetchOpts, ctx);
    if (!r.ok) {
      return jsonResponse({ ok: false, url: singleUrl, error: r.error || '画像取得失敗' }, 502);
    }
    return jsonResponse(
      {
        ok: true,
        url: singleUrl,
        dataUrl: r.base64,
        base64: r.base64,
        edgeCache: r.edgeCache,
      },
      200,
      { 'X-StreamLens-Edge': r.edgeCache || 'MISS' },
    );
  }

  // 2. Batch Manga Page URLs -> Base64 ONLY JSON
  if (
    (pathname === '/api/cf/nukibooks/pages' || pathname === '/api/cf/nukibooks/base64') &&
    request.method === 'POST'
  ) {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: 'JSON ボディの解析に失敗しました' }, 400);
    }

    const rawUrls = Array.isArray(body && body.urls) ? body.urls : [];
    const referer =
      typeof (body && body.referer) === 'string' && body.referer.trim()
        ? body.referer.trim()
        : 'https://nukibooks.com/';
    const urls = rawUrls
      .filter((u) => typeof u === 'string')
      .map((u) => u.trim())
      .filter(Boolean)
      .slice(0, 12);

    if (urls.length === 0) {
      return jsonResponse({ ok: true, images: [] });
    }

    for (const u of urls) {
      try {
        validateExternalUrl(u, {});
      } catch (err) {
        return jsonResponse(
          { ok: false, error: err instanceof Error ? err.message : '無効な画像 URL です' },
          400,
        );
      }
    }

    const batch = await fetchImagesBase64BatchEdge(
      urls,
      referer,
      { ...fetchOpts, refresh: Boolean(body && body.refresh) || refresh },
      ctx,
      6,
    );

    const anyHit = batch.some((b) => b.edgeCache === 'HIT');
    return jsonResponse(
      {
        ok: true,
        images: batch.map((b) => ({ url: b.url, base64: b.base64 })),
        source: 'cloudflare-worker',
      },
      200,
      { 'X-StreamLens-Edge': anyHit ? 'HIT' : 'MISS' },
    );
  }

  // 3. NukiBooks List -> Parsed Cards with Base64 Thumbnails ONLY
  if (pathname === '/api/cf/nukibooks/list' && request.method === 'GET') {
    const category = (reqUrl.searchParams.get('category') || '').trim();
    const sortType = (reqUrl.searchParams.get('type') || '').trim();
    const q = (reqUrl.searchParams.get('q') || '').trim();
    const page = Math.max(1, Number.parseInt(reqUrl.searchParams.get('page') || '1', 10) || 1);

    let targetUrl = 'https://nukibooks.com/';
    if (q) {
      const u = new URL('https://nukibooks.com/articles/search');
      u.searchParams.set('keyword', q);
      if (page > 1) u.searchParams.set('page', String(page));
      targetUrl = u.toString();
    } else if (category === 'trend') {
      targetUrl = 'https://nukibooks.com/articles/trend';
    } else if (category === 'rank') {
      targetUrl = 'https://nukibooks.com/articles/rank';
    } else if (/^[124]$/.test(category)) {
      const u = new URL(`https://nukibooks.com/categories/${category}`);
      if (sortType === 'popular') u.searchParams.set('type', 'popular');
      if (page > 1) u.searchParams.set('page', String(page));
      targetUrl = u.toString();
    } else if (page > 1) {
      targetUrl = `https://nukibooks.com/?page=${page}`;
    }

    const htmlRes = await fetchNukibooksHtmlEdge(targetUrl, request, env);
    if (!htmlRes.ok) {
      return jsonResponse({
        ok: false,
        cloudflareBlocked: Boolean(htmlRes.cloudflareBlocked),
        error: htmlRes.error || 'NukiBooks の取得に失敗しました',
        targetUrl,
      });
    }

    const parsed = parseNukibooksListHtml(htmlRes.html, page);
    const thumbTargets = parsed.items
      .slice(0, 24)
      .map((item) => item.thumbnail)
      .filter(Boolean);
    const thumbResults = await fetchImagesBase64BatchEdge(
      thumbTargets,
      'https://nukibooks.com/',
      fetchOpts,
      ctx,
      6,
    );
    const thumbMap = new Map(thumbResults.map((r) => [r.url, r.base64]));

    const items = parsed.items.map((item) => ({
      ...item,
      thumbnail: item.thumbnail && thumbMap.has(item.thumbnail) ? thumbMap.get(item.thumbnail) : '',
    }));

    return jsonResponse({
      ok: true,
      items,
      pagination: parsed.pagination,
      source: 'cloudflare-worker',
    });
  }

  // 4. NukiBooks Detail -> Parsed Manga Info + Base64 Initial Pages ONLY
  if (pathname === '/api/cf/nukibooks/detail' && request.method === 'GET') {
    const rawUrl = (reqUrl.searchParams.get('url') || '').trim();
    const rawId = (reqUrl.searchParams.get('id') || '').trim();
    const loadAll = reqUrl.searchParams.get('all') === '1';
    const limitParam = Number.parseInt(reqUrl.searchParams.get('limit') || '18', 10);
    const initialLimit = loadAll
      ? 1000
      : Math.max(1, Math.min(60, Number.isFinite(limitParam) ? limitParam : 18));

    const target =
      rawUrl || (/^\d+$/.test(rawId) ? `https://nukibooks.com/articles/${rawId}` : '');
    if (!target) {
      return jsonResponse({ ok: false, error: '作品ページ URL または ID を指定してください' }, 400);
    }

    let validatedTarget;
    try {
      validatedTarget = validateExternalUrl(target, {
        allowedHosts: ['nukibooks.com', 'www.nukibooks.com'],
        requireHttps: true,
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '無効な URL です' },
        400,
      );
    }

    const htmlRes = await fetchNukibooksHtmlEdge(validatedTarget.toString(), request, env);
    if (!htmlRes.ok) {
      return jsonResponse({
        ok: false,
        cloudflareBlocked: Boolean(htmlRes.cloudflareBlocked),
        error: htmlRes.error || 'NukiBooks 作品の解析に失敗しました',
        targetUrl: validatedTarget.toString(),
      });
    }

    const detail = parseNukibooksDetailHtml(htmlRes.html, htmlRes.finalUrl);
    const initialTargets = detail.pageUrls.slice(0, initialLimit);
    const initialResults = await fetchImagesBase64BatchEdge(
      initialTargets,
      'https://nukibooks.com/',
      fetchOpts,
      ctx,
      6,
    );

    return jsonResponse({
      ok: true,
      manga: {
        ...detail,
        referer: 'https://nukibooks.com/',
        initialImages: initialResults.map((r) => ({ url: r.url, base64: r.base64 })),
      },
      source: 'cloudflare-worker',
    });
  }

  return jsonResponse({ ok: false, error: 'Unknown Cloudflare NukiBooks endpoint' }, 404);
}

// --- Main Worker Entrypoint ---

export default {
  async fetch(request, env = {}, ctx = { waitUntil: () => {} }) {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS',
          'Access-Control-Allow-Headers':
            'Authorization, Content-Type, Range, If-None-Match, X-FlareSolverr-Url, X-Custom-UA, X-Custom-Cookie',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    const reqUrl = new URL(request.url);

    // Direct Cloudflare Edge endpoints (works standalone even without RENDER_ORIGIN)
    if (reqUrl.pathname.startsWith('/api/cf/')) {
      return handleCloudflareNukibooksRoute(request, reqUrl, env, ctx);
    }

    const originBase = String(env.RENDER_ORIGIN || '').trim().replace(/\/+$/, '');
    if (!originBase) {
      return new Response('RENDER_ORIGIN environment variable is not configured.', {
        status: 500,
      });
    }

    const originUrl = new URL(originBase);
    const upstreamUrl = new URL(reqUrl.pathname + reqUrl.search, originUrl);

    const cacheable = isCacheableMediaPath(reqUrl.pathname, request.method);
    const hasAuth = request.headers.has('authorization');
    const isRange = request.headers.has('range');
    const refresh = reqUrl.searchParams.get('refresh') === '1';
    const ttl = resolveEdgeTtl(reqUrl.pathname, reqUrl);

    const shouldUseEdgeCache = cacheable && !hasAuth && !isRange && !refresh && ttl > 0;

    if (shouldUseEdgeCache) {
      const cache = getEdgeCache();
      const cacheKey = new Request(reqUrl.toString(), { method: 'GET' });
      const cached = cache ? await cache.match(cacheKey) : undefined;
      if (cached) {
        const hitHeaders = buildCorsHeaders(cached.headers);
        hitHeaders.set('X-StreamLens-Edge', 'HIT');
        if (request.method === 'HEAD') {
          return new Response(null, { status: cached.status, headers: hitHeaders });
        }
        return new Response(cached.body, { status: cached.status, headers: hitHeaders });
      }

      const upstreamReq = new Request(upstreamUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: request.headers.get('accept') || '*/*',
          'User-Agent': request.headers.get('user-agent') || 'StreamLens-CDN/1.0',
        },
      });

      const upstreamRes = await fetch(upstreamReq, {
        cf: {
          cacheEverything: true,
          cacheTtl: ttl,
        },
      });

      const resCt = (upstreamRes.headers.get('content-type') || '').toLowerCase();
      const isPlaylist =
        resCt.includes('mpegurl') ||
        resCt.includes('m3u') ||
        reqUrl.pathname === '/api/hls-proxy';

      if (upstreamRes.ok && !isPlaylist) {
        const clonedHeaders = buildCorsHeaders(upstreamRes.headers);
        clonedHeaders.delete('set-cookie');
        clonedHeaders.set('Cache-Control', `public, max-age=86400, s-maxage=${ttl}`);
        clonedHeaders.set('X-StreamLens-Edge', 'MISS');

        const responseToReturn = new Response(upstreamRes.body, {
          status: upstreamRes.status,
          headers: clonedHeaders,
        });

        if (cache) {
          const putPromise = cache.put(cacheKey, responseToReturn.clone());
          if (ctx && typeof ctx.waitUntil === 'function') {
            ctx.waitUntil(putPromise);
          } else {
            await putPromise;
          }
        }

        if (request.method === 'HEAD') {
          return new Response(null, { status: responseToReturn.status, headers: clonedHeaders });
        }
        return responseToReturn;
      }

      const passthroughHeaders = buildCorsHeaders(upstreamRes.headers);
      if (isPlaylist) {
        passthroughHeaders.set('Cache-Control', 'no-store, no-cache');
      }
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        headers: passthroughHeaders,
      });
    }

    // Dynamic API / Range / Authenticated pass-through
    const forwardHeaders = new Headers(request.headers);
    forwardHeaders.set('Host', originUrl.host);
    forwardHeaders.set('X-Forwarded-Host', reqUrl.host);

    const dynamicRes = await fetch(upstreamUrl.toString(), {
      method: request.method,
      headers: forwardHeaders,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
    });

    const outHeaders = new Headers(dynamicRes.headers);
    if (cacheable) {
      outHeaders.set('Access-Control-Allow-Origin', '*');
      outHeaders.set('Cross-Origin-Resource-Policy', 'cross-origin');
    }

    return new Response(dynamicRes.body, {
      status: dynamicRes.status,
      headers: outHeaders,
    });
  },
};
