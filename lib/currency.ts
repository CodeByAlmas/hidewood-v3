import type { Region } from './config';

/**
 * Currencies a global customer may pick. Rates are USD -> currency and are held ONLY on the server.
 * These defaults are fallbacks: live rates come from lib/fx.ts (ECB data via Frankfurter, cached in the database).
 * Override the fallbacks with FX_RATES_JSON='{"EUR":0.92,...}' if you want.
 */
const DEFAULT_RATES: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  AED: 3.6725, // pegged to USD
  AUD: 1.52,
  CAD: 1.37,
  SGD: 1.34,
};

function loadRates(): Record<string, number> {
  const rates = { ...DEFAULT_RATES };
  try {
    if (process.env.FX_RATES_JSON) {
      const parsed = JSON.parse(process.env.FX_RATES_JSON);
      for (const [k, v] of Object.entries(parsed)) {
        const code = k.toUpperCase();
        if (typeof v === 'number' && Number.isFinite(v) && v > 0 && /^[A-Z]{3}$/.test(code)) {
          rates[code] = v;
        }
      }
    }
  } catch {
    /* keep defaults */
  }
  rates.USD = 1;
  return rates;
}

export const FX_RATES = loadRates();
export const GLOBAL_CURRENCIES = Object.keys(FX_RATES);
export const DEFAULT_GLOBAL_CURRENCY = 'USD';

/** Returns the currency that will be charged. INR on the .in store is fixed, no matter what the client asks. */
export function resolveCurrency(region: Region, requested: unknown): string {
  if (region === 'IN') return 'INR';
  const code = typeof requested === 'string' ? requested.toUpperCase() : '';
  return GLOBAL_CURRENCIES.includes(code) ? code : DEFAULT_GLOBAL_CURRENCY;
}

/** USD (major units) -> minor units (cents) in the chosen currency. All supported currencies have 2 decimals. */
export function usdToMinor(usd: number, currency: string, rates: Record<string, number> = FX_RATES): number {
  const rate = currency === 'USD' ? 1 : rates[currency] ?? FX_RATES[currency];
  if (!rate || !Number.isFinite(rate)) throw new Error(`No exchange rate for ${currency}`);
  return Math.round(usd * rate * 100);
}
