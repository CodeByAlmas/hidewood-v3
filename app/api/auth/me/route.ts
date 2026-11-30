import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getUserFromRequest } from '@/lib/auth/session';
import { turnstileEnabled } from '@/lib/turnstile';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';

/** Who is logged in (null when nobody). Also tells the browser which phones are already verified for Cash on Delivery. */
export async function GET(req: Request) {
  try {
    const user = await getUserFromRequest(req);
    const captcha = turnstileEnabled() ? process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || null : null;
    if (!user) return NextResponse.json({ user: null, captchaSiteKey: captcha });
    const phones = await prisma.verifiedPhone.findMany({ where: { userId: user.id }, select: { phone: true } });
    return NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        marketingOptIn: user.marketingOptIn,
        codAllowed: !user.codBlocked && user.codFailures < config.codMaxFailures,
        verifiedPhones: phones.map((p) => p.phone),
      },
      captchaSiteKey: captcha,
    });
  } catch (e) {
    console.error('me error', e);
    return NextResponse.json({ user: null }, { status: 200 });
  }
}
