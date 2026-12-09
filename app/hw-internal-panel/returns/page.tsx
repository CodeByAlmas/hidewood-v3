'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import AdminShell, { ErrorBox, Pill, Spinner, adminApi, btnDanger, btnGhost, btnPrimary, cardCls, errText, inputCls, useToast } from '@/components/admin/AdminShell';
import { useAdminHref } from '@/components/admin/AdminBaseContext';
import { fmtDate, money, moneyMinor, sizeLabel } from '@/lib/clientFormat';

interface Ret {
  id: string;
  orderId: string;
  orderLabel: string;
  orderStatus: string;
  paymentMethod: string;
  currency: string;
  shippingFee: number;
  customerEmail: string;
  customerName: string | null;
  status: string;
  reason: string;
  details: string | null;
  adminNote: string | null;
  createdAt: string;
  lines: { name: string; size: string | null; quantity: number; price: number }[];
  valueMinor: number;
}
interface Resp {
  returns: Ret[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
}

const STATUSES = ['REQUESTED', 'APPROVED', 'RECEIVED', 'REFUNDED', 'REJECTED', 'CLOSED'];

export default function AdminReturnsPage() {
  const adminHref = useAdminHref();
  const toast = useToast();
  const [status, setStatus] = useState('REQUESTED');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const lock = useRef(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>({});
  const [ship, setShip] = useState<Record<string, boolean>>({});
  const [amount, setAmount] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await adminApi<Resp>(`/api/admin/returns?page=${page}&pageSize=20${status ? `&status=${status}` : ''}`));
      setError('');
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [page, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (r: Ret, body: Record<string, unknown>, okMsg: string) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(`${r.id}:${body.action}`);
    try {
      await adminApi(`/api/admin/returns/${r.id}`, { body });
      toast.show(okMsg);
      await load();
    } catch (e) {
      toast.show(errText(e), false);
      await load();
    } finally {
      lock.current = false;
      setBusy('');
    }
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <AdminShell title="Returns">
      {toast.node}
      <div className="flex flex-wrap gap-2 mb-5">
        {STATUSES.map((s) => (
          <button key={s} type="button" onClick={() => (setStatus(s), setPage(1))} className={`px-3 py-2 text-[11px] font-mono uppercase font-bold border cursor-pointer ${status === s ? 'bg-white text-black border-white' : 'border-white/20 text-neutral-300 hover:border-white/50'}`}>
            {s.replace(/_/g, ' ')} {data?.counts[s] ? `(${data.counts[s]})` : ''}
          </button>
        ))}
      </div>

      {error && <ErrorBox message={error} onRetry={load} />}
      {loading && !data ? (
        <Spinner />
      ) : data && data.returns.length === 0 ? (
        <div className={`${cardCls} text-center text-xs font-mono text-neutral-400 py-10`}>No {status.toLowerCase()} returns.</div>
      ) : (
        <div className="space-y-4">
          {data?.returns.map((r) => {
            const b = (a: string) => busy === `${r.id}:${a}`;
            const amt = amount[r.id]?.trim() ? Number(amount[r.id]) : undefined;
            const amtBad = amt !== undefined && (!Number.isFinite(amt) || amt <= 0 || amt > r.valueMinor / 100 + r.shippingFee + 1e-9);
            return (
              <article key={r.id} className={cardCls}>
                <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                  <div>
                    <Link href={adminHref(`/orders/${r.orderId}`)} className="font-mono text-sm font-bold underline underline-offset-2">
                      {r.orderLabel}
                    </Link>
                    <p className="text-[11px] font-mono text-neutral-400">
                      {r.customerName || r.customerEmail} - requested {fmtDate(r.createdAt, true)} - {r.paymentMethod}
                    </p>
                  </div>
                  <Pill value={r.status} />
                </div>
                <p className="text-xs font-mono">
                  <span className="text-neutral-500">Reason:</span> {r.reason}
                </p>
                {r.details && <p className="text-xs font-sans text-neutral-300 mt-1 whitespace-pre-line">&ldquo;{r.details}&rdquo;</p>}
                <ul className="mt-3 text-xs font-mono text-neutral-300 space-y-1">
                  {r.lines.map((l, n) => (
                    <li key={n}>
                      {l.quantity} x {l.name} {l.size ? `(${sizeLabel(l.size)})` : ''} - {money(l.price, r.currency)} each
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs font-mono">
                  Items value: <strong>{moneyMinor(r.valueMinor, r.currency)}</strong>
                </p>
                {r.adminNote && <p className="mt-1 text-[11px] font-mono text-neutral-500">Note: {r.adminNote}</p>}

                {r.status === 'REQUESTED' && (
                  <div className="mt-4 pt-4 border-t border-white/10 space-y-2">
                    <input value={notes[r.id] || ''} onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))} maxLength={500} placeholder="Note to the customer (required to decline)" className={inputCls} />
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={!!busy} onClick={() => act(r, { action: 'approve', note: notes[r.id]?.trim() || undefined }, 'Return approved. The customer was e-mailed.')} className={btnPrimary}>
                        {b('approve') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Approve
                      </button>
                      <button type="button" disabled={!!busy || (notes[r.id] || '').trim().length < 3} onClick={() => act(r, { action: 'reject', note: notes[r.id].trim() }, 'Return declined.')} className={btnDanger}>
                        {b('reject') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Decline
                      </button>
                    </div>
                  </div>
                )}

                {r.status === 'APPROVED' && (
                  <div className="mt-4 pt-4 border-t border-white/10 flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-xs font-mono cursor-pointer">
                      <input type="checkbox" checked={restock[r.id] ?? true} onChange={(e) => setRestock((x) => ({ ...x, [r.id]: e.target.checked }))} /> Put the items back in stock
                    </label>
                    <button type="button" disabled={!!busy} onClick={() => act(r, { action: 'receive', restock: restock[r.id] ?? true }, 'Marked as received.')} className={btnPrimary}>
                      {b('receive') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Parcel received
                    </button>
                  </div>
                )}

                {r.status === 'RECEIVED' && (
                  <div className="mt-4 pt-4 border-t border-white/10 space-y-2">
                    <input value={amount[r.id] || ''} onChange={(e) => setAmount((x) => ({ ...x, [r.id]: e.target.value }))} inputMode="decimal" placeholder={`Refund amount in ${r.currency} (empty = items value${ship[r.id] ? ' + shipping' : ''})`} className={inputCls} />
                    {amtBad && <p className="text-[11px] font-mono text-red-400">That amount is higher than the order allows.</p>}
                    <label className="flex items-center gap-2 text-xs font-mono cursor-pointer">
                      <input type="checkbox" checked={!!ship[r.id]} onChange={(e) => setShip((x) => ({ ...x, [r.id]: e.target.checked }))} /> Also refund the shipping fee ({money(r.shippingFee, r.currency)})
                    </label>
                    {r.paymentMethod === 'COD' && <p className="text-[11px] font-mono text-amber-300">COD order: this creates a manual refund. Pay the customer by UPI / bank, then mark it paid on the order page.</p>}
                    <button type="button" disabled={!!busy || amtBad} onClick={() => act(r, { action: 'refund', ...(amt !== undefined ? { amount: amt } : {}), includeShipping: !!ship[r.id] }, 'Refund started.')} className={btnDanger}>
                      {b('refund') ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Refund
                    </button>
                  </div>
                )}
              </article>
            );
          })}

          <div className="flex items-center justify-between text-xs font-mono text-neutral-400">
            <span>
              {data?.total} return(s) - page {data?.page} of {pages}
            </span>
            <div className="flex gap-2">
              <button type="button" className={btnGhost} disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
                Previous
              </button>
              <button type="button" className={btnGhost} disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}
