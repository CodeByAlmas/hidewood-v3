'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { api, ApiError, safeNextPath } from '@/lib/clientApi';
import Turnstile from '@/components/Turnstile';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNextPath(params.get('next'), '/account');
  const { user, ready, captchaSiteKey, refresh } = useAuth();

  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [token, setToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false); // blocks double clicks before React re-renders

  // Already signed in (or just finished signing in): go where the customer was heading.
  useEffect(() => {
    if (ready && user) router.replace(next);
  }, [ready, user, next, router]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  const sendCode = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      if (inFlight.current) return;
      const addr = email.trim().toLowerCase();
      if (!EMAIL_RE.test(addr)) {
        setError('Enter a valid e-mail address.');
        return;
      }
      if (captchaSiteKey && !token) {
        setError('Please complete the security check first.');
        return;
      }
      inFlight.current = true;
      setBusy(true);
      setError('');
      setInfo('');
      try {
        const r = await api<{ retryAfterSec?: number }>('/api/auth/otp/request', { body: { email: addr, ...(token ? { turnstileToken: token } : {}) } });
        setEmail(addr);
        setCode('');
        setStep('code');
        setCooldown(r.retryAfterSec ?? 30);
        setInfo(`We sent a 6-digit code to ${addr}. It is valid for 10 minutes. Check your spam folder if you do not see it.`);
      } catch (err) {
        const ae = err as ApiError;
        if (ae.status === 429 && typeof ae.data?.retryAfterSec === 'number') {
          // a code was sent a moment ago: carry on with that one
          setEmail(addr);
          setStep('code');
          setCooldown(ae.data.retryAfterSec);
          setInfo(`A code was already sent to ${addr}. Enter it below, or wait to ask for a new one.`);
        } else {
          setError(ae.message);
        }
      } finally {
        // a CAPTCHA token works once: get a fresh one for the next request
        if (captchaSiteKey) setCaptchaReset((n) => n + 1);
        inFlight.current = false;
        setBusy(false);
      }
    },
    [email, captchaSiteKey, token]
  );

  const verify = useCallback(
    async (value: string) => {
      if (inFlight.current) return;
      inFlight.current = true;
      setBusy(true);
      setError('');
      try {
        await api('/api/auth/otp/verify', { body: { email, code: value } });
        const u = await refresh();
        if (!u) throw new ApiError('You are signed in, but we could not load your account. Please refresh the page.', 500);
        router.replace(next);
      } catch (err) {
        const ae = err as ApiError;
        setError(ae.message);
        setCode('');
        if (ae.data?.reason && ae.data.reason !== 'INVALID') setCooldown(0); // expired / locked: allow asking for a new code right away
        setTimeout(() => codeRef.current?.focus(), 0);
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [email, next, refresh, router]
  );

  const onCodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 6);
    setCode(digits);
    if (digits.length === 6) void verify(digits);
  };

  const startOver = () => {
    setStep('email');
    setCode('');
    setError('');
    setInfo('');
  };

  const cartHint = next.startsWith('/cart');

  return (
    <div className="w-full max-w-md">
      <Link href="/" className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase font-semibold text-neutral-600 hover:text-black mb-5">
        <ArrowLeft className="w-3.5 h-3.5" />
        Back to store
      </Link>

      <div className="border-2 border-black bg-white p-6 sm:p-10 shadow-[8px_8px_0px_0px_rgba(0,0,0,1)]">
        <div className="flex items-center gap-2 font-mono text-[10px] uppercase font-bold text-neutral-500 mb-4">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <span>Secure sign-in &bull; no password needed</span>
        </div>

        <h1 className="text-3xl sm:text-4xl font-black uppercase tracking-tighter leading-none mb-2">{step === 'email' ? 'Sign in' : 'Check your e-mail'}</h1>
        <p className="text-xs text-neutral-600 font-sans mb-6 leading-relaxed">
          {step === 'email'
            ? 'Enter your e-mail and we will send you a 6-digit code. New here? Your account is created automatically.'
            : `Enter the 6-digit code we sent to ${email}.`}
        </p>

        {cartHint && step === 'email' && (
          <div className="mb-4 p-3 bg-amber-50 border border-amber-200 text-[11px] font-mono text-amber-900">Please sign in to place your order. Your bag is saved.</div>
        )}
        {error && (
          <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-mono flex gap-2 items-start">
            <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
            <span>{error}</span>
          </div>
        )}
        {info && !error && (
          <div role="status" className="mb-4 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-mono flex gap-2 items-start">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />
            <span>{info}</span>
          </div>
        )}

        {step === 'email' ? (
          <form onSubmit={sendCode} className="space-y-4" noValidate>
            <div>
              <label htmlFor="email" className="block text-[10px] font-mono uppercase text-neutral-600 mb-1 font-semibold">
                E-mail address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoFocus
                  required
                  maxLength={120}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full border border-black/20 pl-10 pr-3 py-3 text-sm font-sans focus:outline-none focus:border-black"
                />
              </div>
            </div>
            <Turnstile siteKey={captchaSiteKey} onToken={setToken} resetSignal={captchaReset} action="login_otp" />
            <button
              type="submit"
              disabled={busy || !email.trim() || (!!captchaSiteKey && !token)}
              className="w-full bg-black text-white py-3.5 px-6 text-xs uppercase font-mono font-bold tracking-widest hover:bg-neutral-800 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              <span>{busy ? 'Sending code...' : 'E-mail me a code'}</span>
            </button>
          </form>
        ) : (
          <div className="space-y-4">
            <div>
              <label htmlFor="code" className="block text-[10px] font-mono uppercase text-neutral-600 mb-1 font-semibold">
                6-digit code
              </label>
              <input
                id="code"
                ref={codeRef}
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                value={code}
                onChange={(e) => onCodeChange(e.target.value)}
                disabled={busy}
                placeholder="000000"
                aria-label="6-digit code"
                className="w-full border border-black/20 px-3 py-3.5 text-2xl tracking-[0.5em] text-center font-mono font-bold focus:outline-none focus:border-black disabled:bg-neutral-50"
              />
            </div>
            <button
              type="button"
              onClick={() => code.length === 6 && verify(code)}
              disabled={busy || code.length !== 6}
              className="w-full bg-black text-white py-3.5 px-6 text-xs uppercase font-mono font-bold tracking-widest hover:bg-neutral-800 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              <span>{busy ? 'Checking...' : 'Verify & continue'}</span>
            </button>

            <Turnstile siteKey={captchaSiteKey} onToken={setToken} resetSignal={captchaReset} action="login_otp" />

            <div className="flex items-center justify-between gap-3 text-[11px] font-mono">
              <button type="button" onClick={startOver} className="underline underline-offset-2 text-neutral-600 hover:text-black cursor-pointer">
                Use a different e-mail
              </button>
              <button
                type="button"
                onClick={() => sendCode()}
                disabled={busy || cooldown > 0 || (!!captchaSiteKey && !token)}
                className="underline underline-offset-2 text-neutral-600 hover:text-black disabled:no-underline disabled:text-neutral-400 disabled:cursor-not-allowed cursor-pointer"
              >
                {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}
              </button>
            </div>
          </div>
        )}

        <p className="mt-6 pt-4 border-t border-black/10 text-[10px] font-mono text-neutral-500 leading-relaxed">
          By continuing you agree to our{' '}
          <Link href="/terms" className="underline underline-offset-2 hover:text-black">Terms</Link> and{' '}
          <Link href="/privacy" className="underline underline-offset-2 hover:text-black">Privacy Policy</Link>.
        </p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <main className="min-h-screen bg-[#F8F8F6] text-[#111111] antialiased pt-24 sm:pt-32 pb-20 px-4 flex items-start justify-center">
      <Suspense fallback={<div className="font-mono text-xs uppercase text-neutral-400 pt-10">Loading...</div>}>
        <LoginForm />
      </Suspense>
    </main>
  );
}
