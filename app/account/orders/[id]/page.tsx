'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, CheckCircle2, ExternalLink, FileText, Loader2, Package, RotateCcw, Truck } from 'lucide-react';
import { api, ApiError, loginUrl } from '@/lib/clientApi';
import { fmtDate, money, prettyPhone, sizeLabel } from '@/lib/clientFormat';
import { refundInfo, returnInfo, statusInfo } from '@/lib/orderStatus';
import StatusChip, { Chip } from '@/components/account/StatusChip';

// must match RETURN_REASONS in lib/returns.ts (the server validates the exact text)
const RETURN_REASONS = [
  'Product is defective or damaged',
  'Wrong item received',
  'Size / fit is not right',
  'Item is different from the photos',
  'Changed my mind',
  'Other',
] as const;

interface OrderView {
  id: string;
  orderNumber: string;
  status: string;
  region: string;
  paymentMethod: string;
  paymentGateway: string | null;
  currency: string;
  subtotal: number;
  discount: number;
  couponCode: string | null;
  shippingFee: number;
  codFee: number;
  totalAmount: number;
  refundedAmount: number;
  shippingAddr: { name?: string; phone?: string; address?: string; city?: string; state?: string; pincode?: string; country?: string } | null;
  courier: string | null;
  awb: string | null;
  trackingUrl: string | null;
  createdAt: string;
  paidAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  expiresAt: string | null;
  canCancel: boolean;
  canReturn: boolean;
  returnDeadline: string | null;
  items: { id: string; productId: string; name: string; size: string; color: string | null; price: number; quantity: number; image: string; returnedQty: number }[];
  timeline: { type: string; title: string; detail: string | null; at: string }[];
  invoices: { id: string; number: string; kind: string; issuedAt: string }[];
  returns: { id: string; status: string; reason: string; createdAt: string }[];
  refunds: { amount: number; status: string; createdAt: string; processedAt: string | null }[];
}

const INVOICE_KIND: Record<string, string> = { TAX_INVOICE: 'Tax invoice', EXPORT_INVOICE: 'Export invoice', CREDIT_NOTE: 'Credit note' };

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-black/10 p-4 sm:p-6">
      <h2 className="font-mono text-xs uppercase font-bold pb-3 mb-4 border-b border-black/10">{title}</h2>
      {children}
    </section>
  );
}

