import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { emailSchema, otpCodeSchema } from '@/lib/validate';
import { verifyOtp } from '@/lib/auth/otp';
import { createSession, sessionCookie } from '@/lib/auth/session';
import { rateLimit, clientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const schema = z.object({ email: emailSchema, code: otpCodeSchema });

/** Step 2: the customer types the code. On success a session cookie is set (new customers get an account automatically). */
export async function POST(req: Request) {
  const ip = clientIp(req.headers);
  if (!(await rateLimit(`otp-verify:ip:${ip}`, 40, 3600_000))) {
    return NextResponse.json({ error: 'Too many attempts. Please try again later.' }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Enter your e-mail and the 6 digit code.' }, { status: 400 });
  const { email, code } = parsed.data;
  if (!(await rateLimit(`otp-verify:email:${email}`, 20, 3600_000))) {
    return NextResponse.json({ error: 'Too many attempts. Please request a new code in a while.' }, { status: 429 });
  }

  try {
    const r = await verifyOtp({ purpose: 'LOGIN', target: email, code });
    if (!r.ok) {
      const msg =
        r.reason === 'INVALID'
          ? `That code is not correct.${r.attemptsLeft !== undefined ? ` ${r.attemptsLeft} attempt${r.attemptsLeft === 1 ? '' : 's'} left.` : ''}`
          : r.reason === 'EXPIRED'
            ? 'This code has expired. Please request a new one.'
            : r.reason === 'TOO_MANY'
              ? 'Too many wrong attempts. Please request a new code.'
              : 'Please request a code first.';
      return NextResponse.json({ error: msg, reason: r.reason }, { status: 400 });
    }

    const existing = await prisma.user.findUnique({ where: { email }, select: { isBlocked: true, deletedAt: true } });
    if (existing && (existing.isBlocked || existing.deletedAt)) {
      return NextResponse.json({ error: 'This account cannot be used. Please contact support.' }, { status: 403 });
    }
    const now = new Date();
    const user = await prisma.user.upsert({
      where: { email },
      create: { email, emailVerifiedAt: now, lastLoginAt: now },
      update: { lastLoginAt: now, emailVerifiedAt: now },
    });
    // The e-mail is now proven to be theirs: attach earlier orders placed with this address
    await prisma.order.updateMany({ where: { customerEmail: email, userId: null }, data: { userId: user.id } });

    const s = await createSession(user.id, { ip, userAgent: req.headers.get('user-agent') });
    const res = NextResponse.json({ ok: true, user: { id: user.id, email: user.email, name: user.name, phone: user.phone } });
    res.cookies.set(sessionCookie(s.token, s.expires));
    return res;
  } catch (e) {
    console.error('otp verify error', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
