import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { emailSchema } from '@/lib/validate';
import { issueOtp, OTP_RESEND_COOLDOWN_SEC } from '@/lib/auth/otp';
import { rateLimit, clientIp } from '@/lib/rateLimit';
import { requestHost, verifyTurnstile } from '@/lib/turnstile';
import { sanitizeProviderError, sendEmail } from '@/lib/notify/providers';
import { otpEmail } from '@/lib/notify/templates';

export const dynamic = 'force-dynamic';

const schema = z.object({ email: emailSchema, turnstileToken: z.string().max(2048).optional() });

/**
 * Step 1 of login / sign-up: e-mail the customer a 6-digit code.
 * The answer is identical whether or not the e-mail already has an account (no account enumeration).
 */
export async function POST(req: Request) {
  const ip = clientIp(req.headers);
  if (!(await rateLimit(`otp-req:ip:${ip}`, 15, 3600_000))) {
    return NextResponse.json({ error: 'Too many requests from your network. Please try again later.' }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Enter a valid e-mail address.' }, { status: 400 });
  const { email, turnstileToken } = parsed.data;

  if (!(await verifyTurnstile(turnstileToken, { ip, expectedHost: requestHost(req.headers), expectedAction: 'login_otp' }))) {
    return NextResponse.json({ error: 'Please complete the security check and try again.', captcha: true }, { status: 400 });
  }
  if (!(await rateLimit(`otp-req:email:${email}`, 6, 3600_000))) {
    return NextResponse.json({ error: 'Too many codes were requested for this e-mail. Please try again in an hour.' }, { status: 429 });
  }

  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true, isBlocked: true, deletedAt: true } });
    if (user && (user.isBlocked || user.deletedAt)) {
      return NextResponse.json({ ok: true, retryAfterSec: OTP_RESEND_COOLDOWN_SEC }); // same answer, no code sent
    }
    const issued = await issueOtp({ purpose: 'LOGIN', channel: 'EMAIL', target: email, userId: user?.id });
    if (!issued.ok) {
      return NextResponse.json({ error: `Please wait ${issued.retryAfterSec} seconds before asking for another code.`, retryAfterSec: issued.retryAfterSec }, { status: 429 });
    }
    try {
      await sendEmail({ to: email, ...otpEmail(issued.code) });
    } catch (e: any) {
      console.error('OTP e-mail failed', sanitizeProviderError(String(e?.message || e)));
      await prisma.otpChallenge.update({ where: { id: issued.id }, data: { consumedAt: new Date() } }).catch(() => {});
      return NextResponse.json({ error: 'We could not send the e-mail right now. Please try again in a minute.' }, { status: 503 });
    }
    return NextResponse.json({ ok: true, retryAfterSec: OTP_RESEND_COOLDOWN_SEC });
  } catch (e) {
    console.error('otp request error', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
