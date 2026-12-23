import crypto from 'crypto';
import { prisma } from './prisma';
import { orderLabel } from './format';
import { addEvent, lockOrder } from './orderCore';
import { releaseOrderResources } from './orders';
import { issueInvoice } from './invoice';
import { alertAdmin, notifyDelivered, notifyShipped } from './notify/events';
import { sanitizeProviderError } from './notify/providers';
import { config } from './config';
import { assignAwb, cancelShiprocketOrder, createDomesticOrder, generateLabel, schedulePickup, shiprocketConfigured, trackAwb } from './gateways/shiprocket';

export type ShipResult = { ok: true; awb: string | null; courier: string | null; labelUrl?: string | null } | { ok: false; error: string; step: string };

const trackingLink = (awb: string) => `https://shiprocket.co/tracking/${encodeURIComponent(awb)}`;
const safeHttpUrl = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^https?:\/\/[^\s<>"']+$/i.test(s) ? s : null;
};

/**
 * Admin clicks "Ship": claims the order (so the customer can no longer cancel), books it with Shiprocket, assigns a courier (AWB),
 * schedules pickup, issues the GST invoice and e-mails the customer. Every step is saved as it succeeds, so if Shiprocket
 * fails half-way the admin can simply click again and it continues where it stopped (no duplicate Shiprocket orders).
 */
// While one request is booking the courier, `shiprocketStatus` holds "LOCK:<time>" so a double-click (or two admins) can never
// create two Shiprocket orders for one customer order. The lock expires on its own after two minutes in case a request died.
const LOCK = 'LOCK:';
const LOCK_MS = 120_000;

function lockTimestamp(status: string | null | undefined): number {
  if (!status || !status.startsWith(LOCK)) return 0;
  return Number(status.slice(LOCK.length).split(':')[0]);
}

