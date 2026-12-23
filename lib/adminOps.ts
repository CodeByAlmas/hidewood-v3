import { prisma } from './prisma';
import { addEvent, lockOrder, note, stockLines } from './orderCore';
import { reserveStock } from './stock';
import { reclaimCoupon } from './coupons';
import { finalizeRefund } from './refunds';
import { notifyOrderPlaced } from './notify/events';

type R = { ok: true } | { ok: false; error: string };

/**
 * An order is in PAYMENT_REVIEW when the money that arrived did not match the order (wrong amount, currency or gateway).
 * If the admin has checked the payment and is happy with it, this turns the order into a normal paid order.
 */
export async function acceptReviewedPayment(orderId: string, why: string): Promise<R> {
  const res = await prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (!o) return { error: 'Order not found.' } as const;
    if (o.status !== 'PAYMENT_REVIEW') return { error: 'This order is not waiting for a payment review.' } as const;
    if (!o.paymentId) return { error: 'No payment is attached to this order.' } as const;
    if (o.stockReleased) {
      // Lock per-user order serialization BEFORE reserveStock so lock order matches placeOrder()
      // and markOrderPaid() (advisory lock -> stock rows -> coupon rows), preventing 40P01 deadlocks.
      if (o.userId) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('order:' || ${o.userId}))`;
      }
      const r = await reserveStock(tx, stockLines(o.items));
      if (!r.ok) return { error: 'The item is no longer in stock, so this order cannot be accepted. Cancel it and refund the customer instead.' } as const;
      const couponNote = await reclaimCoupon(tx, o.id);
      if (couponNote && !couponNote.reclaimed) {
        await addEvent(tx, o.id, 'COUPON_LIMIT_EXCEEDED', `Reviewed payment accepted after coupon ${couponNote.code} hit its limit`, { visible: false });
      }
    }
    await tx.order.update({
      where: { id: o.id },
      data: { status: 'PAID', paidAt: o.paidAt ?? new Date(), expiresAt: null, stockReleased: false, refundNeeded: false, adminNote: note(o.adminNote, `Payment accepted by admin: ${why}`) },
    });
    await addEvent(tx, o.id, 'PAID', 'Payment received', { dedupeKey: 'paid' });
    return { ok: true } as const;
  });
  if (res.error) return { ok: false, error: res.error };
  await notifyOrderPlaced(orderId).catch(() => {});
  return { ok: true };
}

/** Cash-on-delivery refunds are paid by bank / UPI transfer outside the system. This records that it has been done. */
export async function markManualRefundPaid(refundId: string, reference?: string, expectedOrderId?: string): Promise<R> {
  const r = await prisma.refund.findUnique({ where: { id: refundId } });
  if (!r || (expectedOrderId && r.orderId !== expectedOrderId)) return { ok: false, error: 'Refund not found.' };
  if (r.gateway !== 'MANUAL' || r.status !== 'MANUAL_DUE') return { ok: false, error: 'Only a manual refund that is still due can be marked as paid.' };
  const done = await finalizeRefund(refundId);
  if (!done) return { ok: false, error: 'This refund was already completed.' };
  await prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, r.orderId);
    if (o) await tx.order.update({ where: { id: o.id }, data: { adminNote: note(o.adminNote, `Manual refund paid${reference ? ` (ref ${reference})` : ''}.`) } });
  });
  return { ok: true };
}

export async function addAdminNote(orderId: string, text: string): Promise<R> {
  const found = await prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (!o) return false;
    await tx.order.update({ where: { id: o.id }, data: { adminNote: note(o.adminNote, text) } });
    return true;
  });
  return found ? { ok: true } : { ok: false, error: 'Order not found.' };
}
