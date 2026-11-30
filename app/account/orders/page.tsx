'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Loader2, ShoppingBag } from 'lucide-react';
import { api } from '@/lib/clientApi';
import { fmtDate, money, sizeLabel } from '@/lib/clientFormat';
import StatusChip from '@/components/account/StatusChip';

interface OrderRow {
  id: string;
  orderNumber: string;
  status: string;
  region: string;
  paymentMethod: string;
  currency: string;
  totalAmount: number;
  createdAt: string;
  awb: string | null;
  courier: string | null;
  items: { name: string; size: string; quantity: number; image: string }[];
}

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const lock = useRef(false);

  const load = useCallback(async (after: string | null) => {
    if (lock.current) return;
    lock.current = true;
    setLoading(true);
    setError('');
    try {
      const r = await api<{ orders: OrderRow[]; nextCursor: string | null }>(`/api/account/orders?limit=10${after ? `&cursor=${encodeURIComponent(after)}` : ''}`);
      setOrders((prev) => (after ? [...prev, ...r.orders] : r.orders));
      setCursor(r.nextCursor);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <div>
      <h1 className="text-2xl sm:text-4xl font-black uppercase tracking-tighter leading-none mb-6">My orders</h1>

      {error && (
        <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 text-xs font-mono flex gap-2 items-start">
          <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
          <span>
            {error}{' '}
            <button type="button" onClick={() => load(orders.length ? cursor : null)} className="underline font-bold cursor-pointer">
              Try again
            </button>
          </span>
        </div>
      )}

      {!loading && !error && orders.length === 0 ? (
        <div className="bg-white border border-black/10 p-10 text-center">
          <ShoppingBag className="w-10 h-10 mx-auto stroke-[1] text-neutral-400 mb-3" />
          <p className="text-xs font-mono text-neutral-600 mb-4">You have not placed any orders yet.</p>
          <Link href="/products" className="inline-block bg-black text-white px-6 py-3 text-xs uppercase font-mono font-bold tracking-wider hover:bg-neutral-800">
            Explore collection
          </Link>
        </div>
      ) : (
        <ul className="space-y-4">
          {orders.map((o) => (
            <li key={o.id}>
              <Link href={`/account/orders/${o.id}`} className="block bg-white border border-black/10 hover:border-black transition-colors p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                  <div>
                    <span className="block text-xs font-mono font-bold">{o.orderNumber}</span>
                    <span className="block text-[11px] font-mono text-neutral-500">
                      {fmtDate(o.createdAt)} - {o.paymentMethod === 'COD' ? 'Cash on Delivery' : 'Paid online'}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="block text-sm font-mono font-bold mb-1">{money(o.totalAmount, o.currency)}</span>
                    <StatusChip status={o.status} />
                  </div>
                </div>
                <div className="flex gap-2 overflow-hidden">
                  {o.items.slice(0, 5).map((i, n) => (
                    <div key={n} className="w-14 h-16 bg-neutral-100 border border-black/10 shrink-0 overflow-hidden" title={`${i.name} (${sizeLabel(i.size)}) x${i.quantity}`}>
                      {i.image ? (
                        <img
                          src={i.image}
                          alt=""
                          loading="lazy"
                          className="w-full h-full object-cover"
                          onError={(e) => { e.currentTarget.style.display = 'none'; }}
                        />
                      ) : null}
                    </div>
                  ))}
                  {o.items.length > 5 && <span className="self-center text-[11px] font-mono text-neutral-500">+{o.items.length - 5} more</span>}
                </div>
                <p className="mt-3 text-xs text-neutral-700 leading-relaxed">
                  {o.items.slice(0, 2).map((i) => `${i.name} (${sizeLabel(i.size)}) x ${i.quantity}`).join(', ')}
                  {o.items.length > 2 ? `, +${o.items.length - 2} more` : ''}
                </p>
                {o.awb ? <p className="mt-3 text-[11px] font-mono text-neutral-500">Shipped via {o.courier || 'courier'} - tracking no. {o.awb}</p> : null}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {loading && (
        <p className="mt-6 flex items-center justify-center gap-2 text-xs font-mono text-neutral-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading...
        </p>
      )}
      {!loading && cursor && (
        <div className="mt-6 text-center">
          <button type="button" onClick={() => load(cursor)} className="border border-black px-6 py-3 text-xs font-mono font-bold uppercase hover:bg-black hover:text-white cursor-pointer">
            Load more orders
          </button>
        </div>
      )}
    </div>
  );
}
