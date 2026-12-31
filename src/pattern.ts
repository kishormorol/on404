import type { NormalizedRoute, ScannedEndpoint } from './types.ts';

const STATIC_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.css', '.scss', '.less',
  '.html', '.htm', '.ico', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg',
  '.woff', '.woff2', '.ttf', '.eot', '.map', '.txt', '.xml', '.pdf', '.wasm',
]);

const IGNORED_EXACT_PATHS = new Set([
  '/',
  '/favicon.ico',
  '/robots.txt',
  '/sitemap.xml',
  '/manifest.json',
  '/site.webmanifest',
]);

const ID_PATTERNS: RegExp[] = [
  /^\d+$/, // pure integer ID
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // UUID
  /^[0-9a-f]{24}$/i, // Mongo ObjectId
  /^[0-9A-HJKMNP-TV-Z]{26}$/, // ULID
  /^[a-z]{2,5}[_-][a-z0-9]{4,}$/i, // prefixed IDs like inv_1234, usr_abcd, ord-9001
];

export function isLikelyIdSegment(segment: string): boolean {
  if (!segment) return false;
  return ID_PATTERNS.some((re) => re.test(segment));
}

export function shouldInterceptPath(pathname: string, apiPrefix = '/api'): boolean {
  const clean = pathname.split('?')[0] || '/';
  if (clean === '/_404' || clean.startsWith('/_404/')) return false;
  if (clean.startsWith('/@vite') || clean.startsWith('/__vite') || clean.startsWith('/_next')) {
    return false;
  }
  if (IGNORED_EXACT_PATHS.has(clean)) return false;

  const lastDot = clean.lastIndexOf('.');
  if (lastDot !== -1) {
    const ext = clean.slice(lastDot).toLowerCase();
    if (STATIC_EXTENSIONS.has(ext)) return false;
  }

  const prefix = apiPrefix.endsWith('/') && apiPrefix.length > 1
    ? apiPrefix.slice(0, -1)
    : apiPrefix;

  if (!prefix || prefix === '/') {
    return clean.length > 1;
  }
  return clean === prefix || clean.startsWith(`${prefix}/`);
}

export function sanitizeIdentifier(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return 'items';
  if (/^\d/.test(cleaned)) return `r_${cleaned}`;
  return cleaned;
}

function matchFrontendPattern(pathname: string, endpoints: ScannedEndpoint[]): string | undefined {
  const segs = pathname.split('/').filter(Boolean);
  for (const ep of endpoints) {
    const patSegs = ep.pattern.split('/').filter(Boolean);
    if (patSegs.length !== segs.length) continue;
    let matches = true;
    for (let i = 0; i < segs.length; i++) {
      if (patSegs[i].startsWith(':')) continue;
      if (patSegs[i].toLowerCase() !== segs[i].toLowerCase()) {
        matches = false;
        break;
      }
    }
    if (matches) return ep.pattern;
  }
  return undefined;
}

export function normalizeRoutePattern(
  rawPath: string,
  apiPrefix = '/api',
  frontendEndpoints: ScannedEndpoint[] = [],
): NormalizedRoute {
  const cleanPath = (rawPath.split('?')[0] || '/').replace(/\/+$/, '') || '/';
  const matchedTemplate = matchFrontendPattern(cleanPath, frontendEndpoints);

  const prefixSegs = apiPrefix.split('/').filter(Boolean);
  const segments = (matchedTemplate ?? cleanPath).split('/').filter(Boolean);

  // Strip API prefix segments to identify the root resource
  let startIdx = 0;
  if (
    prefixSegs.length > 0 &&
    segments.length >= prefixSegs.length &&
    prefixSegs.every((p, idx) => segments[idx]?.toLowerCase() === p.toLowerCase())
  ) {
    startIdx = prefixSegs.length;
  }

  // Handle version segment like /api/v1/invoices -> keep v1 in basePath, resource is invoices
  let versionPrefix: string[] = [];
  if (segments[startIdx] && /^v\d+$/i.test(segments[startIdx]) && segments[startIdx + 1]) {
    versionPrefix = [segments[startIdx]];
    startIdx += 1;
  }

  const resourceRaw = segments[startIdx] ?? 'root';
  const resource = sanitizeIdentifier(resourceRaw);
  const basePathSegs = [...segments.slice(0, startIdx), resourceRaw];
  const basePath = '/' + basePathSegs.join('/');

  const tailSegs = segments.slice(startIdx + 1);
  const normalizedTail: string[] = [];
  const params: string[] = [];
  let subAction: string | undefined;

  for (let i = 0; i < tailSegs.length; i++) {
    const seg = tailSegs[i];
    if (seg.startsWith(':')) {
      const paramName = sanitizeIdentifier(seg.slice(1)) || 'id';
      normalizedTail.push(`:${paramName}`);
      params.push(paramName);
    } else if (isLikelyIdSegment(seg)) {
      const paramName = params.length === 0 ? 'id' : `id${params.length + 1}`;
      normalizedTail.push(`:${paramName}`);
      params.push(paramName);
    } else {
      normalizedTail.push(seg);
      subAction = seg;
    }
  }

  const normalizedPath = normalizedTail.length > 0
    ? `${basePath}/${normalizedTail.join('/')}`
    : basePath;

  // Keep versionPrefix referenced cleanly without unused variable warnings
  void versionPrefix;

  return {
    rawPath: cleanPath,
    resource,
    basePath,
    normalizedPath,
    params,
    isCollection: normalizedTail.length === 0,
    subAction,
  };
}
