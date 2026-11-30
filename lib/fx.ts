import { prisma } from './prisma';
import { config } from './config';
import { FX_RATES, GLOBAL_CURRENCIES } from './currency';

/**
 * Live exchange rates for the .com store (USD base).
 *  - Source: European Central Bank reference rates through the free Frankfurter API.
 *  - ECB does not publish AED/SAR/QAR... (pegged currencies) so those use the fixed peg.
 *  - Stored in the database, so every serverless instance quotes the same rate.
 *  - If the API is down we keep using the last stored rate (never fail a checkout because of FX).
 *  - A small markup (FX_MARKUP_PCT, default 1%) is added for non-USD currencies to cover conversion spread.
 */
const PEGGED: Record<string, number> = { AED: 3.6725 };
const HOSTS = ['https://api.frankfurter.dev/v1/latest', 'https://api.frankfurter.app/latest'];

let mem: { at: number; rates: Record<string, number> } | null = null;

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export async function refreshFxRates(): Promise<{ updated: string[]; source: string } | null> {
  const symbols = GLOBAL_CURRENCIES.filter((c) => c !== 'USD' && !(c in PEGGED));
  for (const host of HOSTS) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 4000);
      const res = await fetch(`${host}?base=USD&symbols=${symbols.join(',')}`, { signal: ctl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (!res.ok) continue;
      const data = (await res.json()) as { rates?: Record<string, number> };
      const updated: string[] = [];
      for (const [cur, rate] of Object.entries(data.rates || {})) {
        if (!GLOBAL_CURRENCIES.includes(cur) || !Number.isFinite(rate) || rate <= 0) continue;
        // sanity: never accept a rate that moved more than 25% from the fallback (bad data / API glitch)
        const ref = FX_RATES[cur];
        if (ref && Math.abs(rate / ref - 1) > 0.25) continue;
        await prisma.fxRate.upsert({
          where: { currency: cur },
          create: { currency: cur, perUsd: rate, source: 'frankfurter' },
          update: { perUsd: rate, source: 'frankfurter', fetchedAt: new Date() },
        });
        updated.push(cur);
      }
      for (const [cur, rate] of Object.entries(PEGGED)) {
        await prisma.fxRate.upsert({
          where: { currency: cur },
          create: { currency: cur, perUsd: rate, source: 'peg' },
          update: { perUsd: rate, source: 'peg', fetchedAt: new Date() },
        });
        updated.push(cur);
      }
      mem = null;
      return updated.length ? { updated, source: host } : null;
    } catch {
      /* try next host */
    }
  }
  return null;
}

/** Rates (with markup) for every supported currency. Never throws. */
export async function getFxRates(): Promise<Record<string, number>> {
  if (mem && Date.now() - mem.at < 5 * 60_000) return mem.rates;

  const raw: Record<string, number> = { ...FX_RATES };
  try {
    let rows = await prisma.fxRate.findMany();
    const maxAge = config.fxMaxAgeHours * 3600_000;
    const stale =
      GLOBAL_CURRENCIES.some((c) => c !== 'USD' && !rows.find((r) => r.currency === c)) ||
      rows.some((r) => Date.now() - r.fetchedAt.getTime() > maxAge);
    if (stale && (await refreshFxRates())) rows = await prisma.fxRate.findMany();
    for (const r of rows) if (r.perUsd > 0) raw[r.currency] = r.perUsd;
  } catch (e) {
    console.error('FX: using fallback rates', (e as Error)?.message);
  }

  const rates: Record<string, number> = { USD: 1 };
  for (const c of GLOBAL_CURRENCIES) {
    if (c === 'USD') continue;
    const markup = c in PEGGED ? 0 : config.fxMarkupPct / 100;
    rates[c] = round6((raw[c] ?? FX_RATES[c]) * (1 + markup));
  }
  mem = { at: Date.now(), rates };
  return rates;
}

export async function fxStatus() {
  const rows = await prisma.fxRate.findMany({ orderBy: { currency: 'asc' } });
  return rows.map((r) => ({ currency: r.currency, perUsd: r.perUsd, source: r.source, ageHours: Math.round((Date.now() - r.fetchedAt.getTime()) / 36e5) }));
}

export const resetFxCache = () => {
  mem = null;
};
