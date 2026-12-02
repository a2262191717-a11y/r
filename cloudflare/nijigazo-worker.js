/**
 * Cloudflare Workers Standalone Nijigazo Base64 Edge Worker
 *
 * Dedicated exclusively to 虹画像 (https://niji-gazo.com/) — kept completely separate
 * from the NukiBooks Worker.
 *
 * Fetches Nijigazo HTML & images at the Cloudflare edge, caches Base64 Data URLs in
 * Cloudflare's Cache API (`caches.default`), and returns Base64 image Data URLs ONLY.
 *
 * Endpoints:
 *   GET  /api/cf/nijigazo/health
 *   GET  /api/cf/nijigazo/list?q=...&page=1
 *   GET  /api/cf/nijigazo/detail?url=...&limit=18
 *   GET  /api/cf/nijigazo/image?url=...&ref=...   (alias: /api/cf/nijigazo/base64)
 *   POST /api/cf/nijigazo/pages                   (alias: /api/cf/nijigazo/base64)
 */

const EDGE_TTL_MEDIA_SEC = 60 * 60 * 24 * 7; // 7 days
const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB safety cap for Base64 conversion
const DEFAULT_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const NIJIGAZO_ORIGIN = 'https://niji-gazo.com';
const NIJIGAZO_REFERER = 'https://niji-gazo.com/';

