import { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { adminGate, fail, ipOf, ok } from '@/lib/adminApi';
import { audit } from '@/lib/audit';
import { orderLabel } from '@/lib/format';
import { cancelOrder } from '@/lib/orders';
import { cancelShipment, manualShip, shipOrder, applyTrackingUpdate } from '@/lib/shipping';
import { createRefund } from '@/lib/refunds';
import { isStrayRefundKey } from '@/lib/refundKey';
import { acceptReviewedPayment, addAdminNote, markManualRefundPaid } from '@/lib/adminOps';
import { toMinor } from '@/lib/orderCore';
import { issueInvoice } from '@/lib/invoice';
import { shiprocketConfigured } from '@/lib/gateways/shiprocket';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const httpUrl = z.string().trim().max(500).refine((v) => /^https?:\/\/[^\s]+$/i.test(v), 'Tracking link must start with http:// or https://');

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ship') }),
  z.object({
    action: z.literal('manual-ship'),
    courier: z.string().trim().min(2).max(80),
    awb: z.string().trim().min(3).max(60),
    trackingUrl: z.union([httpUrl, z.literal('')]).optional(),
  }),
  z.object({ action: z.literal('cancel'), reason: z.string().trim().min(3).max(200) }),
  z.object({ action: z.literal('refund'), amount: z.number().positive().max(10_000_000).optional(), reason: z.string().trim().min(3).max(200) }),
  z.object({ action: z.literal('refund-paid'), refundId: z.string().min(1).max(60), reference: z.string().trim().max(120).optional() }),
  z.object({ action: z.literal('accept-payment'), note: z.string().trim().min(3).max(300) }),
  z.object({ action: z.literal('note'), note: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal('mark-delivered') }),
  z.object({ action: z.literal('mark-rto') }),
  z.object({ action: z.literal('issue-invoice') }),
]);

