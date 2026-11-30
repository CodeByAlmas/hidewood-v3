'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Download, Loader2, LogOut, Trash2 } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/clientApi';
import { prettyPhone } from '@/lib/clientFormat';

export default function ProfilePage() {
  const { user, refresh, logout } = useAuth();
  const router = useRouter();
  const [name, setName] = useState(user?.name || '');
  const [marketing, setMarketing] = useState(!!user?.marketingOptIn);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [delOpen, setDelOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [delBusy, setDelBusy] = useState(false);
  const [delError, setDelError] = useState('');
  const lock = useRef(false);

  useEffect(() => {
    if (user) {
      setName((n) => n || user.name || '');
      setMarketing(!!user.marketingOptIn);
    }
  }, [user]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMsg(null);
    try {
      await api('/api/account/profile', { method: 'PATCH', body: { name: name.trim(), marketingOptIn: marketing } });
      await refresh();
      setMsg({ ok: true, text: 'Your details were saved.' });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const deleteAccount = async () => {
    if (lock.current) return;
    lock.current = true;
    setDelBusy(true);
    setDelError('');
    try {
      await api('/api/account/delete', { body: { confirm: 'DELETE' } });
      await refresh();
      router.replace('/');
    } catch (err) {
      setDelError((err as Error).message);
    } finally {
      lock.current = false;
      setDelBusy(false);
    }
  };

  if (!user) return null;

  return (
    <div className="space-y-8">
      <h1 className="text-2xl sm:text-4xl font-black uppercase tracking-tighter leading-none">Profile &amp; privacy</h1>

      <form onSubmit={save} className="bg-white border border-black/10 p-5 sm:p-6 space-y-4 max-w-xl" noValidate>
        <h2 className="font-mono text-xs uppercase font-bold pb-3 border-b border-black/10">Your details</h2>
        <div>
          <label className="block text-[10px] font-mono uppercase text-neutral-600 mb-1 font-semibold">E-mail (used to sign in)</label>
          <input value={user.email} readOnly className="w-full border border-black/10 bg-neutral-50 p-2.5 text-sm sm:text-xs font-mono text-neutral-600" />
        </div>
        <div>
          <label htmlFor="pname" className="block text-[10px] font-mono uppercase text-neutral-600 mb-1 font-semibold">Name</label>
          <input id="pname" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" className="w-full border border-black/20 p-2.5 text-sm sm:text-xs font-sans focus:outline-none focus:border-black" />
        </div>
        {user.verifiedPhones.length > 0 && (
          <div>
            <span className="block text-[10px] font-mono uppercase text-neutral-600 mb-1 font-semibold">Mobile numbers verified for Cash on Delivery</span>
            <p className="text-xs font-mono text-neutral-700">{user.verifiedPhones.map(prettyPhone).join(', ')}</p>
          </div>
        )}
        <label className="flex items-start gap-2 text-xs font-sans cursor-pointer">
          <input type="checkbox" className="mt-0.5" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
          <span>Send me news about new drops and offers (you always get order updates, whatever you choose here).</span>
        </label>
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={`text-xs font-mono flex items-center gap-1.5 ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>
            {msg.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />} {msg.text}
          </p>
        )}
        <button type="submit" disabled={busy || name.trim().length < 2} className="bg-black text-white px-6 py-3 text-xs font-mono font-bold uppercase hover:bg-neutral-800 disabled:opacity-50 flex items-center gap-2 cursor-pointer">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Save changes
        </button>
      </form>

      <section className="bg-white border border-black/10 p-5 sm:p-6 space-y-4 max-w-xl">
        <h2 className="font-mono text-xs uppercase font-bold pb-3 border-b border-black/10">Your data</h2>
        <p className="text-xs font-sans text-neutral-700 leading-relaxed">You can download everything we hold about you (profile, addresses, orders) as a file at any time.</p>
        <a href="/api/account/export" download className="inline-flex items-center gap-2 border border-black px-5 py-2.5 text-xs font-mono font-bold uppercase hover:bg-black hover:text-white">
          <Download className="w-4 h-4" /> Download my data
        </a>
        <div className="pt-4 border-t border-black/10">
          <button
            type="button"
            onClick={async () => {
              await logout(true);
              router.replace('/');
            }}
            className="inline-flex items-center gap-2 text-xs font-mono underline cursor-pointer"
          >
            <LogOut className="w-4 h-4" /> Sign out of all devices
          </button>
        </div>
      </section>

      <section className="bg-white border border-red-200 p-5 sm:p-6 space-y-4 max-w-xl">
        <h2 className="font-mono text-xs uppercase font-bold text-red-700 pb-3 border-b border-red-100">Delete my account</h2>
        {!delOpen ? (
          <>
            <p className="text-xs font-sans text-neutral-700 leading-relaxed">
              This removes your sign-in, saved addresses and personal profile. Records we are legally required to keep (tax invoices and order records) are retained in anonymised form for the period the law requires. You cannot delete the account while an order is still on its way.
            </p>
            <button type="button" onClick={() => setDelOpen(true)} className="inline-flex items-center gap-2 border border-red-600 text-red-700 px-5 py-2.5 text-xs font-mono font-bold uppercase hover:bg-red-600 hover:text-white cursor-pointer">
              <Trash2 className="w-4 h-4" /> Delete my account
            </button>
          </>
        ) : (
          <div className="space-y-3">
            <p className="text-xs font-sans text-neutral-700">This cannot be undone. Type <strong>DELETE</strong> to confirm.</p>
            <input value={confirmText} onChange={(e) => setConfirmText(e.target.value)} aria-label="Type DELETE to confirm" className="w-full border border-black/20 p-2.5 text-sm sm:text-xs font-mono focus:outline-none focus:border-red-600" placeholder="DELETE" />
            {delError && (
              <p role="alert" className="text-xs font-mono text-red-600">
                {delError}
              </p>
            )}
            <div className="flex gap-3">
              <button type="button" onClick={deleteAccount} disabled={delBusy || confirmText !== 'DELETE'} className="bg-red-600 text-white px-5 py-2.5 text-xs font-mono font-bold uppercase hover:bg-red-700 disabled:opacity-50 flex items-center gap-2 cursor-pointer">
                {delBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Permanently delete
              </button>
              <button type="button" onClick={() => (setDelOpen(false), setConfirmText(''), setDelError(''))} disabled={delBusy} className="border border-black/20 px-5 py-2.5 text-xs font-mono font-bold uppercase cursor-pointer">
                Keep my account
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
