'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, ExternalLink, FileText, Loader2 } from 'lucide-react';
import AdminShell, { ErrorBox, Pill, Spinner, adminApi, btnDanger, btnGhost, btnPrimary, cardCls, errText, inputCls, labelCls, useToast } from '@/components/admin/AdminShell';
import { useAdminHref } from '@/components/admin/AdminBaseContext';
import { fmtDate, money, moneyMinor, prettyPhone, sizeLabel } from '@/lib/clientFormat';

interface Detail {
  order: Record<string, any> & { id: string; label: string; status: string; currency: string; totalAmount: number };
  items: { id: string; name: string; size: string | null; color: string | null; price: number; quantity: number; image: string; returnedQty: number }[];
  events: { id: string; type: string; title: string; detail: string | null; visible: boolean; createdAt: string }[];
  refunds: { id: string; amount: number; status: string; reason: string | null; createdAt: string; processedAt: string | null; failureReason?: string | null }[];
  returns: { id: string; status: string; reason: string; createdAt: string }[];
  invoices: { id: string; number: string; kind: string; issuedAt: string }[];
  customer: { id: string; email: string; name: string | null; codBlocked: boolean; codFailures: number; isBlocked: boolean } | null;
  refundableMinor: number;
  shiprocket: boolean;
  missingInvoice: boolean;
  actions: { ship: boolean; manualShip: boolean; cancel: boolean; refund: boolean; acceptPayment: boolean; markDelivered: boolean; markRto: boolean };
}

const KIND: Record<string, string> = { TAX_INVOICE: 'Tax invoice', EXPORT_INVOICE: 'Export invoice', CREDIT_NOTE: 'Credit note' };

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 border-b border-white/5 text-xs font-mono">
      <dt className="text-neutral-500 shrink-0">{k}</dt>
      <dd className="text-right break-all">{children}</dd>
    </div>
  );
}

function ConfirmAction({
  k,
  activeConfirm,
  busy,
  label,
  onYes,
  onCancel,
  danger,
}: {
  k: string;
  activeConfirm: string;
  busy: string;
  label: string;
  onYes: () => void;
  onCancel: () => void;
  danger?: boolean;
}) {
  if (activeConfirm !== k) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs font-mono">
      <span className="text-amber-300">{label}</span>
      <button type="button" onClick={onYes} disabled={!!busy} className={danger ? btnDanger : btnPrimary}>
        {busy === k ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Yes, do it
      </button>
      <button type="button" onClick={onCancel} disabled={!!busy} className={btnGhost}>
        No
      </button>
    </span>
  );
}

