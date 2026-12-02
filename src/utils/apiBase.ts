export const DEFAULT_WORKER_API_BASE = '';
export const DEFAULT_CDN_BASE = normalizeApiBase(
  typeof import.meta !== 'undefined' && import.meta.env
    ? String(import.meta.env.VITE_CDN_BASE_URL ?? '')
    : '',
);
export const DEFAULT_NUKIBOOKS_WORKER_BASE = normalizeApiBase(
  (typeof import.meta !== 'undefined' && import.meta.env
    ? String(import.meta.env.VITE_NUKIBOOKS_WORKER_URL ?? '')
    : '') || 'https://nuki.a226219171717.workers.dev',
);
export const DEFAULT_NIJIGAZO_WORKER_BASE = normalizeApiBase(
  (typeof import.meta !== 'undefined' && import.meta.env
    ? String(import.meta.env.VITE_NIJIGAZO_WORKER_URL ?? '')
    : '') || 'https://niji.a226219171717.workers.dev',
);

export function normalizeApiBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return '';
}

export function isGasApiEnvironment(apiBaseUrl?: string): boolean {
  if (typeof window === 'undefined') return false;
  if (apiBaseUrl && normalizeApiBase(apiBaseUrl)) {
    return false;
  }
  return Boolean(
    (window as { google?: { script?: { run?: unknown } } }).google?.script?.run,
  );
}

export function buildApiUrl(path: string, apiBaseUrl?: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const base = normalizeApiBase(apiBaseUrl ?? DEFAULT_WORKER_API_BASE);
  return base ? `${base}${cleanPath}` : cleanPath;
}

export function buildCdnOrigin(apiBaseUrl?: string, cdnBaseUrl?: string): string {
  const cdn = normalizeApiBase(cdnBaseUrl ?? DEFAULT_CDN_BASE);
  if (cdn) return cdn;
  return normalizeApiBase(apiBaseUrl ?? DEFAULT_WORKER_API_BASE);
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif|gif)$/i;

export function resolveImageExtension(rawUrl: string, fallback = 'jpg'): string {
  try {
    const pathname = new URL(rawUrl).pathname;
    const m = pathname.match(IMAGE_EXT_RE);
    if (m) {
      const ext = m[1].toLowerCase();
      return ext === 'jpeg' ? 'jpg' : ext;
    }
  } catch {
    const cleaned = rawUrl.split(/[?#]/)[0] ?? '';
    const m = cleaned.match(IMAGE_EXT_RE);
    if (m) {
      const ext = m[1].toLowerCase();
      return ext === 'jpeg' ? 'jpg' : ext;
    }
  }
  return fallback;
}

export function buildCdnImageUrl(
  imageUrl: string,
  opts?: {
    referer?: string;
    apiBaseUrl?: string;
    cdnBaseUrl?: string;
    kind?: 'manga' | 'image';
    retry?: number;
  },
): string {
  if (!imageUrl) return '';
  if (imageUrl.startsWith('data:')) return imageUrl;
  if (isGasApiEnvironment(opts?.apiBaseUrl)) return '';

  const ext = resolveImageExtension(imageUrl, 'jpg');
  const route = opts?.kind === 'manga' ? `/api/cdn/manga/page.${ext}` : `/api/cdn/image.${ext}`;
  const params = new URLSearchParams();
  params.set('url', imageUrl);
  if (opts?.referer) {
    params.set('ref', opts.referer);
  }
  if (opts?.retry && opts.retry > 0) {
    params.set('r', String(opts.retry));
  }

  const origin = buildCdnOrigin(opts?.apiBaseUrl, opts?.cdnBaseUrl);
  const pathWithQuery = `${route}?${params.toString()}`;
  return origin ? `${origin}${pathWithQuery}` : pathWithQuery;
}

export function buildCdnMediaUrl(
  pathOrUrl: string,
  opts?: { apiBaseUrl?: string; cdnBaseUrl?: string },
): string {
  if (!pathOrUrl) return '';
  if (isGasApiEnvironment(opts?.apiBaseUrl)) {
    return buildApiUrl(pathOrUrl, opts?.apiBaseUrl);
  }
  if (pathOrUrl.startsWith('https://') || pathOrUrl.startsWith('http://')) {
    return pathOrUrl;
  }
  const cleanPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  const origin = buildCdnOrigin(opts?.apiBaseUrl, opts?.cdnBaseUrl);
  return origin ? `${origin}${cleanPath}` : cleanPath;
}

export function buildCdnDownloadUrl(
  filePathOrUrl: string,
  opts?: { apiBaseUrl?: string; cdnBaseUrl?: string },
): string {
  if (!filePathOrUrl) return '';
  if (filePathOrUrl.startsWith('https://') || filePathOrUrl.startsWith('http://')) {
    return filePathOrUrl;
  }
  const cleanPath = filePathOrUrl.startsWith('/') ? filePathOrUrl : `/${filePathOrUrl}`;
  const origin = buildCdnOrigin(opts?.apiBaseUrl, opts?.cdnBaseUrl);
  return origin ? `${origin}${cleanPath}` : cleanPath;
}

export function buildCdnNukibooksUrl(
  subpath: string,
  workerOrCdnBaseUrl?: string,
): string {
  const base = normalizeApiBase(workerOrCdnBaseUrl ?? DEFAULT_NUKIBOOKS_WORKER_BASE);
  if (!base) return '';
  const cleanPath = subpath.startsWith('/') ? subpath : `/${subpath}`;
  return `${base}/api/cf/nukibooks${cleanPath}`;
}

export function buildCdnNijigazoUrl(
  subpath: string,
  workerBaseUrl?: string,
): string {
  const base = normalizeApiBase(workerBaseUrl ?? DEFAULT_NIJIGAZO_WORKER_BASE);
  if (!base) return '';
  const cleanPath = subpath.startsWith('/') ? subpath : `/${subpath}`;
  return `${base}/api/cf/nijigazo${cleanPath}`;
}
