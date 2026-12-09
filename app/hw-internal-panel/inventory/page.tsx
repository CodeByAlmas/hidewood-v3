'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import AdminShell, { ErrorBox, Spinner, adminApi, btnDanger, btnGhost, btnPrimary, cardCls, errText, inputCls, useToast } from '@/components/admin/AdminShell';
import { sizeLabel } from '@/lib/clientFormat';

interface Prod {
  id: string;
  name: string;
  slug: string;
  category: string;
  image: string | null;
  inStock: boolean;
  mode: 'size' | 'pool' | 'untracked';
  pool: number | null;
  rows: { size: string; quantity: number }[];
  sizes: string[];
  total: number | null;
}

const isInt = (v: string) => /^-?\d+$/.test(v.trim());

function ProductStock({ p, onSaved, toast }: { p: Prod; onSaved: () => Promise<void>; toast: (m: string, ok?: boolean) => void }) {
  const [kind, setKind] = useState<'add' | 'set'>('add');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [switching, setSwitching] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  const perSize = p.mode === 'size' || switching;
  const keys = p.mode === 'size' ? p.rows.map((r) => r.size) : switching ? p.sizes : ['pool'];
  const effKind = switching ? 'set' : kind;
  const changed = keys.filter((k) => (draft[k] ?? '').trim() !== '');
  const invalid = changed.some((k) => !isInt(draft[k]) || (effKind === 'set' && Number(draft[k]) < 0));

  const submit = async (body: Record<string, unknown>, okMsg: string) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await adminApi(`/api/admin/stock/${p.id}`, { method: 'PUT', body });
      toast(okMsg);
      setDraft({});
      setSwitching(false);
      setConfirmStop(false);
      await onSaved();
    } catch (e) {
      toast(errText(e), false);
      await onSaved();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const save = () => {
    if (perSize) {
      const rows = (switching ? p.sizes : changed).map((size) => ({ size, [effKind]: Number((draft[size] ?? '0').trim() || '0') }));
      return submit({ mode: 'size', rows }, 'Stock saved.');
    }
    return submit({ mode: 'pool', [effKind]: Number(draft.pool.trim()) }, 'Stock saved.');
  };

  const qty = (k: string) => (p.mode === 'size' ? p.rows.find((r) => r.size === k)?.quantity : p.mode === 'pool' ? p.pool : null);
  const low = p.total !== null && p.total <= 3;

  return (
    <li className={`${cardCls} ${p.total === 0 ? '!border-red-800' : low ? '!border-amber-700' : ''}`}>
      <div className="flex items-center gap-3 mb-3">
        <div className="w-12 h-14 bg-white/5 shrink-0 overflow-hidden">{p.image ? <img src={p.image} alt="" loading="lazy" className="w-full h-full object-cover" /> : null}</div>
        <div className="min-w-0 flex-1">
          <span className="block text-sm font-bold uppercase truncate">{p.name}</span>
          <span className="block text-[11px] font-mono text-neutral-400">
            {p.category} - {p.mode === 'size' ? 'tracked per size' : p.mode === 'pool' ? 'one shared stock number' : 'not tracked (never sells out)'}
          </span>
        </div>
        <div className="text-right">
          <span className={`block text-lg font-mono font-black ${p.total === 0 ? 'text-red-400' : low ? 'text-amber-300' : ''}`}>{p.total === null ? 'No limit' : p.total}</span>
          <span className="block text-[10px] font-mono text-neutral-500">{p.inStock ? 'on sale' : 'hidden: sold out'}</span>
        </div>
      </div>

      {p.mode !== 'untracked' && !switching && (
        <div className="flex items-center gap-4 mb-3 text-[11px] font-mono">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="radio" checked={kind === 'add'} onChange={() => setKind('add')} /> Add / remove (+5, -2)
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="radio" checked={kind === 'set'} onChange={() => setKind('set')} /> Set exact count (after a stock-take)
          </label>
        </div>
      )}
      {switching && <p className="mb-3 text-[11px] font-mono text-amber-300">Enter how many units you have of each size. Sizes left empty start at 0.</p>}

      {(p.mode !== 'untracked' || switching) && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          {keys.map((k) => (
            <div key={k}>
              <label className="block text-[10px] font-mono text-neutral-400 mb-1">
                {k === 'pool' ? 'All sizes' : `Size ${sizeLabel(k)}`}
                {!switching && <span className="text-neutral-500"> (now {qty(k) ?? 0})</span>}
              </label>
              <input value={draft[k] ?? ''} onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))} inputMode="numeric" placeholder={effKind === 'add' ? '+/-' : 'count'} className={inputCls} />
            </div>
          ))}
        </div>
      )}
      {invalid && <p className="mt-2 text-[11px] font-mono text-red-400">Use whole numbers only{effKind === 'set' ? ' (0 or more)' : ''}.</p>}

      <div className="flex flex-wrap items-center gap-2 mt-4">
        {(p.mode !== 'untracked' || switching) && (
          <button type="button" disabled={busy || invalid || (!switching && changed.length === 0)} onClick={save} className={btnPrimary}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Save stock
          </button>
        )}
        {p.mode !== 'size' && !switching && (
          <button type="button" disabled={busy} onClick={() => (setSwitching(true), setDraft({}))} className={btnGhost}>
            Track per size
          </button>
        )}
        {switching && (
          <button type="button" disabled={busy} onClick={() => (setSwitching(false), setDraft({}))} className={btnGhost}>
            Cancel
          </button>
        )}
        {p.mode !== 'untracked' && !switching &&
          (confirmStop ? (
            <span className="inline-flex items-center gap-2 text-xs font-mono">
              <span className="text-amber-300">Stop tracking? It will never show as sold out.</span>
              <button type="button" disabled={busy} className={btnDanger} onClick={() => submit({ mode: 'untracked' }, 'Stock tracking switched off.')}>
                Yes
              </button>
              <button type="button" className={btnGhost} onClick={() => setConfirmStop(false)}>
                No
              </button>
            </span>
          ) : (
            <button type="button" disabled={busy} onClick={() => setConfirmStop(true)} className={btnGhost}>
              Stop tracking
            </button>
          ))}
      </div>
    </li>
  );
}

