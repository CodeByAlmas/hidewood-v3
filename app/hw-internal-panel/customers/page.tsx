'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import AdminShell, { ErrorBox, Pill, Spinner, adminApi, btnDanger, btnGhost, btnPrimary, cardCls, errText, inputCls, useToast } from '@/components/admin/AdminShell';
import { useAdminHref } from '@/components/admin/AdminBaseContext';
import { fmtDate, money, prettyPhone } from '@/lib/clientFormat';

interface Cust {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  codBlocked: boolean;
  codFailures: number;
  isBlocked: boolean;
  deletedAt: string | null;
  orders: number;
}
interface Detail extends Omit<Cust, 'orders'> {
  orders: { id: string; label: string; status: string; totalAmount: number; currency: string; paymentMethod: string; createdAt: string }[];
}

function CustomersInner() {
  const adminHref = useAdminHref();
  const sp = useSearchParams();
  const toast = useToast();
  const [q, setQ] = useState(sp.get('q') || '');
  const [qd, setQd] = useState(sp.get('q') || '');
  const [flag, setFlag] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Cust[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const pageSize = 25;

  useEffect(() => {
    const t = setTimeout(() => (setQd(q.trim()), setPage(1)), 350);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(async () => {
    try {
      const p = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (qd) p.set('q', qd);
      if (flag) p.set('flag', flag);
      const r = await adminApi<{ customers: Cust[]; total: number }>(`/api/admin/customers?${p}`);
      setRows(r.customers);
      setTotal(r.total);
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }, [page, qd, flag]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    setDetail(null);
    try {
      setDetail((await adminApi<{ customer: Detail }>(`/api/admin/customers/${id}`)).customer);
    } catch (e) {
      toast.show(errText(e), false);
    }
  };

  const patch = async (id: string, body: Record<string, unknown>, okMsg: string) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await adminApi(`/api/admin/customers/${id}`, { method: 'PATCH', body });
      toast.show(okMsg);
      await load();
      setDetail((await adminApi<{ customer: Detail }>(`/api/admin/customers/${id}`)).customer);
    } catch (e) {
      toast.show(errText(e), false);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <AdminShell title="Customers">
      {toast.node}
      <div className={`${cardCls} grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5`}>
        <div className="relative sm:col-span-2">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="E-mail, name or phone" aria-label="Search customers" className={`${inputCls} pl-9`} />
        </div>
        <select value={flag} onChange={(e) => (setFlag(e.target.value), setPage(1))} aria-label="Filter" className={inputCls}>
          <option value="">All customers</option>
          <option value="cod-blocked">COD blocked</option>
          <option value="blocked">Account blocked</option>
        </select>
      </div>

      {error && <ErrorBox message={error} onRetry={load} />}
      {rows === null ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <div className={`${cardCls} text-center text-xs font-mono text-neutral-400 py-10`}>No customers found.</div>
      ) : (
        <ul className="space-y-3">
          {rows.map((c) => (
            <li key={c.id} className={cardCls}>
              <button type="button" onClick={() => openDetail(c.id)} className="w-full text-left cursor-pointer">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block text-sm font-bold truncate">{c.name || c.email}</span>
                    <span className="block text-[11px] font-mono text-neutral-400 truncate">
                      {c.email}
                      {c.phone ? ` - ${prettyPhone(c.phone)}` : ''}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-neutral-400">
                    {c.isBlocked && <span className="px-1.5 py-0.5 bg-red-950 border border-red-800 text-red-200">Blocked</span>}
                    {c.codBlocked && <span className="px-1.5 py-0.5 bg-amber-950 border border-amber-800 text-amber-200">COD blocked</span>}
                    {c.deletedAt && <span className="px-1.5 py-0.5 bg-neutral-800">Deleted</span>}
                    <span>{c.orders} order(s)</span>
                    <span>joined {fmtDate(c.createdAt)}</span>
                  </span>
                </div>
              </button>

              {open === c.id && (
                <div className="mt-4 pt-4 border-t border-white/10 space-y-4">
                  {!detail ? (
                    <Spinner />
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-2 items-center">
                        <span className="text-[11px] font-mono text-neutral-400">COD failures: {detail.codFailures}. Last login: {detail.lastLoginAt ? fmtDate(detail.lastLoginAt, true) : 'never'}.</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={busy} className={detail.codBlocked ? btnPrimary : btnGhost} onClick={() => patch(c.id, { codBlocked: !detail.codBlocked }, detail.codBlocked ? 'COD allowed again.' : 'COD blocked for this customer.')}>
                          {detail.codBlocked ? 'Allow COD again' : 'Block COD'}
                        </button>
                        {detail.codFailures > 0 && (
                          <button type="button" disabled={busy} className={btnGhost} onClick={() => patch(c.id, { resetCodFailures: true }, 'COD failures reset.')}>
                            Reset COD failures
                          </button>
                        )}
                        <button type="button" disabled={busy} className={detail.isBlocked ? btnPrimary : btnDanger} onClick={() => patch(c.id, { isBlocked: !detail.isBlocked }, detail.isBlocked ? 'Account unblocked.' : 'Account blocked and signed out everywhere.')}>
                          {detail.isBlocked ? 'Unblock account' : 'Block account'}
                        </button>
                      </div>
                      {detail.orders.length > 0 ? (
                        <ul className="text-xs font-mono divide-y divide-white/10">
                          {detail.orders.map((o) => (
                            <li key={o.id} className="py-2 flex items-center justify-between gap-3">
                              <Link href={adminHref(`/orders/${o.id}`)} className="underline">
                                {o.label}
                              </Link>
                              <span className="text-neutral-400">{fmtDate(o.createdAt)}</span>
                              <span>{money(o.totalAmount, o.currency)}</span>
                              <Pill value={o.status} />
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-xs font-mono text-neutral-500">No orders yet.</p>
                      )}
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {rows && rows.length > 0 && (
        <div className="flex items-center justify-between text-xs font-mono text-neutral-400 pt-4">
          <span>
            {total} customer(s) - page {page} of {pages}
          </span>
          <div className="flex gap-2">
            <button type="button" className={btnGhost} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </button>
            <button type="button" className={btnGhost} disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
              Next
            </button>
          </div>
        </div>
      )}
    </AdminShell>
  );
}

export default function AdminCustomersPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <CustomersInner />
    </Suspense>
  );
}
