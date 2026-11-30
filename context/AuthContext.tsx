'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  marketingOptIn: boolean;
  /** false once Cash on Delivery has been switched off for this customer */
  codAllowed: boolean;
  /** mobile numbers (stored as +91XXXXXXXXXX) already proven by SMS code */
  verifiedPhones: string[];
}

interface AuthCtx {
  user: AuthUser | null;
  /** false until the first answer from /api/auth/me arrived (so pages do not flash "logged out") */
  ready: boolean;
  /** Cloudflare Turnstile site key, or null when the CAPTCHA is not switched on */
  captchaSiteKey: string | null;
  refresh: () => Promise<AuthUser | null>;
  logout: (everywhere?: boolean) => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const [captchaSiteKey, setCaptchaSiteKey] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store', credentials: 'same-origin' });
      const data = await res.json();
      const u: AuthUser | null = data?.user ?? null;
      setUser(u);
      setCaptchaSiteKey(data?.captchaSiteKey ?? null);
      setReady(true);
      return u;
    } catch {
      // network hiccup: keep whatever we knew, but let the page render
      setReady(true);
      return null;
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Logged in / out in another tab? Pick it up when this tab becomes visible again.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  const logout = useCallback(async (everywhere = false) => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ all: everywhere }),
        credentials: 'same-origin',
      });
    } catch {
      /* the cookie is cleared server-side on the next successful call; the UI still signs out */
    }
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, ready, captchaSiteKey, refresh, logout }), [user, ready, captchaSiteKey, refresh, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside <AuthProvider>');
  return c;
}
