import type { Refund } from '@prisma/client';
import { prisma } from './prisma';
import { refundRazorpayPayment } from './gateways/razorpay';
import { refundStripePayment } from './gateways/stripe';
import { addEvent, lockOrder, toMinor } from './orderCore';
import { issueCreditNote } from './invoice';
import { alertAdmin, notifyRefund } from './notify/events';
import { money, orderLabel } from './format';

/**
 * Refunds.
 *  - Every refund is a row in `Refund` BEFORE we call the gateway, with a unique idempotency key =>
 *    a double click / retried request can never refund twice.
 *  - The amount is checked against what is still refundable under a row lock => concurrent refunds cannot exceed the order total.
 *  - Gateway answers 'processed' immediately or later via webhook; both end in finalizeRefund().
 *  - COD orders are refunded MANUALLY (bank/UPI transfer) - we only track them (status MANUAL_DUE).
 */
const isStray = (r: { idempotencyKey: string }) => r.idempotencyKey.startsWith('stray:');

export type RefundResult = { ok: true; refund: Refund } | { ok: false; error: string; refund?: Refund };

export async function createRefund(p: {
  orderId: string;
  amountMinor?: number; // omitted = everything still refundable
  reason: string;
  initiatedBy: 'CUSTOMER' | 'ADMIN' | 'SYSTEM';
  returnId?: string | null;
  key?: string;
}): Promise<RefundResult> {
  const prep = await prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, p.orderId);
    if (!o) return { error: 'Order not found' } as const;
    const refunds = await tx.refund.findMany({ where: { orderId: o.id } });
    const committed = refunds.filter((r) => r.status !== 'FAILED' && !isStray(r)).reduce((s, r) => s + toMinor(r.amount), 0);
    const refundable = toMinor(o.totalAmount) - committed;
    const amount = p.amountMinor ?? refundable;
    if (amount <= 0 || amount > refundable) {
      return { error: `Only ${money(refundable / 100, o.currency)} is still refundable for this order.` } as const;
    }
    const gateway = o.paymentMethod === 'COD' ? 'MANUAL' : (o.paymentGateway as 'RAZORPAY' | 'STRIPE');
    if (gateway === 'MANUAL') {
      if (!['DELIVERED', 'RTO'].includes(o.status) && !o.paidAt) return { error: 'This is a Cash on Delivery order: there is nothing to refund until the cash has been collected.' } as const;
    } else if (!o.paymentId) {
      return { error: 'No payment is recorded for this order.' } as const;
    }
    const key = p.key || `refund:${o.id}:${p.returnId || 'order'}:${amount}:${refunds.length}`;
    const existing = await tx.refund.findUnique({ where: { idempotencyKey: key } });
    if (existing) {
      if (existing.status !== 'FAILED') return { existing } as const;
      const gwKey = `${key}:retry:${refunds.length}:${Date.now()}`;
      const reset = await tx.refund.updateMany({
        where: { id: existing.id, status: 'FAILED' },
        data: {
          amount: amount / 100,
          gateway,
          status: gateway === 'MANUAL' ? 'MANUAL_DUE' : 'PENDING',
          reason: p.reason,
          initiatedBy: p.initiatedBy,
          gatewayRefundId: null,
          failureReason: null,
        },
      });
      if (reset.count === 0) {
        const latest = await tx.refund.findUniqueOrThrow({ where: { id: existing.id } });
        return { existing: latest } as const;
      }
      const retried = await tx.refund.findUniqueOrThrow({ where: { id: existing.id } });
      await addEvent(tx, o.id, 'REFUND_INITIATED', `Refund of ${money(amount / 100, o.currency)} retried`, {
        dedupeKey: `refund-retry:${retried.id}:${Date.now()}`,
      });
      return { refund: retried, order: o, amount, key: gwKey } as const;
    }
    const refund = await tx.refund.create({
      data: {
        orderId: o.id,
        returnId: p.returnId ?? null,
        amount: amount / 100,
        currency: o.currency,
        gateway,
        status: gateway === 'MANUAL' ? 'MANUAL_DUE' : 'PENDING',
        reason: p.reason,
        initiatedBy: p.initiatedBy,
        idempotencyKey: key,
      },
    });
    await addEvent(tx, o.id, 'REFUND_INITIATED', `Refund of ${money(amount / 100, o.currency)} started`, { dedupeKey: `refund-start:${refund.id}` });
    return { refund, order: o, amount, key } as const;
  });

  if (prep.error) return { ok: false, error: prep.error };
  if (prep.existing) return { ok: true, refund: prep.existing };
  const { refund, order: o, amount, key } = prep;

  if (refund.gateway === 'MANUAL') {
    await notifyRefund(o.id, refund.id, amount / 100, false);
    await alertAdmin(`Manual refund due: ${orderLabel(o.orderNumber)}`, [
      `Refund ${money(amount / 100, o.currency)} to ${o.customerEmail} by bank / UPI transfer (Cash on Delivery order).`,
      `Mark it as paid in Admin → Orders once done.`,
    ]);
    return { ok: true, refund };
  }

  try {
    let gatewayRefundId: string;
    let processed: boolean;
    if (refund.gateway === 'RAZORPAY') {
      const r = await refundRazorpayPayment(o.paymentId!, amount, key);
      gatewayRefundId = r.id;
      processed = r.status === 'processed';
    } else {
      const r = await refundStripePayment(o.paymentId!, amount, key);
      gatewayRefundId = r.id;
      processed = r.status === 'succeeded';
    }
    const saved = await prisma.refund.update({ where: { id: refund.id }, data: { gatewayRefundId } });
    if (processed) await finalizeRefund(refund.id);
    else await notifyRefund(o.id, refund.id, amount / 100, false);
    return { ok: true, refund: saved };
  } catch (e: any) {
    const failureReason = String(e?.message || e).slice(0, 300);
    const failed = await prisma.refund.update({ where: { id: refund.id }, data: { status: 'FAILED', failureReason } });
    await alertAdmin(`Refund FAILED: ${orderLabel(o.orderNumber)}`, [`${money(amount / 100, o.currency)} via ${refund.gateway}`, failureReason, 'Retry from Admin → Orders, or refund in the gateway dashboard.']);
    return { ok: false, error: `The payment gateway could not process the refund (${failureReason}). It has been logged - you can retry.`, refund: failed };
  }
}

