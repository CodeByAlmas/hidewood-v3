import crypto from 'crypto';
import { NextRequest } from 'next/server';
import { prisma } from './prisma';
import { readCookie, sha256 } from './security';

/**
 * In production/staging (HTTPS), enforce the `__Host-` prefix so sibling subdomains cannot inject/override the cookie
 * (`Secure`, `Path=/`, no `Domain`). In local HTTP dev/test, use `hw_admin`. Never falls back to `hw_admin` in prod.
 */
export function adminCookieName(isProd = process.env.NODE_ENV === 'production'): string {
  return isProd ? '__Host-hw_admin' : 'hw_admin';
}

export const ADMIN_COOKIE = adminCookieName();
const SESSION_HOURS = 8;
const REVOCATION_PREFIX = 'admin-revoked:';

export function adminCookieOptions(maxAge: number, isProd = process.env.NODE_ENV === 'production') {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: 'strict' as const,
    path: '/',
    maxAge,
  };
}

export function clearedAdminCookieOptions(isProd = process.env.NODE_ENV === 'production') {
  return adminCookieOptions(0, isProd);
}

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

function parseVerifiedExp(token: string | null | undefined): number | null {
  const secret = sessionSecret();
  if (!secret || !token) return null;

  const lastDot = token.lastIndexOf('.');
  if (lastDot < 0) return null;

  const payload = token.slice(0, lastDot);
  const sig = token.slice(lastDot + 1);

  if (!sig || !safeEqual(sig, sign(payload, secret))) return null;

  const exp = Number(payload.split('.')[0]);
  return Number.isFinite(exp) && exp > Date.now() ? exp : null;
}

export function verifyAdminCookieValue(token: string | null | undefined): boolean {
  return parseVerifiedExp(token) !== null;
}

export function verifyAdminToken(req: NextRequest | Request): boolean {
  const token = readCookie(req.headers.get('cookie'), adminCookieName());
  return verifyAdminCookieValue(token);
}

function revocationKey(token: string): string {
  return `${REVOCATION_PREFIX}${sha256(token)}`;
}

/** Records a token's SHA-256 revocation marker until its natural expiry so logout/revocation invalidates replayed cookies across instances. */
export async function revokeAdminToken(token: string | null | undefined): Promise<boolean> {
  const exp = parseVerifiedExp(token);
  if (!exp || !token) return false;
  const key = revocationKey(token);
  const resetAt = new Date(Math.max(exp, Date.now() + 1000));
  await prisma.rateLimit.upsert({
    where: { key },
    create: { key, count: 1, resetAt },
    update: { resetAt },
  });
  return true;
}

export async function isAdminTokenRevoked(token: string): Promise<boolean> {
  try {
    const row = await prisma.rateLimit.findUnique({
      where: { key: revocationKey(token) },
      select: { resetAt: true },
    });
    return Boolean(row && row.resetAt.getTime() > Date.now());
  } catch (e) {
    console.error('admin revocation check failed', (e as Error)?.message);
    return true;
  }
}

export async function verifyAdminCookieSession(token: string | null | undefined): Promise<boolean> {
  if (!verifyAdminCookieValue(token) || !token) return false;
  return !(await isAdminTokenRevoked(token));
}

export async function verifyAdminSession(req: NextRequest | Request): Promise<boolean> {
  const token = readCookie(req.headers.get('cookie'), adminCookieName());
  return verifyAdminCookieSession(token);
}

