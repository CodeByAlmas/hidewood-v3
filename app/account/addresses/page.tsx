'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/clientApi';
import { IN_STATES, countryName, prettyPhone } from '@/lib/clientFormat';
import { useRegion } from '@/context/RegionContext';

interface Addr {
  id: string;
  label: string | null;
  fullName: string;
  phone: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
}

const EMPTY = { label: '', fullName: '', phone: '', line1: '', line2: '', landmark: '', city: '', state: '', postalCode: '', country: '', isDefault: false };
const inputCls = 'w-full border border-black/20 p-2.5 text-sm sm:text-xs font-sans focus:outline-none focus:border-black bg-white';
const labelCls = 'block text-[10px] font-mono uppercase text-neutral-600 mb-1 font-semibold';

export default function AddressesPage() {
  const { info } = useRegion();
  const isIndia = !info || info.region === 'IN';
  const [list, setList] = useState<Addr[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState({ ...EMPTY });
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const lock = useRef(false);

  const load = useCallback(async () => {
    try {
      const r = await api<{ addresses: Addr[] }>('/api/account/addresses');
      setList(r.addresses);
      setError('');
    } catch (e) {
      setError((e as Error).message);
      setList((l) => l ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const countries = (info?.countries || []).filter((c) => c !== 'IN');
  const startNew = () => {
    setForm({ ...EMPTY, country: isIndia ? 'IN' : countries[0] || 'US', isDefault: (list?.length ?? 0) === 0 });
    setFormError('');
    setEditing('new');
  };
  const startEdit = (a: Addr) => {
    setForm({
      label: a.label || '',
      fullName: a.fullName,
      phone: isIndia ? a.phone.replace(/^\+91/, '') : a.phone,
      line1: a.line1,
      line2: a.line2 || '',
      landmark: a.landmark || '',
      city: a.city,
      state: a.state,
      postalCode: a.postalCode,
      country: a.country,
      isDefault: a.isDefault,
    });
    setFormError('');
    setEditing(a.id);
  };

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value;
    setForm((f) => ({ ...f, [k]: v }));
  };

  // PIN code -> city / state (only fills empty fields)
  const onPin = async (value: string) => {
    const pin = value.replace(/\D/g, '').slice(0, 6);
    setForm((f) => ({ ...f, postalCode: pin }));
    if (!isIndia || !/^[1-9][0-9]{5}$/.test(pin)) return;
    try {
      const r = await api<{ city: string | null; state: string | null }>(`/api/pincode/${pin}`);
      setForm((f) => (f.postalCode === pin ? { ...f, city: f.city || r.city || '', state: f.state || r.state || '' } : f));
    } catch {
      /* optional help only */
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFormError('');
    try {
      const body = { ...form, country: isIndia ? 'IN' : form.country };
      if (editing === 'new') await api('/api/account/addresses', { body });
      else await api(`/api/account/addresses/${editing}`, { method: 'PATCH', body });
      setEditing(null);
      setToast('Address saved.');
      await load();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const makeDefault = async (a: Addr) => {
    if (lock.current) return;
    lock.current = true;
    try {
      await api(`/api/account/addresses/${a.id}`, {
        method: 'PATCH',
        body: { label: a.label || '', fullName: a.fullName, phone: a.phone, line1: a.line1, line2: a.line2 || '', landmark: a.landmark || '', city: a.city, state: a.state, postalCode: a.postalCode, country: a.country, isDefault: true },
      });
      setToast('Default address updated.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      lock.current = false;
    }
  };

  const remove = async (id: string) => {
    if (lock.current) return;
    lock.current = true;
    try {
      await api(`/api/account/addresses/${id}`, { method: 'DELETE' });
      setConfirmDelete(null);
      setToast('Address deleted.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      lock.current = false;
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-6">
        <h1 className="text-2xl sm:text-4xl font-black uppercase tracking-tighter leading-none">Addresses</h1>
        {editing === null && (
          <button type="button" onClick={startNew} className="inline-flex items-center gap-1.5 bg-black text-white px-4 py-2.5 text-xs font-mono font-bold uppercase hover:bg-neutral-800 cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> Add address
          </button>
        )}
      </div>

      {toast && (
        <div role="status" className="mb-4 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-mono flex gap-2 items-start">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" /> {toast}
        </div>
      )}
      {error && (
        <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-mono flex gap-2 items-start">
          <AlertCircle className="w-4 h-4 shrink-0 mt-px" /> {error}
        </div>
      )}

      {editing !== null && (
        <form onSubmit={save} className="bg-white border-2 border-black p-5 sm:p-6 mb-6 space-y-4 shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]" noValidate>
          <h2 className="font-mono text-xs uppercase font-bold">{editing === 'new' ? 'New address' : 'Edit address'}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="af-name" className={labelCls}>Full name *</label>
              <input id="af-name" className={inputCls} value={form.fullName} onChange={set('fullName')} maxLength={80} autoComplete="name" />
            </div>
            <div>
              <label htmlFor="af-phone" className={labelCls}>{isIndia ? 'Mobile number *' : 'Phone with country code *'}</label>
              <input id="af-phone" className={inputCls} value={form.phone} onChange={set('phone')} maxLength={20} inputMode="tel" autoComplete="tel" placeholder={isIndia ? '98765 43210' : '+1 415 555 0100'} />
            </div>
          </div>
          <div>
            <label htmlFor="af-line1" className={labelCls}>Street address *</label>
            <input id="af-line1" className={inputCls} value={form.line1} onChange={set('line1')} maxLength={120} autoComplete="address-line1" placeholder="House / flat no., building, street" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="af-line2" className={labelCls}>Apartment, area (optional)</label>
              <input id="af-line2" className={inputCls} value={form.line2} onChange={set('line2')} maxLength={120} autoComplete="address-line2" />
            </div>
            <div>
              <label htmlFor="af-landmark" className={labelCls}>Landmark (optional)</label>
              <input id="af-landmark" className={inputCls} value={form.landmark} onChange={set('landmark')} maxLength={80} />
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="af-pin" className={labelCls}>{isIndia ? 'PIN code *' : 'Postal code *'}</label>
              <input id="af-pin" className={inputCls} value={form.postalCode} onChange={(e) => (isIndia ? onPin(e.target.value) : set('postalCode')(e))} maxLength={isIndia ? 6 : 12} inputMode={isIndia ? 'numeric' : 'text'} autoComplete="postal-code" />
            </div>
            <div>
              <label htmlFor="af-city" className={labelCls}>City *</label>
              <input id="af-city" className={inputCls} value={form.city} onChange={set('city')} maxLength={60} autoComplete="address-level2" />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="af-state" className={labelCls}>{isIndia ? 'State *' : 'State / province'}</label>
              {isIndia ? (
                <select id="af-state" className={inputCls} value={form.state} onChange={set('state')} autoComplete="address-level1">
                  <option value="">Select state</option>
                  {IN_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              ) : (
                <input id="af-state" className={inputCls} value={form.state} onChange={set('state')} maxLength={60} autoComplete="address-level1" />
              )}
            </div>
          </div>
          {!isIndia && (
            <div>
              <label htmlFor="af-country" className={labelCls}>Country *</label>
              <select id="af-country" className={inputCls} value={form.country} onChange={set('country')} autoComplete="country">
                {countries.map((c) => (
                  <option key={c} value={c}>
                    {countryName(c)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <label htmlFor="af-label" className={labelCls}>Label (optional)</label>
              <input id="af-label" className={inputCls} value={form.label} onChange={set('label')} maxLength={30} placeholder="Home, Office..." />
            </div>
            <label className="flex items-center gap-2 text-xs font-mono cursor-pointer pb-2.5">
              <input type="checkbox" checked={form.isDefault} onChange={set('isDefault')} /> Use as my default address
            </label>
          </div>
          {formError && (
            <p role="alert" className="text-xs font-mono text-red-600">
              {formError}
            </p>
          )}
          <div className="flex gap-3">
            <button type="submit" disabled={busy} className="bg-black text-white px-6 py-3 text-xs font-mono font-bold uppercase hover:bg-neutral-800 disabled:opacity-50 flex items-center gap-2 cursor-pointer">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Save address
            </button>
            <button type="button" onClick={() => setEditing(null)} disabled={busy} className="border border-black/20 px-6 py-3 text-xs font-mono font-bold uppercase cursor-pointer">
              Cancel
            </button>
          </div>
        </form>
      )}

      {list === null ? (
        <p className="flex items-center gap-2 text-xs font-mono text-neutral-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading...
        </p>
      ) : list.length === 0 && editing === null ? (
        <div className="bg-white border border-black/10 p-10 text-center font-mono text-xs text-neutral-600">
          <MapPin className="w-9 h-9 mx-auto stroke-[1] text-neutral-400 mb-3" />
          No saved addresses yet. Add one to check out faster.
        </div>
      ) : (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {list.map((a) => (
            <li key={a.id} className="bg-white border border-black/10 p-4 text-xs font-sans leading-relaxed">
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-mono text-[10px] uppercase font-bold">
                  {a.label || 'Address'}
                  {a.isDefault && <span className="ml-2 text-emerald-700">Default</span>}
                </span>
              </div>
              <strong className="block">{a.fullName}</strong>
              <span className="block text-neutral-600">{[a.line1, a.line2, a.landmark ? `Near ${a.landmark}` : ''].filter(Boolean).join(', ')}</span>
              <span className="block text-neutral-600">
                {a.city}, {a.state} {a.postalCode}
                {a.country !== 'IN' ? `, ${countryName(a.country)}` : ''}
              </span>
              <span className="block font-mono text-[11px] text-neutral-500">{prettyPhone(a.phone)}</span>
              <div className="flex flex-wrap items-center gap-3 mt-3 text-[11px] font-mono">
                <button type="button" onClick={() => startEdit(a)} className="inline-flex items-center gap-1 underline cursor-pointer">
                  <Pencil className="w-3 h-3" /> Edit
                </button>
                {!a.isDefault && (
                  <button type="button" onClick={() => makeDefault(a)} className="underline cursor-pointer">
                    Make default
                  </button>
                )}
                {confirmDelete === a.id ? (
                  <span className="inline-flex items-center gap-2">
                    Delete?
                    <button type="button" onClick={() => remove(a.id)} className="text-red-700 font-bold underline cursor-pointer">
                      Yes
                    </button>
                    <button type="button" onClick={() => setConfirmDelete(null)} className="underline cursor-pointer">
                      No
                    </button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setConfirmDelete(a.id)} className="inline-flex items-center gap-1 text-neutral-500 hover:text-red-600 cursor-pointer">
                    <Trash2 className="w-3 h-3" /> Delete
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
