import type { Refund } from '@prisma/client';
import { prisma } from './prisma';
import { fetchRazorpayPayment, fetchRazorpayPaymentRefunds, refundRazorpayPayment } from './gateways/razorpay';
import { listStripePaymentRefunds, refundStripePayment, retrieveStripePaymentIntent } from './gateways/stripe';
import { addEvent, lockOrder, note, toMinor } from './orderCore';
import { issueCreditNote } from './invoice';
import { alertAdmin, notifyRefund } from './notify/events';
import { money, orderLabel } from './format';
import {
  buildOrderRefundIdempotencyKey,
  buildRetryRefundGatewayKey,
  buildStrayRefundIdempotencyKey,
  isStrayRefundKey,
  toRazorpayRefundIdempotencyKey,
  type RefundKeyScope,
} from './refundKey';

/**
 * Refunds.
 *  - Every refund is a row in `Refund` BEFORE we call the gateway, with a deterministic idempotency key =>
 *    a double click / retried request can never refund twice.
 *  - Retrying a FAILED refund first reconciles against gateway refund history (fail-closed if unreachable)
 *    so a gateway timeout after success never produces a second refund.
 *  - Amount is validated against captured amount under an order row lock => concurrent refunds cannot exceed capture.
 *  - Gateway answers 'processed' immediately or later via webhook; both end in finalizeRefund().
 *  - COD orders are refunded MANUALLY (bank/UPI transfer) only after cash has been collected (`paidAt != null`).
 */
const isStray = (r: { idempotencyKey: string }) => isStrayRefundKey(r.idempotencyKey);

export type RefundResult = { ok: true; refund: Refund } | { ok: false; error: string; refund?: Refund };

interface CapturedInfo {
  capMinor: number;
  currency: string;
}

async function resolveCapturedPayment(o: {
  paymentGateway: string;
  paymentId: string;
  currency: string;
}): Promise<CapturedInfo> {
  if (o.paymentGateway === 'RAZORPAY') {
    const pay = await fetchRazorpayPayment(o.paymentId);
    if (!pay || (!pay.captured && pay.status !== 'captured' && pay.status !== 'refunded')) {
      throw new Error(`Razorpay payment ${o.paymentId} is not captured (status: ${pay?.status || 'unknown'})`);
    }
    if (!Number.isSafeInteger(pay.amount) || pay.amount <= 0) {
      throw new Error(`Invalid captured amount on Razorpay payment ${o.paymentId}`);
    }
    return { capMinor: pay.amount, currency: String(pay.currency || o.currency).toUpperCase() };
  }
  if (o.paymentGateway === 'STRIPE') {
    const pi = await retrieveStripePaymentIntent(o.paymentId);
    const capMinor = Number(pi?.amount_received || pi?.amount || 0);
    if (!Number.isSafeInteger(capMinor) || capMinor <= 0) {
      throw new Error(`Invalid captured amount on Stripe payment ${o.paymentId}`);
    }
    return { capMinor, currency: String(pi.currency || o.currency).toUpperCase() };
  }
  throw new Error(`Unsupported gateway ${o.paymentGateway}`);
}

type ReconcileOutcome =
  | { kind: 'ACTIVE'; gatewayRefundId: string; processed: boolean }
  | { kind: 'CONFIRMED_FAILED' }
  | { kind: 'NONE' }
  | { kind: 'UNCERTAIN'; error: string };

