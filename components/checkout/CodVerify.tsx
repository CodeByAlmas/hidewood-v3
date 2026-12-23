'use client';

import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Smartphone } from 'lucide-react';
import { api, ApiError } from '@/lib/clientApi';
import { prettyPhone } from '@/lib/clientFormat';
import Turnstile from '@/components/Turnstile';

/**
 * Cash on Delivery needs a mobile number proven by SMS code (stops fake / prank COD orders).
 * Renders a compact "verify this number" box; calls onVerified() once the server accepted the code.
 */
export default function CodVerify({
  phone,
  verified,
  captchaSiteKey,
  onVerified,
}: {
  phone: string | null;
  verified: boolean;
  captchaSiteKey: string | null;
  onVerified: () => void | Promise<unknown>;
}) {
  const [step, setStep] = useState<'idle' | 'code'>('idle');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [token, setToken] = useState<string | null>(null);
  const [captchaReset, setCaptchaReset] = useState(0);
  const lock = useRef(false);
  const codeRef = useRef<HTMLInputElement>(null);

  // another number was chosen: start over
  useEffect(() => {
    setStep('idle');
    setCode('');
    setError('');
  }, [phone]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  if (!phone) {
    return <p className="text-[11px] font-mono text-neutral-500">Enter a valid mobile number in the address to use Cash on Delivery.</p>;
  }

  if (verified) {
    return (
      <p className="text-[11px] font-mono text-emerald-700 flex items-center gap-1.5">
        <CheckCircle2 className="w-4 h-4" /> {prettyPhone(phone)} is verified for Cash on Delivery.
      </p>
    );
  }

  const send = async () => {
    if (lock.current) return;
    if (captchaSiteKey && !token) {
      setError('Please complete the security check first.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const r = await api<{ ok: boolean; alreadyVerified?: boolean; retryAfterSec?: number }>('/api/cod/otp/request', { body: { phone, ...(token ? { turnstileToken: token } : {}) } });
      if (r.alreadyVerified) {
        await onVerified();
        return;
      }
      setStep('code');
      setCode('');
      setCooldown(r.retryAfterSec ?? 30);
    } catch (e) {
      const ae = e as ApiError;
      if (ae.status === 429 && typeof ae.data?.retryAfterSec === 'number') {
        setStep('code'); // a code was sent a moment ago: use that one
        setCooldown(ae.data.retryAfterSec);
      }
      setError(ae.message);
    } finally {
      if (captchaSiteKey) setCaptchaReset((n) => n + 1);
      lock.current = false;
      setBusy(false);
    }
  };

  const verify = async (value: string) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await api('/api/cod/otp/verify', { body: { phone, code: value } });
      await onVerified();
    } catch (e) {
      const ae = e as ApiError;
      setError(ae.message);
      setCode('');
      if (ae.data?.reason && ae.data.reason !== 'INVALID') setCooldown(0);
      setTimeout(() => codeRef.current?.focus(), 0);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="border border-amber-300 bg-amber-50 p-3 space-y-3">
      <p className="text-[11px] font-mono text-amber-900 flex items-start gap-2">
        <Smartphone className="w-4 h-4 shrink-0 mt-px" />
        <span>For Cash on Delivery we first confirm your mobile number {prettyPhone(phone)} with a 6-digit SMS code.</span>
      </p>

      {error && (
        <p role="alert" className="text-[11px] font-mono text-red-700">
          {error}
        </p>
      )}

      {step === 'idle' ? (
        <>
          <Turnstile siteKey={captchaSiteKey} onToken={setToken} resetSignal={captchaReset} action="cod_otp" />
          <button
            type="button"
            onClick={send}
            disabled={busy || (!!captchaSiteKey && !token)}
            className="w-full bg-black text-white py-3 px-4 text-xs uppercase font-mono font-bold tracking-wider hover:bg-neutral-800 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
            <span>{busy ? 'Sending...' : 'Send SMS code'}</span>
          </button>
        </>
      ) : (
        <div className="space-y-2">
          <input
            ref={codeRef}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            disabled={busy}
            aria-label="6-digit SMS code"
            placeholder="000000"
            onChange={(e) => {
              const d = e.target.value.replace(/\D/g, '').slice(0, 6);
              setCode(d);
              if (d.length === 6) void verify(d);
            }}
            className="w-full border border-black/20 px-3 py-3 text-xl tracking-[0.5em] text-center font-mono font-bold focus:outline-none focus:border-black bg-white"
          />
          <Turnstile siteKey={captchaSiteKey} onToken={setToken} resetSignal={captchaReset} action="cod_otp" />
          <div className="flex items-center justify-between text-[11px] font-mono">
            <button type="button" onClick={() => code.length === 6 && verify(code)} disabled={busy || code.length !== 6} className="underline underline-offset-2 disabled:text-neutral-400 disabled:no-underline cursor-pointer">
              {busy ? 'Checking...' : 'Verify code'}
            </button>
            <button type="button" onClick={send} disabled={busy || cooldown > 0 || (!!captchaSiteKey && !token)} className="underline underline-offset-2 disabled:text-neutral-400 disabled:no-underline cursor-pointer">
              {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