function buildCorsHeaders(baseHeaders) {
  const headers = new Headers(baseHeaders);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set(
    'Access-Control-Expose-Headers',
    'Content-Type, Content-Length, ETag, CF-Cache-Status, X-StreamLens-Edge',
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
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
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
    const matched = opts.allowedHosts.some((allowed) => {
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
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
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

// --- Zero-Dependency Nijigazo HTML Parsers ---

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

function toAbsoluteNijigazoUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || s.startsWith('data:') || s.startsWith('javascript:')) return '';
  try {
    return new URL(s, NIJIGAZO_ORIGIN).toString();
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

function extractTagInnerFromIndex(html, tagName, contentStart) {
  const tagScanRe = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, 'gi');
  tagScanRe.lastIndex = contentStart;

  let depth = 1;
  let m;
  while ((m = tagScanRe.exec(html)) !== null) {
    const isClosing = m[1] === '/';
    const isSelfClosing = !isClosing && /\/\s*>$/.test(m[0]);
    if (isClosing) {
      depth--;
      if (depth === 0) {
        return { inner: html.slice(contentStart, m.index), endIndex: m.index + m[0].length };
      }
    } else if (!isSelfClosing) {
      depth++;
    }
  }
  return { inner: html.slice(contentStart), endIndex: html.length };
}

function extractElementInnerHtmlByClass(html, className) {
  const openRe = new RegExp(
    `<([a-z0-9]+)\\b[^>]*\\bclass\\s*=\\s*["'][^"']*\\b${className}\\b[^"']*["'][^>]*>`,
    'i',
  );
  const openMatch = openRe.exec(html);
  if (!openMatch) return '';
  return extractTagInnerFromIndex(html, openMatch[1].toLowerCase(), openMatch.index + openMatch[0].length)
    .inner;
}

function extractElementsByTag(html, tagName) {
  const blocks = [];
  const openRe = new RegExp(`<${tagName}\\b[^>]*>`, 'gi');
  let m;
  while ((m = openRe.exec(html)) !== null) {
    const res = extractTagInnerFromIndex(html, tagName, m.index + m[0].length);
    blocks.push(res.inner);
    openRe.lastIndex = res.endIndex;
  }
  return blocks;
}

function extractElementsByClass(html, className) {
  const blocks = [];
  const openRe = new RegExp(
    `<([a-z0-9]+)\\b[^>]*\\bclass\\s*=\\s*["'][^"']*\\b${className}\\b[^"']*["'][^>]*>`,
    'gi',
  );
  let m;
  while ((m = openRe.exec(html)) !== null) {
    const res = extractTagInnerFromIndex(html, m[1].toLowerCase(), m.index + m[0].length);
    blocks.push(res.inner);
    openRe.lastIndex = res.endIndex;
  }
  return blocks;
}

function parseNijigazoListHtml(html, currentPage = 1) {
  const items = [];
  const seen = new Set();

  let cardBlocks = extractElementsByTag(html, 'article');
  if (cardBlocks.length === 0) {
    cardBlocks = extractElementsByClass(html, 'entry-card');
  }
  if (cardBlocks.length === 0) {
    cardBlocks = extractElementsByClass(html, 'post');
  }

  for (const cardHtml of cardBlocks) {
    // Prefer heading links (<h2><a> / <h3><a>) or entry-title links, falling back to first <a href>
    const headingLinkMatch =
      cardHtml.match(/<h[23]\b[^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>[\s\S]*?<\/h[23]>/i) ||
      cardHtml.match(
        /<[^>]*\bclass\s*=\s*["'][^"']*\bentry-title\b[^"']*["'][^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>/i,
      ) ||
      cardHtml.match(/<a\b([^>]*\bhref\s*=[^>]*)>([\s\S]*?)<\/a>/i);

    if (!headingLinkMatch) continue;
    const linkAttrs = headingLinkMatch[1] || '';
    const linkInner = headingLinkMatch[2] || '';
    const absUrl = toAbsoluteNijigazoUrl(getAttr(linkAttrs, 'href'));
    if (!absUrl || !isSafeHttpUrl(absUrl) || seen.has(absUrl)) continue;
    if (/\/(category|tag|page)\//i.test(absUrl)) continue;

    const imgMatch = cardHtml.match(/<img\b([^>]*)>/i);
    const imgAttrs = imgMatch ? imgMatch[1] : '';
    const rawThumb =
      getAttr(imgAttrs, 'data-src') ||
      getAttr(imgAttrs, 'data-lazy-src') ||
      getAttr(imgAttrs, 'data-original') ||
      getAttr(imgAttrs, 'src');
    const thumbAbs = toAbsoluteNijigazoUrl(rawThumb);
    const validThumb = thumbAbs && isSafeHttpUrl(thumbAbs) ? thumbAbs : '';

    const linkTitle = getAttr(linkAttrs, 'title').trim();
    const linkText = stripHtmlTags(linkInner);
    const imgAlt = getAttr(imgAttrs, 'alt').trim();
    const title = (linkTitle || linkText || imgAlt || '記事').replace(/\s+/g, ' ').trim();

    const timeMatch = cardHtml.match(/<time\b[^>]*>([\s\S]*?)<\/time>/i);
    const date = timeMatch ? stripHtmlTags(timeMatch[1]) || undefined : undefined;

    const catBlock =
      extractElementInnerHtmlByClass(cardHtml, 'cat-links') ||
      extractElementInnerHtmlByClass(cardHtml, 'category') ||
      extractElementInnerHtmlByClass(cardHtml, 'post-categories');
    const catLink = catBlock.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i);
    const label = catLink ? stripHtmlTags(catLink[1]) || undefined : undefined;

    const id = absUrl.split('/').filter(Boolean).pop() || `njg-${items.length + 1}`;

    seen.add(absUrl);
    items.push({
      id,
      title,
      thumbnail: validThumb,
      url: absUrl,
      date,
      label,
    });
  }

  let hasNext =
    /<a\b[^>]*\bclass\s*=\s*["'][^"']*\bnext\b[^"']*["'][^>]*>/i.test(html) ||
    /<a\b[^>]*\brel\s*=\s*["']next["'][^>]*>/i.test(html);
  let maxPage = currentPage;

  const pageHrefRe = /href\s*=\s*["']([^"']*\/page\/\d+[^"']*)["']/gi;
  let pmMatch;
  while ((pmMatch = pageHrefRe.exec(html)) !== null) {
    const pm = pmMatch[1].match(/\/page\/(\d+)/);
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

function parseNijigazoDetailHtml(html, sourceUrl) {
  const streams = [];
  const seenStreams = new Set();

  const addStream = (rawUrl, label, type) => {
    const clean = toAbsoluteNijigazoUrl(String(rawUrl || '').replace(/\\\//g, '/').trim());
    if (!clean || !isSafeHttpUrl(clean) || seenStreams.has(clean)) return;
    seenStreams.add(clean);
    streams.push({
      label,
      quality: type === 'hls' ? 'HLS' : 'MP4',
      url: clean,
      type,
      sourceType: type === 'hls' ? 'master' : 'direct',
      referer: NIJIGAZO_REFERER,
    });
  };

  let videoPoster = '';
  const videoTagRe = /<(?:video|source)\b([^>]*)>/gi;
  let vMatch;
  while ((vMatch = videoTagRe.exec(html)) !== null) {
    const attrs = vMatch[1] || '';
    const src = getAttr(attrs, 'src') || getAttr(attrs, 'data-src');
    if (src) {
      const isHls = src.toLowerCase().includes('.m3u8');
      addStream(src, isHls ? 'HLS Stream' : 'MP4 Video', isHls ? 'hls' : 'mp4');
    }
    if (!videoPoster) {
      const p = getAttr(attrs, 'poster');
      if (p) videoPoster = toAbsoluteNijigazoUrl(p);
    }
  }

  const mediaRe = /(https?:\/\/[^\s"'<>]+\.(?:m3u8|mp4)(?:\?[^\s"'<>]*)?)/gi;
  let mm;
  while ((mm = mediaRe.exec(html)) !== null) {
    const u = mm[1];
    const isHls = u.toLowerCase().includes('.m3u8');
    addStream(u, isHls ? 'HLS Stream' : 'MP4 Video', isHls ? 'hls' : 'mp4');
  }

  const pageUrls = [];
  const seenImgs = new Set();
  const articleBlocks = extractElementsByTag(html, 'article');
  const mainBlocks = extractElementsByTag(html, 'main');
  const scopeHtml =
    extractElementInnerHtmlByClass(html, 'entry-content') ||
    extractElementInnerHtmlByClass(html, 'post-content') ||
    articleBlocks[0] ||
    mainBlocks[0] ||
    html;

  const imgRe = /<img\b([^>]*)>/gi;
  let imgMatch;
  while ((imgMatch = imgRe.exec(scopeHtml)) !== null) {
    const attrs = imgMatch[1] || '';
    const raw =
      getAttr(attrs, 'data-src') ||
      getAttr(attrs, 'data-lazy-src') ||
      getAttr(attrs, 'data-original') ||
      getAttr(attrs, 'src');
    if (!raw || raw.startsWith('data:')) continue;
    const abs = toAbsoluteNijigazoUrl(raw);
    if (!abs || !isSafeHttpUrl(abs)) continue;
    const lower = abs.toLowerCase();
    if (
      lower.includes('logo') ||
      lower.includes('icon') ||
      lower.includes('banner') ||
      lower.includes('fam-8') ||
      lower.includes('i-mobile')
    ) {
      continue;
    }
    if (!seenImgs.has(abs)) {
      seenImgs.add(abs);
      pageUrls.push(abs);
    }
  }

  const h1Match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const ogTitleMatch =
    html.match(/<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["']/i) ||
    html.match(/<meta\b[^>]*content=["']([^"']*)["'][^>]*property=["']og:title["']/i);
  const titleTagMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);

  const rawTitle =
    (h1Match ? stripHtmlTags(h1Match[1]) : '') ||
    (ogTitleMatch ? decodeHtmlEntities(ogTitleMatch[1]).trim() : '') ||
    (titleTagMatch ? stripHtmlTags(titleTagMatch[1]) : '') ||
    '虹画像';
  const title = rawTitle.replace(/\s*[-|｜]\s*虹.*$/i, '').trim();

  const ogImageMatch =
    html.match(/<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']*)["']/i) ||
    html.match(/<meta\b[^>]*content=["']([^"']*)["'][^>]*property=["']og:image["']/i);
  const rawPoster =
    (ogImageMatch ? toAbsoluteNijigazoUrl(ogImageMatch[1]) : '') ||
    videoPoster ||
    pageUrls[0] ||
    '';

  const descMatch =
    html.match(/<meta\b[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i) ||
    html.match(/<meta\b[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i);
  const description = descMatch ? decodeHtmlEntities(descMatch[1]).trim() : '';

  const tags = [];
  const tagLinkRe = /<a\b([^>]*href\s*=\s*["'][^"']*\/(?:tag|category)\/[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let tMatch;
  while ((tMatch = tagLinkRe.exec(html)) !== null) {
    const t = stripHtmlTags(tMatch[2]);
    if (t && !tags.includes(t) && tags.length < 16) {
      tags.push(t);
    }
  }

  const slug = sourceUrl.split('/').filter(Boolean).pop() || 'nijigazo';

  return {
    mode: streams.length > 0 ? 'video' : 'gallery',
    video: {
      slug,
      code: `NJG-${slug.slice(0, 8).toUpperCase()}`,
      title,
      poster: isSafeHttpUrl(rawPoster) ? rawPoster : '',
      duration: '',
      releaseDate: '',
      actresses: [],
      genres: tags.map((t) => ({ slug: t, name: t, url: sourceUrl })),
      maker: 'niji-gazo.com',
      description,
      sourceUrl,
      streams,
    },
    manga: {
      title,
      url: sourceUrl,
      artist: tags[0],
      tags,
      pageUrls,
      referer: NIJIGAZO_REFERER,
    },
  };
}

// --- Direct Cloudflare Edge Fetchers (HTML + Base64 Images) ---

const cfSessionCache = new Map();
const CF_SESSION_TTL_MS = 20 * 60 * 1000;

function getCachedCfSession(hostname = 'niji-gazo.com') {
  const hit = cfSessionCache.get(String(hostname || 'niji-gazo.com').toLowerCase());
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cfSessionCache.delete(String(hostname || 'niji-gazo.com').toLowerCase());
    return null;
  }
  return { cookie: hit.cookie, userAgent: hit.userAgent };
}

function saveCachedCfSession(cookie, userAgent, hostname = 'niji-gazo.com') {
  if (!cookie) return;
  const entry = {
    cookie: String(cookie).slice(0, 4096),
    userAgent: String(userAgent || DEFAULT_BROWSER_UA).trim() || DEFAULT_BROWSER_UA,
    expiresAt: Date.now() + CF_SESSION_TTL_MS,
  };
  const key = String(hostname || 'niji-gazo.com').toLowerCase();
  cfSessionCache.set(key, entry);
  cfSessionCache.set('niji-gazo.com', entry);
  cfSessionCache.set('www.niji-gazo.com', entry);
}

function readClientOverrides(request, env) {
  const customUa = (request.headers.get('x-custom-ua') || '').trim();
  const customCookie = (request.headers.get('x-custom-cookie') || '').trim();
  const headerSolver = (request.headers.get('x-flaresolverr-url') || '').trim();
  const envSolver = String((env && env.FLARESOLVERR_URL) || '').trim();
  return {
    userAgent: customUa || DEFAULT_BROWSER_UA,
    hasCustomUa: Boolean(customUa),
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

async function fetchViaFlareSolverr(flareSolverrUrl, targetUrl, fallbackUserAgent = DEFAULT_BROWSER_UA) {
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
      let solvedCookie = '';
      if (Array.isArray(data.solution.cookies) && data.solution.cookies.length > 0) {
        solvedCookie = data.solution.cookies
          .filter((c) => c && c.name && c.value)
          .map((c) => `${c.name}=${c.value}`)
          .join('; ')
          .slice(0, 4096);
      }
      const solvedUa =
        typeof data.solution.userAgent === 'string' && data.solution.userAgent.trim()
          ? data.solution.userAgent.trim()
          : fallbackUserAgent;
      const finalUrl = data.solution.url || targetUrl;
      let finalHost = 'niji-gazo.com';
      try {
        finalHost = new URL(finalUrl).hostname.toLowerCase();
      } catch {
        // keep default host
      }
      if (solvedCookie) {
        saveCachedCfSession(solvedCookie, solvedUa, finalHost);
      }
      return {
        ok: true,
        html: data.solution.response,
        finalUrl,
        cfSession: solvedCookie ? { cookie: solvedCookie, userAgent: solvedUa } : null,
      };
    }
  } catch {
    // Ignore FlareSolverr transport failure
  } finally {
    clearTimeout(timer);
  }
  return null;
}

async function fetchNijigazoHtmlEdge(targetUrl, request, env) {
  const validated = validateExternalUrl(targetUrl, {
    allowedHosts: ['niji-gazo.com', 'www.niji-gazo.com'],
    requireHttps: true,
  });
  const overrides = readClientOverrides(request, env);
  const targetHost = validated.hostname.toLowerCase();
  const cachedCf = !overrides.cookie ? getCachedCfSession(targetHost) : null;
  const activeCookie = overrides.cookie || cachedCf?.cookie || '';
  const activeUserAgent = overrides.hasCustomUa
    ? overrides.userAgent
    : cachedCf?.userAgent || overrides.userAgent;

  const reqHeaders = new Headers({
    'User-Agent': activeUserAgent,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
    Referer: NIJIGAZO_REFERER,
  });
  if (activeCookie) {
    reqHeaders.set('Cookie', activeCookie);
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
      if (blocked && cachedCf) {
        cfSessionCache.delete(targetHost);
      }
      if (blocked && overrides.flareSolverrUrl) {
        const solved = await fetchViaFlareSolverr(
          overrides.flareSolverrUrl,
          validated.toString(),
          overrides.userAgent,
        );
        if (solved) return solved;
      }
      if (blocked) {
        return {
          ok: false,
          cloudflareBlocked: true,
          error:
            'niji-gazo.com がアクセス制限を行っています（設定で cf_clearance Cookie または FlareSolverr URL を指定してください）',
        };
      }
      return {
        ok: false,
        cloudflareBlocked: false,
        error: `HTTP ${res.status} (niji-gazo.com)`,
      };
    }

    return {
      ok: true,
      html,
      finalUrl: res.url || validated.toString(),
      cfSession: activeCookie ? { cookie: activeCookie, userAgent: activeUserAgent } : null,
    };
  } catch (err) {
    return {
      ok: false,
      cloudflareBlocked: false,
      error: err instanceof Error ? err.message : 'niji-gazo.com への接続に失敗しました',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchImageBase64Edge(imageUrl, referer, opts, ctx) {
  const validated = validateExternalUrl(imageUrl, {});
  const safeReferer = referer || NIJIGAZO_REFERER;
  const cache = getEdgeCache();
  const cacheKeyUrl = `https://edge-cache.streamlens.internal/cf-nijigazo-b64?url=${encodeURIComponent(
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

// --- Cloudflare Direct Nijigazo Route Handler ---

async function handleCloudflareNijigazoRoute(request, reqUrl, env, ctx) {
  const pathname = reqUrl.pathname;
  const overrides = readClientOverrides(request, env);
  const refresh = reqUrl.searchParams.get('refresh') === '1';
  const cachedCf = !overrides.cookie ? getCachedCfSession('niji-gazo.com') : null;
  const fetchOpts = {
    ...overrides,
    cookie: overrides.cookie || cachedCf?.cookie || '',
    userAgent: overrides.hasCustomUa
      ? overrides.userAgent
      : cachedCf?.userAgent || overrides.userAgent,
    refresh,
  };

  if (
    (pathname === '/api/cf/nijigazo/health' || pathname === '/api/cf/health') &&
    request.method === 'GET'
  ) {
    return jsonResponse({
      ok: true,
      worker: 'streamlens-nijigazo',
      nijigazoBase64Edge: true,
    });
  }

  // 1. Single Image -> Base64 ONLY JSON
  if (
    (pathname === '/api/cf/nijigazo/image' || pathname === '/api/cf/nijigazo/base64') &&
    request.method === 'GET'
  ) {
    const singleUrl = (reqUrl.searchParams.get('url') || '').trim();
    const referer = (reqUrl.searchParams.get('ref') || NIJIGAZO_REFERER).trim();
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

  // 2. Batch Page Images -> Base64 ONLY JSON
  if (
    (pathname === '/api/cf/nijigazo/pages' || pathname === '/api/cf/nijigazo/base64') &&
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
        : NIJIGAZO_REFERER;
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

  // 3. Nijigazo List -> Parsed Cards with Base64 Thumbnails ONLY
  if (pathname === '/api/cf/nijigazo/list' && request.method === 'GET') {
    const q = (reqUrl.searchParams.get('q') || '').trim();
    const page = Math.max(1, Number.parseInt(reqUrl.searchParams.get('page') || '1', 10) || 1);

    let targetUrl =
      page > 1 ? `${NIJIGAZO_ORIGIN}/page/${page}/` : `${NIJIGAZO_ORIGIN}/`;
    if (q) {
      const u = new URL(page > 1 ? `${NIJIGAZO_ORIGIN}/page/${page}/` : `${NIJIGAZO_ORIGIN}/`);
      u.searchParams.set('s', q);
      targetUrl = u.toString();
    }

    const htmlRes = await fetchNijigazoHtmlEdge(targetUrl, request, env);
    if (!htmlRes.ok) {
      return jsonResponse({
        ok: false,
        cloudflareBlocked: Boolean(htmlRes.cloudflareBlocked),
        error: htmlRes.error || '虹画像の取得に失敗しました',
        targetUrl,
      });
    }

    const parsed = parseNijigazoListHtml(htmlRes.html, page);
    const imgFetchOpts = htmlRes.cfSession
      ? {
          ...fetchOpts,
          cookie: fetchOpts.cookie || htmlRes.cfSession.cookie,
          userAgent: overrides.hasCustomUa
            ? fetchOpts.userAgent
            : htmlRes.cfSession.userAgent || fetchOpts.userAgent,
        }
      : fetchOpts;
    const thumbTargets = parsed.items
      .slice(0, 24)
      .map((item) => item.thumbnail)
      .filter(Boolean);
    const thumbResults = await fetchImagesBase64BatchEdge(
      thumbTargets,
      NIJIGAZO_REFERER,
      imgFetchOpts,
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

  // 4. Nijigazo Detail -> Parsed Video/Gallery Info + Base64 Images ONLY
  if (pathname === '/api/cf/nijigazo/detail' && request.method === 'GET') {
    const rawUrl = (reqUrl.searchParams.get('url') || '').trim();
    const loadAll = reqUrl.searchParams.get('all') === '1';
    const limitParam = Number.parseInt(reqUrl.searchParams.get('limit') || '18', 10);
    const initialLimit = loadAll
      ? 1000
      : Math.max(1, Math.min(60, Number.isFinite(limitParam) ? limitParam : 18));

    if (!rawUrl) {
      return jsonResponse({ ok: false, error: '記事 URL を指定してください' }, 400);
    }

    let validatedTarget;
    try {
      validatedTarget = validateExternalUrl(rawUrl, {
        allowedHosts: ['niji-gazo.com', 'www.niji-gazo.com'],
        requireHttps: true,
      });
    } catch (err) {
      return jsonResponse(
        { ok: false, error: err instanceof Error ? err.message : '無効な URL です' },
        400,
      );
    }

    const htmlRes = await fetchNijigazoHtmlEdge(validatedTarget.toString(), request, env);
    if (!htmlRes.ok) {
      return jsonResponse({
        ok: false,
        cloudflareBlocked: Boolean(htmlRes.cloudflareBlocked),
        error: htmlRes.error || '虹画像ページの解析に失敗しました',
        targetUrl: validatedTarget.toString(),
      });
    }

    const detail = parseNijigazoDetailHtml(htmlRes.html, htmlRes.finalUrl);
    const imgFetchOpts = htmlRes.cfSession
      ? {
          ...fetchOpts,
          cookie: fetchOpts.cookie || htmlRes.cfSession.cookie,
          userAgent: overrides.hasCustomUa
            ? fetchOpts.userAgent
            : htmlRes.cfSession.userAgent || fetchOpts.userAgent,
        }
      : fetchOpts;

    let posterBase64 = '';
    if (detail.video.poster) {
      const posterRes = await fetchImageBase64Edge(
        detail.video.poster,
        NIJIGAZO_REFERER,
        imgFetchOpts,
        ctx,
      );
      if (posterRes.ok && posterRes.base64) {
        posterBase64 = posterRes.base64;
      }
    }

    const initialTargets = detail.manga.pageUrls.slice(0, initialLimit);
    const initialResults = await fetchImagesBase64BatchEdge(
      initialTargets,
      NIJIGAZO_REFERER,
      imgFetchOpts,
      ctx,
      6,
    );

    return jsonResponse({
      ok: true,
      mode: detail.mode,
      video: {
        ...detail.video,
        poster: posterBase64,
      },
      manga: {
        ...detail.manga,
        referer: NIJIGAZO_REFERER,
        initialImages: initialResults.map((r) => ({ url: r.url, base64: r.base64 })),
      },
      source: 'cloudflare-worker',
    });
  }

  return jsonResponse({ ok: false, error: 'Unknown Cloudflare Nijigazo endpoint' }, 404);
}

// --- Main Worker Entrypoint ---

export default {
  async fetch(request, env = {}, ctx = { waitUntil: () => {} }) {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
          'Access-Control-Allow-Headers':
            'Authorization, Content-Type, Range, If-None-Match, X-FlareSolverr-Url, X-Custom-UA, X-Custom-Cookie',
          'Access-Control-Max-Age': '86400',
        },
      });
    }

    const reqUrl = new URL(request.url);
    if (reqUrl.pathname.startsWith('/api/cf/')) {
      return handleCloudflareNijigazoRoute(request, reqUrl, env, ctx);
    }

    return jsonResponse(
      {
        ok: false,
        error: 'Use /api/cf/nijigazo/* endpoints (Base64-only Nijigazo Worker)',
      },
      404,
    );
  },
};