export default function AdminInventoryPage() {
  const toast = useToast();
  const [products, setProducts] = useState<Prod[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [visibleCount, setVisibleCount] = useState(40);

  const load = useCallback(async () => {
    try {
      setProducts((await adminApi<{ products: Prod[] }>('/api/admin/stock')).products);
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const shown = (products || []).filter((p) => (!q.trim() || `${p.name} ${p.category}`.toLowerCase().includes(q.trim().toLowerCase())) && (!lowOnly || (p.total !== null && p.total <= 3)));
  const visibleShown = shown.slice(0, visibleCount);

  return (
    <AdminShell title="Inventory">
      {toast.node}
      <div className={`${cardCls} grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5 items-center`}>
        <div className="relative sm:col-span-2">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setVisibleCount(40); }} placeholder="Search products" aria-label="Search products" className={`${inputCls} pl-9`} />
        </div>
        <label className="flex items-center gap-2 text-xs font-mono cursor-pointer">
          <input type="checkbox" checked={lowOnly} onChange={(e) => { setLowOnly(e.target.checked); setVisibleCount(40); }} /> Low or sold out only (3 or fewer)
        </label>
      </div>
      {error && <ErrorBox message={error} onRetry={load} />}
      {products === null ? (
        <Spinner />
      ) : shown.length === 0 ? (
        <div className={`${cardCls} text-center text-xs font-mono text-neutral-400 py-10`}>No products to show.</div>
      ) : (
        <>
          <ul className="space-y-4">
            {visibleShown.map((p) => (
              <ProductStock key={p.id} p={p} onSaved={load} toast={toast.show} />
            ))}
          </ul>
          {visibleShown.length < shown.length && (
            <div className="pt-6 flex justify-center">
              <button type="button" onClick={() => setVisibleCount((n) => n + 40)} className={btnGhost}>
                Load More ({shown.length - visibleShown.length} remaining)
              </button>
            </div>
          )}
        </>
      )}
    </AdminShell>
  );
}