export default function AdminOrderDetailPage() {
  const adminHref = useAdminHref();
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState('');
  const lock = useRef(false);

  // action forms
  const [courier, setCourier] = useState('');
  const [awb, setAwb] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [acceptNote, setAcceptNote] = useState('');
  const [note, setNote] = useState('');
  const [refs, setRefs] = useState<Record<string, string>>({});

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        setD(await adminApi<Detail>(`/api/admin/orders/${encodeURIComponent(id)}`));
        setError('');
      } catch (e) {
        setError(errText(e));
      } finally {
        setLoading(false);
      }
    },
    [id]
  );

  useEffect(() => {
    void load();
  }, [load]);

  /** One action at a time; the buttons stay locked until the server answered. */
  const run = async (key: string, body: Record<string, unknown>, okMsg: string, after?: () => void) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(key);
    try {
      await adminApi(`/api/admin/orders/${id}`, { body });
      toast.show(okMsg);
      setConfirm('');
      after?.();
      await load(true);
    } catch (e) {
      toast.show(errText(e), false);
      await load(true); // the order may have changed meanwhile
    } finally {
      lock.current = false;
      setBusy('');
    }
  };

  const o = d?.order;
  const cur = o?.currency || 'INR';
  const refundMax = d ? d.refundableMinor / 100 : 0;
  const amountNum = refundAmount.trim() === '' ? undefined : Number(refundAmount);
  const refundInvalid = amountNum !== undefined && (!Number.isFinite(amountNum) || amountNum <= 0 || amountNum > refundMax + 1e-9);
  const trackingBad = trackingUrl.trim() !== '' && !/^https?:\/\/\S+$/i.test(trackingUrl.trim());

  return (
    <AdminShell
      title={o ? `Order ${o.label}` : 'Order'}
      actions={
        <Link href={adminHref('/orders')} className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase text-neutral-400 hover:text-white">
          <ArrowLeft className="w-3.5 h-3.5" /> All orders
        </Link>
      }
    >
      {toast.node}
      {loading && !d ? (
        <Spinner text="Loading order..." />
      ) : error && !d ? (
        <ErrorBox message={error} onRetry={() => load()} />
      ) : d && o ? (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
          <div className="xl:col-span-2 space-y-5">
            {/* summary */}
            <section className={cardCls}>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-3">
                  <Pill value={o.status} />
                  <span className="text-[11px] font-mono text-neutral-400">
                    {o.region === 'IN' ? '.in store (India)' : '.com store (Global)'} - {o.paymentMethod === 'COD' ? 'Cash on Delivery' : `Online (${o.paymentGateway || 'gateway'})`}
                  </span>
                </div>
                <span className="text-lg font-mono font-black">{money(o.totalAmount, cur)}</span>
              </div>
              {o.refundNeeded && <p className="mb-3 p-2 bg-red-950 border border-red-800 text-red-200 text-xs font-mono">A refund is still owed on this order. Use the Refund action below.</p>}
              <dl>
                <Row k="Placed">{fmtDate(o.createdAt, true)}</Row>
                {o.paidAt && <Row k="Paid">{fmtDate(o.paidAt, true)}</Row>}
                {o.deliveredAt && <Row k="Delivered">{fmtDate(o.deliveredAt, true)}</Row>}
                <Row k="Subtotal">{money(o.subtotal, cur)}</Row>
                {o.discount > 0 && (
                  <Row k={`Discount${o.couponCode ? ` (${o.couponCode})` : ''}`}>-{money(o.discount, cur)}</Row>
                )}
                <Row k="Shipping">{money(o.shippingFee, cur)}</Row>
                {o.codFee > 0 && <Row k="COD fee">{money(o.codFee, cur)}</Row>}
                <Row k="Refunded so far">{money(o.refundedAmount || 0, cur)}</Row>
                {o.paymentId && <Row k="Payment id">{o.paymentId}</Row>}
                {o.gatewayOrderId && <Row k="Gateway order">{o.gatewayOrderId}</Row>}
                {o.fxRate && o.region !== 'IN' && <Row k={`FX rate used (1 USD = ${o.currency})`}>{String(o.fxRate)}</Row>}
              </dl>
            </section>

            {/* items */}
            <section className={cardCls}>
              <h2 className="font-mono text-xs uppercase font-bold mb-3">Items</h2>
              <ul className="divide-y divide-white/10">
                {d.items.map((i) => (
                  <li key={i.id} className="py-3 flex gap-3 items-center">
                    <div className="w-12 h-14 bg-white/5 shrink-0 overflow-hidden">{i.image ? <img src={i.image} alt="" loading="lazy" className="w-full h-full object-cover" /> : null}</div>
                    <div className="flex-1 min-w-0 text-xs font-mono">
                      <span className="block font-bold uppercase font-sans">{i.name}</span>
                      <span className="block text-neutral-400">
                        {i.size ? `Size ${sizeLabel(i.size)} - ` : ''}
                        {i.color ? `${i.color} - ` : ''}Qty {i.quantity} x {money(i.price, cur)}
                        {i.returnedQty > 0 ? ` - ${i.returnedQty} returned` : ''}
                      </span>
                    </div>
                    <span className="text-xs font-mono font-bold">{money(i.price * i.quantity, cur)}</span>
                  </li>
                ))}
              </ul>
            </section>

            {/* timeline */}
            <section className={cardCls}>
              <h2 className="font-mono text-xs uppercase font-bold mb-3">Timeline</h2>
              <ol className="border-l border-white/15 ml-1.5 space-y-3">
                {d.events.map((e) => (
                  <li key={e.id} className="pl-4 relative">
                    <span className={`absolute -left-[5px] top-1.5 w-2 h-2 rounded-full ${e.visible ? 'bg-emerald-400' : 'bg-neutral-500'}`} />
                    <span className="block text-xs font-bold">
                      {e.title} {!e.visible && <span className="ml-1 text-[9px] font-mono uppercase text-neutral-500">internal</span>}
                    </span>
                    {e.detail && <span className="block text-[11px] text-neutral-400 whitespace-pre-line">{e.detail}</span>}
                    <span className="block text-[10px] font-mono text-neutral-600">{fmtDate(e.createdAt, true)}</span>
                  </li>
                ))}
              </ol>
            </section>

            {/* Internal notes */}
            {o.adminNote && (
              <section className={cardCls}>
                <h2 className="font-mono text-xs uppercase font-bold mb-3">
                  Internal notes
                </h2>
                <p className="text-xs font-mono text-neutral-300 whitespace-pre-line break-words">
                  {o.adminNote}
                </p>
              </section>
            )}

          </div>

          <div className="space-y-5">
            {/* customer + address */}
            <section className={cardCls}>
              <h2 className="font-mono text-xs uppercase font-bold mb-3">Customer</h2>
              <p className="text-xs font-mono leading-relaxed">
                <strong className="block text-sm font-sans">{o.customerName || '-'}</strong>
                {o.customerEmail}
                <br />
                {o.customerPhone ? prettyPhone(o.customerPhone) : ''}
              </p>
              {d.customer && (
                <p className="mt-2 text-[11px] font-mono text-neutral-400">
                  {d.customer.isBlocked ? 'Account blocked. ' : ''}
                  {d.customer.codBlocked ? 'COD blocked. ' : ''}
                  COD failures: {d.customer.codFailures}.{' '}
                  <Link href={adminHref(`/customers?q=${encodeURIComponent(d.customer.email)}`)} className="underline">
                    Open customer
                  </Link>
                </p>
              )}
              {o.shippingAddr && (
                <address className="not-italic mt-4 pt-3 border-t border-white/10 text-xs font-mono text-neutral-300 leading-relaxed">
                  {o.shippingAddr.name}
                  <br />
                  {o.shippingAddr.address}
                  <br />
                  {[o.shippingAddr.city, o.shippingAddr.state, o.shippingAddr.pincode].filter(Boolean).join(', ')}
                  <br />
                  {o.shippingAddr.country}
                  <br />
                  {prettyPhone(o.shippingAddr.phone)}
                </address>
              )}
            </section>

            {/* shipment */}
            {(o.awb || o.courier) && (
              <section className={cardCls}>
                <h2 className="font-mono text-xs uppercase font-bold mb-3">Shipment</h2>
                <p className="text-xs font-mono">
                  {o.courier || 'Courier'} - AWB {o.awb || '-'}
                </p>
                {o.trackingUrl && /^https?:\/\//i.test(o.trackingUrl) && (
                  <a href={o.trackingUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-xs font-mono underline">
                    Tracking page <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </section>
            )}

            {/* ACTIONS */}
            <section className={`${cardCls} space-y-5`}>
              <h2 className="font-mono text-xs uppercase font-bold">Actions</h2>

              {d.actions.acceptPayment && (
                <div className="space-y-2 p-3 border border-red-800 bg-red-950/40">
                  <p className="text-xs font-mono text-red-200">Payment needs your review (amount or details did not match). Check the timeline, then either accept it or cancel + refund.</p>
                  <label className={labelCls}>Why you are accepting it (kept in the audit log)</label>
                  <input value={acceptNote} onChange={(e) => setAcceptNote(e.target.value)} maxLength={300} className={inputCls} placeholder="e.g. Verified in Razorpay dashboard" />
                  <button type="button" disabled={!!busy || acceptNote.trim().length < 3} onClick={() => run('accept', { action: 'accept-payment', note: acceptNote.trim() }, 'Payment accepted. The order is now confirmed.', () => setAcceptNote(''))} className={btnPrimary}>
                    {busy === 'accept' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Accept payment
                  </button>
                </div>
              )}

              {d.actions.ship && (
                <div className="space-y-2">
                  {!d.shiprocket && <p className="text-[11px] font-mono text-amber-300">Shiprocket is not configured on the server. Use manual shipping below.</p>}
                  {confirm === 'ship' ? (
                    <ConfirmAction k="ship" activeConfirm={confirm} busy={busy} onCancel={() => setConfirm('')} label="Create the Shiprocket shipment and assign a courier?" onYes={() => run('ship', { action: 'ship' }, 'Shipment created. AWB assigned.')} />
                  ) : (
                    <button type="button" disabled={!!busy || !d.shiprocket} onClick={() => setConfirm('ship')} className={btnPrimary}>
                      Ship with Shiprocket
                    </button>
                  )}
                </div>
              )}

              {d.actions.manualShip && (
                <div className="space-y-2 pt-1">
                  <label className={labelCls}>Ship manually (international / own courier)</label>
                  <input value={courier} onChange={(e) => setCourier(e.target.value)} maxLength={80} placeholder="Courier (e.g. DHL Express)" className={inputCls} />
                  <input value={awb} onChange={(e) => setAwb(e.target.value)} maxLength={60} placeholder="AWB / tracking number" className={inputCls} />
                  <input value={trackingUrl} onChange={(e) => setTrackingUrl(e.target.value)} maxLength={500} placeholder="Tracking link (optional, https://...)" className={inputCls} />
                  {trackingBad && <p className="text-[11px] font-mono text-red-400">The tracking link must start with http:// or https://</p>}
                  <button
                    type="button"
                    disabled={!!busy || courier.trim().length < 2 || awb.trim().length < 3 || trackingBad}
                    onClick={() =>
                      run('manual', { action: 'manual-ship', courier: courier.trim(), awb: awb.trim(), trackingUrl: trackingUrl.trim() }, 'Marked as shipped. The customer was notified.', () => (setCourier(''), setAwb(''), setTrackingUrl('')))
                    }
                    className={btnGhost}
                  >
                    {busy === 'manual' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Mark as shipped
                  </button>
                </div>
              )}

              {d.missingInvoice && (
                <div className="p-3 border border-amber-700/60 bg-amber-950/30 space-y-2">
                  <p className="text-[11px] font-mono text-amber-200">This dispatched/delivered order is missing a formal GST/export invoice.</p>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => run('issue-invoice', { action: 'issue-invoice' }, 'Invoice issued.')}
                    className={btnPrimary}
                  >
                    {busy === 'issue-invoice' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Issue Invoice
                  </button>
                </div>
              )}

              {(d.actions.markDelivered || d.actions.markRto) && (
                <div className="flex flex-wrap gap-2 items-center">
                  {d.actions.markDelivered && (confirm === 'delivered' ? <ConfirmAction k="delivered" activeConfirm={confirm} busy={busy} onCancel={() => setConfirm('')} label="Mark as delivered?" onYes={() => run('delivered', { action: 'mark-delivered' }, 'Marked as delivered.')} /> : <button type="button" disabled={!!busy} onClick={() => setConfirm('delivered')} className={btnGhost}>Mark delivered</button>)}
                  {d.actions.markRto && (confirm === 'rto' ? <ConfirmAction k="rto" activeConfirm={confirm} busy={busy} onCancel={() => setConfirm('')} danger label="Parcel is returning to us (RTO)?" onYes={() => run('rto', { action: 'mark-rto' }, 'Marked as returned to origin.')} /> : <button type="button" disabled={!!busy} onClick={() => setConfirm('rto')} className={btnGhost}>Mark RTO</button>)}
                </div>
              )}

              {d.actions.refund && (
                <div className="space-y-2 pt-1 border-t border-white/10">
                  <label className={labelCls}>Refund (max {moneyMinor(d.refundableMinor, cur)}; empty = full remaining amount)</label>
                  <input value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} inputMode="decimal" placeholder={`Amount in ${cur} (optional)`} className={inputCls} />
                  {refundInvalid && <p className="text-[11px] font-mono text-red-400">Enter an amount between 0 and {refundMax.toFixed(2)}.</p>}
                  <input value={refundReason} onChange={(e) => setRefundReason(e.target.value)} maxLength={200} placeholder="Reason (required)" className={inputCls} />
                  {confirm === 'refund' ? (
                    <ConfirmAction
                      k="refund"
                      activeConfirm={confirm}
                      busy={busy}
                      onCancel={() => setConfirm('')}
                      danger
                      label={`Refund ${amountNum !== undefined ? money(amountNum, cur) : moneyMinor(d.refundableMinor, cur)}?`}
                      onYes={() =>
                        run('refund', { action: 'refund', ...(amountNum !== undefined ? { amount: amountNum } : {}), reason: refundReason.trim() }, o.paymentMethod === 'COD' ? 'Refund recorded. Pay the customer manually, then mark it as paid.' : 'Refund sent to the gateway.', () => (setRefundAmount(''), setRefundReason('')))
                      }
                    />
                  ) : (
                    <button type="button" disabled={!!busy || refundInvalid || refundReason.trim().length < 3} onClick={() => setConfirm('refund')} className={btnDanger}>
                      Refund
                    </button>
                  )}
                </div>
              )}

              {d.actions.cancel && (
                <div className="space-y-2 pt-1 border-t border-white/10">
                  <label className={labelCls}>Cancel order (paid online orders are refunded automatically)</label>
                  <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} maxLength={200} placeholder="Reason (required)" className={inputCls} />
                  {confirm === 'cancel' ? (
                    <ConfirmAction k="cancel" activeConfirm={confirm} busy={busy} onCancel={() => setConfirm('')} danger label="Cancel this order and release the stock?" onYes={() => run('cancel', { action: 'cancel', reason: cancelReason.trim() }, 'Order cancelled.', () => setCancelReason(''))} />
                  ) : (
                    <button type="button" disabled={!!busy || cancelReason.trim().length < 3} onClick={() => setConfirm('cancel')} className={btnDanger}>
                      Cancel order
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-2 pt-1 border-t border-white/10">
                <label className={labelCls}>Internal note</label>
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Visible to admins only" className={inputCls} />
                <button type="button" disabled={!!busy || !note.trim()} onClick={() => run('note', { action: 'note', note: note.trim() }, 'Note added.', () => setNote(''))} className={btnGhost}>
                  Add note
                </button>
              </div>
            </section>

            {/* refunds */}
            {d.refunds.length > 0 && (
              <section className={cardCls}>
                <h2 className="font-mono text-xs uppercase font-bold mb-3">Refunds</h2>
                <ul className="space-y-3">
                  {d.refunds.map((r) => (
                    <li key={r.id} className="text-xs font-mono space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">{money(r.amount, cur)}</span>
                        <Pill value={r.status} />
                      </div>
                      <span className="block text-neutral-500">
                        {fmtDate(r.createdAt, true)}
                        {r.reason ? ` - ${r.reason}` : ''}
                      </span>
                      {r.status === 'MANUAL_DUE' && (
                        <div className="flex gap-2">
                          <input value={refs[r.id] || ''} onChange={(e) => setRefs((x) => ({ ...x, [r.id]: e.target.value }))} maxLength={120} placeholder="UPI / bank reference" className={inputCls} />
                          <button type="button" disabled={!!busy} onClick={() => run(`rp-${r.id}`, { action: 'refund-paid', refundId: r.id, reference: (refs[r.id] || '').trim() || undefined }, 'Marked as paid to the customer.')} className={btnPrimary}>
                            Paid
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {(d.returns.length > 0 || d.invoices.length > 0) && (
              <section className={cardCls}>
                {d.returns.length > 0 && (
                  <>
                    <h2 className="font-mono text-xs uppercase font-bold mb-2">Returns</h2>
                    <ul className="space-y-1.5 mb-4 text-xs font-mono">
                      {d.returns.map((r) => (
                        <li key={r.id} className="flex items-center justify-between gap-2">
                          <Link href={adminHref('/returns')} className="underline">
                            {fmtDate(r.createdAt)} - {r.reason}
                          </Link>
                          <Pill value={r.status} />
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {d.invoices.length > 0 && (
                  <>
                    <h2 className="font-mono text-xs uppercase font-bold mb-2">Invoices</h2>
                    <ul className="space-y-1.5 text-xs font-mono">
                      {d.invoices.map((v) => (
                        <li key={v.id}>
                          <Link href={adminHref(`/invoice/${v.id}`)} className="inline-flex items-center gap-1.5 underline">
                            <FileText className="w-3.5 h-3.5" /> {KIND[v.kind] || 'Invoice'} {v.number}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            )}
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}