async function reconcileFailedGatewayRefund(
  refund: Pick<Refund, 'id' | 'orderId' | 'gateway' | 'amount' | 'idempotencyKey' | 'gatewayRefundId' | 'createdAt'>,
  paymentId: string
): Promise<ReconcileOutcome> {
  try {
    const otherAttached = await prisma.refund.findMany({
      where: { orderId: refund.orderId, gatewayRefundId: { not: null }, NOT: { id: refund.id } },
      select: { gatewayRefundId: true },
    });
    const priorRetries = await prisma.orderEvent.count({
      where: { orderId: refund.orderId, dedupeKey: { startsWith: `refund-retry:${refund.id}:` } },
    });
    const candidateKeys = new Set<string>([
      refund.idempotencyKey,
      toRazorpayRefundIdempotencyKey(refund.idempotencyKey),
    ]);
    for (let seq = 1; seq <= priorRetries; seq++) {
      candidateKeys.add(`${refund.idempotencyKey}:retry:${seq}`);
      candidateKeys.add(buildRetryRefundGatewayKey(refund.idempotencyKey, seq));
    }
    const attachedIds = new Set(otherAttached.map((x) => x.gatewayRefundId!));
    const targetMinor = toMinor(refund.amount);

    const items: { id: string; amount: number; status: string; keyMatch: boolean; createdAtMs: number | null }[] = [];
    if (refund.gateway === 'RAZORPAY') {
      const res = await fetchRazorpayPaymentRefunds(paymentId);
      for (const gw of res?.items || []) {
        items.push({
          id: gw.id,
          amount: gw.amount,
          status: String(gw.status || '').toLowerCase(),
          keyMatch: typeof gw.notes?.refundKey === 'string' && candidateKeys.has(gw.notes.refundKey),
          createdAtMs: typeof gw.created_at === 'number' ? gw.created_at * 1000 : null,
        });
      }
    } else if (refund.gateway === 'STRIPE') {
      const res = await listStripePaymentRefunds(paymentId);
      for (const gw of res?.data || []) {
        items.push({
          id: gw.id,
          amount: gw.amount,
          status: String(gw.status || '').toLowerCase(),
          keyMatch: typeof gw.metadata?.refundKey === 'string' && candidateKeys.has(gw.metadata.refundKey),
          createdAtMs: typeof gw.created === 'number' ? gw.created * 1000 : null,
        });
      }
    }

    const byKey = items.find((x) => x.keyMatch && !attachedIds.has(x.id));
    if (byKey) {
      if (byKey.status === 'failed' || byKey.status === 'canceled') return { kind: 'CONFIRMED_FAILED' };
      return { kind: 'ACTIVE', gatewayRefundId: byKey.id, processed: byKey.status === 'processed' || byKey.status === 'succeeded' };
    }

    if (refund.gatewayRefundId) {
      const bySavedId = items.find((x) => x.id === refund.gatewayRefundId);
      if (bySavedId) {
        if (bySavedId.status === 'failed' || bySavedId.status === 'canceled') return { kind: 'CONFIRMED_FAILED' };
        return { kind: 'ACTIVE', gatewayRefundId: bySavedId.id, processed: bySavedId.status === 'processed' || bySavedId.status === 'succeeded' };
      }
      return { kind: 'CONFIRMED_FAILED' };
    }

    const unattachedSameAmount = items.find(
      (x) =>
        !attachedIds.has(x.id) &&
        x.amount === targetMinor &&
        x.status !== 'failed' &&
        x.status !== 'canceled' &&
        (x.createdAtMs === null || x.createdAtMs >= refund.createdAt.getTime() - 60_000)
    );
    if (unattachedSameAmount) {
      return {
        kind: 'ACTIVE',
        gatewayRefundId: unattachedSameAmount.id,
        processed: unattachedSameAmount.status === 'processed' || unattachedSameAmount.status === 'succeeded',
      };
    }

    return { kind: 'NONE' };
  } catch (e: any) {
    return {
      kind: 'UNCERTAIN',
      error: `Could not confirm previous refund status with the payment gateway (${String(e?.message || e).slice(0, 120)}). Wait a moment and retry.`,
    };
  }
}

