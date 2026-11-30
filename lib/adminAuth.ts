import crypto from 'crypto';
import { NextRequest } from 'next/server';

export const ADMIN_COOKIE = 'hw_admin';
const SESSION_HOURS = 8;

function sessionSecret(): string | null {
  const s = process.env.ADMIN_SESSION_SECRET;
  return s && s.length >= 32 ? s : null;
}

function sign(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function adminConfigured(): boolean {
  const pw = process.env.ADMIN_PASSWORD;
  return Boolean(pw && pw.length >= 12 && sessionSecret());
}

export function checkAdminPassword(input: unknown): boolean {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw || pw.length < 12 || typeof input !== 'string') return false;
  return safeEqual(input, pw);
}

/** Signed, expiring session token. Stored in an HttpOnly cookie, so JavaScript on the page can never read it. */
export function createAdminSession(): { value: string; maxAge: number } | null {
  const secret = sessionSecret();
  if (!secret) return null;
  const exp = Date.now() + SESSION_HOURS * 3600 * 1000;
  const payload = `${exp}.${crypto.randomBytes(12).toString('base64url')}`;
  return { value: `${payload}.${sign(payload, secret)}`, maxAge: SESSION_HOURS * 3600 };
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}


export function verifyAdminToken(req: NextRequest | Request): boolean {
  const secret = sessionSecret();
  if (!secret) return false;

  const token = readCookie(req.headers.get('cookie'), ADMIN_COOKIE);
  if (!token) return false;

  const lastDot = token.lastIndexOf('.');
  if (lastDot < 0) return false;

  const payload = token.slice(0, lastDot);
  const sig = token.slice(lastDot + 1);

  if (!sig || !safeEqual(sig, sign(payload, secret))) return false;

  const exp = Number(payload.split('.')[0]);
  return Number.isFinite(exp) && exp > Date.now();
}

