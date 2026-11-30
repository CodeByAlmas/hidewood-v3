'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Loader2, MapPin, Package, User as UserIcon } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/clientApi';
import { firstName, fmtDate, money } from '@/lib/clientFormat';
import StatusChip from '@/components/account/StatusChip';

interface OrderRow {
  id: string;
  orderNumber: string;
  status: string;
  currency: string;
  totalAmount: number;
  createdAt: string;
  items: { name: string; size: string; quantity: number; image: string }[];
}

export default function AccountOverview() {
  const { user } = useAuth();
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api<{ orders: OrderRow[] }>('/api/account/orders?limit=3')
      .then((r) => alive && setOrders(r.orders))
      .catch(() => alive && (setFailed(true), setOrders([])));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl sm:text-4xl font-black uppercase tracking-tighter leading-none">Hello, {firstName(user)}</h1>
        <p className="text-xs font-mono text-neutral-500 mt-2">Track orders, download invoices and manage your details.</p>
      </div>

      <section className="border-2 border-black bg-white p-5 sm:p-6 shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
        <div className="flex items-center justify-between mb-4 font-mono text-xs uppercase font-bold">
          <span>Recent orders</span>
          <Link href="/account/orders" className="inline-flex items-center gap-1 underline underline-offset-2">
            All orders <ArrowRight className="w-3 h-3" />
          </Link>
        </div>
        {orders === null ? (
          <p className="flex items-center gap-2 text-xs font-mono text-neutral-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading...
          </p>
        ) : failed ? (
          <p className="text-xs font-mono text-red-600">We could not load your orders right now. Please refresh the page.</p>
        ) : orders.length === 0 ? (
          <div className="text-xs font-mono text-neutral-600">
            You have not placed an order yet.{' '}
            <Link href="/products" className="underline font-bold">
              Start shopping
            </Link>
          </div>
        ) : (
          <ul className="divide-y divide-black/10">
            {orders.map((o) => (
              <li key={o.id}>
                <Link href={`/account/orders/${o.id}`} className="flex items-center justify-between gap-3 py-3 hover:bg-neutral-50">
                  <span className="min-w-0">
                    <span className="block text-xs font-mono font-bold">{o.orderNumber}</span>
                    <span className="block text-[11px] font-mono text-neutral-500 truncate">
                      {fmtDate(o.createdAt)} - {o.items.map((i) => i.name).join(', ')}
                    </span>
                  </span>
                  <span className="text-right shrink-0">
                    <span className="block text-xs font-mono font-bold">{money(o.totalAmount, o.currency)}</span>
                    <StatusChip status={o.status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {[
          { href: '/account/orders', icon: Package, title: 'My orders', text: 'Status, tracking, returns' },
          { href: '/account/addresses', icon: MapPin, title: 'Addresses', text: 'Save places you ship to' },
          { href: '/account/profile', icon: UserIcon, title: 'Profile & privacy', text: 'Name, data export, delete' },
        ].map((c) => (
          <Link key={c.href} href={c.href} className="border border-black/10 bg-white p-4 hover:border-black transition-colors">
            <c.icon className="w-5 h-5 mb-2" />
            <span className="block text-xs font-mono font-bold uppercase">{c.title}</span>
            <span className="block text-[11px] font-mono text-neutral-500">{c.text}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