export async function createRefund(p: {
  orderId: string;
  amountMinor?: number; // omitted = everything still refundable
  reason: string;
  initiatedBy: 'CUSTOMER' | 'ADMIN' | 'SYSTEM';
  returnId?: string | null;
  key?: string;
}): Promise<RefundResult> {
  // For orders whose captured payment did not match Order totals (PAYMENT_REVIEW / !paidAt), verify actual capture before opening DB lock.
  let capturedOverride: CapturedInfo | null = null;
  const preOrder = await prisma.order.findUnique({
    where: { id: p.orderId },
    select: { paymentMethod: true, paymentGateway: true, paymentId: true, paidAt: true, status: true, currency: true },
  });
  if (preOrder?.paymentMethod === 'ONLINE' && preOrder.paymentId && (!preOrder.paidAt || preOrder.status === 'PAYMENT_REVIEW')) {
    try {
      capturedOverride = await resolveCapturedPayment({
        paymentGateway: preOrder.paymentGateway,
        paymentId: preOrder.paymentId,
        currency: preOrder.currency,
      });
    } catch (e: any) {
      return { ok: false, error: `Could not verify captured payment amount from gateway: ${String(e?.message || e).slice(0, 180)}` };
    }
  }

  const prep = await prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, p.orderId);
    if (!o) return { stage: 'error' as const, error: 'Order not found' };
    const refunds = await tx.refund.findMany({ where: { orderId: o.id }, orderBy: { createdAt: 'asc' } });
    const committed = refunds.filter((r) => r.status !== 'FAILED' && !isStray(r)).reduce((s, r) => s + toMinor(r.amount), 0);
    const capMinor = capturedOverride?.capMinor ?? toMinor(o.totalAmount);
    const refundCurrency = capturedOverride?.currency ?? o.currency;
    const refundable = capMinor - committed;
    const amount = p.amountMinor ?? refundable;
    if (amount <= 0 || amount > refundable) {
      return { stage: 'error' as const, error: `Only ${money(Math.max(0, refundable) / 100, refundCurrency)} is still refundable for this order.` };
    }

    const gateway = o.paymentMethod === 'COD' ? 'MANUAL' : (o.paymentGateway as 'RAZORPAY' | 'STRIPE');
    if (gateway === 'MANUAL') {
      if (!o.paidAt) return { stage: 'error' as const, error: 'This is a Cash on Delivery order: there is nothing to refund until the cash has been collected.' };
    } else if (!o.paymentId) {
      return { stage: 'error' as const, error: 'No payment is recorded for this order.' };
    }

    // Reuse an existing unresolved FAILED row for the same return/amount when p.key is omitted so retries stay idempotent.
    let key = p.key ? toRazorpayRefundIdempotencyKey(p.key) : undefined;
    if (!key) {
      const matchingFailed = refunds.find(
        (r) =>
          !isStray(r) &&
          r.status === 'FAILED' &&
          (r.returnId ?? null) === (p.returnId ?? null) &&
          toMinor(r.amount) === amount
      );
      if (matchingFailed) {
        key = matchingFailed.idempotencyKey;
      } else {
        const activeCount = refunds.filter((r) => r.status !== 'FAILED' && !isStray(r)).length;
        const scope: RefundKeyScope = p.returnId ? 'return' : amount === capMinor && activeCount === 0 ? 'full' : 'partial';
        key = buildOrderRefundIdempotencyKey({
          orderId: o.id,
          scope,
          returnId: p.returnId ?? null,
          amountMinor: amount,
          activeCount,
        });
      }
    }

    const existing = await tx.refund.findUnique({ where: { idempotencyKey: key } });
    if (existing) {
      if (existing.status !== 'FAILED') return { stage: 'existing' as const, existing };
      if (gateway !== 'MANUAL') {
        return { stage: 'reconcile' as const, reconcileTarget: existing, order: o, amount, refundCurrency, capMinor };
      }
      const reset = await tx.refund.updateMany({
        where: { id: existing.id, status: 'FAILED' },
        data: {
          amount: amount / 100,
          currency: refundCurrency,
          gateway,
          status: 'MANUAL_DUE',
          reason: p.reason,
          initiatedBy: p.initiatedBy,
          gatewayRefundId: null,
          failureReason: null,
        },
      });
      if (reset.count === 0) {
        return { stage: 'existing' as const, existing: await tx.refund.findUniqueOrThrow({ where: { id: existing.id } }) };
      }
      const retried = await tx.refund.findUniqueOrThrow({ where: { id: existing.id } });
      await addEvent(tx, o.id, 'REFUND_INITIATED', `Refund of ${money(amount / 100, refundCurrency)} retried`, {
        dedupeKey: `refund-retry:${retried.id}:manual:${Date.now()}`,
      });
      return { stage: 'ready' as const, refund: retried, order: o, amount, key, capMinor };
    }

    const refund = await tx.refund.create({
      data: {
        orderId: o.id,
        returnId: p.returnId ?? null,
        amount: amount / 100,
        currency: refundCurrency,
        gateway,
        status: gateway === 'MANUAL' ? 'MANUAL_DUE' : 'PENDING',
        reason: p.reason,
        initiatedBy: p.initiatedBy,
        idempotencyKey: key,
      },
    });
    await addEvent(tx, o.id, 'REFUND_INITIATED', `Refund of ${money(amount / 100, refundCurrency)} started`, { dedupeKey: `refund-start:${refund.id}` });
    return { stage: 'ready' as const, refund, order: o, amount, key, capMinor };
  });

  if (prep.stage === 'error') return { ok: false, error: prep.error };
  if (prep.stage === 'existing') return { ok: true, refund: prep.existing };

  let activePrep: { refund: Refund; order: typeof prep.order; amount: number; key: string; capMinor: number };

  if (prep.stage === 'reconcile') {
    const target = prep.reconcileTarget;
    const rec = await reconcileFailedGatewayRefund(target, prep.order.paymentId!);
    if (rec.kind === 'UNCERTAIN') {
      await alertAdmin(`Refund verification needed: ${orderLabel(prep.order.orderNumber)}`, [rec.error, `Order ${prep.order.id}`]);
      return { ok: false, error: rec.error, refund: target };
    }

    if (rec.kind === 'ACTIVE') {
      const claimed = await prisma.$transaction(async (tx) => {
        await lockOrder(tx, prep.order.id);
        const upd = await tx.refund.updateMany({
          where: { id: target.id, status: 'FAILED' },
          data: { status: 'PENDING', gatewayRefundId: rec.gatewayRefundId, failureReason: null },
        });
        const row = await tx.refund.findUniqueOrThrow({ where: { id: target.id } });
        return { won: upd.count > 0, row };
      });
      if (claimed.won) {
        if (rec.processed) await finalizeRefund(claimed.row.id, rec.gatewayRefundId, { capMinor: prep.capMinor });
        else await notifyRefund(prep.order.id, claimed.row.id, toMinor(claimed.row.amount) / 100, false);
      }
      return { ok: true, refund: await prisma.refund.findUniqueOrThrow({ where: { id: target.id } }) };
    }

    const priorRetries = await prisma.orderEvent.count({
      where: { orderId: prep.order.id, dedupeKey: { startsWith: `refund-retry:${target.id}:` } },
    });
    const retrySeq = priorRetries + 1;
    const gwKey =
      rec.kind === 'CONFIRMED_FAILED'
        ? buildRetryRefundGatewayKey(target.idempotencyKey, retrySeq)
        : toRazorpayRefundIdempotencyKey(target.idempotencyKey);

    const retryPrep = await prisma.$transaction(async (tx) => {
      const o = await lockOrder(tx, prep.order.id);
      if (!o) return { stage: 'error' as const, error: 'Order not found' };
      const refunds = await tx.refund.findMany({ where: { orderId: o.id } });
      const current = refunds.find((r) => r.id === target.id);
      if (current && current.status !== 'FAILED') {
        return { stage: 'existing' as const, existing: current };
      }
      const committed = refunds.filter((r) => r.status !== 'FAILED' && !isStray(r)).reduce((s, r) => s + toMinor(r.amount), 0);
      if (prep.amount > prep.capMinor - committed) {
        return { stage: 'error' as const, error: `Only ${money(Math.max(0, prep.capMinor - committed) / 100, prep.refundCurrency)} is still refundable for this order.` };
      }
      const reset = await tx.refund.updateMany({
        where: { id: target.id, status: 'FAILED' },
        data: {
          amount: prep.amount / 100,
          currency: prep.refundCurrency,
          gateway: target.gateway,
          status: 'PENDING',
          reason: p.reason,
          initiatedBy: p.initiatedBy,
          gatewayRefundId: null,
          failureReason: null,
        },
      });
      if (reset.count === 0) {
        return { stage: 'existing' as const, existing: await tx.refund.findUniqueOrThrow({ where: { id: target.id } }) };
      }
      const retried = await tx.refund.findUniqueOrThrow({ where: { id: target.id } });
      await addEvent(tx, o.id, 'REFUND_INITIATED', `Refund of ${money(prep.amount / 100, prep.refundCurrency)} retried`, {
        dedupeKey: `refund-retry:${retried.id}:${retrySeq}`,
      });
      return { stage: 'ready' as const, refund: retried, order: o, amount: prep.amount, key: gwKey, capMinor: prep.capMinor };
    });

    if (retryPrep.stage === 'error') return { ok: false, error: retryPrep.error };
    if (retryPrep.stage === 'existing') return { ok: true, refund: retryPrep.existing };
    activePrep = retryPrep;
  } else {
    activePrep = prep;
  }

  const { refund, order: o, amount, key, capMinor } = activePrep;

  if (refund.gateway === 'MANUAL') {
    await notifyRefund(o.id, refund.id, amount / 100, false);
    await alertAdmin(`Manual refund due: ${orderLabel(o.orderNumber)}`, [
      `Refund ${money(amount / 100, refund.currency)} to ${o.customerEmail} by bank / UPI transfer (Cash on Delivery order).`,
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
    if (processed) await finalizeRefund(refund.id, gatewayRefundId, { capMinor });
    else await notifyRefund(o.id, refund.id, amount / 100, false);
    return { ok: true, refund: saved };
  } catch (e: any) {
    const failureReason = String(e?.message || e).slice(0, 300);
    const failed = await prisma.refund.update({ where: { id: refund.id }, data: { status: 'FAILED', failureReason } });
    await alertAdmin(`Refund FAILED: ${orderLabel(o.orderNumber)}`, [`${money(amount / 100, refund.currency)} via ${refund.gateway}`, failureReason, 'Retry from Admin → Orders, or refund in the gateway dashboard.']);
    return { ok: false, error: `The payment gateway could not process the refund (${failureReason}). It has been logged - you can retry.`, refund: failed };
  }
}

/** Marks a refund as money-returned. Idempotent: calling it again (webhook replay) does nothing. */
export async function finalizeRefund(
  refundId: string,
  gatewayRefundId?: string,
  opts?: { capMinor?: number }
): Promise<boolean> {
  let resolvedReviewCapMinor: number | undefined;
  if (opts?.capMinor === undefined) {
    const preRef = await prisma.refund.findUnique({
      where: { id: refundId },
      select: {
        status: true,
        idempotencyKey: true,
        gateway: true,
        order: { select: { status: true, paidAt: true, paymentGateway: true, paymentId: true, currency: true } },
      },
    });
    if (
      preRef &&
      preRef.status !== 'PROCESSED' &&
      !isStray(preRef) &&
      preRef.gateway !== 'MANUAL' &&
      preRef.order.paymentId &&
      (!preRef.order.paidAt || preRef.order.status === 'PAYMENT_REVIEW')
    ) {
      // Let transient gateway lookup errors propagate so webhooks return 500 and retry instead of substituting totalAmount.
      const cap = await resolveCapturedPayment({
        paymentGateway: preRef.order.paymentGateway,
        paymentId: preRef.order.paymentId,
        currency: preRef.order.currency,
      });
      resolvedReviewCapMinor = cap.capMinor;
    }
  }

  const done = await prisma.$transaction(async (tx) => {
    const existing = await tx.refund.findUnique({ where: { id: refundId } });
    if (!existing) return null;

    if (isStray(existing)) {
      const claim = await tx.refund.updateMany({
        where: { id: refundId, status: { in: ['PENDING', 'MANUAL_DUE', 'FAILED'] } },
        data: { status: 'PROCESSED', processedAt: new Date(), ...(gatewayRefundId ? { gatewayRefundId } : {}) },
      });
      if (claim.count === 0) return null;
      return { r: existing, stray: true as const };
    }

    const o = await lockOrder(tx, existing.orderId);
    if (!o) return null;

    const claim = await tx.refund.updateMany({
      where: { id: refundId, status: { in: ['PENDING', 'MANUAL_DUE', 'FAILED'] } },
      data: { status: 'PROCESSED', processedAt: new Date(), ...(gatewayRefundId ? { gatewayRefundId } : {}) },
    });
    if (claim.count === 0) return null;

    const allRefunds = await tx.refund.findMany({ where: { orderId: o.id } });
    const processedTotalMinor = allRefunds
      .filter((x) => x.status === 'PROCESSED' && !isStray(x))
      .reduce((s, x) => s + toMinor(x.amount), 0);

    const sameOrderCurrency = existing.currency.toUpperCase() === o.currency.toUpperCase();
    const effectiveCapMinor = opts?.capMinor ?? resolvedReviewCapMinor;
    const orderCapMinor =
      effectiveCapMinor ??
      (o.status === 'PAYMENT_REVIEW' || !sameOrderCurrency
        ? Math.max(toMinor(o.totalAmount), processedTotalMinor)
        : toMinor(o.totalAmount));

    const overCap = processedTotalMinor > orderCapMinor;
    const recordedMinor = Math.min(processedTotalMinor, orderCapMinor);
    const full = recordedMinor >= orderCapMinor && (!o.paidAt || recordedMinor >= toMinor(o.totalAmount) || o.status === 'PAYMENT_REVIEW' || Boolean(effectiveCapMinor));

    await tx.order.update({
      where: { id: o.id },
      data: {
        ...(sameOrderCurrency ? { refundedAmount: recordedMinor / 100 } : {}),
        ...(full ? { status: 'REFUNDED', refundNeeded: false } : {}),
        ...(overCap
          ? {
              refundNeeded: true,
              adminNote: note(
                o.adminNote,
                `Refund sum (${money(processedTotalMinor / 100, existing.currency)}) exceeded expected cap (${money(orderCapMinor / 100, o.currency)}). Review refund ${existing.id}.`
              ),
            }
          : {}),
      },
    });
    await addEvent(tx, o.id, 'REFUND_PROCESSED', `Refund of ${money(existing.amount, existing.currency)} processed`, { dedupeKey: `refund-done:${existing.id}` });
    if (existing.returnId) await tx.returnRequest.updateMany({ where: { id: existing.returnId }, data: { status: 'REFUNDED', refundId: existing.id } });
    return { r: existing, stray: false as const, overCap };
  });
  if (!done) return false;
  if (done.overCap) {
    await alertAdmin(`Refund exceeded expected cap: ${done.r.orderId}`, [
      `Refund ${done.r.id} pushed processed total over order cap. Verify gateway dashboard.`,
    ]).catch(() => {});
  }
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
    if (p.processed) await finalizeRefund(mine.id, p.gatewayRefundId);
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
  if (p.processed) await finalizeRefund(created.id, p.gatewayRefundId);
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
  const key = buildStrayRefundIdempotencyKey(p.paymentId);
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
