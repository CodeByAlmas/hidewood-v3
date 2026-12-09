import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_COOKIE, adminConfigured, checkAdminPassword, createAdminSession } from '@/lib/adminAuth';
import { audit } from '@/lib/audit';
import { clientIp, rateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export async function POST(req: NextRequest) {
  if (!adminConfigured()) {
    return NextResponse.json({ error: 'Admin is not configured on the server.' }, { status: 503, headers: NO_STORE });
  }
  const ip = clientIp(req.headers);
  const ipOk = await rateLimit(`admin-login:${ip}`, 5, 15 * 60_000);
  const globalOk = await rateLimit('admin-login:global', 100, 15 * 60_000);
  if (!ipOk || !globalOk) {
    await audit('admin', 'admin.login.locked', 'AdminSession', undefined, { scope: ipOk ? 'global' : 'ip' }, ip);
    return NextResponse.json({ error: 'Too many attempts. Try again in 15 minutes.' }, { status: 429, headers: NO_STORE });
  }
  const { passkey } = (await req.json().catch(() => ({}))) as { passkey?: unknown };
  if (!checkAdminPassword(passkey)) {
    await audit('admin', 'admin.login.failed', 'AdminSession', undefined, { reason: 'invalid_passkey' }, ip);
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return NextResponse.json({ error: 'Invalid passkey' }, { status: 401, headers: NO_STORE });
  }
  const session = createAdminSession()!;
  await audit('admin', 'admin.login.success', 'AdminSession', undefined, undefined, ip);
  const res = NextResponse.json({ ok: true }, { headers: NO_STORE });
  res.cookies.set(ADMIN_COOKIE, session.value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: session.maxAge,
  });
  return res;
}
