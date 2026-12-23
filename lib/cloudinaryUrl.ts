/**
 * Framework-agnostic Cloudinary URL optimizer & display-URL sanitizer.
 * Safe for import in both client components and server routes.
 */

export type CloudinaryPreset = 'thumb' | 'card' | 'gallery' | 'original';

const PRESET_WIDTHS: Record<Exclude<CloudinaryPreset, 'original'>, number> = {
  thumb: 320,
  card: 800,
  gallery: 1400,
};

const CLOUDINARY_HOST_RE = /^res(?:-\d+)?\.cloudinary\.com$/i;
const VERSION_SEGMENT_RE = /^v\d+$/;
const TRANSFORM_TOKEN_RE = /^(?:[a-z]{1,4}_[^,/]+)(?:,(?:[a-z]{1,4}_[^,/]+))*$/i;

/** Returns true if `raw` points to an HTTPS Cloudinary image upload endpoint. */
export function isCloudinaryUrl(raw: string | null | undefined): boolean {
  const s = (raw || '').trim();
  if (!s || !/^https:\/\//i.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && CLOUDINARY_HOST_RE.test(u.hostname) && u.pathname.includes('/image/upload/');
  } catch {
    return false;
  }
}

/** Ensures only safe relative paths (`/foo.png`) or `https://` URLs can reach image `src` attributes. */
export function isSafeDisplayImageUrl(raw: string | null | undefined): boolean {
  const s = (raw || '').trim();
  if (!s || s.length > 2048 || /[\u0000-\u001f\u007f]/.test(s)) return false;
  if (s.startsWith('/') && !s.startsWith('//')) return true;
  if (/^https:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      return u.protocol === 'https:' && Boolean(u.hostname);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Normalizes a display image URL and injects non-duplicated Cloudinary delivery optimizations
 * (`f_auto`, `q_auto`, optional `w_<n>,c_limit`) when the URL targets Cloudinary `/image/upload/`.
 * - Relative local paths (`/belt-macro.png`) and non-Cloudinary `https://` URLs pass through unchanged.
 * - Unsafe schemes (`javascript:`, `data:`, `http://`, `//...`) return `fallback`.
 */
export function optimizeCloudinaryUrl(
  rawUrl: string | null | undefined,
  options: {
    preset?: CloudinaryPreset;
    width?: number;
    fallback?: string;
  } = {}
): string {
  const fallback = options.fallback ?? '/belt-macro.png';
  const s = (rawUrl || '').trim();
  if (!isSafeDisplayImageUrl(s)) return fallback;
  if (!isCloudinaryUrl(s)) return s;

  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return fallback;
  }

  const marker = '/image/upload/';
  const idx = u.pathname.indexOf(marker);
  if (idx < 0) return s;

  const prefix = u.pathname.slice(0, idx + marker.length);
  const tail = u.pathname.slice(idx + marker.length).replace(/^\/+/, '');
  if (!tail) return fallback;

  const segments = tail.split('/').filter(Boolean);
  if (segments.length === 0) return fallback;

  const targetWidth =
    typeof options.width === 'number' && Number.isFinite(options.width) && options.width > 0
      ? Math.min(2400, Math.max(64, Math.round(options.width)))
      : options.preset && options.preset !== 'original'
        ? PRESET_WIDTHS[options.preset]
        : null;

  // Separate existing single-segment transformation chains from version/public_id segments.
  // Chained slash transformations (e.g. `t1/t2/v123/id`) are preserved without stacking duplicates.
  const firstSeg = segments[0];
  const hasTransformSeg = !VERSION_SEGMENT_RE.test(firstSeg) && TRANSFORM_TOKEN_RE.test(firstSeg) && segments.length >= 2;
  const existingParts = hasTransformSeg ? firstSeg.split(',').filter(Boolean) : [];
  const restSegments = hasTransformSeg ? segments.slice(1) : segments;

  const hasFormat = existingParts.some((p) => p.startsWith('f_'));
  const hasQuality = existingParts.some((p) => p.startsWith('q_'));
  const hasWidth = existingParts.some((p) => p.startsWith('w_'));
  const hasCrop = existingParts.some((p) => p.startsWith('c_'));

  const nextParts = [...existingParts];
  if (!hasFormat) nextParts.push('f_auto');
  if (!hasQuality) nextParts.push('q_auto');
  if (targetWidth && !hasWidth) {
    nextParts.push(`w_${targetWidth}`);
    if (!hasCrop) nextParts.push('c_limit');
  }

  // Also ensure none of the remaining segments already duplicate `f_auto`/`q_auto`
  const hasUpstreamOpt = restSegments.some(
    (seg) => !VERSION_SEGMENT_RE.test(seg) && TRANSFORM_TOKEN_RE.test(seg) && (seg.includes('f_') || seg.includes('q_'))
  );
  if (hasUpstreamOpt && !hasTransformSeg) {
    return u.toString();
  }

  u.pathname = `${prefix}${nextParts.join(',')}/${restSegments.join('/')}`;
  return u.toString();
}
