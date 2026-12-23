import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { indianPhoneSchema } from '@/lib/validate';
import { issueOtp, OTP_RESEND_COOLDOWN_SEC } from '@/lib/auth/otp';
import { getUserFromRequest } from '@/lib/auth/session';
import { rateLimit, clientIp } from '@/lib/rateLimit';
import { requestHost, verifyTurnstile } from '@/lib/turnstile';
import { sanitizeProviderError, sendOtpSms } from '@/lib/notify/providers';
import { getRegion } from '@/lib/region';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';

const schema = z.object({ phone: indianPhoneSchema, turnstileToken: z.string().max(2048).optional() });

/**
 * Cash on Delivery safety: the customer must prove they own the mobile number the courier will call.
 * SMS costs money and can be abused ("SMS pumping"), so this is: login required + India store only + +91 numbers only +
 * per-customer / per-number / per-network limits + optional CAPTCHA.
 */
export async function POST(req: Request) {
  const user = await getUserFromRequest(req);
  if (!user) return NextResponse.json({ error: 'Please log in first.', loginRequired: true }, { status: 401 });
  if (getRegion(req.headers) !== 'IN' || !config.codEnabled) {
    return NextResponse.json({ error: 'Cash on Delivery is available only on the India store.' }, { status: 400 });
  }
  const ip = clientIp(req.headers);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Enter a valid mobile number.' }, { status: 400 });
  const { phone, turnstileToken } = parsed.data;

  if (!(await rateLimit(`cod-otp:ip:${ip}`, 15, 3600_000)) || !(await rateLimit(`cod-otp:user:${user.id}`, 6, 3600_000)) || !(await rateLimit(`cod-otp:phone:${phone}`, 5, 3600_000))) {
    return NextResponse.json({ error: 'Too many codes requested. Please try again in an hour.' }, { status: 429 });
  }
  if (!(await verifyTurnstile(turnstileToken, { ip, expectedHost: requestHost(req.headers), expectedAction: 'cod_otp' }))) {
    return NextResponse.json({ error: 'Please complete the security check and try again.', captcha: true }, { status: 400 });
  }
  if (user.codBlocked || user.codFailures >= config.codMaxFailures) {
    return NextResponse.json({ error: 'Cash on Delivery is not available for your account right now. Please pay online.' }, { status: 403 });
  }

  try {
    const already = await prisma.verifiedPhone.findUnique({ where: { userId_phone: { userId: user.id, phone } } });
    if (already) return NextResponse.json({ ok: true, alreadyVerified: true });

    const issued = await issueOtp({ purpose: 'COD_PHONE', channel: 'SMS', target: phone, userId: user.id });
    if (!issued.ok) {
      return NextResponse.json({ error: `Please wait ${issued.retryAfterSec} seconds before asking for another code.`, retryAfterSec: issued.retryAfterSec }, { status: 429 });
    }
    try {
      await sendOtpSms(phone, issued.code);
    } catch (e: any) {
      console.error('OTP SMS failed', sanitizeProviderError(String(e?.message || e), { otp: issued.code }));
      await prisma.otpChallenge.update({ where: { id: issued.id }, data: { consumedAt: new Date() } }).catch(() => {});
      return NextResponse.json({ error: 'We could not send the SMS right now. Please try again, or pay online.' }, { status: 503 });
    }
    return NextResponse.json({ ok: true, retryAfterSec: OTP_RESEND_COOLDOWN_SEC });
  } catch (e) {
    console.error('cod otp request error', e);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
