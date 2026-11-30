import { NextResponse } from 'next/server';
import { SESSION_COOKIE, clearedSessionCookie, destroyAllSessions, destroySessionByToken, userFromToken } from '@/lib/auth/session';
import { readCookie } from '@/lib/security';

export const dynamic = 'force-dynamic';

/** Logs out this device (or every device with { "all": true }). */
export async function POST(req: Request) {
  const token = readCookie(req.headers.get('cookie'), SESSION_COOKIE);
  const body = await req.json().catch(() => ({}));
  try {
    if (body?.all === true) {
      const u = await userFromToken(token);
      if (u) await destroyAllSessions(u.id);
    } else {
      await destroySessionByToken(token);
    }
  } catch (e) {
    console.error('logout error', e);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(clearedSessionCookie());
  return res;
}
