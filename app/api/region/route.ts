import { NextResponse } from 'next/server';
import { getRegion } from '@/lib/region';
import { GLOBAL_CURRENCIES, DEFAULT_GLOBAL_CURRENCY } from '@/lib/currency';
import { getFxRates } from '@/lib/fx';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';

/** Tells the browser which store it is on. DISPLAY ONLY - the server never trusts what the browser does with this. */
export async function GET(req: Request) {
  const region = getRegion(req.headers);
  // The same live rates (+ markup) the checkout charges with, so a price on the product page matches the cart.
  // If the rate table cannot be read the static fallback is used (the checkout would do the same).
  const rates = region === 'IN' ? { INR: 1 } : await getFxRates().catch(() => ({ USD: 1 } as Record<string, number>));
  return NextResponse.json({
    region,
    defaultCurrency: region === 'IN' ? 'INR' : DEFAULT_GLOBAL_CURRENCY,
    currencies: region === 'IN' ? ['INR'] : GLOBAL_CURRENCIES,
    rates,
    countries: region === 'IN' ? ['IN'] : config.shipCountries,
    codAvailable: region === 'IN' && config.codEnabled,
    codMaxInr: config.codMaxInr,
    // display only: the server recalculates shipping on every quote
    shipping:
      region === 'IN'
        ? { freeAbove: config.freeShippingInInr, fee: config.shippingFeeInInr, currency: 'INR' }
        : { freeAbove: config.freeShippingGlobalUsd, fee: config.shippingFeeGlobalUsd, currency: 'USD' },
    returnWindowDays: config.returnWindowDays,
    contact: {
      legalName: config.seller.name,
      email: config.seller.email,
      phone: config.seller.phone,
      whatsapp: (process.env.SUPPORT_WHATSAPP || '').trim() || config.seller.phone,
    },
  });
}
