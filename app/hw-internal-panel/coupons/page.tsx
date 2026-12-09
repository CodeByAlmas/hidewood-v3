'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import AdminShell, { ErrorBox, Spinner, adminApi, btnDanger, btnGhost, btnPrimary, cardCls, errText, inputCls, labelCls, useToast } from '@/components/admin/AdminShell';
import { fmtDate } from '@/lib/clientFormat';

interface Coupon {
  id: string;
  code: string;
  description: string | null;
  type: 'PERCENT' | 'FIXED';
  percent: number | null;
  fixedInr: number | null;
  fixedUsd: number | null;
  maxDiscountInr: number | null;
  maxDiscountUsd: number | null;
  minSubtotalInr: number | null;
  minSubtotalUsd: number | null;
  regions: string[];
  startsAt: string | null;
  expiresAt: string | null;
  usageLimit: number | null;
  usedCount: number;
  perUserLimit: number;
  active: boolean;
}

interface Form {
  code: string;
  description: string;
  type: 'PERCENT' | 'FIXED';
  percent: string;
  fixedInr: string;
  fixedUsd: string;
  maxDiscountInr: string;
  maxDiscountUsd: string;
  minSubtotalInr: string;
  minSubtotalUsd: string;
  regions: string[];
  startsAt: string;
  expiresAt: string;
  usageLimit: string;
  perUserLimit: string;
  active: boolean;
}

const EMPTY: Form = { code: '', description: '', type: 'PERCENT', percent: '10', fixedInr: '', fixedUsd: '', maxDiscountInr: '', maxDiscountUsd: '', minSubtotalInr: '', minSubtotalUsd: '', regions: [], startsAt: '', expiresAt: '', usageLimit: '', perUserLimit: '1', active: true };

const s = (v: number | null) => (v === null || v === undefined ? '' : String(v));
// <input type="datetime-local"> wants local time "YYYY-MM-DDTHH:mm"
const toLocal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fromCoupon = (c: Coupon): Form => ({
  code: c.code,
  description: c.description || '',
  type: c.type,
  percent: s(c.percent),
  fixedInr: s(c.fixedInr),
  fixedUsd: s(c.fixedUsd),
  maxDiscountInr: s(c.maxDiscountInr),
  maxDiscountUsd: s(c.maxDiscountUsd),
  minSubtotalInr: s(c.minSubtotalInr),
  minSubtotalUsd: s(c.minSubtotalUsd),
  regions: c.regions,
  startsAt: toLocal(c.startsAt),
  expiresAt: toLocal(c.expiresAt),
  usageLimit: s(c.usageLimit),
  perUserLimit: String(c.perUserLimit),
  active: c.active,
});
const toBody = (f: Form) => ({
  ...f,
  startsAt: f.startsAt ? new Date(f.startsAt).toISOString() : '',
  expiresAt: f.expiresAt ? new Date(f.expiresAt).toISOString() : '',
});

