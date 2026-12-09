'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Search } from 'lucide-react';
import AdminShell, { ErrorBox, Pill, Spinner, adminApi, btnGhost, cardCls, errText, inputCls } from '@/components/admin/AdminShell';
import { useAdminHref } from '@/components/admin/AdminBaseContext';
import { fmtDate, money } from '@/lib/clientFormat';

interface Row {
  id: string;
  label: string;
  createdAt: string;
  status: string;
  paymentMethod: string;
  paymentGateway: string | null;
  region: string;
  currency: string;
  totalAmount: number;
  refundedAmount: number;
  customerName: string | null;
  customerEmail: string;
  customerPhone: string | null;
  units: number;
  awb: string | null;
  courier: string | null;
  flags: { review: boolean; refundNeeded: boolean; manualRefundDue: boolean; refundFailed: boolean };
}
interface Resp {
  orders: Row[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
  attention: number;
}

const STATUSES = ['PENDING', 'PAID', 'COD_PLACED', 'CRAFTING', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED', 'REFUNDED', 'PAYMENT_REVIEW', 'RTO'];

export default function AdminOrdersPage() {
  const adminHref = useAdminHref();
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [status, setStatus] = useState('');
  const [region, setRegion] = useState('');
  const [payment, setPayment] = useState('');
  const [attention, setAttention] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Resp | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setQDebounced(q.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ page: String(page), pageSize: '25' });
      if (qDebounced) p.set('q', qDebounced);
      if (status) p.set('status', status);
      if (region) p.set('region', region);
      if (payment) p.set('payment', payment);
      if (attention) p.set('attention', '1');
      const r = await adminApi<Resp>(`/api/admin/orders?${p.toString()}`);
      if (my === seq.current) setData(r);
    } catch (e) {
      if (my === seq.current) setError(errText(e));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [page, qDebounced, status, region, payment, attention]);

  useEffect(() => {
    void load();
  }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const filtersOn = !!(qDebounced || status || region || payment || attention);

  return (
    <AdminShell
      title="Orders"
      actions={
        <button type="button" onClick={() => (setAttention((a) => !a), setPage(1))} className={`${btnGhost} ${attention ? '!bg-red-700 !border-red-700' : ''}`}>
          <AlertTriangle className="w-3.5 h-3.5" /> Needs attention{data ? ` (${data.attention})` : ''}
        </button>
      }
    >
      <div className="space-y-4">
        <div className={`${cardCls} grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3`}>
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order no., e-mail, name, phone, AWB, payment id" aria-label="Search orders" className={`${inputCls} pl-9`} />
          </div>
          <select value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status" className={inputCls}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
                {data?.counts[s] ? ` (${data.counts[s]})` : ''}
              </option>
            ))}
          </select>
          <select value={region} onChange={(e) => (setRegion(e.target.value), setPage(1))} aria-label="Store" className={inputCls}>
            <option value="">Both stores</option>
            <option value="IN">.in (India)</option>
            <option value="GLOBAL">.com (Global)</option>
          </select>
          <select value={payment} onChange={(e) => (setPayment(e.target.value), setPage(1))} aria-label="Payment" className={inputCls}>
            <option value="">Online + COD</option>
            <option value="ONLINE">Online only</option>
            <option value="COD">COD only</option>
          </select>
        </div>

        {error && <ErrorBox message={error} onRetry={load} />}

        {loading && !data ? (
          <Spinner text="Loading orders..." />
        ) : data && data.orders.length === 0 ? (
          <div className={`${cardCls} text-center text-xs font-mono text-neutral-400 py-10`}>{filtersOn ? 'No orders match these filters.' : 'No orders yet. They appear here the moment a customer checks out.'}</div>
        ) : data ? (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs font-mono">
                <thead>
                  <tr className="text-left text-[10px] uppercase text-neutral-500 border-b border-white/10">
                    <th className="py-2 pr-3">Order</th>
                    <th className="pr-3">Customer</th>
                    <th className="pr-3">Store / pay</th>
                    <th className="pr-3 text-right">Total</th>
                    <th className="pr-3">Status</th>
                    <th>Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {data.orders.map((o) => (
                    <tr key={o.id} className="border-b border-white/5 hover:bg-white/5">
                      <td className="py-2.5 pr-3">
                        <Link href={adminHref(`/orders/${o.id}`)} className="font-bold underline underline-offset-2">
                          {o.label}
                        </Link>
                        <span className="block text-[10px] text-neutral-500">{fmtDate(o.createdAt, true)}</span>
                      </td>
                      <td className="pr-3">
                        <span className="block">{o.customerName || '-'}</span>
                        <span className="block text-[10px] text-neutral-500">{o.customerEmail}</span>
                      </td>
                      <td className="pr-3">
                        <span className="block">{o.region === 'IN' ? '.in' : '.com'} - {o.paymentMethod}</span>
                        <span className="block text-[10px] text-neutral-500">{o.units} item(s){o.awb ? ` - ${o.awb}` : ''}</span>
                      </td>
                      <td className="pr-3 text-right font-bold">
                        {money(o.totalAmount, o.currency)}
                        {o.refundedAmount > 0 && <span className="block text-[10px] font-normal text-neutral-500">refunded {money(o.refundedAmount, o.currency)}</span>}
                      </td>
                      <td className="pr-3">
                        <Pill value={o.status} />
                      </td>
                      <td>
                        <Flags f={o.flags} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="md:hidden space-y-3">
              {data.orders.map((o) => (
                <li key={o.id}>
                  <Link href={adminHref(`/orders/${o.id}`)} className={`${cardCls} block`}>
                    <div className="flex items-start justify-between gap-3">
                      <span className="font-mono text-sm font-bold">{o.label}</span>
                      <Pill value={o.status} />
                    </div>
                    <p className="text-[11px] font-mono text-neutral-400 mt-1">
                      {o.customerName || o.customerEmail} - {o.region === 'IN' ? '.in' : '.com'} - {o.paymentMethod}
                    </p>
                    <div className="flex items-center justify-between mt-2 text-xs font-mono">
                      <span className="font-bold">{money(o.totalAmount, o.currency)}</span>
                      <span className="text-neutral-500">{fmtDate(o.createdAt)}</span>
                    </div>
                    <div className="mt-2">
                      <Flags f={o.flags} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>

            <div className="flex items-center justify-between gap-3 text-xs font-mono text-neutral-400 pt-2">
              <span>
                {data.total} order(s) - page {data.page} of {pages}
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
          </>
        ) : null}
      </div>
    </AdminShell>
  );
}

function Flags({ f }: { f: Row['flags'] }) {
  const list = [
    f.review && 'Payment review',
    f.refundNeeded && 'Refund needed',
    f.manualRefundDue && 'COD refund due',
    f.refundFailed && 'Refund failed',
  ].filter(Boolean) as string[];
  if (list.length === 0) return <span className="text-neutral-600">-</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {list.map((x) => (
        <span key={x} className="px-1.5 py-0.5 text-[10px] bg-red-950 border border-red-800 text-red-200 whitespace-nowrap">
          {x}
        </span>
      ))}
    </span>
  );
}
