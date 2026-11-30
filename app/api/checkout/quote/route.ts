import { NextResponse } from 'next/server';
import { z } from 'zod';
import { config } from '@/lib/config';
import { getRegion } from '@/lib/region';
import { resolveCurrency, GLOBAL_CURRENCIES } from '@/lib/currency';
import { buildQuote, QuoteError } from '@/lib/pricing';
import { cartItemSchema, firstError } from '@/lib/validate';
import { rateLimit, clientIp } from '@/lib/rateLimit';
import { getUserFromRequest } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

const schema = z.object({
  items: z.array(cartItemSchema).min(1).max(config.maxLines),
  currency: z.string().max(3).optional(),
  paymentMethod: z.enum(['ONLINE', 'COD']).default('ONLINE'),
  country: z.string().max(2).optional(),
  couponCode: z.string().max(40).optional(),
});

/**
 * Price preview for the cart. Same engine as checkout (buildQuote), so what the customer sees is exactly what they are charged.
 * Never creates anything.
 */
export async function POST(req: Request) {
  if (!(await rateLimit(`quote:${clientIp(req.headers)}`, 120, 60_000))) {
    return NextResponse.json({ error: 'Too many requests.' }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstError(parsed.error) }, { status: 400 });

  const region = getRegion(req.headers);
  const currency = resolveCurrency(region, parsed.data.currency);
  const wanted = (parsed.data.country || '').toUpperCase();
  const country = region === 'IN' ? 'IN' : config.shipCountries.includes(wanted) && wanted !== 'IN' ? wanted : config.shipCountries.find((c) => c !== 'IN') || 'US';

  try {
    const user = await getUserFromRequest(req).catch(() => null);
    const quote = await buildQuote({
      items: parsed.data.items,
      region,
      currency,
      country,
      paymentMethod: parsed.data.paymentMethod,
      userId: user?.id ?? null,
      couponCode: parsed.data.couponCode,
      couponMode: 'lenient',
    });

    const codAvailable =
      region === 'IN' && config.codEnabled && quote.totalMinor - quote.codFeeMinor + Math.round(config.codFeeInr * 100) <= config.codMaxInr * 100;

    return NextResponse.json({
      ...quote,
      loggedIn: !!user,
      currencies: region === 'GLOBAL' ? GLOBAL_CURRENCIES : ['INR'],
      cod: {
        available: codAvailable,
        feeMinor: Math.round(config.codFeeInr * 100),
        maxMinor: config.codMaxInr * 100,
      },
    });
  } catch (e) {
    if (e instanceof QuoteError) return NextResponse.json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, { status: e.status });
    console.error('quote error', e);
    return NextResponse.json({ error: 'Could not price your bag right now. Please try again.' }, { status: 500 });
  }
}
