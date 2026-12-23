import { prisma } from '../prisma';
import { config, siteUrl } from '../config';
import { getAdminBasePath } from '../adminRoute';
import { money, orderLabel } from '../format';
import { maskEmail } from '../security';
import { enqueue } from './outbox';
import * as T from './templates';

/** Loads an order in the shape the e-mail templates need. */
const load = (orderId: string) => prisma.order.findUnique({ where: { id: orderId }, include: { items: true } });

export async function alertAdmin(subject: string, lines: string[], dedupeKey?: string, adminSubpath = '/orders') {
  const recipient = (process.env.ADMIN_ALERT_EMAIL || config.adminAlertEmail || '').trim();
  if (!recipient) {
    const redactedLines = lines.map((l) => l.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (em) => maskEmail(em)));
    console.warn(`[admin alert - set ADMIN_ALERT_EMAIL to receive these] ${subject}: ${redactedLines.join(' | ')}`);
    return;
  }
  const base = getAdminBasePath();
  const cleanSub = adminSubpath.startsWith('/') ? adminSubpath : `/${adminSubpath}`;
  const link = base ? `${siteUrl('IN')}${base}${cleanSub}` : siteUrl('IN');
  const m = T.adminAlertEmail(subject, lines, link);
  await enqueue({ to: recipient, template: 'admin_alert', ...m, dedupeKey });
}

export async function notifyOrderPlaced(orderId: string) {
  const o = await load(orderId);
  if (!o) return;
  await enqueue({ to: o.customerEmail, template: 'order_placed', ...T.orderPlacedEmail(o), dedupeKey: `order-placed:${o.id}` });
  await alertAdmin(
    `New ${o.paymentMethod === 'COD' ? 'COD ' : ''}order ${orderLabel(o.orderNumber)} - ${money(o.totalAmount, o.currency)}`,
    [
      `${o.items.map((i) => `${i.quantity} x ${i.name}${i.size ? ` (${i.size})` : ''}`).join(', ')}`,
      `Customer: ${o.customerName || ''} <${o.customerEmail}>`,
      `Store: ${o.region === 'IN' ? 'India (.in)' : `Global (.com) → ${o.shippingCountry}`}`,
    ],
    `admin-new-order:${o.id}`
  );
}

export async function notifyShipped(orderId: string) {
  const o = await load(orderId);
  if (o) await enqueue({ to: o.customerEmail, template: 'order_shipped', ...T.orderShippedEmail(o), dedupeKey: `order-shipped:${o.id}:${o.awb || ''}` });
}

export async function notifyDelivered(orderId: string) {
  const o = await load(orderId);
  if (o) await enqueue({ to: o.customerEmail, template: 'order_delivered', ...T.orderDeliveredEmail(o), dedupeKey: `order-delivered:${o.id}` });
}

export async function notifyCancelled(orderId: string, refundNote: string) {
  const o = await load(orderId);
  if (o) await enqueue({ to: o.customerEmail, template: 'order_cancelled', ...T.orderCancelledEmail(o, refundNote), dedupeKey: `order-cancelled:${o.id}` });
}

export async function notifyRefund(orderId: string, refundId: string, amount: number, processed: boolean) {
  const o = await load(orderId);
  if (o)
    await enqueue({
      to: o.customerEmail,
      template: processed ? 'refund_processed' : 'refund_started',
      ...T.refundEmail(o, amount, processed),
      dedupeKey: `refund-${processed ? 'done' : 'start'}:${refundId}`,
    });
}

export async function notifyLateRefund(orderId: string) {
  const o = await load(orderId);
  if (o) await enqueue({ to: o.customerEmail, template: 'late_refund', ...T.lateRefundEmail(o), dedupeKey: `late-refund:${o.id}` });
}

export async function notifyReturn(orderId: string, returnId: string, status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'RECEIVED', note?: string | null) {
  const o = await load(orderId);
  if (!o) return;
  await enqueue({ to: o.customerEmail, template: `return_${status.toLowerCase()}`, ...T.returnEmail(o, status, note), dedupeKey: `return-${status}:${returnId}` });
  if (status === 'REQUESTED') {
    await alertAdmin(`Return requested for ${orderLabel(o.orderNumber)}`, [`Customer: ${o.customerEmail}`, 'Open Admin → Returns to review it.'], `return-admin:${returnId}`);
  }
}


/** Early-access list: one e-mail per address per day at most (so a lost e-mail can be re-sent, but nobody can be spammed). */
export async function notifyReservation(email: string, passKey: string) {
  const m = T.reservationEmail(passKey);
  await enqueue({ to: email, template: 'reservation', ...m, dedupeKey: `reservation:${email}:${new Date().toISOString().slice(0, 10)}` });
}

export async function notifyContactReceived(inquiryId: string, email: string, name: string) {
  const m = T.contactAckEmail(name);
  await enqueue({ to: email, template: 'contact_ack', ...m, dedupeKey: `contact-ack:${inquiryId}` });
}
