import { NextRequest, NextResponse } from 'next/server';
import { adminCookieName, clearedAdminCookieOptions, revokeAdminToken, verifyAdminCookieSession } from '@/lib/adminAuth';
import { audit } from '@/lib/audit';
import { clientIp } from '@/lib/rateLimit';
import { readCookie } from '@/lib/security';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export async function POST(req: NextRequest) {
  const cookieName = adminCookieName();
  const token = readCookie(req.headers.get('cookie'), cookieName);
  if (await verifyAdminCookieSession(token)) {
    await revokeAdminToken(token).catch((e) => console.error('admin revoke failed', (e as Error)?.message));
    await audit('admin', 'admin.logout', 'AdminSession', undefined, undefined, clientIp(req.headers));
  }
  const res = NextResponse.json({ ok: true }, { headers: NO_STORE });
  res.cookies.set(cookieName, '', clearedAdminCookieOptions());
  return res;
}
