import { prisma } from './prisma';
import { config } from './config';
import { addEvent, lockOrder, toMinor } from './orderCore';
import { releaseStock } from './stock';
import { createRefund } from './refunds';
import { buildReturnRefundIdempotencyKey } from './refundKey';
import { notifyReturn } from './notify/events';
import { returnDeadline } from './orders';

export class ReturnError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export const RETURN_REASONS = [
  'Product is defective or damaged',
  'Wrong item received',
  'Size / fit is not right',
  'Item is different from the photos',
  'Changed my mind',
  'Other',
] as const;

type ReturnItems = { orderItemId: string; quantity: number }[];

/** Customer asks to return delivered items (within the return window). Units are reserved so they cannot be returned twice. */
export async function requestReturn(p: {
  userId: string;
  orderId: string;
  items: ReturnItems;
  reason: string;
  details?: string;
}) {
  if (!p.items.length) throw new ReturnError('Select at least one item to return.');
  const created = await prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, p.orderId);
    if (!o || o.userId !== p.userId) throw new ReturnError('Order not found.', 404);
    if (o.status !== 'DELIVERED') throw new ReturnError('Only delivered orders can be returned.');
    const deadline = returnDeadline(o);
    if (!deadline || deadline.getTime() < Date.now()) {
      throw new ReturnError(`The ${config.returnWindowDays}-day return window for this order has closed.`);
    }

    const productIds = o.items.map((i) => i.productId).filter(Boolean) as string[];
    const products = await tx.product.findMany({ where: { id: { in: productIds } }, select: { id: true, returnable: true, name: true } });

    const merged = new Map<string, number>();
    for (const it of p.items) merged.set(it.orderItemId, (merged.get(it.orderItemId) || 0) + it.quantity);

    for (const [orderItemId, qty] of merged) {
      const item = o.items.find((i) => i.id === orderItemId);
      if (!item || qty < 1) throw new ReturnError('One of the selected items is not part of this order.');
      const prod = products.find((x) => x.id === item.productId);
      if (prod && !prod.returnable) throw new ReturnError(`"${item.name}" cannot be returned (made-to-order / personalised item).`);
      // atomic: the returned units can never exceed the units bought, even with two simultaneous requests
      const r = await tx.$executeRaw`
        UPDATE "OrderItem" SET "returnedQty" = "returnedQty" + ${qty}
        WHERE id = ${orderItemId} AND "orderId" = ${o.id} AND "returnedQty" + ${qty} <= quantity`;
      if (r === 0) throw new ReturnError(`You have already requested a return for "${item.name}".`);
    }

    const items: ReturnItems = [...merged].map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
    const ret = await tx.returnRequest.create({
      data: { orderId: o.id, userId: p.userId, items, reason: p.reason.slice(0, 120), details: p.details?.slice(0, 1000) || null },
    });
    await addEvent(tx, o.id, 'RETURN_REQUESTED', 'Return requested', { dedupeKey: `return:${ret.id}` });
    return ret;
  });
  await notifyReturn(created.orderId, created.id, 'REQUESTED').catch(() => {});
  return created;
}

/** Admin approves or rejects. Rejecting frees the units so the customer may ask again for them. */
export async function decideReturn(returnId: string, decision: 'APPROVE' | 'REJECT', adminNote?: string) {
  const out = await prisma.$transaction(async (tx) => {
    const r = await tx.returnRequest.findUnique({ where: { id: returnId } });
    if (!r) throw new ReturnError('Return not found.', 404);
    const to = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const claim = await tx.returnRequest.updateMany({ where: { id: returnId, status: 'REQUESTED' }, data: { status: to, adminNote: adminNote?.slice(0, 500) || null } });
    if (claim.count === 0) throw new ReturnError('This return was already handled.', 409);
    if (decision === 'REJECT') {
      for (const it of r.items as ReturnItems) {
        await tx.$executeRaw`UPDATE "OrderItem" SET "returnedQty" = GREATEST("returnedQty" - ${it.quantity}, 0) WHERE id = ${it.orderItemId}`;
      }
    }
    await addEvent(tx, r.orderId, decision === 'APPROVE' ? 'RETURN_APPROVED' : 'RETURN_REJECTED', decision === 'APPROVE' ? 'Return approved - pickup being arranged' : 'Return request declined', { detail: adminNote?.slice(0, 200), dedupeKey: `return-decision:${returnId}` });
    return { orderId: r.orderId, to } as const;
  });
  await notifyReturn(out.orderId, returnId, out.to, adminNote).catch(() => {});
}

