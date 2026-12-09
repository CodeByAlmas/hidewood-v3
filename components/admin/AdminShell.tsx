'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { useAdminHref } from './AdminBaseContext';

export class AdminApiError extends Error {
  status: number;
  data: unknown;
  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** JSON fetch for the admin APIs. A 401 anywhere sends the whole panel back to the login form. */
export async function adminApi<T = unknown>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
      headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store',
      signal: opts.signal,
    });
  } catch (e: unknown) {
    if ((e as { name?: string })?.name === 'AbortError') throw e;
    throw new AdminApiError('Network problem. Check the connection and try again.', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event('hw-admin-unauthorized'));
    throw new AdminApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return data as T;
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

const NAV = [
  { subpath: '', label: 'Dashboard', exact: true },
  { subpath: '/orders', label: 'Orders' },
  { subpath: '/returns', label: 'Returns' },
  { subpath: '/coupons', label: 'Coupons' },
  { subpath: '/inventory', label: 'Inventory' },
  { subpath: '/customers', label: 'Customers' },
  { subpath: '/inbox', label: 'Inbox' },
  { subpath: '/system', label: 'System' },
];

export function AdminNav() {
  const path = usePathname() || '';
  const adminHref = useAdminHref();
  return (
    <nav className="hw-admin-nav flex gap-1 overflow-x-auto" aria-label="Admin sections">
      {NAV.map((n) => {
        const href = adminHref(n.subpath);
        const active = n.exact ? path === href : path === href || path.startsWith(`${href}/`);
        return (
          <Link key={href} href={href} aria-current={active ? 'page' : undefined} className={`px-3 py-2 text-[11px] font-mono uppercase font-bold whitespace-nowrap border ${active ? 'bg-white text-black border-white' : 'border-white/15 text-neutral-300 hover:border-white/50'}`}>
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Small "saved / failed" toast. `show(msg, ok)` auto-hides after a few seconds. */
export function useToast() {
  const [t, setT] = useState<{ msg: string; ok: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = useCallback((msg: string, ok = true) => {
    setT({ msg, ok });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setT(null), ok ? 4000 : 9000);
  }, []);
  useEffect(() => () => timer.current && clearTimeout(timer.current), []);
  const node = t ? (
    <div role={t.ok ? 'status' : 'alert'} className={`fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-md z-[1000000] p-3 text-xs font-mono flex gap-2 items-start border shadow-2xl ${t.ok ? 'bg-emerald-950 border-emerald-700 text-emerald-200' : 'bg-red-950 border-red-700 text-red-200'}`}>
      {t.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
      <span>{t.msg}</span>
    </div>
  ) : null;
  return { node, show };
}

const PILL: Record<string, string> = {
  PENDING: 'bg-neutral-700 text-neutral-200',
  PAID: 'bg-emerald-900 text-emerald-200',
  COD_PLACED: 'bg-sky-900 text-sky-200',
  CRAFTING: 'bg-amber-900 text-amber-200',
  IN_TRANSIT: 'bg-indigo-900 text-indigo-200',
  DELIVERED: 'bg-emerald-800 text-emerald-100',
  CANCELLED: 'bg-neutral-800 text-neutral-400',
  REFUNDED: 'bg-neutral-800 text-neutral-300',
  PAYMENT_REVIEW: 'bg-red-900 text-red-200',
  RTO: 'bg-red-900 text-red-200',
  REQUESTED: 'bg-amber-900 text-amber-200',
  APPROVED: 'bg-sky-900 text-sky-200',
  RECEIVED: 'bg-indigo-900 text-indigo-200',
  REJECTED: 'bg-neutral-800 text-neutral-400',
  CLOSED: 'bg-neutral-800 text-neutral-400',
  PROCESSED: 'bg-emerald-900 text-emerald-200',
  FAILED: 'bg-red-900 text-red-200',
  MANUAL_DUE: 'bg-amber-900 text-amber-200',
};
export function Pill({ value, label }: { value: string; label?: string }) {
  return <span className={`inline-block px-2 py-0.5 text-[10px] font-mono uppercase font-bold whitespace-nowrap ${PILL[value] || 'bg-neutral-700 text-neutral-200'}`}>{label || value.replace(/_/g, ' ')}</span>;
}

export const cardCls = 'bg-[#141414] border border-white/10 p-4 sm:p-5';
export const inputCls = 'w-full bg-[#1C1C1C] border border-white/15 p-2.5 text-xs text-white placeholder:text-neutral-600 focus:outline-none focus:border-white/50 disabled:opacity-50';
export const labelCls = 'block text-[10px] font-mono uppercase text-neutral-400 mb-1 tracking-wider';
export const btnPrimary = 'bg-white text-black px-4 py-2.5 text-[11px] font-mono font-bold uppercase hover:bg-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center gap-2';
export const btnGhost = 'border border-white/25 text-white px-4 py-2.5 text-[11px] font-mono font-bold uppercase hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center gap-2';
export const btnDanger = 'bg-red-700 text-white px-4 py-2.5 text-[11px] font-mono font-bold uppercase hover:bg-red-600 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer inline-flex items-center justify-center gap-2';

export function Spinner({ text = 'Loading...' }: { text?: string }) {
  return (
    <p className="flex items-center gap-2 text-xs font-mono text-neutral-400 py-8">
      <Loader2 className="w-4 h-4 animate-spin" /> {text}
    </p>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="p-3 bg-red-950 border border-red-800 text-red-200 text-xs font-mono flex gap-2 items-start">
      <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
      <span>
        {message}{' '}
        {onRetry && (
          <button type="button" onClick={onRetry} className="underline font-bold cursor-pointer">
            Retry
          </button>
        )}
      </span>
    </div>
  );
}

/** Wraps an admin page: checks the admin session, shows the login form when needed, adds the top bar. */
export default function AdminShell({ title, children, actions }: { title: string; children: React.ReactNode; actions?: React.ReactNode }) {
  const router = useRouter();
  const adminHref = useAdminHref();
  const [auth, setAuth] = useState<'checking' | 'in' | 'out'>('checking');
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  useEffect(() => {
    let alive = true;
    fetch('/api/admin/verify', { cache: 'no-store' })
      .then((r) => alive && setAuth(r.ok ? 'in' : 'out'))
      .catch(() => alive && setAuth('out'));
    const onOut = () => setAuth('out');
    window.addEventListener('hw-admin-unauthorized', onOut);
    return () => {
      alive = false;
      window.removeEventListener('hw-admin-unauthorized', onOut);
    };
  }, []);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lock.current || !pass) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await adminApi('/api/admin/login', { body: { passkey: pass } });
      setPass('');
      setAuth('in');
    } catch (err) {
      setError(errText(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const logout = async () => {
    await fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
    setAuth('out');
    router.replace(adminHref(''));
  };

  if (auth === 'checking') {
    return (
      <main className="min-h-screen flex items-center justify-center font-mono text-xs text-neutral-400">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Verifying session...
      </main>
    );
  }

  if (auth === 'out') {
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <form onSubmit={login} className="w-full max-w-sm bg-[#141414] border border-white/15 p-6 space-y-4 font-mono">
          <div className="flex items-center gap-2 text-sm font-bold uppercase">
            <ShieldCheck className="w-5 h-5 text-emerald-400" /> Admin sign-in
          </div>
          <input type="password" autoComplete="current-password" autoFocus value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Passkey" aria-label="Admin passkey" className={inputCls} />
          {error && (
            <p role="alert" className="text-xs text-red-400">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy || !pass} className={`${btnPrimary} w-full`}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Unlock
          </button>
        </form>
      </main>
    );
  }

  return (
    <div className="min-h-screen">
      <header className="hw-admin-nav sticky top-0 z-30 bg-[#0B0B0B]/95 backdrop-blur border-b border-white/10 px-4 sm:px-8 py-3 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono text-xs font-bold uppercase tracking-widest">HIDEWOOD // Control</span>
          <button type="button" onClick={logout} className="inline-flex items-center gap-1.5 text-[11px] font-mono text-neutral-400 hover:text-white cursor-pointer">
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>
        <AdminNav />
      </header>
      <main className="max-w-[1400px] mx-auto px-4 sm:px-8 py-6 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight">{title}</h1>
          {actions}
        </div>
        {children}
      </main>
    </div>
  );
}
