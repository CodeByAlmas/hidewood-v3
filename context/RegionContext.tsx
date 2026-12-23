'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usdToMinor } from '@/lib/currency';

interface RegionInfo {
  region: 'IN' | 'GLOBAL';
  defaultCurrency: string;
  currencies: string[];
  rates: Record<string, number>;
  countries: string[];
  codAvailable: boolean;
  codMaxInr: number;
  shipping?: { freeAbove: number; fee: number; currency: string };
  returnWindowDays?: number;
  contact?: { legalName?: string; email: string; phone: string; whatsapp: string };
}

interface Priced {
  price: number; // INR
  priceUsd?: number | null;
}

interface RegionCtx {
  info: RegionInfo | null;
  ready: boolean;
  currency: string;
  setCurrency: (c: string) => void;
  /** Formats a product price for the current store. Returns null if it cannot be sold here. */
  formatProduct: (p: Priced, qty?: number) => string | null;
  formatMoney: (amount: number, currency?: string) => string;
  /** Which store this is. null until /api/region has answered (so copy never flashes the wrong country or currency). */
  region: 'IN' | 'GLOBAL' | null;
  /** Display-only free-delivery promise for banners and footers, e.g. "Free delivery over ₹5,000 across India" or "Free shipping over $250 worldwide". */
  freeShipText: string;
}

const Ctx = createContext<RegionCtx | null>(null);
const STORAGE_KEY = 'hw_currency';

export function RegionProvider({ children }: { children: React.ReactNode }) {
  const [info, setInfo] = useState<RegionInfo | null>(null);
  const [currency, setCurrencyState] = useState('INR');

  useEffect(() => {
    let alive = true;
    fetch('/api/region', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: RegionInfo) => {
        if (!alive) return;
        setInfo(d);
        let chosen = d.defaultCurrency;
        try {
          const saved = localStorage.getItem(STORAGE_KEY);
          if (saved && d.currencies.includes(saved)) chosen = saved;
        } catch {}
        setCurrencyState(d.region === 'IN' ? 'INR' : chosen);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const setCurrency = useCallback(
    (c: string) => {
      if (!info || !info.currencies.includes(c)) return;
      setCurrencyState(c);
      try {
        localStorage.setItem(STORAGE_KEY, c);
      } catch {}
    },
    [info]
  );

  const formatMoney = useCallback(
    (amount: number, cur?: string) => {
      const code = cur || currency;
      try {
        return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', {
          style: 'currency',
          currency: code,
          maximumFractionDigits: code === 'INR' ? 0 : 2,
        }).format(amount);
      } catch {
        return `${code} ${amount}`;
      }
    },
    [currency]
  );

  const formatProduct = useCallback(
    (p: Priced, qty = 1) => {
      if (!info || info.region === 'IN') return formatMoney(p.price * qty, 'INR');
      if (!p.priceUsd) return null;
      const unitMinor = usdToMinor(p.priceUsd, currency, info.rates);
      return formatMoney((unitMinor * qty) / 100, currency);
    },
    [info, currency, formatMoney]
  );

  const freeShipText = useMemo(() => {
    const sh = info?.shipping;
    if (!info || !sh) return 'Free delivery on qualifying orders';
    const whole = (amount: number, code: string) => {
      try {
        return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', {
          style: 'currency',
          currency: code,
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        }).format(amount);
      } catch {
        return `${code} ${Math.round(amount)}`;
      }
    };
    if (info.region === 'IN') return `Free delivery over ${whole(sh.freeAbove, 'INR')} across India`;
    const rate = info.rates[currency] ?? 1;
    return `Free shipping over ${whole(sh.freeAbove * rate, currency)} worldwide`;
  }, [info, currency]);

  const value = useMemo(
    () => ({ info, ready: info !== null, currency, setCurrency, formatProduct, formatMoney, region: info ? info.region : null, freeShipText }),
    [info, currency, setCurrency, formatProduct, formatMoney, freeShipText]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRegion(): RegionCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useRegion must be used inside <RegionProvider>');
  return c;
}