/** Items physically came back. Optionally puts them back on the shelf (restock) and moves the return to RECEIVED. */
export async function receiveReturn(returnId: string, restock: boolean) {
  const out = await prisma.$transaction(async (tx) => {
    const r = await tx.returnRequest.findUnique({ where: { id: returnId } });
    if (!r) throw new ReturnError('Return not found.', 404);
    const claim = await tx.returnRequest.updateMany({ where: { id: returnId, status: 'APPROVED' }, data: { status: 'RECEIVED' } });
    if (claim.count === 0) throw new ReturnError('Only an approved return can be marked as received.', 409);
    if (restock) {
      const order = await tx.order.findUnique({ where: { id: r.orderId }, include: { items: true } });
      const lines = (r.items as ReturnItems)
        .map((it) => {
          const oi = order?.items.find((x) => x.id === it.orderItemId);
          return oi?.productId ? { productId: oi.productId, size: oi.size || '', quantity: it.quantity } : null;
        })
        .filter(Boolean) as { productId: string; size: string; quantity: number }[];
      await releaseStock(tx, lines);
    }
    await addEvent(tx, r.orderId, 'RETURN_RECEIVED', 'Return received at our warehouse', { dedupeKey: `return-received:${returnId}` });
    return { orderId: r.orderId };
  });
  await notifyReturn(out.orderId, returnId, 'RECEIVED').catch(() => {});
}

/** What a return is worth: item prices minus the item's share of any coupon (the shipping fee is not refunded unless the admin adds it). */
export function returnValueMinor(o: { subtotal: number; discount: number; items: { id: string; price: number }[] }, items: ReturnItems): number {
  let value = 0;
  for (const it of items) {
    const oi = o.items.find((x) => x.id === it.orderItemId);
    if (oi) value += toMinor(oi.price) * it.quantity;
  }
  const share = o.subtotal > 0 ? toMinor(o.discount) * (value / toMinor(o.subtotal)) : 0;
  return Math.max(0, Math.round(value - share));
}

export async function returnRefundValueMinor(returnId: string): Promise<number> {
  const r = await prisma.returnRequest.findUnique({ where: { id: returnId }, include: { order: { include: { items: true } } } });
  if (!r) throw new ReturnError('Return not found.', 404);
  return returnValueMinor(r.order, r.items as ReturnItems);
}

/** Refunds a received return (amount can be lowered by the admin, e.g. for a used item). */
export async function refundReturn(returnId: string, opts: { amountMinor?: number; includeShipping?: boolean; by: 'ADMIN' | 'SYSTEM' }) {
  const r = await prisma.returnRequest.findUnique({ where: { id: returnId } });
  if (!r) throw new ReturnError('Return not found.', 404);
  if (r.status !== 'RECEIVED') throw new ReturnError('Mark the return as received before refunding it.', 409);
  const base = await returnRefundValueMinor(returnId);
  const order = await prisma.order.findUnique({ where: { id: r.orderId }, select: { shippingFee: true } });
  const amount = Math.min(opts.amountMinor ?? base + (opts.includeShipping && order ? toMinor(order.shippingFee) : 0), base + (order ? toMinor(order.shippingFee) : 0));
  const res = await createRefund({ orderId: r.orderId, amountMinor: amount, reason: `Return ${returnId}`, initiatedBy: opts.by, returnId, key: buildReturnRefundIdempotencyKey(returnId) });
  if (!res.ok) throw new ReturnError(res.error, 409);
  return res.refund;
}
