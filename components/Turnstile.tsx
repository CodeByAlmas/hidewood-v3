'use client';

import React, { useEffect, useRef } from 'react';

/**
 * Cloudflare Turnstile widget (free, privacy friendly CAPTCHA). Renders nothing when no site key is configured,
 * in which case the server does not ask for a token either.
 * Call `onToken(null)` handling as "not verified yet"; bump `resetSignal` after a failed request to get a fresh token.
 */

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id?: string) => void;
    };
  }
}

const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'));
  if (window.turnstile) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const el = document.createElement('script');
    el.src = SRC;
    el.async = true;
    el.defer = true;
    el.onload = () => resolve();
    el.onerror = () => {
      loading = null;
      reject(new Error('Could not load the security check'));
    };
    document.head.appendChild(el);
  });
  return loading;
}

export default function Turnstile({
  siteKey,
  onToken,
  resetSignal = 0,
  action,
}: {
  siteKey: string | null | undefined;
  onToken: (token: string | null) => void;
  resetSignal?: number;
  action?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const cb = useRef(onToken);
  useEffect(() => {
    cb.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!siteKey || !box.current) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        if (cancelled || !box.current || !window.turnstile || widget.current) return;
        widget.current = window.turnstile.render(box.current, {
          sitekey: siteKey,
          theme: 'light',
          ...(action ? { action } : {}),
          callback: (t: string) => cb.current(t),
          'expired-callback': () => cb.current(null),
          'error-callback': () => cb.current(null),
        });
      })
      .catch(() => cb.current(null));
    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) {
        try {
          window.turnstile.remove(widget.current);
        } catch {}
      }
      widget.current = null;
    };
  }, [siteKey, action]);

  useEffect(() => {
    if (resetSignal > 0 && widget.current && window.turnstile) {
      cb.current(null);
      try {
        window.turnstile.reset(widget.current);
      } catch {}
    }
  }, [resetSignal]);

  if (!siteKey) return null;
  return <div ref={box} className="min-h-[65px]" aria-label="Security check" />;
}
