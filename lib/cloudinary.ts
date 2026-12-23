import { v2 as cloudinary } from 'cloudinary';
import { sanitizeProviderError } from './notify/providers';
import { isCloudinaryUrl } from './cloudinaryUrl';

export const ALLOWED_UPLOAD_FOLDER = 'hidewood-catalog';
export const ALLOWED_RESOURCE_TYPE = 'image' as const;
export const ALLOWED_IMAGE_FORMATS = ['jpeg', 'png', 'webp', 'gif'] as const;

/** 3 MB binary ceiling keeps base64 + JSON payload (~4.1 MB) safely under Vercel's ~4.5 MB request body limit. */
export const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
export const MAX_DATA_URI_CHARS = 4_200_000;
export const MAX_RAW_BODY_BYTES = 4_350_000;
export const MAX_IMAGE_DIMENSION = 6000;
export const MAX_IMAGE_PIXELS = 36_000_000;
export const UPLOAD_TIMEOUT_MS = 25_000;

const CLOUD_NAME_RE = /^[A-Za-z0-9_-]{1,120}$/;
const NO_WS_CTRL_RE = /^[^\s\u0000-\u001f\u007f]+$/;
const DATA_URI_RE = /^data:image\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i;
const SCRIPT_OR_SVG_SNIPPET_RE = /<\s*(?:svg|script|html|iframe|object|embed|!doctype\s+html)\b/i;

export type AllowedImageFormat = (typeof ALLOWED_IMAGE_FORMATS)[number];

export interface CloudinaryCreds {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export type CloudinaryConfigStatus =
  | { ok: true; configured: true; creds: CloudinaryCreds }
  | { ok: true; configured: false }
  | { ok: false; error: string };

export type ValidatedUploadImage =
  | {
      ok: true;
      format: AllowedImageFormat;
      bytes: number;
      width: number;
      height: number;
    }
  | { ok: false; status: 400 | 413; error: string };

export function inspectCloudinaryConfig(
  isProd = process.env.NODE_ENV === 'production',
  env: Record<string, string | undefined> = process.env
): CloudinaryConfigStatus {
  const rawCloud = env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const rawKey = env.CLOUDINARY_API_KEY;
  const rawSec = env.CLOUDINARY_API_SECRET;

  const cloudName = (rawCloud || '').trim();
  const apiKey = (rawKey || '').trim();
  const apiSecret = (rawSec || '').trim();

  const anyNonEmpty = Boolean(cloudName || apiKey || apiSecret);
  const allNonEmpty = Boolean(cloudName && apiKey && apiSecret);

  const hasWhitespaceMismatch =
    (rawCloud !== undefined && rawCloud !== cloudName) ||
    (rawKey !== undefined && rawKey !== apiKey) ||
    (rawSec !== undefined && rawSec !== apiSecret);

  if (!allNonEmpty) {
    if (hasWhitespaceMismatch) {
      return { ok: false, error: 'Image upload service configuration is invalid.' };
    }
    if (isProd || anyNonEmpty) {
      return { ok: false, error: 'Image upload service is not configured.' };
    }
    return { ok: true, configured: false };
  }

  // Reject whitespace padding or malformed/control characters in credentials or cloud name
  if (
    rawCloud !== cloudName ||
    rawKey !== apiKey ||
    rawSec !== apiSecret ||
    !CLOUD_NAME_RE.test(cloudName) ||
    !NO_WS_CTRL_RE.test(apiKey) ||
    !NO_WS_CTRL_RE.test(apiSecret)
  ) {
    return { ok: false, error: 'Image upload service configuration is invalid.' };
  }

  return {
    ok: true,
    configured: true,
    creds: { cloudName, apiKey, apiSecret },
  };
}

export function sanitizeCloudinaryError(err: unknown, creds?: CloudinaryCreds): string {
  let msg = err instanceof Error ? err.message : String(err || 'Unknown upload error');
  if (creds) {
    for (const secret of [creds.apiSecret, creds.apiKey]) {
      if (secret && secret.length >= 2) {
        msg = msg.split(secret).join('[redacted]');
      }
    }
  }
  msg = msg
    .replace(/\b(?:signature|api[_-]?key|api[_-]?secret|cloud_name)\s*[:=]\s*[^\s,&;]+/gi, '[redacted-param]')
    .replace(/https?:\/\/[^:\s/@]+:[^@\s/]+@/gi, 'https://[redacted]@');
  return sanitizeProviderError(msg);
}

function normalizeDeclaredSubtype(sub: string): AllowedImageFormat | null {
  const s = sub.toLowerCase();
  if (s === 'jpg' || s === 'jpeg') return 'jpeg';
  if (s === 'png') return 'png';
  if (s === 'webp') return 'webp';
  if (s === 'gif') return 'gif';
  return null;
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return null;
  }
  if (buf.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

function parseGifDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 10) return null;
  const hdr = buf.subarray(0, 6).toString('ascii');
  if (hdr !== 'GIF87a' && hdr !== 'GIF89a') return null;
  return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 26) return null;
  if (buf.subarray(0, 4).toString('ascii') !== 'RIFF' || buf.subarray(8, 12).toString('ascii') !== 'WEBP') {
    return null;
  }
  const chunk = buf.subarray(12, 16).toString('ascii');
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { width, height };
  }
  if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { width, height };
  }
  if (chunk === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { width, height };
  }
  return null;
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 12 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
    return null;
  }
  let offset = 2;
  while (offset + 3 < buf.length) {
    if (buf[offset] !== 0xff) return null;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) return null;
    const marker = buf[offset++];
    // Standalone markers (TEM, RST0..RST7, SOI, EOI)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      if (marker === 0xd9) break;
      continue;
    }
    if (marker === 0xda) break; // SOS: compressed scan data follows header segments
    if (offset + 1 >= buf.length) return null;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) return null;
    // Start of Frame markers (exclude DHT 0xC4, JPG 0xC8, DAC 0xCC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (segLen < 7 || offset + 6 >= buf.length) return null;
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      return { width, height };
    }
    offset += segLen;
  }
  return null;
}