export async function shipOrder(orderId: string): Promise<ShipResult> {
  if (!shiprocketConfigured()) return { ok: false, step: 'config', error: 'Shiprocket is not configured. Add the SHIPROCKET_* settings or use Manual shipment.' };

  const lockToken = `${LOCK}${Date.now()}:${crypto.randomUUID().slice(0, 8)}`;
  const claimed = await prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (!o) return { error: 'Order not found.' } as const;
    if (o.region !== 'IN' || o.shippingCountry !== 'IN' || o.currency !== 'INR') {
      return { error: 'International orders are shipped from the Shiprocket international panel - use "Manual shipment" and enter the courier + tracking number.' } as const;
    }
    if (!['PAID', 'COD_PLACED', 'CRAFTING'].includes(o.status)) return { error: `An order that is ${o.status} cannot be shipped.` } as const;
    if (o.awb && !o.shiprocketOrderId) return { error: 'This order already has manual tracking details assigned.' } as const;
    const lockAt = lockTimestamp(o.shiprocketStatus);
    const busy = typeof o.shiprocketStatus === 'string' && o.shiprocketStatus.startsWith(LOCK) && Number.isFinite(lockAt) && Date.now() - lockAt < LOCK_MS;
    if (busy) return { error: 'This order is already being booked with the courier. Wait a few seconds, then refresh.' } as const;
    await tx.order.update({ where: { id: o.id }, data: { ...(o.status !== 'CRAFTING' ? { status: 'CRAFTING' } : {}), shiprocketStatus: lockToken } });
    if (o.status !== 'CRAFTING') await addEvent(tx, o.id, 'PACKING', 'We are preparing your order', { dedupeKey: 'packing' });
    return { order: o } as const;
  });
  if (claimed.error) return { ok: false, step: 'claim', error: claimed.error };
  let o = claimed.order;

  try {
    // 1. Shiprocket order
    if (!o.shiprocketOrderId) {
      const products = await prisma.product.findMany({ where: { id: { in: o.items.map((i) => i.productId).filter(Boolean) as string[] } }, select: { id: true, weightGrams: true } });
      const grams = o.items.reduce((s, i) => s + (products.find((p) => p.id === i.productId)?.weightGrams ?? 600) * i.quantity, 0);
      const created = await createDomesticOrder({
        label: orderLabel(o.orderNumber),
        createdAt: o.createdAt,
        customerName: o.customerName,
        customerEmail: o.customerEmail,
        customerPhone: o.customerPhone,
        shippingAddr: o.shippingAddr,
        subtotal: o.subtotal,
        discount: o.discount,
        shippingFee: o.shippingFee,
        codFee: o.codFee,
        paymentMethod: o.paymentMethod,
        weightKg: grams / 1000,
        items: o.items.map((i) => ({ name: i.name, sku: i.productId || i.name, quantity: i.quantity, price: i.price, hsn: i.hsnCode })),
      });
      if (!created.order_id || !created.shipment_id) throw new Error(created.message || 'Shiprocket did not return an order id');
      o = await prisma.order.update({
        where: { id: o.id },
        data: { shiprocketOrderId: String(created.order_id), shiprocketShipmentId: String(created.shipment_id) },
        include: { items: true },
      });
    }

    // 2. Courier + AWB
    if (!o.awb) {
      const a = await assignAwb(o.shiprocketShipmentId!);
      o = await prisma.order.update({
        where: { id: o.id },
        data: { awb: a.awb, trackingNumber: a.awb, courier: a.courier || null, trackingUrl: trackingLink(a.awb) },
        include: { items: true },
      });
      await addEvent(prisma, o.id, 'AWB', `Booked with ${a.courier || 'our courier partner'}`, { detail: `Tracking number ${a.awb}`, dedupeKey: `awb:${a.awb}` });
    }

    // 3. Pickup + label (best effort: require explicit confirmation from Shiprocket before marking pickupOk)
    let labelUrl: string | null = null;
    let pickupOk = false;
    await schedulePickup(o.shiprocketShipmentId!)
      .then((res) => {
        if (res && (res.pickup_status === 1 || res.Status === true)) pickupOk = true;
      })
      .catch((e) => console.error('pickup scheduling failed', sanitizeProviderError(String(e?.message || e))));
    labelUrl = await generateLabel(o.shiprocketShipmentId!).catch(() => null);

    // 4. Invoice + e-mail (defer "shipped" mail to PICKED_UP webhook if pickup scheduling failed)
    await issueInvoice(o.id);
    if (pickupOk) await notifyShipped(o.id);
    return { ok: true, awb: o.awb, courier: o.courier, labelUrl };
  } catch (e: any) {
    const rawMsg = String(e?.message || e);
    const safeMsg = sanitizeProviderError(rawMsg);
    const ambiguousCreate = !o.shiprocketOrderId && /abort|timed?\s*out|timeout/i.test(rawMsg);
    console.error('shipOrder failed', orderId, safeMsg);
    if (ambiguousCreate) {
      await addEvent(
        prisma,
        orderId,
        'SHIPROCKET_TIMEOUT',
        'Shiprocket order creation timed out',
        { detail: 'Verify whether the order exists in Shiprocket before retrying to avoid duplicate shipments.', visible: false }
      ).catch(() => {});
      return {
        ok: false,
        step: 'shiprocket',
        error: 'Shiprocket timed out while creating the shipment. Verify in Shiprocket dashboard before retrying to avoid duplicate shipments.',
      };
    }
    return { ok: false, step: 'shiprocket', error: safeMsg };
  } finally {
    // Release only the exact booking lock we acquired so a slow hung request never unlocks a newer worker.
    await prisma.order
      .updateMany({ where: { id: orderId, shiprocketStatus: lockToken }, data: { shiprocketStatus: o.shiprocketOrderId ? 'NEW' : null } })
      .catch(() => {});
  }
}

