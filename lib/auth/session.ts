import { prisma } from '../prisma';
import { sha256, randomToken, readCookie } from '../security';

/**
 * Customer login sessions.
 *  - The cookie holds a random 256-bit token. Only its SHA-256 is stored in the database.
 *  - HttpOnly + Secure + SameSite=Lax; `__Host-` prefix in production (cannot be set by a sibling sub-domain).
 *  - 30 days, sliding. Blocked / erased users are logged out immediately.
 */
export const SESSION_COOKIE = process.env.NODE_ENV === 'production' ? '__Host-hw_session' : 'hw_session';
const SESSION_DAYS = 30;
const TOUCH_AFTER_MS = 6 * 3600_000;

export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  codBlocked: boolean;
  codFailures: number;
  marketingOptIn: boolean;
  createdAt: Date;
}

export class AuthError extends Error {
  status = 401;
  constructor(message = 'Please log in to continue.') {
    super(message);
  }
}

const MAX_ACTIVE_SESSIONS = 10;

export async function createSession(userId: string, meta: { ip?: string; userAgent?: string | null } = {}) {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await prisma.session.create({
    data: {
      userId,
      sessionToken: sha256(token),
      expires,
      ip: meta.ip && meta.ip !== 'unknown' ? meta.ip : null,
      userAgent: meta.userAgent ? meta.userAgent.slice(0, 200) : null,
    },
  });
  const extra = await prisma.session.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    skip: MAX_ACTIVE_SESSIONS,
    select: { id: true },
  });
  if (extra.length > 0) {
    await prisma.session.deleteMany({ where: { id: { in: extra.map((s) => s.id) } } });
  }
  return { token, expires };
}

export function sessionCookie(token: string, expires: Date) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    expires,
  };
}

export const clearedSessionCookie = () => ({
  name: SESSION_COOKIE,
  value: '',
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 0,
});

export async function userFromToken(token?: string | null): Promise<SessionUser | null> {
  if (!token || token.length < 20 || token.length > 120) return null;
  const s = await prisma.session.findUnique({ where: { sessionToken: sha256(token) }, include: { user: true } });
  if (!s || s.expires.getTime() < Date.now()) return null;
  const u = s.user;
  if (u.isBlocked || u.deletedAt) return null;
  if (Date.now() - s.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
    prisma.session
      .update({ where: { id: s.id }, data: { lastSeenAt: new Date(), expires: new Date(Date.now() + SESSION_DAYS * 86400_000) } })
      .catch(() => {});
  }
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    phone: u.phone,
    codBlocked: u.codBlocked,
    codFailures: u.codFailures,
    marketingOptIn: u.marketingOptIn,
    createdAt: u.createdAt,
  };
}

/** For Route Handlers: reads the session cookie from the incoming request. */
export const getUserFromRequest = (req: Request) =>
  userFromToken(readCookie(req.headers.get('cookie'), SESSION_COOKIE));

export async function requireUserFromRequest(req: Request): Promise<SessionUser> {
  const u = await getUserFromRequest(req);
  if (!u) throw new AuthError();
  return u;
}

/** For Server Components / pages. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  const { cookies } = await import('next/headers');
  const jar = await cookies();
  return userFromToken(jar.get(SESSION_COOKIE)?.value);
}

export async function destroySessionByToken(token?: string | null) {
  if (!token) return;
  await prisma.session.deleteMany({ where: { sessionToken: sha256(token) } });
}

export async function destroyAllSessions(userId: string) {
  await prisma.session.deleteMany({ where: { userId } });
}

export async function cleanupSessions() {
  await prisma.session.deleteMany({ where: { expires: { lt: new Date() } } });
}
