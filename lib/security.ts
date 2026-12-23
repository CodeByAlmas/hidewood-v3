import crypto from 'crypto';

let warned = false;

/** Server secret used to sign / hash OTPs and tokens. Required (32+ chars) in production. */
export function appSecret(): string {
  const raw = process.env.APP_SECRET || '';
  if (raw.length >= 32) return raw;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('APP_SECRET is not configured (needs 32+ random characters)');
  }
  const fallback = process.env.ADMIN_SESSION_SECRET || '';
  if (fallback.length >= 32) return fallback;
  if (!warned) {
    warned = true;
    console.warn('[security] APP_SECRET missing - using an insecure development secret');
  }
  return 'dev-only-insecure-secret-never-use-in-production-0123456789';
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** Keyed hash, domain-separated by `purpose` so a value hashed for one use can never be replayed for another. */
export const hmac = (data: string, purpose: string) =>
  crypto.createHmac('sha256', appSecret()).update(`${purpose}:${data}`).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

/** Uniformly random numeric code (no modulo bias). */
export const randomDigits = (n = 6) => Array.from({ length: n }, () => crypto.randomInt(0, 10)).join('');

export const maskEmail = (e: string) => {
  const [u, d] = e.split('@');
  if (!d) return '***';
  return `${u.slice(0, 2)}${'*'.repeat(Math.max(1, u.length - 2))}@${d}`;
};
export const maskPhone = (p: string) => (p.length > 4 ? `${'*'.repeat(p.length - 4)}${p.slice(-4)}` : '****');

/** Reads one cookie from a raw Cookie header. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}