/** Marks a refund as money-returned. Idempotent: calling it again (webhook replay) does nothing. */
export async function finalizeRefund(refundId: string, gatewayRefundId?: string): Promise<boolean> {
  const done = await prisma.$transaction(async (tx) => {
    const r = await tx.refund.findUnique({ where: { id: refundId } });
    if (!r) return null;
    const claim = await tx.refund.updateMany({
      where: { id: refundId, status: { in: ['PENDING', 'MANUAL_DUE', 'FAILED'] } },
      data: { status: 'PROCESSED', processedAt: new Date(), ...(gatewayRefundId ? { gatewayRefundId } : {}) },
    });
    if (claim.count === 0) return null;
    if (isStray(r)) return { r, stray: true as const };

    const o = await lockOrder(tx, r.orderId);
    if (!o) return null;
    const newRefundedMinor = toMinor(o.refundedAmount) + toMinor(r.amount);
    const full = newRefundedMinor >= toMinor(o.totalAmount);
    await tx.order.update({
      where: { id: o.id },
      data: { refundedAmount: newRefundedMinor / 100, ...(full ? { status: 'REFUNDED', refundNeeded: false } : {}) },
    });
    await addEvent(tx, o.id, 'REFUND_PROCESSED', `Refund of ${money(r.amount, o.currency)} processed`, { dedupeKey: `refund-done:${r.id}` });
    if (r.returnId) await tx.returnRequest.updateMany({ where: { id: r.returnId }, data: { status: 'REFUNDED', refundId: r.id } });
    return { r, stray: false as const };
  });
  if (!done) return false;
  if (!done.stray) {
    await issueCreditNote(done.r.orderId, done.r.id, toMinor(done.r.amount)).catch((e) => console.error('credit note failed', e?.message));
    await notifyRefund(done.r.orderId, done.r.id, done.r.amount, true);
  }
  return true;
}

export async function failRefund(gatewayRefundId: string, reason: string) {
  const r = await prisma.refund.findUnique({ where: { gatewayRefundId } });
  if (!r || r.status === 'PROCESSED') return;
  await prisma.refund.update({ where: { id: r.id }, data: { status: 'FAILED', failureReason: reason.slice(0, 300) } });
  await alertAdmin('A refund FAILED at the bank / gateway', [`Refund ${gatewayRefundId}: ${reason}`, 'Retry it from Admin → Orders.']);
}

