import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { config } from './config';
import { releaseStock, reserveStock } from './stock';
import { reclaimCoupon, releaseCoupon } from './coupons';
import { addEvent, lockOrder, note, stockLines, toMinor, type Tx, type OrderWithItems } from './orderCore';
import { createRefund, refundStrayPayment } from './refunds';
import { alertAdmin, notifyCancelled, notifyLateRefund, notifyOrderPlaced } from './notify/events';
import { fetchRazorpayOrderPayments } from './gateways/razorpay';
import { retrieveStripeSession } from './gateways/stripe';
import { money, orderLabel } from './format';

export { lockOrder, addEvent } from './orderCore';

export type PaidResult =
  | 'PAID'
  | 'ALREADY_PAID'
  | 'DUPLICATE_REFUNDED'
  | 'DUPLICATE_NEEDS_REFUND'
  | 'LATE_REFUNDED'
  | 'REVIEW'
  | 'NOT_FOUND';

/** Give back everything an unpaid / cancelled order was holding (stock + coupon). Once only. */
export async function releaseOrderResources(tx: Tx, o: OrderWithItems) {
  if (o.stockReleased) return;
  await releaseStock(tx, stockLines(o.items));
  await releaseCoupon(tx, o.id);
  await tx.order.update({ where: { id: o.id }, data: { stockReleased: true } });
}

/**
 * The ONLY function that turns an order into PAID. The browser-return flow, both webhooks and the reconcile cron call it,
 * so it must be safe to call many times, in any order, at the same time:
 *  - the order row is locked => exactly one caller wins, everything else sees the final state
 *  - amount / currency / gateway are re-checked against what OUR database says the order costs
 *  - stock is already held from checkout; if the hold expired meanwhile it is re-taken, and if it is gone the payment is refunded
 *  - a second, different payment for an already paid order is refunded automatically
 */