export default function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState('');
  const polls = useRef(0);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const r = await api<{ order: OrderView }>(`/api/account/orders/${encodeURIComponent(id)}`);
        setOrder(r.order);
        setError('');
        setNotFound(false);
      } catch (e) {
        const ae = e as ApiError;
        if (ae.status === 401) return router.replace(loginUrl(`/account/orders/${id}`));
        if (ae.status === 404) setNotFound(true);
        else if (!silent) setError(ae.message);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [id, router]
  );

  useEffect(() => {
    void load();
  }, [load]);

  // payment still being confirmed: look again every few seconds (for ~2 minutes)
  const waiting = order?.status === 'PENDING' || order?.status === 'PAYMENT_REVIEW';
  useEffect(() => {
    if (!waiting) return;
    polls.current = 0;
    const t = setInterval(() => {
      polls.current += 1;
      if (polls.current > 20) return clearInterval(t);
      void load(true);
    }, 6000);
    return () => clearInterval(t);
  }, [waiting, load]);

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-xs font-mono text-neutral-500 py-10">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading your order...
      </p>
    );
  }

  if (notFound) {
    return (
      <div className="bg-white border border-black/10 p-10 text-center font-mono">
        <AlertCircle className="w-10 h-10 mx-auto text-neutral-400 mb-3" />
        <p className="text-sm font-bold uppercase mb-2">Order not found</p>
        <p className="text-xs text-neutral-600 mb-5">This order does not exist or belongs to another account.</p>
        <Link href="/account/orders" className="inline-block bg-black text-white px-6 py-3 text-xs uppercase font-bold tracking-wider">
          My orders
        </Link>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div role="alert" className="p-4 bg-red-50 border border-red-200 text-red-700 text-xs font-mono">
        {error || 'We could not load this order.'}{' '}
        <button type="button" onClick={() => load()} className="underline font-bold cursor-pointer">
          Try again
        </button>
      </div>
    );
  }

  const st = statusInfo(order.status);
  const a = order.shippingAddr;
  const safeTracking = order.trackingUrl && /^https?:\/\//i.test(order.trackingUrl) ? order.trackingUrl : null;
  const cod = order.paymentMethod === 'COD';

  return (
    <div className="space-y-6">
      <Link href="/account/orders" className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase font-semibold text-neutral-600 hover:text-black">
        <ArrowLeft className="w-3.5 h-3.5" /> All orders
      </Link>

      {toast && (
        <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-mono flex gap-2 items-start">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />
          <span>{toast}</span>
        </div>
      )}

      <header className="border-2 border-black bg-white p-5 sm:p-6 shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="block text-[10px] font-mono uppercase text-neutral-500">Order</span>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">{order.orderNumber}</h1>
            <p className="text-[11px] font-mono text-neutral-500 mt-1">
              Placed {fmtDate(order.createdAt, true)} - {cod ? 'Cash on Delivery' : 'Paid online'}
            </p>
          </div>
          <StatusChip status={order.status} />
        </div>
        {st.hint && <p className="mt-4 text-xs font-sans text-neutral-700 leading-relaxed">{st.hint}</p>}
        {order.status === 'PENDING' && order.expiresAt && (
          <p className="mt-2 text-[11px] font-mono text-amber-800">
            Items are held for you until {fmtDate(order.expiresAt, true)}.{' '}
            <Link href="/cart" className="underline font-bold">
              Pay again from your bag
            </Link>
          </p>
        )}
        {waiting && (
          <p className="mt-3 text-[11px] font-mono text-neutral-500 flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin" /> This page updates automatically.
          </p>
        )}
      </header>

      {(order.awb || order.status === 'IN_TRANSIT' || order.status === 'DELIVERED') && (
        <Card title="Shipment">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
            <div className="flex items-start gap-3">
              <Truck className="w-5 h-5 shrink-0" />
              <div>
                <span className="block font-bold">{order.courier || 'Courier partner'}</span>
                {order.awb ? <span className="block text-neutral-600">Tracking number: {order.awb}</span> : <span className="block text-neutral-600">Tracking details will appear here shortly.</span>}
                {order.deliveredAt && <span className="block text-neutral-600">Delivered {fmtDate(order.deliveredAt)}</span>}
              </div>
            </div>
            {safeTracking && (
              <a href={safeTracking} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 bg-black text-white px-4 py-2.5 uppercase font-bold tracking-wider hover:bg-neutral-800">
                Track shipment <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </Card>
      )}

      <Card title={`Items (${order.items.reduce((n, i) => n + i.quantity, 0)})`}>
        <ul className="divide-y divide-black/10">
          {order.items.map((i) => (
            <li key={i.id} className="py-3 first:pt-0 last:pb-0 flex gap-3">
              <div className="w-16 h-20 bg-neutral-100 border border-black/10 shrink-0 overflow-hidden">
                {i.image ? <img src={i.image} alt={i.name} loading="lazy" className="w-full h-full object-cover" /> : <Package className="w-5 h-5 m-auto mt-6 text-neutral-400" />}
              </div>
              <div className="flex-1 min-w-0 text-xs font-mono">
                <span className="block font-bold uppercase font-sans text-sm">{i.name}</span>
                <span className="block text-neutral-500">
                  {i.size ? `Size ${sizeLabel(i.size)} - ` : ''}Qty {i.quantity} x {money(i.price, order.currency)}
                </span>
                {i.returnedQty > 0 && <span className="block text-amber-700">{i.returnedQty} returned / in return</span>}
              </div>
              <span className="text-xs font-mono font-bold whitespace-nowrap">{money(i.price * i.quantity, order.currency)}</span>
            </li>
          ))}
        </ul>

        <dl className="mt-5 pt-4 border-t border-black/10 space-y-1.5 text-xs font-mono">
          <div className="flex justify-between text-neutral-600">
            <dt>Subtotal</dt>
            <dd>{money(order.subtotal, order.currency)}</dd>
          </div>
          {order.discount > 0 && (
            <div className="flex justify-between text-emerald-700">
              <dt>Discount{order.couponCode ? ` (${order.couponCode})` : ''}</dt>
              <dd>-{money(order.discount, order.currency)}</dd>
            </div>
          )}
          <div className="flex justify-between text-neutral-600">
            <dt>Shipping</dt>
            <dd>{order.shippingFee === 0 ? 'FREE' : money(order.shippingFee, order.currency)}</dd>
          </div>
          {order.codFee > 0 && (
            <div className="flex justify-between text-neutral-600">
              <dt>COD handling fee</dt>
              <dd>{money(order.codFee, order.currency)}</dd>
            </div>
          )}
          <div className="flex justify-between text-sm font-sans font-black text-black pt-2 border-t border-black/10">
            <dt>{cod ? 'To pay on delivery' : 'Total'}</dt>
            <dd className="font-mono">{money(order.totalAmount, order.currency)}</dd>
          </div>
          {order.refundedAmount > 0 && (
            <div className="flex justify-between text-neutral-600">
              <dt>Refunded so far</dt>
              <dd>{money(order.refundedAmount, order.currency)}</dd>
            </div>
          )}
        </dl>
      </Card>

      {a && (
        <Card title="Delivery address">
          <address className="not-italic text-xs font-sans leading-relaxed text-neutral-700">
            <strong className="block text-black">{a.name}</strong>
            {a.address}
            <br />
            {[a.city, a.state, a.pincode].filter(Boolean).join(', ')}
            {a.country && a.country !== 'IN' ? `, ${a.country}` : ''}
            <br />
            <span className="font-mono">{prettyPhone(a.phone)}</span>
          </address>
        </Card>
      )}

      {order.timeline.length > 0 && (
        <Card title="Progress">
          <ol className="relative border-l border-black/20 ml-2 space-y-4">
            {order.timeline.map((e, n) => (
              <li key={n} className="pl-5 relative">
                <span className={`absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full ${n === order.timeline.length - 1 ? 'bg-black' : 'bg-neutral-400'}`} />
                <span className="block text-xs font-bold font-sans">{e.title}</span>
                {e.detail && <span className="block text-[11px] text-neutral-600 font-sans">{e.detail}</span>}
                <span className="block text-[10px] font-mono text-neutral-400">{fmtDate(e.at, true)}</span>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {order.invoices.length > 0 && (
        <Card title="Invoices">
          <ul className="space-y-2">
            {order.invoices.map((v) => (
              <li key={v.id}>
                <Link href={`/account/invoices/${v.id}`} className="inline-flex items-center gap-2 text-xs font-mono underline underline-offset-2 hover:text-neutral-600">
                  <FileText className="w-4 h-4" /> {INVOICE_KIND[v.kind] || 'Invoice'} {v.number} - {fmtDate(v.issuedAt)}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(order.returns.length > 0 || order.refunds.length > 0) && (
        <Card title="Returns & refunds">
          <ul className="space-y-3 text-xs font-mono">
            {order.returns.map((r) => {
              const ri = returnInfo(r.status);
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Return requested {fmtDate(r.createdAt)} - <span className="text-neutral-500">{r.reason}</span>
                  </span>
                  <Chip label={ri.label} tone={ri.tone} />
                </li>
              );
            })}
            {order.refunds.map((r, n) => {
              const fi = refundInfo(r.status);
              return (
                <li key={n} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Refund of <strong>{money(r.amount, order.currency)}</strong> - {fmtDate(r.processedAt || r.createdAt)}
                  </span>
                  <Chip label={fi.label} tone={fi.tone} />
                </li>
              );
            })}
          </ul>
          {cod && order.refunds.some((r) => r.status === 'MANUAL_DUE') && (
            <p className="mt-3 text-[11px] font-sans text-neutral-600 leading-relaxed">
              Because this was a Cash on Delivery order, we send your refund by bank transfer / UPI. We will contact you on your registered e-mail for the details.
            </p>
          )}
        </Card>
      )}

      {order.canReturn && <ReturnPanel order={order} onDone={(m) => (setToast(m), void load(true))} />}
      {order.canCancel && <CancelPanel order={order} onDone={(m) => (setToast(m), void load(true))} />}

      <p className="text-[11px] font-mono text-neutral-500">
        Need help with this order? <Link href="/contact" className="underline">Contact us</Link> and quote {order.orderNumber}. See our{' '}
        <Link href="/returns" className="underline">return policy</Link>.
      </p>
    </div>
  );
}

function CancelPanel({ order, onDone }: { order: OrderView; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const paidOnline = order.paymentMethod === 'ONLINE' && order.status !== 'PENDING';

  const submit = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const r = await api<{ ok: boolean; refunded?: boolean }>(`/api/account/orders/${order.id}/cancel`, { body: { reason: reason.trim() || undefined } });
      setOpen(false);
      onDone(r.refunded || paidOnline ? 'Your order was cancelled and your refund has been started. It reaches your original payment method in 5-7 business days.' : 'Your order was cancelled.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border border-black/10 p-4 sm:p-6">
      <h2 className="font-mono text-xs uppercase font-bold pb-3 mb-4 border-b border-black/10">Cancel this order</h2>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="border border-red-600 text-red-700 px-5 py-2.5 text-xs font-mono font-bold uppercase hover:bg-red-600 hover:text-white cursor-pointer">
          Cancel order
        </button>
      ) : (
        <div className="space-y-3">
          <p className="text-xs font-sans text-neutral-700 leading-relaxed">
            {order.status === 'PENDING'
              ? 'This releases the items we are holding for you. If you already paid, the payment is returned automatically.'
              : paidOnline
                ? `Your payment of ${money(order.totalAmount, order.currency)} will be refunded to your original payment method within 5-7 business days.`
                : 'No payment has been made for this order, so nothing needs to be refunded.'}
          </p>
          <textarea
            aria-label="Cancellation reason (optional)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            rows={2}
            placeholder="Reason (optional)"
            className="w-full border border-black/20 p-2.5 text-sm sm:text-xs font-sans focus:outline-none focus:border-black"
          />
          {error && (
            <p role="alert" className="text-xs font-mono text-red-600">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <button type="button" onClick={submit} disabled={busy} className="bg-red-600 text-white px-5 py-2.5 text-xs font-mono font-bold uppercase hover:bg-red-700 disabled:opacity-50 flex items-center gap-2 cursor-pointer">
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Yes, cancel my order
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={busy} className="border border-black/20 px-5 py-2.5 text-xs font-mono font-bold uppercase cursor-pointer">
              Keep order
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function ReturnPanel({ order, onDone }: { order: OrderView; onDone: (msg: string) => void }) {
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<string>(RETURN_REASONS[0]);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  const returnable = order.items.filter((i) => i.quantity - i.returnedQty > 0);
  const chosen = returnable.filter((i) => (qty[i.id] || 0) > 0).map((i) => ({ orderItemId: i.id, quantity: qty[i.id] }));

  const submit = async () => {
    if (lock.current) return;
    if (chosen.length === 0) return setError('Choose at least one item to return.');
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await api(`/api/account/orders/${order.id}/return`, { body: { items: chosen, reason, ...(details.trim() ? { details: details.trim() } : {}) } });
      setOpen(false);
      setQty({});
      onDone('Your return request was received. We will e-mail you the next steps shortly.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <section className="bg-white border border-black/10 p-4 sm:p-6">
      <h2 className="font-mono text-xs uppercase font-bold pb-3 mb-4 border-b border-black/10">Return items</h2>
      {!open ? (
        <>
          <p className="text-xs font-sans text-neutral-700 mb-3">
            You can return eligible items until <strong>{fmtDate(order.returnDeadline)}</strong>.
          </p>
          <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-2 border border-black px-5 py-2.5 text-xs font-mono font-bold uppercase hover:bg-black hover:text-white cursor-pointer">
            <RotateCcw className="w-3.5 h-3.5" /> Start a return
          </button>
        </>
      ) : (
        <div className="space-y-4">
          <ul className="space-y-3">
            {returnable.map((i) => {
              const max = i.quantity - i.returnedQty;
              return (
                <li key={i.id} className="flex items-center justify-between gap-3 text-xs font-mono">
                  <span className="min-w-0 truncate">
                    {i.name} {i.size ? `(${sizeLabel(i.size)})` : ''}
                  </span>
                  <select
                    value={qty[i.id] || 0}
                    onChange={(e) => setQty((q) => ({ ...q, [i.id]: Number(e.target.value) }))}
                    aria-label={`Quantity of ${i.name} to return`}
                    className="border border-black/20 p-2 text-xs bg-white"
                  >
                    {Array.from({ length: max + 1 }, (_, n) => (
                      <option key={n} value={n}>
                        {n === 0 ? 'Keep' : `Return ${n}`}
                      </option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
          <div>
            <label htmlFor="return-reason" className="block text-[10px] font-mono uppercase text-neutral-600 mb-1 font-semibold">Reason</label>
            <select id="return-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="w-full border border-black/20 p-2.5 text-sm sm:text-xs bg-white">
              {RETURN_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="return-details" className="block text-[10px] font-mono uppercase text-neutral-600 mb-1 font-semibold">Details (optional)</label>
            <textarea id="return-details" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1000} rows={3} className="w-full border border-black/20 p-2.5 text-sm sm:text-xs font-sans focus:outline-none focus:border-black" placeholder="Tell us what went wrong" />
          </div>
          {error && (
            <p role="alert" className="text-xs font-mono text-red-600">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <button type="button" onClick={submit} disabled={busy} className="bg-black text-white px-5 py-2.5 text-xs font-mono font-bold uppercase hover:bg-neutral-800 disabled:opacity-50 flex items-center gap-2 cursor-pointer">
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Submit return request
            </button>
            <button type="button" onClick={() => setOpen(false)} disabled={busy} className="border border-black/20 px-5 py-2.5 text-xs font-mono font-bold uppercase cursor-pointer">
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