/** Validates base64 image data URI format, byte ceiling, magic bytes, polyglot guards, and parsed pixel dimensions. */
export function validateBase64ImagePayload(image: unknown): ValidatedUploadImage {
  if (typeof image !== 'string' || !image) {
    return { ok: false, status: 400, error: 'No valid image provided.' };
  }
  if (image.length > MAX_DATA_URI_CHARS) {
    return {
      ok: false,
      status: 413,
      error: 'Image exceeds the 3 MB server upload limit. Please compress or resize the photo before uploading.',
    };
  }

  const m = DATA_URI_RE.exec(image);
  if (!m) {
    return {
      ok: false,
      status: 400,
      error: 'Unsupported image format. Upload a base64-encoded JPEG, PNG, WebP, or GIF image (SVG is not permitted).',
    };
  }

  const format = normalizeDeclaredSubtype(m[1]);
  if (!format) {
    return {
      ok: false,
      status: 400,
      error: 'Unsupported image format. Allowed formats: JPEG, PNG, WebP, GIF (SVG is blocked for security).',
    };
  }

  const b64 = m[2];
  if (b64.length < 16 || b64.length % 4 !== 0) {
    return { ok: false, status: 400, error: 'Malformed base64 image payload.' };
  }

  const decoded = Buffer.from(b64, 'base64');
  if (decoded.length === 0) {
    return { ok: false, status: 400, error: 'Uploaded image is empty.' };
  }
  if (decoded.length > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'Image exceeds the 3 MB server upload limit. Please compress or resize the photo before uploading.',
    };
  }

  // Reject SVG / HTML / script polyglot markers anywhere in the first 4 KB or last 1 KB
  const head = decoded.subarray(0, 4096).toString('utf8');
  const tail = decoded.subarray(Math.max(0, decoded.length - 1024)).toString('utf8');
  if (SCRIPT_OR_SVG_SNIPPET_RE.test(head) || SCRIPT_OR_SVG_SNIPPET_RE.test(tail)) {
    return { ok: false, status: 400, error: 'Uploaded file contains disallowed script or markup content.' };
  }

  let dims: { width: number; height: number } | null = null;
  if (format === 'png') dims = parsePngDimensions(decoded);
  else if (format === 'jpeg') dims = parseJpegDimensions(decoded);
  else if (format === 'webp') dims = parseWebpDimensions(decoded);
  else if (format === 'gif') dims = parseGifDimensions(decoded);

  if (!dims) {
    return { ok: false, status: 400, error: 'Uploaded file contents do not match declared image format.' };
  }

  if (
    !Number.isFinite(dims.width) ||
    !Number.isFinite(dims.height) ||
    dims.width <= 0 ||
    dims.height <= 0 ||
    dims.width > MAX_IMAGE_DIMENSION ||
    dims.height > MAX_IMAGE_DIMENSION ||
    dims.width * dims.height > MAX_IMAGE_PIXELS
  ) {
    return {
      ok: false,
      status: 400,
      error: `Image dimensions (${dims.width}x${dims.height}) exceed safe limits (max ${MAX_IMAGE_DIMENSION}px per side / 36 MP).`,
    };
  }

  return {
    ok: true,
    format,
    bytes: decoded.length,
    width: dims.width,
    height: dims.height,
  };
}

export function validateCloudinaryUploadResult(
  res: unknown
): { ok: true; secureUrl: string; publicId: string | null; format: string | null; bytes: number | null } | { ok: false; error: string } {
  if (!res || typeof res !== 'object') {
    return { ok: false, error: 'Upload provider returned an empty response.' };
  }
  const obj = res as Record<string, unknown>;
  const secureUrl = typeof obj.secure_url === 'string' ? obj.secure_url.trim() : '';
  if (!isCloudinaryUrl(secureUrl)) {
    return { ok: false, error: 'Upload provider returned an invalid asset URL.' };
  }
  const publicId = typeof obj.public_id === 'string' && obj.public_id.trim() ? obj.public_id.trim() : null;
  const format = typeof obj.format === 'string' && obj.format.trim() ? obj.format.trim() : null;
  const bytes = typeof obj.bytes === 'number' && Number.isFinite(obj.bytes) && obj.bytes >= 0 ? obj.bytes : null;
  return { ok: true, secureUrl, publicId, format, bytes };
}

export async function uploadImageToCloudinary(
  dataUri: string,
  creds?: CloudinaryCreds,
  timeoutMs = UPLOAD_TIMEOUT_MS
) {
  if (creds) {
    cloudinary.config({
      cloud_name: creds.cloudName,
      api_key: creds.apiKey,
      api_secret: creds.apiSecret,
      secure: true,
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const uploadPromise = cloudinary.uploader.upload(dataUri, {
      folder: ALLOWED_UPLOAD_FOLDER,
      resource_type: ALLOWED_RESOURCE_TYPE,
      allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
      timeout: timeoutMs,
    });
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error('Cloudinary upload timed out');
        err.name = 'UploadTimeoutError';
        reject(err);
      }, timeoutMs);
    });
    return await Promise.race([uploadPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
