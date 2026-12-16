'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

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
  /** true while an explicit sign-out is navigating away from /account so layout guard does not hijack redirect to /login */
  signingOut: boolean;
  /** Cloudflare Turnstile site key, or null when the CAPTCHA is not switched on */
  captchaSiteKey: string | null;
  refresh: () => Promise<AuthUser | null>;
  logout: (everywhere?: boolean, redirectTo?: string) => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() || '/';
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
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

  // Logged in / out in another tab or restored via back/forward cache? Re-check /api/auth/me immediately.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [refresh]);

  useEffect(() => {
    if (!pathname.startsWith('/account')) setSigningOut(false);
  }, [pathname]);

  const logout = useCallback(async (everywhere = false, redirectTo?: string) => {
    setSigningOut(true);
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
    if (redirectTo) {
      router.replace(redirectTo);
      router.refresh();
    } else {
      setSigningOut(false);
    }
  }, [router]);

  const value = useMemo(() => ({ user, ready, signingOut, captchaSiteKey, refresh, logout }), [user, ready, signingOut, captchaSiteKey, refresh, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside <AuthProvider>');
  return c;
}
