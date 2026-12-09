import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { indianPhoneSchema, otpCodeSchema } from '@/lib/validate';
import { verifyOtp } from '@/lib/auth/otp';
import { getUserFromRequest } from '@/lib/auth/session';
import { rateLimit, clientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const schema = z.object({ phone: indianPhoneSchema, code: otpCodeSchema });

export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Please log in first.', loginRequired: true }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Enter the 6 digit code.' }, { status: 400 });
  const { phone, code } = parsed.data;

  if (!(await rateLimit(`cod-verify:user:${user.id}`, 20, 3600_000)) || !(await rateLimit(`cod-verify:ip:${clientIp(req.headers)}`, 40, 3600_000))) {
    return NextResponse.json({ error: 'Too many attempts. Please try again later.' }, { status: 429 });
  }

  try {
    const r = await verifyOtp({ purpose: 'COD_PHONE', target: phone, code, userId: user.id });
    // the code must have been issued to THIS customer (somebody else asking for a code for this number cannot reuse it)
    if (!r.ok || r.userId !== user.id) {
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
      return NextResponse.json({ error: 'That code is not valid for your account.' }, { status: 400 });
    }
    await prisma.verifiedPhone.upsert({
      where: { userId_phone: { userId: user.id, phone } },
      create: { userId: user.id, phone },
      update: { verifiedAt: new Date() },
    });
    await prisma.user.updateMany({ where: { id: user.id, phone: null }, data: { phone } });
    return NextResponse.json({ ok: true, phone });
  } catch (e) {
    console.error('cod otp verify error', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