export default function AdminCouponsPage() {
  const toast = useToast();
  const [list, setList] = useState<Coupon[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lock = useRef(false);

  const load = useCallback(async () => {
    try {
      setList((await adminApi<{ coupons: Coupon[] }>('/api/admin/coupons')).coupons);
      setNowMs(Date.now());
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const num = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value as never);
  const toggleRegion = (r: string) => set('regions', form.regions.includes(r) ? form.regions.filter((x) => x !== r) : [...form.regions, r]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFormError('');
    try {
      if (editing === 'new') await adminApi('/api/admin/coupons', { body: toBody(form) });
      else await adminApi(`/api/admin/coupons/${editing}`, { method: 'PUT', body: toBody(form) });
      toast.show('Coupon saved.');
      setEditing(null);
      await load();
    } catch (err) {
      setFormError(errText(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const toggleActive = async (c: Coupon) => {
    if (lock.current) return;
    lock.current = true;
    try {
      await adminApi(`/api/admin/coupons/${c.id}`, { method: 'PUT', body: toBody({ ...fromCoupon(c), active: !c.active }) });
      toast.show(c.active ? 'Coupon switched off.' : 'Coupon switched on.');
      await load();
    } catch (err) {
      toast.show(errText(err), false);
    } finally {
      lock.current = false;
    }
  };

  const remove = async (c: Coupon) => {
    if (lock.current) return;
    lock.current = true;
    try {
      await adminApi(`/api/admin/coupons/${c.id}`, { method: 'DELETE' });
      toast.show('Coupon deleted.');
      setConfirmDel(null);
      await load();
    } catch (err) {
      toast.show(errText(err), false);
      setConfirmDel(null);
    } finally {
      lock.current = false;
    }
  };

  const describe = (c: Coupon) =>
    c.type === 'PERCENT'
      ? `${c.percent}% off${c.maxDiscountInr ? ` (max ₹${c.maxDiscountInr})` : ''}${c.maxDiscountUsd ? ` / max $${c.maxDiscountUsd}` : ''}`
      : `${c.fixedInr ? `₹${c.fixedInr}` : ''}${c.fixedInr && c.fixedUsd ? ' / ' : ''}${c.fixedUsd ? `$${c.fixedUsd}` : ''} off`;

  return (
    <AdminShell
      title="Coupons"
      actions={
        editing === null ? (
          <button type="button" onClick={() => (setForm(EMPTY), setFormError(''), setEditing('new'))} className={btnPrimary}>
            <Plus className="w-3.5 h-3.5" /> New coupon
          </button>
        ) : undefined
      }
    >
      {toast.node}
      {editing !== null && (
        <form onSubmit={save} className={`${cardCls} mb-6 space-y-4`} noValidate>
          <h2 className="font-mono text-xs uppercase font-bold">{editing === 'new' ? 'New coupon' : `Edit ${form.code}`}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelCls}>Code *</label>
              <input value={form.code} onChange={(e) => set('code', e.target.value.toUpperCase())} maxLength={32} className={inputCls} placeholder="WELCOME10" />
            </div>
            <div>
              <label className={labelCls}>Type *</label>
              <select value={form.type} onChange={(e) => set('type', e.target.value as Form['type'])} className={inputCls}>
                <option value="PERCENT">Percentage off</option>
                <option value="FIXED">Fixed amount off</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Description (shown to you only)</label>
              <input value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={200} className={inputCls} />
            </div>
          </div>

          {form.type === 'PERCENT' ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelCls}>Percent (1-100) *</label>
                <input value={form.percent} onChange={num('percent')} inputMode="decimal" className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Max discount ₹ (optional)</label>
                <input value={form.maxDiscountInr} onChange={num('maxDiscountInr')} inputMode="decimal" className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Max discount $ (optional)</label>
                <input value={form.maxDiscountUsd} onChange={num('maxDiscountUsd')} inputMode="decimal" className={inputCls} />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Amount off in ₹ (.in store)</label>
                <input value={form.fixedInr} onChange={num('fixedInr')} inputMode="decimal" className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Amount off in $ (.com store)</label>
                <input value={form.fixedUsd} onChange={num('fixedUsd')} inputMode="decimal" className={inputCls} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Minimum bag value ₹ (optional)</label>
              <input value={form.minSubtotalInr} onChange={num('minSubtotalInr')} inputMode="decimal" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Minimum bag value $ (optional)</label>
              <input value={form.minSubtotalUsd} onChange={num('minSubtotalUsd')} inputMode="decimal" className={inputCls} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className={labelCls}>Starts (optional)</label>
              <input type="datetime-local" value={form.startsAt} onChange={num('startsAt')} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Ends (optional)</label>
              <input type="datetime-local" value={form.expiresAt} onChange={num('expiresAt')} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Total uses (empty = unlimited)</label>
              <input value={form.usageLimit} onChange={num('usageLimit')} inputMode="numeric" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Uses per customer</label>
              <input value={form.perUserLimit} onChange={num('perUserLimit')} inputMode="numeric" className={inputCls} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs font-mono">
            <span className="text-neutral-400 uppercase text-[10px]">Valid on:</span>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.regions.includes('IN')} onChange={() => toggleRegion('IN')} /> .in store
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.regions.includes('GLOBAL')} onChange={() => toggleRegion('GLOBAL')} /> .com store
            </label>
            <span className="text-neutral-500">(none ticked = both)</span>
            <label className="flex items-center gap-2 cursor-pointer ml-auto">
              <input type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} /> Active
            </label>
          </div>

          {formError && (
            <p role="alert" className="text-xs font-mono text-red-400">
              {formError}
            </p>
          )}
          <div className="flex gap-3">
            <button type="submit" disabled={busy} className={btnPrimary}>
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Save coupon
            </button>
            <button type="button" disabled={busy} onClick={() => setEditing(null)} className={btnGhost}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {error && <ErrorBox message={error} onRetry={load} />}
      {list === null ? (
        <Spinner />
      ) : list.length === 0 ? (
        <div className={`${cardCls} text-center text-xs font-mono text-neutral-400 py-10`}>No coupons yet.</div>
      ) : (
        <ul className="space-y-3">
          {list.map((c) => {
            const expired = c.expiresAt && new Date(c.expiresAt).getTime() < nowMs;
            return (
              <li key={c.id} className={`${cardCls} flex flex-wrap items-center justify-between gap-3`}>
                <div className="min-w-0">
                  <span className="font-mono text-sm font-bold">{c.code}</span>
                  <span className={`ml-2 text-[10px] font-mono uppercase px-1.5 py-0.5 ${c.active && !expired ? 'bg-emerald-900 text-emerald-200' : 'bg-neutral-800 text-neutral-400'}`}>{expired ? 'Expired' : c.active ? 'Active' : 'Off'}</span>
                  <p className="text-[11px] font-mono text-neutral-400 mt-1">
                    {describe(c)} - {c.regions.length === 0 ? 'both stores' : c.regions.map((r) => (r === 'IN' ? '.in' : '.com')).join(' + ')} - used {c.usedCount}
                    {c.usageLimit ? `/${c.usageLimit}` : ''} - {c.perUserLimit}/customer{c.expiresAt ? ` - ends ${fmtDate(c.expiresAt)}` : ''}
                  </p>
                  {c.description && <p className="text-[11px] text-neutral-500">{c.description}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className={btnGhost} onClick={() => (setForm(fromCoupon(c)), setFormError(''), setEditing(c.id), window.scrollTo({ top: 0, behavior: 'smooth' }))}>
                    Edit
                  </button>
                  <button type="button" className={btnGhost} onClick={() => toggleActive(c)}>
                    {c.active ? 'Switch off' : 'Switch on'}
                  </button>
                  {confirmDel === c.id ? (
                    <>
                      <button type="button" className={btnDanger} onClick={() => remove(c)}>
                        Yes, delete
                      </button>
                      <button type="button" className={btnGhost} onClick={() => setConfirmDel(null)}>
                        No
                      </button>
                    </>
                  ) : (
                    <button type="button" className={btnGhost} onClick={() => setConfirmDel(c.id)}>
                      Delete
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </AdminShell>
  );
}