/** For international orders, or when the Shiprocket API is down: the admin enters courier + tracking number by hand. */
export async function manualShip(orderId: string, d: { courier: string; awb: string; trackingUrl?: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const customUrl = d.trackingUrl ? safeHttpUrl(d.trackingUrl) : null;
  if (d.trackingUrl && !customUrl) {
    return { ok: false, error: 'Tracking link must start with http:// or https://' };
  }
  const res = await prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, orderId);
    if (!o) return { error: 'Order not found.' } as const;
    if (!['PAID', 'COD_PLACED', 'CRAFTING'].includes(o.status)) return { error: `An order that is ${o.status} cannot be shipped.` } as const;
    if (o.awb || o.shiprocketOrderId) return { error: 'This order already has shipment or tracking details.' } as const;
    const lockAt = lockTimestamp(o.shiprocketStatus);
    if (typeof o.shiprocketStatus === 'string' && o.shiprocketStatus.startsWith(LOCK) && Number.isFinite(lockAt) && Date.now() - lockAt < LOCK_MS) {
      return { error: 'Courier booking is already in progress for this order. Please refresh and try again.' } as const;
    }
    await tx.order.update({
      where: { id: o.id },
      data: {
        status: 'IN_TRANSIT',
        courier: d.courier.slice(0, 80),
        awb: d.awb.slice(0, 60),
        trackingNumber: d.awb.slice(0, 60),
        trackingUrl: customUrl || trackingLink(d.awb),
        shippedAt: new Date(),
        expiresAt: null,
      },
    });
    await addEvent(tx, o.id, 'SHIPPED', `Shipped with ${d.courier}`, { detail: `Tracking number ${d.awb}`, dedupeKey: 'shipped' });
    await issueInvoice(o.id, tx);
    return { ok: true } as const;
  });
  if (res.error) return { ok: false, error: res.error };
  await notifyShipped(orderId);
  return { ok: true };
}

/** Best-effort: tells Shiprocket the shipment is cancelled (used when an admin cancels an order that was already booked). */
export async function cancelShipment(orderId: string) {
  const o = await prisma.order.findUnique({ where: { id: orderId }, select: { shiprocketOrderId: true, shiprocketStatus: true } });
  if (!o?.shiprocketOrderId || o.shiprocketStatus === 'CANCELLED' || !shiprocketConfigured()) return;
  try {
    await cancelShiprocketOrder(o.shiprocketOrderId);
    await prisma.order
      .updateMany({ where: { id: orderId, shiprocketOrderId: o.shiprocketOrderId }, data: { shiprocketStatus: 'CANCELLED' } })
      .catch(() => {});
  } catch (e: any) {
    console.error('Shiprocket cancel failed', sanitizeProviderError(String(e?.message || e)));
  }
}

// ───────────────────────── tracking ─────────────────────────

export type TrackKind = 'PICKED_UP' | 'IN_TRANSIT' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'UNDELIVERED' | 'RTO_INITIATED' | 'RTO_DELIVERED' | 'CANCELLED' | 'LOST' | 'OTHER';

export function classifyTracking(raw: string): TrackKind {
  const s = String(raw || '').toUpperCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.includes('RTO')) return s.includes('DELIVERED') ? 'RTO_DELIVERED' : 'RTO_INITIATED';
  if (s.includes('UNDELIVERED') || s.includes('DELIVERY ATTEMPT') || s.includes('NOT DELIVERED')) return 'UNDELIVERED';
  if (s.includes('OUT FOR DELIVERY')) return 'OUT_FOR_DELIVERY';
  if (s.includes('DELIVERED')) return 'DELIVERED';
  if (s.includes('CANCEL')) return 'CANCELLED';
  if (s.includes('LOST') || s.includes('DAMAGED') || s.includes('DESTROYED')) return 'LOST';
  if (s.includes('PICKED UP') || s === 'SHIPPED' || s.includes('PICKUP DONE')) return 'PICKED_UP';
  if (s.includes('IN TRANSIT') || s.includes('REACHED') || s.includes('DISPATCHED') || s.includes('ARRIVED')) return 'IN_TRANSIT';
  return 'OTHER';
}

const TITLES: Partial<Record<TrackKind, string>> = {
  PICKED_UP: 'Picked up by the courier',
  IN_TRANSIT: 'On the way',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  UNDELIVERED: 'Delivery attempt unsuccessful',
  RTO_INITIATED: 'Could not be delivered - returning to us',
  RTO_DELIVERED: 'Returned to our warehouse',
};

