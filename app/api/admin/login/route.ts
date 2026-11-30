import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_COOKIE, adminConfigured, checkAdminPassword, createAdminSession } from '@/lib/adminAuth';
import { clientIp, rateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!adminConfigured()) {
    return NextResponse.json({ error: 'Admin is not configured on the server.' }, { status: 503 });
  }
  if (!(await rateLimit(`admin-login:${clientIp(req.headers)}`, 5, 15 * 60_000))) {
    return NextResponse.json({ error: 'Too many attempts. Try again in 15 minutes.' }, { status: 429 });
  }
  const { passkey } = (await req.json().catch(() => ({}))) as { passkey?: unknown };
  if (!checkAdminPassword(passkey)) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return NextResponse.json({ error: 'Invalid passkey' }, { status: 401 });
  }
  const session = createAdminSession()!;
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, session.value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: session.maxAge,
  });
  return res;
}