/**
 * A refund event arrived from a gateway. Works for refunds we started AND refunds someone made by hand in the
 * Razorpay / Stripe dashboard, so the order always ends up in the right state.
 */
export async function recordGatewayRefund(p: {
  gateway: 'RAZORPAY' | 'STRIPE';
  paymentId: string;
  gatewayRefundId: string;
  amountMinor: number;
  processed: boolean;
}) {
  const known = await prisma.refund.findUnique({ where: { gatewayRefundId: p.gatewayRefundId } });
  if (known) {
    if (p.processed) await finalizeRefund(known.id);
    return;
  }
  const order = await prisma.order.findUnique({ where: { paymentId: p.paymentId }, select: { id: true } });
  if (!order) return; // a stray / duplicate payment refund we created ourselves, or an unrelated payment
  // our own refund whose gateway id we never saved (e.g. timeout)? attach to it instead of duplicating
  const mine = await prisma.refund.findFirst({
    where: { orderId: order.id, gatewayRefundId: null, status: { in: ['PENDING', 'FAILED'] }, amount: p.amountMinor / 100 },
    orderBy: { createdAt: 'desc' },
  });
  if (mine) {
    await prisma.refund.update({ where: { id: mine.id }, data: { gatewayRefundId: p.gatewayRefundId } });
    if (p.processed) await finalizeRefund(mine.id);
    return;
  }
  const o = await prisma.order.findUnique({ where: { id: order.id } });
  if (!o) return;
  const created = await prisma.refund.create({
    data: {
      orderId: o.id,
      amount: p.amountMinor / 100,
      currency: o.currency,
      gateway: p.gateway,
      status: 'PENDING',
      reason: 'Refunded from the payment gateway dashboard',
      initiatedBy: 'ADMIN',
      gatewayRefundId: p.gatewayRefundId,
      idempotencyKey: `ext:${p.gatewayRefundId}`,
    },
  });
  if (p.processed) await finalizeRefund(created.id);
}

/**
 * A payment that must not stay with us (second payment for an already-paid order, payment for an order the customer cancelled).
 * Refunded in full, tracked as a Refund row, never touches the order's own refunded amount.
 */
export async function refundStrayPayment(p: {
  orderId: string;
  gateway: 'RAZORPAY' | 'STRIPE';
  paymentId: string;
  amountMinor: number;
  currency: string;
  reason: string;
}): Promise<'REFUNDED' | 'NEEDS_MANUAL'> {
  const key = `stray:${p.paymentId}`;
  let refund = await prisma.refund.findUnique({ where: { idempotencyKey: key } });
  if (!refund) {
    try {
      refund = await prisma.refund.create({
        data: { orderId: p.orderId, amount: p.amountMinor / 100, currency: p.currency, gateway: p.gateway, status: 'PENDING', reason: p.reason, initiatedBy: 'SYSTEM', idempotencyKey: key },
      });
    } catch (e: any) {
      if (e?.code !== 'P2002') throw e;
      refund = await prisma.refund.findUnique({ where: { idempotencyKey: key } });
    }
  }
  if (refund?.status === 'PROCESSED') return 'REFUNDED';
  try {
    const r = p.gateway === 'RAZORPAY' ? await refundRazorpayPayment(p.paymentId, undefined, key) : await refundStripePayment(p.paymentId, undefined, key);
    await prisma.refund.update({ where: { id: refund!.id }, data: { gatewayRefundId: r.id } });
    const processed = 'status' in r && (r.status === 'processed' || r.status === 'succeeded');
    if (processed) await finalizeRefund(refund!.id);
    return 'REFUNDED';
  } catch (e: any) {
    const failureReason = String(e?.message || e).slice(0, 300);
    await prisma.refund.update({ where: { id: refund!.id }, data: { status: 'FAILED', failureReason } });
    await prisma.order.update({ where: { id: p.orderId }, data: { refundNeeded: true } });
    await alertAdmin('Extra payment needs a MANUAL refund', [`Payment ${p.paymentId} (${p.gateway}) for order ${p.orderId}: ${p.reason}`, failureReason]);
    return 'NEEDS_MANUAL';
  }
}