export async function applyTrackingUpdate(u: {
  awb?: string | null;
  orderRef?: string | null;
  status: string;
  at?: Date | null;
}): Promise<'APPLIED' | 'IGNORED' | 'NOT_FOUND'> {
  const refNumber = u.orderRef && /^HW\d{1,9}$/i.test(u.orderRef) ? parseInt(u.orderRef.slice(2), 10) : null;
  let found: { id: string } | null = null;
  if (u.awb) {
    // AWB numbers are unique per courier but not across couriers: if two orders ever share one, the order number decides
    const byAwb = await prisma.order.findMany({ where: { awb: String(u.awb) }, select: { id: true, orderNumber: true }, take: 5 });
    found = byAwb.length === 1 ? byAwb[0] : (byAwb.find((x) => x.orderNumber === refNumber) ?? null);
  } else if (refNumber !== null) {
    found = await prisma.order.findUnique({ where: { orderNumber: refNumber }, select: { id: true } });
  }
  if (!found) return 'NOT_FOUND';

  const kind = classifyTracking(u.status);
  const at = u.at && !isNaN(u.at.getTime()) ? u.at : new Date();
  const label = u.status.slice(0, 80);

  const result = await prisma.$transaction(async (tx) => {
    const o = await lockOrder(tx, found.id);
    if (!o) return null;
    if (['PENDING', 'PAYMENT_REVIEW', 'CANCELLED', 'REFUNDED'].includes(o.status)) {
      return { id: o.id, outcome: 'IGNORED' as const, fx: {} as { notify?: 'DELIVERED' | 'SHIPPED'; alert?: string[] } };
    }
    if (o.status === 'DELIVERED' && ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'OTHER'].includes(kind)) {
      return { id: o.id, outcome: 'IGNORED' as const, fx: {} as { notify?: 'DELIVERED' | 'SHIPPED'; alert?: string[] } };
    }
    if (o.status === 'RTO' && ['PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'OTHER'].includes(kind)) {
      return { id: o.id, outcome: 'IGNORED' as const, fx: {} as { notify?: 'DELIVERED' | 'SHIPPED'; alert?: string[] } };
    }
    await tx.order.update({ where: { id: o.id }, data: { shiprocketStatus: label } });
    const key = `trk:${kind}:${label.toLowerCase()}`;
    const title = TITLES[kind] ?? label;
    const live = ['CRAFTING', 'PAID', 'COD_PLACED', 'IN_TRANSIT'].includes(o.status);
    const fx: { notify?: 'DELIVERED' | 'SHIPPED'; alert?: string[] } = {};

    if (kind === 'PICKED_UP' || kind === 'IN_TRANSIT' || kind === 'OUT_FOR_DELIVERY') {
      if (live && o.status !== 'IN_TRANSIT') {
        await tx.order.update({ where: { id: o.id }, data: { status: 'IN_TRANSIT', shippedAt: o.shippedAt ?? at, expiresAt: null } });
        fx.notify = 'SHIPPED';
      }
      await addEvent(tx, o.id, kind, title, { visible: live, dedupeKey: key, at });
    } else if (kind === 'DELIVERED') {
      if (live) {
        await tx.order.update({
          where: { id: o.id },
          data: { status: 'DELIVERED', deliveredAt: at, shippedAt: o.shippedAt ?? at, ...(o.paymentMethod === 'COD' && !o.paidAt ? { paidAt: at } : {}) },
        });
        await addEvent(tx, o.id, 'DELIVERED', title, { dedupeKey: 'delivered', at });
        if (o.paymentMethod === 'COD') await addEvent(tx, o.id, 'COD_COLLECTED', 'Cash payment collected', { dedupeKey: 'cod-collected', at });
        fx.notify = 'DELIVERED';
      }
    } else if (kind === 'UNDELIVERED') {
      await addEvent(tx, o.id, kind, title, { visible: live, dedupeKey: key, at });
      if (live) fx.alert = [`Delivery attempt failed for ${orderLabel(o.orderNumber)} (${label}). Contact the customer.`];
    } else if (kind === 'RTO_INITIATED' || kind === 'RTO_DELIVERED') {
      const canEnterRto = ['IN_TRANSIT', 'CRAFTING'].includes(o.status);
      if (canEnterRto) {
        await tx.order.update({ where: { id: o.id }, data: { status: 'RTO' } });
        await addEvent(tx, o.id, 'RTO', TITLES.RTO_INITIATED!, { dedupeKey: 'rto', at });
        if (o.paymentMethod === 'COD' && o.userId) {
          const u2 = await tx.user.update({ where: { id: o.userId }, data: { codFailures: { increment: 1 } }, select: { codFailures: true } });
          if (u2.codFailures >= config.codMaxFailures) await tx.user.update({ where: { id: o.userId }, data: { codBlocked: true } });
        }
      }
      if (kind === 'RTO_INITIATED') {
        if (canEnterRto) {
          fx.alert = [`${orderLabel(o.orderNumber)} is returning to origin (${o.paymentMethod}).${o.paymentMethod === 'ONLINE' ? ' Prepaid: decide about the refund.' : ' COD failure counted for the customer.'}`];
        }
      } else {
        await addEvent(tx, o.id, 'RTO_DELIVERED', title, { dedupeKey: 'rto-delivered', at });
        if (o.status === 'RTO' || canEnterRto) await releaseOrderResources(tx, o); // goods are back: put them on the shelf
        if (o.status === 'RTO' || canEnterRto) {
          fx.alert = [`${orderLabel(o.orderNumber)} reached the warehouse again.${o.paymentMethod === 'ONLINE' ? ' Prepaid: issue the refund from Admin → Orders.' : ' COD failure counted & stock returned.'}`];
        }
      }
    } else if (kind === 'CANCELLED' || kind === 'LOST') {
      await addEvent(tx, o.id, kind, label, { visible: false, dedupeKey: key, at });
      fx.alert = [`Courier status for ${orderLabel(o.orderNumber)}: ${label}. Check Shiprocket.`];
    } else {
      await addEvent(tx, o.id, 'TRACK', label, { visible: false, dedupeKey: key, at });
    }
    return { id: o.id, outcome: 'APPLIED' as const, fx };
  });
  if (!result) return 'NOT_FOUND';
  if (result.outcome === 'IGNORED') return 'IGNORED';
  if (result.fx.notify === 'SHIPPED') await notifyShipped(result.id).catch(() => {});
  if (result.fx.notify === 'DELIVERED') await notifyDelivered(result.id).catch(() => {});
  if (result.fx.alert) await alertAdmin('Shipment update needs attention', result.fx.alert, `trk-alert:${result.id}:${kind}`).catch(() => {});
  return 'APPLIED';
}

/** Cron fallback for lost webhooks: asks Shiprocket for the latest status of shipments that are on their way. */
export async function syncTracking(limit = 25) {
  if (!shiprocketConfigured()) return { checked: 0, updated: 0 };
  const rows = await prisma.order.findMany({
    where: { status: { in: ['CRAFTING', 'IN_TRANSIT'] }, awb: { not: null }, updatedAt: { lt: new Date(Date.now() - 20 * 60_000) } },
    orderBy: { updatedAt: 'asc' },
    take: limit,
    select: { id: true, awb: true },
  });
  let updated = 0;
  for (const r of rows) {
    try {
      const t = await trackAwb(r.awb!);
      if (t.status) {
        const res = await applyTrackingUpdate({ awb: r.awb, status: t.status });
        if (res === 'APPLIED') updated++;
      }
      await prisma.order.update({ where: { id: r.id }, data: { updatedAt: new Date() } });
    } catch (e: any) {
      console.error('tracking sync failed', r.awb, sanitizeProviderError(String(e?.message || e)));
    }
  }
  return { checked: rows.length, updated };
}