export async function markOrderPaid(p: {
  orderId: string;
  gateway: 'STRIPE' | 'RAZORPAY';
  paymentId: string;
  amountMinor: number;
  currency: string;
}): Promise<PaidResult> {
  type Out = { result: PaidResult; refundThisPayment?: string; refundOrder?: string; alert?: string[] };

  const out = await prisma.$transaction(async (tx): Promise<Out> => {
    const o = await lockOrder(tx, p.orderId);
    if (!o) return { result: 'NOT_FOUND' };

    const revivable = o.status === 'CANCELLED' && !o.paidAt && o.cancelReason === 'PAYMENT_EXPIRED';
    if (o.status !== 'PENDING' && !revivable) {
      if (o.status === 'PAYMENT_REVIEW') return { result: 'REVIEW' };
      if (o.paymentId === p.paymentId) {
        if ((o.status === 'CANCELLED' || o.status === 'REFUNDED') && o.cancelReason === 'PAYMENT_EXPIRED') {
          return { result: 'LATE_REFUNDED' };
        }
        return { result: 'ALREADY_PAID' };
      }
      const why = o.paidAt
        ? `Duplicate payment ${p.paymentId} for an order that is already paid`
        : `Payment ${p.paymentId} arrived for an order the customer had cancelled`;
      await tx.order.update({ where: { id: o.id }, data: { adminNote: note(o.adminNote, `${why}: refunding it.`) } });
      return { result: 'DUPLICATE_REFUNDED', refundThisPayment: why };
    }

    // A payment id can belong to one order only. Should the same id ever be reported for a second order, change nothing and
    // tell the owner (a database error here would make the gateway retry the webhook forever).
    const clash = await tx.order.findFirst({ where: { paymentId: p.paymentId, NOT: { id: o.id } }, select: { id: true } });
    if (clash) return { result: 'REVIEW', alert: [`Payment ${p.paymentId} is already attached to order ${clash.id} but was also reported for order ${o.id}. Nothing was changed.`] };

    const expectedMinor = toMinor(o.totalAmount);
    if (o.paymentGateway !== p.gateway || o.currency.toUpperCase() !== p.currency.toUpperCase() || expectedMinor !== p.amountMinor) {
      const detail = `Payment mismatch. Expected ${expectedMinor} ${o.currency} via ${o.paymentGateway}, got ${p.amountMinor} ${p.currency} via ${p.gateway}. Payment ${p.paymentId}.`;
      await tx.order.update({
        where: { id: o.id },
        data: { status: 'PAYMENT_REVIEW', refundNeeded: true, paymentId: p.paymentId, adminNote: note(o.adminNote, detail) },
      });
      await addEvent(tx, o.id, 'PAYMENT_REVIEW', 'Payment needs manual review', { visible: false, detail });
      return { result: 'REVIEW', alert: [detail] };
    }

    if (o.stockReleased) {
      // Lock per-user order serialization BEFORE reserveStock so lock order matches placeOrder()
      // (advisory lock -> stock rows -> coupon rows) and concurrent checkout + late revival cannot deadlock.
      if (o.userId) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('order:' || ${o.userId}))`;
      }
      // the 36-minute hold expired before the money arrived: try to take the stock again
      const r = await reserveStock(tx, stockLines(o.items));
      if (!r.ok) {
        const why = 'Payment arrived after the checkout session expired and the item sold out meanwhile';
        await tx.order.update({
          where: { id: o.id },
          data: { paymentId: p.paymentId, paidAt: new Date(), refundNeeded: true, adminNote: note(o.adminNote, `${why}: refunding.`) },
        });
        await addEvent(tx, o.id, 'LATE_PAYMENT', 'Payment arrived after the session expired - refunding', { visible: false });
        return { result: 'LATE_REFUNDED', refundOrder: why };
      }
      const couponNote = await reclaimCoupon(tx, o.id);
      if (couponNote && !couponNote.reclaimed) {
        await addEvent(tx, o.id, 'COUPON_LIMIT_EXCEEDED', `Late payment revived after coupon ${couponNote.code} hit its limit`, { visible: false });
      }
    }

    await tx.order.update({
      where: { id: o.id },
      data: { status: 'PAID', paymentId: p.paymentId, paidAt: new Date(), expiresAt: null, stockReleased: false, cancelledAt: null, cancelReason: null },
    });
    await addEvent(tx, o.id, 'PAID', 'Payment received', { dedupeKey: 'paid' });
        return { result: 'PAID' };
    }, {
      maxWait: 10000,
      timeout: 20000,
    });

  // ---- everything below happens after the database is consistent; failures here never undo the payment ----
  try {
    if (out.result === 'PAID') {
      await notifyOrderPlaced(p.orderId);
    } else if (out.result === 'REVIEW' && out.alert) {
      await alertAdmin('Payment needs manual review', [...out.alert, `Order ${p.orderId}`]);
    } else if (out.refundThisPayment) {
      const r = await refundStrayPayment({
        orderId: p.orderId,
        gateway: p.gateway,
        paymentId: p.paymentId,
        amountMinor: p.amountMinor,
        currency: p.currency,
        reason: out.refundThisPayment,
      });
      return r === 'REFUNDED' ? 'DUPLICATE_REFUNDED' : 'DUPLICATE_NEEDS_REFUND';
    } else if (out.refundOrder) {
      await createRefund({ orderId: p.orderId, reason: out.refundOrder, initiatedBy: 'SYSTEM' });
      await notifyLateRefund(p.orderId);
    }
  } catch (e: any) {
    console.error('post-payment step failed', p.orderId, e?.message || e);
  }
  return out.result;
}

export type CancelActor = 'CUSTOMER' | 'ADMIN' | 'SYSTEM';

/**
 * Cancels an order that has not been delivered. Customers may cancel until it is being packed; admins until it is handed over.
 * Releases stock + coupon and refunds a paid online order in full.
 */
export async function cancelOrder(
  orderId: string,
  o: { by: CancelActor; reason: string; code?: string; ownerId?: string }
): Promise<{ ok: true; refunded: boolean } | { ok: false; error: string }> {
  const out = await prisma.$transaction(async (tx) => {
    const ord = await lockOrder(tx, orderId);
    if (!ord || (o.ownerId && ord.userId !== o.ownerId)) return { ok: false, error: 'Order not found.' } as const;
    const allowed = o.by === 'CUSTOMER' ? ['PENDING', 'PAID', 'COD_PLACED'] : ['PENDING', 'PAID', 'COD_PLACED', 'CRAFTING', 'PAYMENT_REVIEW'];
    if (!allowed.includes(ord.status)) {
      return {
        ok: false,
        error:
          o.by === 'CUSTOMER'
            ? ord.status === 'CANCELLED' || ord.status === 'REFUNDED'
              ? 'This order is already cancelled.'
              : 'This order is already being prepared or shipped, so it can no longer be cancelled. If it has been delivered you can request a return.'
            : `An order that is ${ord.status} cannot be cancelled.`,
      } as const;
    }
    const refundDue =
      ord.paymentMethod === 'ONLINE' &&
      ord.status !== 'PENDING' &&
      (Boolean(ord.paidAt) || (ord.status === 'PAYMENT_REVIEW' && Boolean(ord.paymentId)));
    await tx.order.update({
      where: { id: ord.id },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelReason: o.code || o.reason.slice(0, 200),
        expiresAt: null,
        ...(refundDue ? { refundNeeded: true } : {}),
      },
    });
    await releaseOrderResources(tx, ord);
    await addEvent(tx, ord.id, 'CANCELLED', o.by === 'CUSTOMER' ? 'Order cancelled by you' : 'Order cancelled', { detail: o.reason.slice(0, 200), dedupeKey: 'cancelled' });
    return { ok: true, refundDue, order: ord } as const;
  });
  if (!out.ok) return out;

  let refunded = false;
  let refundNote = 'No payment had been taken, so there is nothing to refund.';
  if (out.refundDue) {
    const r = await createRefund({ orderId, reason: `Order cancelled: ${o.reason}`.slice(0, 200), initiatedBy: o.by });
    refunded = r.ok;
    refundNote = r.ok
      ? `Your payment of ${money(r.refund.amount, r.refund.currency)} is being refunded to the original payment method. It usually reaches you in 5-7 working days.`
      : 'We could not start the refund automatically - our team has been alerted and will refund you manually.';
  }
  await notifyCancelled(orderId, refundNote).catch(() => {});
  return { ok: true, refunded };
}

/** Cancels an order that was never paid (abandoned checkout, expired hold, gateway error). Never touches a paid order. */
export async function cancelUnpaid(orderId: string, code: 'PAYMENT_EXPIRED' | 'GATEWAY_ERROR' | 'PAYMENT_FAILED'): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (!o || o.status !== 'PENDING') return false;
    await tx.order.update({ where: { id: o.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: code, expiresAt: null } });
    await releaseOrderResources(tx, o);
    await addEvent(tx, o.id, 'EXPIRED', code === 'PAYMENT_EXPIRED' ? 'Payment not completed - order expired' : 'Payment was not completed', { dedupeKey: 'unpaid-cancel' });
    return true;
  });
}

type Found = { gateway: 'RAZORPAY' | 'STRIPE'; paymentId: string; amountMinor: number; currency: string };

/** Asks the gateway whether an order was actually paid (used when a webhook never arrived). */
async function findCapturedPayment(o: { paymentGateway: string; gatewayOrderId: string | null }): Promise<Found | 'OPEN' | null> {
  if (!o.gatewayOrderId) return null;
  if (o.paymentGateway === 'RAZORPAY') {
    const res = await fetchRazorpayOrderPayments(o.gatewayOrderId);

    if (!res || !Array.isArray(res.items)) {
      throw new Error('Razorpay returned an invalid order payments response');
    }

    const cap = res.items.find((x: any) => x.status === 'captured');
    return cap ? { gateway: 'RAZORPAY', paymentId: cap.id, amountMinor: cap.amount, currency: String(cap.currency || 'INR') } : null;
  }
  if (o.paymentGateway === 'STRIPE') {
    const s = await retrieveStripeSession(o.gatewayOrderId);

    if (!s || typeof s.payment_status !== 'string' || typeof s.status !== 'string') {
      throw new Error('Stripe returned an invalid checkout session response');
    }

    if (s.payment_status === 'paid' && s.payment_intent) {
      return { gateway: 'STRIPE', paymentId: String(s.payment_intent), amountMinor: s.amount_total ?? 0, currency: String(s.currency || '').toUpperCase() };
    }
    return s.status === 'open' ? 'OPEN' : null;
  }
  return null;
}

/**
 * Cron: online orders whose payment window has closed. First ask the gateway (a captured payment whose webhook
 * got lost is recovered, never cancelled); only then cancel and give the stock back.
 */
export async function expireStaleOrders(limit = 50) {
  const stale = await prisma.order.findMany({
    where: { status: 'PENDING', paymentMethod: 'ONLINE', expiresAt: { lt: new Date(Date.now() - 2 * 60_000) } },
    orderBy: { expiresAt: 'asc' },
    take: limit,
  });
  let expired = 0;
  let recovered = 0;
  let skipped = 0;
  // An order we could not settle (gateway unreachable, checkout page still open) is never cancelled on a guess. It steps aside for
  // 10 minutes so a handful of stuck orders can never block the newer ones behind them in the queue.
  const retryLater = (id: string) => prisma.order.updateMany({ where: { id, status: 'PENDING' }, data: { expiresAt: new Date(Date.now() + 10 * 60_000) } }).catch(() => {});
  for (const o of stale) {
    let found: Found | 'OPEN' | null = null;
    try {
      found = await findCapturedPayment(o);
    } catch (e: any) {
      console.error('reconcile lookup failed', o.id, e?.message);
      skipped++;
      await retryLater(o.id);
      continue;
    }
    if (found === 'OPEN') {
      skipped++;
      await retryLater(o.id);
      continue;
    }
    if (found) {
      await markOrderPaid({ orderId: o.id, ...found });
      recovered++;
      continue;
    }
    if (await cancelUnpaid(o.id, 'PAYMENT_EXPIRED')) expired++;
  }
  return { checked: stale.length, expired, recovered, skipped };
}

/** Records a provider event id. Returns false if we have already seen it (replay). */
export async function firstTimeEvent(id: string, provider: string, type: string): Promise<boolean> {
  const r = await prisma.webhookEvent.createMany({ data: [{ id, provider, type }], skipDuplicates: true });
  return r.count === 1;
}

export async function forgetEvent(id: string) {
  await prisma.webhookEvent.delete({ where: { id } }).catch(() => {});
}

// ───────────────────────── what a customer is allowed to see ─────────────────────────

type OrderForView = Prisma.OrderGetPayload<{
  include: { items: true; events: true; invoices: { select: { id: true; number: true; kind: true; issuedAt: true } }; returns: true; refunds: true };
}>;

export function returnDeadline(o: { deliveredAt: Date | null }) {
  return o.deliveredAt ? new Date(o.deliveredAt.getTime() + config.returnWindowDays * 86400_000) : null;
}

export function customerOrderView(o: OrderForView) {
  const deadline = returnDeadline(o);
  const canCancel = ['PENDING', 'PAID', 'COD_PLACED'].includes(o.status);
  const canReturn =
    o.status === 'DELIVERED' && !!deadline && deadline.getTime() > Date.now() && o.items.some((i) => i.quantity - i.returnedQty > 0);
  return {
    id: o.id,
    orderNumber: orderLabel(o.orderNumber),
    status: o.status,
    region: o.region,
    paymentMethod: o.paymentMethod,
    paymentGateway: o.paymentGateway,
    currency: o.currency,
    subtotal: o.subtotal,
    discount: o.discount,
    couponCode: o.couponCode,
    shippingFee: o.shippingFee,
    codFee: o.codFee,
    totalAmount: o.totalAmount,
    refundedAmount: o.refundedAmount,
    shippingAddr: o.shippingAddr,
    courier: o.courier,
    awb: o.awb,
    trackingUrl: o.trackingUrl,
    createdAt: o.createdAt,
    paidAt: o.paidAt,
    deliveredAt: o.deliveredAt,
    cancelledAt: o.cancelledAt,
    expiresAt: o.status === 'PENDING' ? o.expiresAt : null,
    canCancel,
    canReturn,
    returnDeadline: canReturn ? deadline : null,
    items: o.items.map((i) => ({ id: i.id, productId: i.productId, name: i.name, size: i.size, color: i.color, price: i.price, quantity: i.quantity, image: i.image, returnedQty: i.returnedQty })),
    timeline: o.events
      .filter((e) => e.visible)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((e) => ({ type: e.type, title: e.title, detail: e.detail, at: e.createdAt })),
    invoices: o.invoices.map((v) => ({ id: v.id, number: v.number, kind: v.kind, issuedAt: v.issuedAt })),
    returns: o.returns.map((r) => ({ id: r.id, status: r.status, reason: r.reason, createdAt: r.createdAt, items: r.items })),
    refunds: o.refunds.map((r) => ({ amount: r.amount, status: r.status, createdAt: r.createdAt, processedAt: r.processedAt })),
  };
}

export const ORDER_VIEW_INCLUDE = {
  items: true,
  events: true,
  invoices: { select: { id: true, number: true, kind: true, issuedAt: true } },
  returns: true,
  refunds: true,
} as const;