const SHIPPABLE = ['PAID', 'COD_PLACED', 'CRAFTING'];

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;
  const o = await prisma.order.findUnique({
    where: { id },
    include: {
      items: true,
      events: { orderBy: { createdAt: 'asc' } },
      refunds: { orderBy: { createdAt: 'asc' } },
      returns: { orderBy: { createdAt: 'asc' } },
      invoices: { select: { id: true, number: true, kind: true, issuedAt: true }, orderBy: { issuedAt: 'asc' } },
      user: { select: { id: true, email: true, name: true, codBlocked: true, codFailures: true, isBlocked: true } },
    },
  });
  if (!o) return fail('Order not found', 404);

  const committed = o.refunds.filter((r) => r.status !== 'FAILED' && !isStrayRefundKey(r.idempotencyKey)).reduce((s, r) => s + toMinor(r.amount), 0);
  const refundableMinor = Math.max(0, toMinor(o.totalAmount) - committed);
  const refundOk = refundableMinor > 0 && ((o.paymentMethod === 'ONLINE' && !!o.paymentId) || (o.paymentMethod === 'COD' && Boolean(o.paidAt)));
  const hasOrderInvoice = o.invoices.some((inv) => inv.kind === 'TAX_INVOICE' || inv.kind === 'EXPORT_INVOICE');

  return ok({
    order: { ...o, label: orderLabel(o.orderNumber), items: undefined, events: undefined, refunds: undefined, returns: undefined, invoices: undefined, user: undefined },
    items: o.items,
    events: o.events,
    refunds: o.refunds,
    returns: o.returns,
    invoices: o.invoices,
    customer: o.user,
    refundableMinor,
    missingInvoice: ['CRAFTING', 'IN_TRANSIT', 'DELIVERED'].includes(o.status) && !hasOrderInvoice,
    shiprocket: shiprocketConfigured(),
    actions: {
      ship: o.region === 'IN' && SHIPPABLE.includes(o.status) && !o.awb,
      manualShip: SHIPPABLE.includes(o.status) && !o.awb,
      cancel: ['PENDING', 'PAID', 'COD_PLACED', 'CRAFTING', 'PAYMENT_REVIEW'].includes(o.status),
      refund: refundOk,
      acceptPayment: o.status === 'PAYMENT_REVIEW',
      markDelivered: ['CRAFTING', 'IN_TRANSIT'].includes(o.status),
      markRto: ['CRAFTING', 'IN_TRANSIT'].includes(o.status),
    },
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;
  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message || 'Invalid request');
  const a = parsed.data;
  const ip = ipOf(req);

  const order = await prisma.order.findUnique({ where: { id }, select: { id: true, orderNumber: true, status: true, shiprocketOrderId: true, awb: true } });
  if (!order) return fail('Order not found', 404);
  const label = orderLabel(order.orderNumber);

  try {
    switch (a.action) {
      case 'ship': {
        const r = await shipOrder(id);
        await audit('admin', 'order.ship', 'Order', id, { label, ok: r.ok, ...(r.ok ? { awb: r.awb } : { error: r.error, step: r.step }) }, ip);
        if (!r.ok) return fail(r.error, r.step === 'claim' ? 409 : r.step === 'config' ? 503 : 502);
        return ok({ ok: true, awb: r.awb, courier: r.courier, labelUrl: r.labelUrl ?? null });
      }
      case 'manual-ship': {
        const r = await manualShip(id, { courier: a.courier, awb: a.awb, trackingUrl: a.trackingUrl || undefined });
        await audit('admin', 'order.manual-ship', 'Order', id, { label, courier: a.courier, awb: a.awb, ok: r.ok }, ip);
        return r.ok ? ok({ ok: true }) : fail(r.error, 409);
      }
      case 'cancel': {
        if (order.status === 'CRAFTING' && order.shiprocketOrderId) await cancelShipment(id);
        const r = await cancelOrder(id, { by: 'ADMIN', reason: a.reason });
        await audit('admin', 'order.cancel', 'Order', id, { label, reason: a.reason, ok: r.ok }, ip);
        return r.ok ? ok({ ok: true, refunded: r.refunded }) : fail(r.error, 409);
      }
      case 'refund': {
        const r = await createRefund({ orderId: id, amountMinor: a.amount === undefined ? undefined : toMinor(a.amount), reason: a.reason, initiatedBy: 'ADMIN' });
        await audit('admin', 'order.refund', 'Order', id, { label, amount: a.amount ?? 'all', reason: a.reason, ok: r.ok }, ip);
        return r.ok ? ok({ ok: true, refund: r.refund }) : fail(r.error, 409);
      }
      case 'refund-paid': {
        const r = await markManualRefundPaid(a.refundId, a.reference, id);
        await audit('admin', 'order.refund-paid', 'Order', id, { label, refundId: a.refundId, reference: a.reference, ok: r.ok }, ip);
        return r.ok ? ok({ ok: true }) : fail(r.error, 409);
      }
      case 'accept-payment': {
        const r = await acceptReviewedPayment(id, a.note);
        await audit('admin', 'order.accept-payment', 'Order', id, { label, note: a.note, ok: r.ok }, ip);
        return r.ok ? ok({ ok: true }) : fail(r.error, 409);
      }
      case 'note': {
        const r = await addAdminNote(id, `Admin note: ${a.note}`);
        await audit('admin', 'order.note', 'Order', id, { label, noteLength: a.note.length, ok: r.ok }, ip);
        return r.ok ? ok({ ok: true }) : fail(r.error, 404);
      }
      case 'mark-delivered':
      case 'mark-rto': {
        if (!['CRAFTING', 'IN_TRANSIT'].includes(order.status)) return fail(`An order that is ${order.status} cannot be changed this way.`, 409);
        const res = await applyTrackingUpdate({ orderRef: label, status: a.action === 'mark-delivered' ? 'Delivered' : 'RTO Initiated' });
        await audit('admin', `order.${a.action}`, 'Order', id, { label, result: res }, ip);
        return res === 'APPLIED' ? ok({ ok: true }) : fail('Could not update this order.', 409);
      }
      case 'issue-invoice': {
        if (!['CRAFTING', 'IN_TRANSIT', 'DELIVERED'].includes(order.status)) {
          return fail(`An invoice cannot be issued for an order that is ${order.status}.`, 409);
        }
        const inv = await issueInvoice(id);
        await audit('admin', 'order.issue-invoice', 'Order', id, { label, invoiceNumber: inv.number }, ip);
        return ok({ ok: true, invoice: { id: inv.id, number: inv.number, kind: inv.kind, issuedAt: inv.issuedAt } });
      }
    }
  } catch (e: any) {
    console.error('admin order action failed', a.action, id, e?.message || e);
    return fail('Something went wrong. Check the order timeline and try again.', 500);
  }
}
