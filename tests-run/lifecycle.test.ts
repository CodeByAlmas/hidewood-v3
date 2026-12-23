import { test, section, summary, assert, prisma, mkUser, mkProduct, item, addrIN, addrUS, placeInOrder, placeComOrder, placeLegacyStripeComOrder, rzpPay, rzpWebhook, stripePay, stripeWebhook, world, resetWorld, calls, sent, stockOf, fresh, HOST_COM, HOST_IN, rid, call, request, checkout, type TUser } from './harness';
import { shipOrder, manualShip, applyTrackingUpdate } from '@/lib/shipping';
import { createRefund } from '@/lib/refunds';
import { cancelOrder } from '@/lib/orders';
import { requestReturn, decideReturn, receiveReturn, refundReturn } from '@/lib/returns';
import { processOutbox } from '@/lib/notify/outbox';
import { normalizeIndianPhone } from '@/lib/validate';

const RUN = rid();
const pid = (s: string) => `${s}_${RUN}_${rid()}`;

async function paidIn(o: { price?: number; qty?: number; user?: TUser; couponCode?: string; product?: { id: string }; returnable?: boolean } = {}) {
  const user = o.user || (await mkUser());
  const p = (o.product as any) || (await mkProduct({ price: o.price ?? 1000, pool: 50, returnable: o.returnable }));
  const ord = await placeInOrder(user, p, 'Free Size', o.qty ?? 1, o.couponCode ? { couponCode: o.couponCode } : {});
  await rzpPay(ord, {}, pid('pay'));
  return { user, p, o: await fresh(ord.id) };
}
async function paidCom(o: { priceUsd?: number; qty?: number } = {}) {
  const user = await mkUser();
  const p = await mkProduct({ priceUsd: o.priceUsd ?? 50, pool: 50 });
  const ord = await placeComOrder(user, p, 'Free Size', o.qty ?? 1);
  await rzpPay(ord, {}, pid('pay'));
  return { user, p, o: await fresh(ord.id) };
}
async function codIn(user: TUser, p: { id: string }, qty = 1, over: Record<string, unknown> = {}) {
  const raw = '98' + String(Math.floor(10000000 + Math.random() * 89999999));
  const phone = normalizeIndianPhone(raw)!;
  await prisma.verifiedPhone.upsert({ where: { userId_phone: { userId: user.id, phone } }, create: { userId: user.id, phone }, update: {} });
  const r = await checkout(user, { items: [item(p, 'Free Size', qty)], shippingDetails: addrIN({ phone: raw }), paymentMethod: 'COD', ...over });
  return { r, phone };
}
async function courierHook(payload: any, token: string | null = process.env.SHIPROCKET_WEBHOOK_TOKEN!) {
  const { POST } = await import('@/app/api/webhook/courier/route');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token !== null) headers['x-api-key'] = token;
  const res = await POST(new Request('https://hidewood.in/api/webhook/courier', { method: 'POST', headers, body: JSON.stringify(payload) }));
  return { status: res.status, body: await res.json() };
}
const track = (o: { awb: string | null; orderNumber: number }, status: string, ts: string) => ({ awb: o.awb, order_id: 'HW' + String(o.orderNumber).padStart(6, '0'), current_status: status, current_timestamp: ts });
const emails = (to?: string) => sent().filter((m) => m.kind === 'email' && (!to || m.to === to));

async function main() {
  await prisma.$connect();

  section('Shipping (Shiprocket, domestic)');
  await test('ship a paid order: courier booked, AWB saved, order is CRAFTING, GST invoice issued with a legal number, customer e-mailed once', async () => {
    const { user, o } = await paidIn();
    const r = await shipOrder(o.id);
    assert.equal(r.ok, true, JSON.stringify(r));
    const s = await fresh(o.id);
    assert.equal(s.status, 'CRAFTING');
    assert.ok(s.awb && s.courier && s.shiprocketOrderId && s.shiprocketShipmentId);
    assert.equal(s.shiprocketStatus, 'NEW'); // lock released
    assert.equal(s.invoices.length, 1);
    assert.match(s.invoices[0].number, /^INV\/\d\d-\d\d\/\d{6}$/);
    assert.ok(s.invoices[0].number.length <= 16);
    await processOutbox({ limit: 50 });
    assert.equal(emails(user.email).filter((m) => /shipped|on its way|dispatch/i.test(m.subject || '')).length, 1, JSON.stringify(emails(user.email).map((m) => m.subject)));
    const created = calls.find((c) => c.url.endsWith('/orders/create/adhoc'))!;
    assert.equal(created.body.payment_method, 'Prepaid');
    assert.equal(created.body.pickup_location, 'Primary');
    assert.ok(created.body.weight > 0);
  });
  await test('double-click / two admins: 6 parallel "Ship" requests => ONE courier order', async () => {
    const { o } = await paidIn();
    const rs = await Promise.all(Array.from({ length: 6 }, () => shipOrder(o.id)));
    assert.equal(world.srOrders, 1, 'Shiprocket orders created: ' + world.srOrders);
    assert.equal(rs.filter((r) => r.ok).length >= 1, true, JSON.stringify(rs));
    const s = await fresh(o.id);
    assert.equal(s.invoices.length, 1);
    assert.ok(s.awb);
  });
  await test('Shiprocket fails at the AWB step: nothing is lost, retry continues and does NOT create a second courier order', async () => {
    const { o } = await paidIn();
    world.srFail = 'awb';
    const a = await shipOrder(o.id);
    assert.equal(a.ok, false);
    let s = await fresh(o.id);
    assert.equal(s.status, 'CRAFTING');
    assert.ok(s.shiprocketOrderId);
    assert.equal(s.awb, null);
    assert.equal(s.invoices.length, 0);
    world.srFail = null;
    const b = await shipOrder(o.id);
    assert.equal(b.ok, true, JSON.stringify(b));
    s = await fresh(o.id);
    assert.ok(s.awb);
    assert.equal(world.srOrders, 1);
    assert.equal(s.invoices.length, 1);
  });
  await test('Shiprocket rejects the order (e.g. wrong pickup name): admin gets a clear error, order stays shippable', async () => {
    const { o } = await paidIn();
    world.srFail = 'create';
    const a = await shipOrder(o.id);
    assert.equal(a.ok, false);
    assert.match((a as any).error, /pickup/i);
    assert.equal((await fresh(o.id)).shiprocketOrderId, null);
    world.srFail = null;
    assert.equal((await shipOrder(o.id)).ok, true);
  });
  await test('COD order: Shiprocket is told to collect exactly the order total (items + shipping + COD fee - discount)', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1200, pool: 5 });
    const { r } = await codIn(user, p, 2);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = await fresh(r.body.orderId);
    assert.equal(o.status, 'COD_PLACED');
    assert.equal((await shipOrder(o.id)).ok, true);
    const b = calls.find((c) => c.url.endsWith('/orders/create/adhoc'))!.body;
    assert.equal(b.payment_method, 'COD');
    const items = b.order_items.reduce((s: number, i: any) => s + i.selling_price * i.units, 0);
    const collected = items + (b.shipping_charges || 0) + (b.transaction_charges || 0) - (b.total_discount || 0);
    assert.equal(Math.round(collected * 100), Math.round(o.totalAmount * 100), JSON.stringify({ items, ship: b.shipping_charges, tx: b.transaction_charges, disc: b.total_discount, total: o.totalAmount }));
    assert.equal(Math.round(b.sub_total * 100), Math.round(o.subtotal * 100)); // parts, not the total
    assert.equal(b.shipping_charges, o.shippingFee);
  });
  await test('international order cannot go through the domestic courier API; manual shipment works and issues a zero-rated export invoice', async () => {
    const { user, o } = await paidCom({ priceUsd: 80 });
    const a = await shipOrder(o.id);
    assert.equal(a.ok, false);
    assert.equal(world.srOrders, 0);
    const m = await manualShip(o.id, { courier: 'DHL Express', awb: '1234567890', trackingUrl: 'https://www.dhl.com/track?id=1234567890' });
    assert.equal(m.ok, true);
    const s = await fresh(o.id);
    assert.equal(s.status, 'IN_TRANSIT');
    assert.equal(s.courier, 'DHL Express');
    assert.equal(s.invoices.length, 1);
    assert.match(s.invoices[0].number, /^EXP\/\d\d-\d\d\/\d{6}$/);
    const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: s.invoices[0].id } });
    const d: any = inv.data;
    assert.equal(JSON.stringify(d).includes('CGST'), false);
    assert.equal(JSON.stringify(d).includes('IGST') && /"igst":\s*[1-9]/.test(JSON.stringify(d)), false);
    await processOutbox({ limit: 50 });
    assert.ok(emails(user.email).some((m) => /shipped|on its way/i.test(m.subject || '')));
  });
  await test('a cancelled / unpaid / delivered order can never be shipped', async () => {
    const user = await mkUser();
    const p = await mkProduct({ pool: 5 });
    const unpaid = await placeInOrder(user, p);
    assert.equal((await shipOrder(unpaid.id)).ok, false);
    const { o: paid } = await paidIn();
    await cancelOrder(paid.id, { by: 'ADMIN', reason: 'test' });
    assert.equal((await shipOrder(paid.id)).ok, false);
    assert.equal(world.srOrders, 0);
  });

  section('Courier tracking webhook');
  await test('webhook needs the secret token (missing / wrong => 401, nothing changes)', async () => {
    const { o } = await paidIn();
    await shipOrder(o.id);
    const s = await fresh(o.id);
    assert.equal((await courierHook(track(s, 'IN TRANSIT', '2026-11-22 10:00:00'), null)).status, 401);
    assert.equal((await courierHook(track(s, 'IN TRANSIT', '2026-11-22 10:00:00'), 'wrong-token')).status, 401);
    assert.equal((await fresh(o.id)).status, 'CRAFTING');
  });
  await test('journey: picked up -> in transit -> delivered; replays are harmless; late older events cannot move it backwards', async () => {
    const { user, o } = await paidIn();
    await shipOrder(o.id);
    let s = await fresh(o.id);
    assert.equal((await courierHook(track(s, 'PICKED UP', '2026-11-22 09:00:00'))).status, 200);
    assert.equal((await fresh(o.id)).status, 'IN_TRANSIT');
    const it = track(s, 'IN TRANSIT', '2026-11-22 18:00:00');
    await courierHook(it);
    await courierHook(it); // replay
    await courierHook(track(s, 'OUT FOR DELIVERY', '2026-11-24 08:00:00'));
    await courierHook(track(s, 'DELIVERED', '2026-11-24 12:00:00'));
    s = await fresh(o.id);
    assert.equal(s.status, 'DELIVERED');
    assert.ok(s.deliveredAt);
    await courierHook(track(s, 'IN TRANSIT', '2026-11-22 18:30:00')); // late, out-of-order
    await courierHook(track(s, 'DELIVERED', '2026-11-24 12:00:00')); // replay
    s = await fresh(o.id);
    assert.equal(s.status, 'DELIVERED');
    assert.equal(s.events.filter((e) => e.type === 'DELIVERED').length, 1);
    await processOutbox({ limit: 50 });
    assert.equal(emails(user.email).filter((m) => /delivered/i.test(m.subject || '')).length, 1);
  });
  await test('batch payload (array) is processed; garbage / empty payload is rejected', async () => {
    const { o } = await paidIn();
    await shipOrder(o.id);
    const s = await fresh(o.id);
    const r = await courierHook([track(s, 'PICKED UP', '2026-11-22 09:00:00'), { junk: true }]);
    assert.equal(r.status, 200);
    assert.equal((await fresh(o.id)).status, 'IN_TRANSIT');
    assert.equal((await courierHook([])).status, 400);
  });
  await test('COD delivered: cash collected is recorded (paidAt + event)', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 900, pool: 5 });
    const { r } = await codIn(user, p);
    await shipOrder(r.body.orderId);
    const s = await fresh(r.body.orderId);
    await courierHook(track(s, 'DELIVERED', '2026-11-24 12:00:00'));
    const d = await fresh(s.id);
    assert.equal(d.status, 'DELIVERED');
    assert.ok(d.paidAt);
    assert.ok(d.events.some((e) => e.type === 'COD_COLLECTED'));
  });
  await test('RTO (customer refused) on COD: counted against the customer; two strikes switch COD off for that account; goods go back on the shelf', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 700, pool: 10 });
    for (let i = 0; i < 2; i++) {
      const { r } = await codIn(user, p);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      await shipOrder(r.body.orderId);
      const s = await fresh(r.body.orderId);
      await courierHook(track(s, 'IN TRANSIT', '2026-11-22 10:00:00'));
      await courierHook(track(s, 'RTO INITIATED', '2026-11-24 10:00:00'));
      assert.equal((await fresh(s.id)).status, 'RTO');
      await courierHook(track(s, 'RTO DELIVERED', '2026-11-27 10:00:00'));
      await courierHook(track(s, 'RTO DELIVERED', '2026-11-27 10:00:00'));
    }
    assert.equal(await stockOf(p.id), 10); // both parcels came back, restocked exactly once each
    const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(u.codFailures, 2);
    assert.equal(u.codBlocked, true);
    const again = await codIn(user, p);
    assert.equal(again.r.status, 403);
    assert.equal(again.r.body.code, 'COD_BLOCKED');
  });
  await test('RTO on a prepaid order: admin is alerted, refund stays a deliberate decision', async () => {
    const { o } = await paidIn();
    await shipOrder(o.id);
    const s = await fresh(o.id);
    await courierHook(track(s, 'IN TRANSIT', '2026-11-22 10:00:00'));
    await courierHook(track(s, 'RTO INITIATED', '2026-11-24 10:00:00'));
    assert.equal((await fresh(o.id)).status, 'RTO');
    await processOutbox({ limit: 50 });
    assert.ok(sent().some((m) => m.to === process.env.ADMIN_ALERT_EMAIL && /attention/i.test(m.subject || '')), JSON.stringify(sent().map((m) => m.subject)));
    assert.equal(world.rzpRefunds.length, 0);
  });
  await test('tracking update for an unknown AWB / order is ignored', async () => {
    assert.equal(await applyTrackingUpdate({ awb: 'NOPE123', status: 'DELIVERED' }), 'NOT_FOUND');
    assert.equal(await applyTrackingUpdate({ orderRef: 'HW999999999', status: 'DELIVERED' }), 'NOT_FOUND');
  });

  section('Cancellation');
  await test('customer cancels a paid order before packing: stock back, full refund started, e-mail sent; cancelling twice is harmless', async () => {
    const { user, p, o } = await paidIn({ price: 1500 });
    const before = await stockOf(p.id);
    const r = await cancelOrder(o.id, { by: 'CUSTOMER', reason: 'Ordered by mistake', ownerId: user.id });
    assert.deepEqual(r, { ok: true, refunded: true });
    assert.equal(world.rzpRefunds.length, 1);
    assert.equal(world.rzpRefunds[0].amount, Math.round(o.totalAmount * 100));
    assert.equal(await stockOf(p.id), (before as number) + 1);
    const again = await cancelOrder(o.id, { by: 'CUSTOMER', reason: 'again', ownerId: user.id });
    assert.equal(again.ok, false);
    assert.equal(world.rzpRefunds.length, 1);
    const s = await fresh(o.id);
    assert.equal(s.status, 'REFUNDED'); // processed refund of the full amount
    assert.equal(s.refundedAmount, s.totalAmount);
  });
  await test('customer cannot cancel once the order is being packed; somebody else\'s order is "not found"', async () => {
    const { user, o } = await paidIn();
    await shipOrder(o.id);
    const r = await cancelOrder(o.id, { by: 'CUSTOMER', reason: 'x', ownerId: user.id });
    assert.equal(r.ok, false);
    const other = await mkUser();
    const { o: o2 } = await paidIn();
    const r2 = await cancelOrder(o2.id, { by: 'CUSTOMER', reason: 'x', ownerId: other.id });
    assert.deepEqual(r2, { ok: false, error: 'Order not found.' });
    assert.equal((await fresh(o2.id)).status, 'PAID');
  });
  await test('COD order cancelled by the customer: nothing to refund, stock back', async () => {
    const user = await mkUser();
    const p = await mkProduct({ pool: 3 });
    const { r } = await codIn(user, p);
    const c = await cancelOrder(r.body.orderId, { by: 'CUSTOMER', reason: 'no', ownerId: user.id });
    assert.deepEqual(c, { ok: true, refunded: false });
    assert.equal(await stockOf(p.id), 3);
    assert.equal(world.rzpRefunds.length, 0);
  });
  await test('customer cancel through the API: IDOR safe, rate-limited path works', async () => {
    const { user, o } = await paidIn();
    const { POST } = await import('@/app/api/account/orders/[id]/cancel/route');
    const stranger = await mkUser();
    const bad = await call(POST as any, `/api/account/orders/${o.id}/cancel`, { token: stranger.token, body: { reason: 'x' } }, { params: Promise.resolve({ id: o.id }) });
    assert.equal(bad.status, 404);
    const ok = await call(POST as any, `/api/account/orders/${o.id}/cancel`, { token: user.token, body: { reason: 'x' } }, { params: Promise.resolve({ id: o.id }) });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.refunded, true);
  });
  await test('admin cancels an order that is already booked with the courier: shipment cancelled at Shiprocket + customer refunded', async () => {
    const { o } = await paidIn();
    await shipOrder(o.id);
    const s = await fresh(o.id);
    const { cancelShipment } = await import('@/lib/shipping');
    await cancelShipment(s.id);
    assert.deepEqual(world.srCancels, [Number(s.shiprocketOrderId)]);
    const c = await cancelOrder(s.id, { by: 'ADMIN', reason: 'Out of stock at the workshop' });
    assert.equal(c.ok, true);
    assert.equal(world.rzpRefunds.length, 1);
  });

  section('Refunds, credit notes');
  await test('partial refunds add up, can never exceed what was paid, and the gateway receives idempotency keys', async () => {
    const { o } = await paidIn({ price: 2000 }); // total 2450
    await shipOrder(o.id); // credit notes need an invoice, and the invoice is issued when the parcel is booked
    const r1 = await createRefund({ orderId: o.id, amountMinor: 50000, reason: 'Goodwill', initiatedBy: 'ADMIN' });
    assert.equal(r1.ok, true);
    const r2 = await createRefund({ orderId: o.id, amountMinor: 60000, reason: 'Goodwill 2', initiatedBy: 'ADMIN' });
    assert.equal(r2.ok, true);
    const r3 = await createRefund({ orderId: o.id, amountMinor: 200000, reason: 'Too much', initiatedBy: 'ADMIN' });
    assert.equal(r3.ok, false);
    const s = await fresh(o.id);
    assert.equal(s.refundedAmount, 1100);
    assert.equal(s.status, 'CRAFTING'); // partially refunded orders stay live (not REFUNDED)
    assert.equal(world.rzpRefunds.length, 2);
    assert.ok(world.rzpRefunds.every((r) => r.key && /^[A-Za-z0-9_-]{10,64}$/.test(r.key) && r.key.startsWith('refund_part_')));
    const rest = await createRefund({ orderId: o.id, reason: 'Rest', initiatedBy: 'ADMIN' });
    assert.equal(rest.ok, true);
    const end = await fresh(o.id);
    assert.equal(end.status, 'REFUNDED');
    assert.equal(end.refundedAmount, 2450);
    // one credit note per refund, legal numbering
    assert.equal(end.invoices.filter((i) => i.kind === 'CREDIT_NOTE').length, 3);
    for (const i of end.invoices) assert.match(i.number, /^(CN|INV)\/\d\d-\d\d\/\d{6}$/);
  });
  await test('two admins refund the same amount at the same moment => only one goes through', async () => {
    const { o } = await paidIn({ price: 1000 });
    const [a, b] = await Promise.all([createRefund({ orderId: o.id, reason: 'x', initiatedBy: 'ADMIN' }), createRefund({ orderId: o.id, reason: 'x', initiatedBy: 'ADMIN' })]);
    assert.equal([a, b].filter((r) => r.ok).length, 1, JSON.stringify([a, b]));
    assert.equal(world.rzpRefunds.length, 1);
  });
  await test('gateway rejects the refund: it is logged as FAILED, admin is alerted, the order is not marked refunded, retry works', async () => {
    const { o } = await paidIn();
    world.rzpRefundFail = true;
    const a = await createRefund({ orderId: o.id, reason: 'x', initiatedBy: 'ADMIN' });
    assert.equal(a.ok, false);
    let s = await fresh(o.id);
    assert.equal(s.refundedAmount, 0);
    assert.equal(s.refunds[0].status, 'FAILED');
    world.rzpRefundFail = false;
    const b = await createRefund({ orderId: o.id, reason: 'retry', initiatedBy: 'ADMIN' });
    assert.equal(b.ok, true);
    s = await fresh(o.id);
    assert.equal(s.status, 'REFUNDED');
    assert.equal(world.rzpRefunds.length, 1);
  });
  await test('refund webhooks: processed once even when delivered twice; a refund made by hand in the Razorpay dashboard is picked up', async () => {
    const { o } = await paidIn({ price: 1000 }); // 1450
    const ev = (id: string, amount: number, status = 'processed') => ({ refund: { entity: { id, payment_id: o.paymentId, amount, status } } });
    const a = await rzpWebhook('refund.processed', ev('rfnd_dash_' + RUN, 40000));
    assert.equal(a.status, 200);
    await rzpWebhook('refund.processed', ev('rfnd_dash_' + RUN, 40000));
    let s = await fresh(o.id);
    assert.equal(s.refundedAmount, 400);
    assert.equal(s.refunds.length, 1);
    await rzpWebhook('refund.processed', ev('rfnd_dash2_' + RUN, 105000));
    s = await fresh(o.id);
    assert.equal(s.refundedAmount, 1450);
    assert.equal(s.status, 'REFUNDED');
  });
  await test('refund webhook "failed" marks the refund FAILED so it can be retried', async () => {
    const { o } = await paidIn();
    const r = await createRefund({ orderId: o.id, amountMinor: 10000, reason: 'x', initiatedBy: 'ADMIN' });
    assert.equal(r.ok, true);
    await prisma.refund.update({ where: { id: (r as any).refund.id }, data: { status: 'PENDING' } });
    const { failRefund } = await import('@/lib/refunds');
    await failRefund((r as any).refund.gatewayRefundId, 'bank rejected');
    assert.equal((await prisma.refund.findUniqueOrThrow({ where: { id: (r as any).refund.id } })).status, 'FAILED');
  });
  await test('Razorpay international refund path: full refund of a .com order', async () => {
    const { o } = await paidCom({ priceUsd: 60 });
    const r = await createRefund({ orderId: o.id, reason: 'Customer request', initiatedBy: 'ADMIN' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(world.rzpRefunds.length, 1);
    assert.match(world.rzpRefunds[0].key || '', /^refund_full_[a-f0-9]{32}$/);
    assert.equal(world.rzpRefunds[0].amount, Math.round(o.totalAmount * 100));
    assert.equal((await fresh(o.id)).status, 'REFUNDED');
  });
  await test('Legacy Stripe refund path: full refund of a historical international Stripe order', async () => {
    const user = await mkUser();
    const p = await mkProduct({ priceUsd: 60, pool: 50 });
    const ord = await placeLegacyStripeComOrder(user, p, 'Free Size', 1);
    await stripePay(ord, {}, pid('pi'));
    const o = await fresh(ord.id);
    const r = await createRefund({ orderId: o.id, reason: 'Customer request', initiatedBy: 'ADMIN' });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(world.stripeRefunds.length, 1);
    assert.equal(world.stripeRefunds[0].amount, Math.round(o.totalAmount * 100));
    assert.equal((await fresh(o.id)).status, 'REFUNDED');
  });
  await test('COD refund is manual: row is MANUAL_DUE, admin alerted, marking it paid completes it (once)', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 800, pool: 4 });
    const { r } = await codIn(user, p);
    await shipOrder(r.body.orderId);
    const s = await fresh(r.body.orderId);
    assert.equal((await createRefund({ orderId: s.id, reason: 'early', initiatedBy: 'ADMIN' })).ok, false); // nothing collected yet
    await courierHook(track(s, 'DELIVERED', '2026-11-24 12:00:00'));
    const rf = await createRefund({ orderId: s.id, reason: 'Defective', initiatedBy: 'ADMIN' });
    assert.equal(rf.ok, true);
    assert.equal((rf as any).refund.status, 'MANUAL_DUE');
    assert.equal(world.rzpRefunds.length, 0);
    const { markManualRefundPaid } = await import('@/lib/adminOps');
    assert.equal((await markManualRefundPaid((rf as any).refund.id, 'UTR123')).ok, true);
    assert.equal((await markManualRefundPaid((rf as any).refund.id, 'UTR123')).ok, false);
    assert.equal((await fresh(s.id)).status, 'REFUNDED');
  });
  await test('credit note mirrors the invoice proportionally (GST reverses with the refund)', async () => {
    const { o } = await paidIn({ price: 1000, qty: 2 }); // 2000 + 450
    await shipOrder(o.id);
    const inv = (await fresh(o.id)).invoices.find((i) => i.number.startsWith('INV'))!;
    assert.ok(inv);
    const refund = await createRefund({ orderId: o.id, amountMinor: Math.round((o.totalAmount * 100) / 2), reason: 'Half', initiatedBy: 'ADMIN' });
    assert.equal(refund.ok, true);
    const end = await fresh(o.id);
    const cn = end.invoices.find((i) => i.number.startsWith('CN'))!;
    assert.ok(cn);
    const invData: any = (await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).data;
    const cnData: any = (await prisma.invoice.findUniqueOrThrow({ where: { id: cn.id } })).data;
    const t = invData.totals, c = cnData.totals;
    assert.equal(invData.kind, 'TAX_INVOICE');
    assert.equal(cnData.kind, 'CREDIT_NOTE');
    assert.equal(cnData.originalInvoiceNumber, invData.number);
    assert.ok(Math.abs(c.totalMinor * 2 - t.totalMinor) <= 2, `credit note ${c.totalMinor} should be half of invoice ${t.totalMinor}`);
    assert.ok(Math.abs((c.cgstMinor + c.sgstMinor + c.igstMinor) * 2 - (t.cgstMinor + t.sgstMinor + t.igstMinor)) <= 2, 'GST must reverse proportionally');
    assert.equal(t.taxableMinor + t.cgstMinor + t.sgstMinor + t.igstMinor, t.totalMinor, 'invoice must add up');
  });

  section('Returns');
  async function deliveredOrder(o: { price?: number; qty?: number; couponCode?: string; returnable?: boolean } = {}) {
    const { user, p, o: ord } = await paidIn({ price: o.price ?? 1000, qty: o.qty ?? 2, couponCode: o.couponCode, returnable: o.returnable });
    await shipOrder(ord.id);
    const s = await fresh(ord.id);
    await courierHook(track(s, 'DELIVERED', '2026-11-24 12:00:00'));
    await prisma.order.update({ where: { id: s.id }, data: { deliveredAt: new Date() } });
    return { user, p, o: await fresh(s.id) };
  }
  await test('return: request -> approve -> receive (restock) -> refund of the item value only; quantities cannot be over-returned', async () => {
    const { user, p, o } = await deliveredOrder({ price: 1000, qty: 2 });
    const stockBefore = await stockOf(p.id);
    const it = o.items[0];
    const r1 = await requestReturn({ userId: user.id, orderId: o.id, items: [{ orderItemId: it.id, quantity: 1 }], reason: 'Size / fit is not right' });
    await assert.rejects(() => requestReturn({ userId: user.id, orderId: o.id, items: [{ orderItemId: it.id, quantity: 2 }], reason: 'Changed my mind' }), /already requested/);
    await decideReturn(r1.id, 'APPROVE', 'Send it back');
    await receiveReturn(r1.id, true);
    assert.equal(await stockOf(p.id), (stockBefore as number) + 1);
    await refundReturn(r1.id, { by: 'ADMIN' });
    const s = await fresh(o.id);
    assert.equal(s.refundedAmount, 1000); // 1 unit, shipping not refunded
    assert.equal(s.status, 'DELIVERED');
    assert.equal(s.returns[0].status, 'REFUNDED');
    const r2 = await requestReturn({ userId: user.id, orderId: o.id, items: [{ orderItemId: it.id, quantity: 1 }], reason: 'Changed my mind' });
    assert.ok(r2.id);
    await assert.rejects(() => requestReturn({ userId: user.id, orderId: o.id, items: [{ orderItemId: it.id, quantity: 1 }], reason: 'Changed my mind' }), /already requested/);
  });
  await test('returns: two simultaneous requests for the same unit => only one is accepted', async () => {
    const { user, o } = await deliveredOrder({ price: 500, qty: 1 });
    const it = o.items[0];
    const rs = await Promise.allSettled([1, 2, 3].map(() => requestReturn({ userId: user.id, orderId: o.id, items: [{ orderItemId: it.id, quantity: 1 }], reason: 'Other' })));
    assert.equal(rs.filter((r) => r.status === 'fulfilled').length, 1, JSON.stringify(rs.map((r) => r.status)));
  });
  await test('rejecting a return frees the units so the customer can ask again', async () => {
    const { user, o } = await deliveredOrder({ price: 500, qty: 1 });
    const it = o.items[0];
    const r = await requestReturn({ userId: user.id, orderId: o.id, items: [{ orderItemId: it.id, quantity: 1 }], reason: 'Other' });
    await decideReturn(r.id, 'REJECT', 'Used item');
    const again = await requestReturn({ userId: user.id, orderId: o.id, items: [{ orderItemId: it.id, quantity: 1 }], reason: 'Other' });
    assert.ok(again.id);
  });
  await test('return refund subtracts the coupon share', async () => {
    const c = await prisma.coupon.create({ data: { code: 'RET' + rid().toUpperCase(), type: 'FIXED', fixedInr: 200, fixedUsd: 3 } });
    const { user, o } = await deliveredOrder({ price: 1000, qty: 2, couponCode: c.code }); // subtotal 2000, discount 200
    const it = o.items[0];
    const r = await requestReturn({ userId: user.id, orderId: o.id, items: [{ orderItemId: it.id, quantity: 1 }], reason: 'Other' });
    await decideReturn(r.id, 'APPROVE');
    await receiveReturn(r.id, false);
    await refundReturn(r.id, { by: 'ADMIN' });
    assert.equal((await fresh(o.id)).refundedAmount, 900); // 1000 - 10% share of the 200 discount
  });
  await test('return rules: window closed, not delivered, other customer, non-returnable product', async () => {
    const { user, o } = await deliveredOrder({ price: 500, qty: 1 });
    const it = o.items[0];
    await prisma.order.update({ where: { id: o.id }, data: { deliveredAt: new Date(Date.now() - 40 * 86400_000) } });
    await assert.rejects(() => requestReturn({ userId: user.id, orderId: o.id, items: [{ orderItemId: it.id, quantity: 1 }], reason: 'Other' }), /window/i);
    const { o: paid, user: u2 } = await paidIn();
    await assert.rejects(() => requestReturn({ userId: u2.id, orderId: paid.id, items: [{ orderItemId: paid.items[0].id, quantity: 1 }], reason: 'Other' }), /delivered/i);
    const stranger = await mkUser();
    const d2 = await deliveredOrder({ price: 500, qty: 1 });
    await assert.rejects(() => requestReturn({ userId: stranger.id, orderId: d2.o.id, items: [{ orderItemId: d2.o.items[0].id, quantity: 1 }], reason: 'Other' }), /not found/i);
    const d3 = await deliveredOrder({ price: 500, qty: 1, returnable: false });
    await assert.rejects(() => requestReturn({ userId: d3.user.id, orderId: d3.o.id, items: [{ orderItemId: d3.o.items[0].id, quantity: 1 }], reason: 'Other' }), /cannot be returned/i);
  });

  section('Phase B regressions: HIGH-01 refund timeout/replay, HIGH-02 cancel atomicity, MED-04/05/08');
  await test('HIGH-01: gateway timeout on refund reconciles without double refund; uncertain lookup fails closed; delayed webhook & concurrent retry stay exact', async () => {
    // 1. Gateway creates refund then HTTP times out -> FAILED locally with gatewayRefundId=null
    const { o: o1 } = await paidIn({ price: 1000 }); // total 1450
    world.rzpRefundTimeout = true;
    const f1 = await createRefund({ orderId: o1.id, reason: 'Timeout test', initiatedBy: 'ADMIN' });
    assert.equal(f1.ok, false);
    assert.equal(world.rzpRefunds.length, 1);
    let s1 = await fresh(o1.id);
    assert.equal(s1.refunds[0].status, 'FAILED');
    assert.equal(s1.refunds[0].gatewayRefundId, null);

    // 2. If gateway refund list is unreachable while retrying, fail closed (NO second refund)
    world.rzpRefundTimeout = false;
    world.rzpRefundListFail = true;
    const fBlocked = await createRefund({ orderId: o1.id, reason: 'Uncertain retry', initiatedBy: 'ADMIN' });
    assert.equal(fBlocked.ok, false);
    assert.equal(world.rzpRefunds.length, 1);
    world.rzpRefundListFail = false;

    // 3. Reconciling retry attaches existing rfnd_ and finalizes without creating a second gateway refund
    const rec = await createRefund({ orderId: o1.id, reason: 'Safe retry', initiatedBy: 'ADMIN' });
    assert.equal(rec.ok, true, JSON.stringify(rec));
    assert.equal(world.rzpRefunds.length, 1, 'must NOT create a duplicate gateway refund');
    s1 = await fresh(o1.id);
    assert.equal(s1.status, 'REFUNDED');
    assert.equal(s1.refundedAmount, 1450);

    // 4. Delayed refund.processed webhook after timeout + duplicate webhook replay never double-count
    resetWorld();
    const { o: o2 } = await paidIn({ price: 1000 });
    world.rzpRefundTimeout = true;
    await createRefund({ orderId: o2.id, amountMinor: 50000, reason: 'Partial timeout', initiatedBy: 'ADMIN' });
    world.rzpRefundTimeout = false;
    const delayed = world.rzpRefunds[0];
    const wh1 = await rzpWebhook('refund.processed', { refund: { entity: { id: delayed.id, payment_id: o2.paymentId, amount: 50000, status: 'processed' } } });
    assert.equal(wh1.status, 200);
    await rzpWebhook('refund.processed', { refund: { entity: { id: delayed.id, payment_id: o2.paymentId, amount: 50000, status: 'processed' } } });
    assert.equal((await fresh(o2.id)).refundedAmount, 500);

    // 5. Concurrent retries on an unresolved FAILED refund only trigger one gateway action
    resetWorld();
    const { o: o3 } = await paidIn({ price: 800 });
    world.rzpRefundFail = true;
    await createRefund({ orderId: o3.id, reason: 'fail first', initiatedBy: 'ADMIN' });
    world.rzpRefundFail = false;
    const [c1, c2] = await Promise.all([
      createRefund({ orderId: o3.id, reason: 'retry A', initiatedBy: 'ADMIN' }),
      createRefund({ orderId: o3.id, reason: 'retry B', initiatedBy: 'ADMIN' }),
    ]);
    assert.equal(c1.ok && c2.ok, true);
    assert.equal(world.rzpRefunds.length, 1);
    assert.equal((await fresh(o3.id)).refundedAmount, o3.totalAmount);
  });

  await test('HIGH-02: paid order cancel sets refundNeeded atomically so failed/skipped refunds appear in NEEDS_ATTENTION and recover cleanly', async () => {
    const { user, p, o } = await paidIn({ price: 1200 });
    world.rzpRefundFail = true;
    const res = await cancelOrder(o.id, { by: 'CUSTOMER', reason: 'Changed mind', ownerId: user.id });
    assert.equal(res.ok, true);
    assert.equal(res.refunded, false);

    let s = await fresh(o.id);
    assert.equal(s.status, 'CANCELLED');
    assert.equal(s.refundNeeded, true, 'refundNeeded must be set atomically inside cancellation transaction');
    assert.equal(await stockOf(p.id), 50);

    const { GET: adminOrdersGet } = await import('@/app/api/admin/orders/route');
    const att1 = await call(adminOrdersGet as any, `/api/admin/orders?q=${encodeURIComponent(user.email)}&attention=1`, { admin: true });
    assert.equal(att1.body.total, 1, 'failed cancel refund must surface in NEEDS_ATTENTION');

    // Concurrent second cancel fails safely without mutating stock
    const dupCancel = await cancelOrder(o.id, { by: 'ADMIN', reason: 'dup' });
    assert.equal(dupCancel.ok, false);
    assert.equal(await stockOf(p.id), 50);

    // Simulated post-tx crash (CANCELLED + refundNeeded=true + 0 Refund rows) also recovers cleanly via createRefund
    await prisma.refund.deleteMany({ where: { orderId: o.id } });
    const attCrash = await call(adminOrdersGet as any, `/api/admin/orders?q=${encodeURIComponent(user.email)}&attention=1`, { admin: true });
    assert.equal(attCrash.body.total, 1, 'stranded cancel with zero Refund rows still surfaces via refundNeeded=true');

    world.rzpRefundFail = false;
    const rec = await createRefund({ orderId: o.id, reason: 'Admin retry', initiatedBy: 'ADMIN' });
    assert.equal(rec.ok, true);
    s = await fresh(o.id);
    assert.equal(s.status, 'REFUNDED');
    assert.equal(s.refundNeeded, false);
    const attDone = await call(adminOrdersGet as any, `/api/admin/orders?q=${encodeURIComponent(user.email)}&attention=1`, { admin: true });
    assert.equal(attDone.body.total, 0);
  });

  await test('Phase C.3.6: legacy colon-delimited FAILED refund maps to valid Razorpay key on retry without 400 rejection', async () => {
    const { o } = await paidCom({ priceUsd: 68 });
    const legacyKey = `refund:${o.id}:order:${Math.round(o.totalAmount * 100)}:0`;
    await prisma.refund.create({
      data: {
        orderId: o.id,
        amount: o.totalAmount,
        currency: o.currency,
        gateway: 'RAZORPAY',
        status: 'FAILED',
        reason: 'Legacy colon failure',
        initiatedBy: 'CUSTOMER',
        idempotencyKey: legacyKey,
        failureReason: 'Razorpay 400: The idempotency key must only contain alphanumeric characters, underscores, and hyphens.',
      },
    });
    const retry = await createRefund({ orderId: o.id, reason: 'Post-fix retry', initiatedBy: 'ADMIN' });
    assert.equal(retry.ok, true, JSON.stringify(retry));
    assert.equal(world.rzpRefunds.length, 1);
    assert.match(world.rzpRefunds[0].key || '', /^refund_leg_[a-f0-9]{32}$/);
    const after = await fresh(o.id);
    assert.equal(after.status, 'REFUNDED');
    assert.equal(after.refunds[0].idempotencyKey, legacyKey);
  });

  await test('MED-04 & MED-05: unpaid COD RTO cannot create MANUAL_DUE refund; direct RTO_DELIVERED transitions RTO, increments codFailures, and restocks once', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 900, pool: 4 });
    const { r } = await codIn(user, p);
    await shipOrder(r.body.orderId);
    const s = await fresh(r.body.orderId);

    // Jump straight from CRAFTING/IN_TRANSIT to RTO DELIVERED without intermediate RTO INITIATED
    await courierHook(track(s, 'IN TRANSIT', '2026-11-22 10:00:00'));
    await courierHook(track(s, 'RTO DELIVERED', '2026-11-26 12:00:00'));
    await courierHook(track(s, 'RTO DELIVERED', '2026-11-26 12:00:00')); // idempotent replay
    const afterRto = await fresh(s.id);
    assert.equal(afterRto.status, 'RTO');
    assert.equal(afterRto.paidAt, null);
    assert.equal(await stockOf(p.id), 4);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).codFailures, 1);

    // MED-04: Unpaid COD RTO must be refused for MANUAL_DUE refund
    const badRefund = await createRefund({ orderId: s.id, reason: 'No cash collected', initiatedBy: 'ADMIN' });
    assert.equal(badRefund.ok, false);
    const { GET: adminOrderGet } = await import('@/app/api/admin/orders/[id]/route');
    const detail = await call(adminOrderGet as any, `/api/admin/orders/${s.id}`, { admin: true }, { params: Promise.resolve({ id: s.id }) });
    assert.equal(detail.body.actions.refund, false);
  });

  await test('MED-08: lock token prevents stale lock override, manualShip creates atomic invoice, and issue-invoice recovers missing invoices', async () => {
    // 1. Atomic invoice in manualShip + idempotent issue-invoice action
    const { o: oCom } = await paidCom({ priceUsd: 50 });
    const m = await manualShip(oCom.id, { courier: 'DHL', awb: 'AWB-MED08-' + rid() });
    assert.equal(m.ok, true);
    assert.equal((await fresh(oCom.id)).invoices.length, 1);

    // 2. Recovery action when an IN_TRANSIT order lacks an invoice
    const { o: oIn } = await paidIn({ price: 950 });
    await prisma.order.update({ where: { id: oIn.id }, data: { status: 'IN_TRANSIT', awb: 'MANUAL123', courier: 'BlueDart' } });
    const { GET: adminOrderGet, POST: adminOrderPost } = await import('@/app/api/admin/orders/[id]/route');
    const dBefore = await call(adminOrderGet as any, `/api/admin/orders/${oIn.id}`, { admin: true }, { params: Promise.resolve({ id: oIn.id }) });
    assert.equal(dBefore.body.missingInvoice, true);
    const recInv = await call(adminOrderPost as any, `/api/admin/orders/${oIn.id}`, { admin: true, body: { action: 'issue-invoice' } }, { params: Promise.resolve({ id: oIn.id }) });
    assert.equal(recInv.status, 200);
    assert.equal((await fresh(oIn.id)).invoices.length, 1);

    // 3. Stale lock timestamp expired + new active worker lock is never cleared on cleanup
    const { o: oLock } = await paidIn({ price: 850 });
    const newerLock = `LOCK:${Date.now()}:active99`;
    await prisma.order.update({ where: { id: oLock.id }, data: { status: 'CRAFTING', shiprocketStatus: newerLock } });
    const blocked = await shipOrder(oLock.id);
    assert.equal(blocked.ok, false);
    assert.equal((await fresh(oLock.id)).shiprocketStatus, newerLock, 'rejected worker must never clear another active lock');
  });

  await test('FUNC-D3 & FUNC-F1: InvoiceView omits duplicate stateCode, partial credit notes explain proration, and concurrent reclaimCoupon enforces perUserLimit', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const invView = fs.readFileSync(path.join(process.cwd(), 'components/InvoiceView.tsx'), 'utf8');
    assert.equal(invView.includes('{d.placeOfSupply}{d.buyer.stateCode'), false, 'Duplicate stateCode suffix must be removed');
    assert.match(invView, /<div className="font-bold">\{d\.placeOfSupply\}<\/div>/);

    const { buildInvoiceData, buildCreditNoteData } = await import('@/lib/gst');
    const orig = buildInvoiceData(
      {
        orderLabel: 'HW000001',
        createdAt: new Date('2026-12-01T09:00:00Z'),
        region: 'IN',
        currency: 'INR',
        paymentMethod: 'ONLINE',
        customerName: 'Asha',
        customerEmail: 'asha@example.com',
        customerPhone: '+919876543210',
        shippingFee: 0,
        codFee: 0,
        discount: 0,
        shippingAddr: { name: 'Asha', address: '12 MG Road', city: 'Mumbai', state: 'Maharashtra', pincode: '400001', country: 'IN' },
        items: [{ name: 'Belt', size: 'Free Size', hsnCode: '4203', gstRate: 18, price: 1000, quantity: 1 }],
      },
      'TAX_INVOICE',
      'INV/26-27/000001',
      new Date('2026-12-01T10:00:00Z')
    );
    assert.equal(orig.placeOfSupply, 'Maharashtra (27)');
    const partialCn = buildCreditNoteData(orig, 50000, 'CN/26-27/000001', new Date('2026-12-02T10:00:00Z'));
    assert.equal(partialCn.notes.some((n) => /Partial credit note/i.test(n)), true);

    // Concurrent late-payment reclaimCoupon + new checkout by same user respects perUserLimit=1
    const user = await mkUser();
    const p = await mkProduct({ price: 2000, pool: 5 });
    const cpn = await prisma.coupon.create({
      data: { code: 'F1RACE' + rid().toUpperCase(), type: 'PERCENT', percent: 10, usageLimit: 10, perUserLimit: 1, active: true },
    });
    const expired = await placeInOrder(user, p, 'Free Size', 1, { couponCode: cpn.code });
    const { cancelUnpaid, markOrderPaid } = await import('@/lib/orders');
    await cancelUnpaid(expired.id, 'PAYMENT_EXPIRED');
    assert.equal((await fresh(expired.id)).status, 'CANCELLED');

    const freshPayId = 'pay_f1_' + rid();
    const [lateRes, newCheckout] = await Promise.all([
      markOrderPaid({ orderId: expired.id, gateway: 'RAZORPAY', paymentId: freshPayId, amountMinor: Math.round(expired.totalAmount * 100), currency: 'INR' }),
      checkout(user, { items: [item(p)], shippingDetails: addrIN(), paymentMethod: 'ONLINE', couponCode: cpn.code }),
    ]);
    // Both orders succeeded OR one rejected coupon limit; either way active redemptions for user+coupon never exceed 1!
    const activeRedemptions = await prisma.couponRedemption.count({ where: { couponId: cpn.id, userId: user.id, releasedAt: null } });
    assert.equal(activeRedemptions <= 1, true, `Expected <= 1 active redemption for user, got ${activeRedemptions} (late=${lateRes}, new=${newCheckout.status})`);
  });

  await test('LOCK-01: acceptReviewedPayment matches advisory->stock->coupon lock order, handles coupon limits, and preserves stockReleased=false', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const adminOpsSrc = fs.readFileSync(path.join(process.cwd(), 'lib/adminOps.ts'), 'utf8');
    const lockIdx = adminOpsSrc.indexOf("pg_advisory_xact_lock(hashtext('order:'");
    const stockIdx = adminOpsSrc.indexOf('reserveStock(tx', Math.max(0, lockIdx));
    const reclaimIdx = adminOpsSrc.indexOf('reclaimCoupon(tx', Math.max(0, stockIdx));
    assert.equal(lockIdx > 0 && stockIdx > lockIdx && reclaimIdx > stockIdx, true, 'Lock order must be advisory -> stock -> coupon');

    const { acceptReviewedPayment } = await import('@/lib/adminOps');
    const { cancelUnpaid } = await import('@/lib/orders');

    // 1. Expired/released PAYMENT_REVIEW order concurrent with placeOrder() -> zero deadlock + COUPON_LIMIT_EXCEEDED when limit hit
    const u1 = await mkUser();
    const p1 = await mkProduct({ price: 2000, pool: 5 });
    const cpn = await prisma.coupon.create({
      data: { code: 'L01' + rid().toUpperCase(), type: 'PERCENT', percent: 10, usageLimit: 10, perUserLimit: 1, active: true },
    });
    const rev1 = await placeInOrder(u1, p1, 'Free Size', 1, { couponCode: cpn.code });
    await cancelUnpaid(rev1.id, 'PAYMENT_EXPIRED');
    await prisma.order.update({ where: { id: rev1.id }, data: { status: 'PAYMENT_REVIEW', paymentId: 'pay_l01_' + rid(), refundNeeded: true } });

    const [accRes, chkRes] = await Promise.all([
      acceptReviewedPayment(rev1.id, 'Verified mismatch concurrently'),
      checkout(u1, { items: [item(p1)], shippingDetails: addrIN(), paymentMethod: 'ONLINE', couponCode: cpn.code }),
    ]);
    assert.equal(accRes.ok, true, 'Concurrent acceptReviewedPayment must succeed without deadlock');
    const done1 = await fresh(rev1.id);
    assert.equal(done1.status, 'PAID');
    assert.equal(done1.stockReleased, false);
    assert.equal(done1.refundNeeded, false);
    const activeRed = await prisma.couponRedemption.count({ where: { couponId: cpn.id, userId: u1.id, releasedAt: null } });
    assert.equal(activeRed <= 1, true, `perUserLimit=1 must hold under concurrency (chk=${chkRes.status})`);

    // Explicit COUPON_LIMIT_EXCEEDED timeline emission when coupon already reached global usageLimit before acceptReviewedPayment
    const u2 = await mkUser();
    const exhausted = await prisma.coupon.create({
      data: { code: 'L01EX' + rid().toUpperCase(), type: 'PERCENT', percent: 10, usageLimit: 1, usedCount: 0, perUserLimit: 1, active: true },
    });
    const rev2 = await placeInOrder(u2, p1, 'Free Size', 1, { couponCode: exhausted.code });
    await cancelUnpaid(rev2.id, 'PAYMENT_EXPIRED');
    await prisma.order.update({ where: { id: rev2.id }, data: { status: 'PAYMENT_REVIEW', paymentId: 'pay_l01b_' + rid(), refundNeeded: true } });
    await prisma.coupon.update({ where: { id: exhausted.id }, data: { usedCount: 1 } });
    const acc2 = await acceptReviewedPayment(rev2.id, 'Accepted after coupon limit hit');
    assert.equal(acc2.ok, true);
    const done2 = await fresh(rev2.id);
    assert.equal(done2.status, 'PAID');
    assert.equal(done2.events.some((e) => e.type === 'COUPON_LIMIT_EXCEEDED'), true, 'Expected COUPON_LIMIT_EXCEEDED timeline event');

    // 2. Non-released PAYMENT_REVIEW order (stockReleased=false) preserves existing behavior without touching stock/coupon
    const u3 = await mkUser();
    const p3 = await mkProduct({ price: 1500, pool: 1 });
    const rev3 = await placeInOrder(u3, p3);
    assert.equal(await stockOf(p3.id), 0);
    await prisma.order.update({ where: { id: rev3.id }, data: { status: 'PAYMENT_REVIEW', stockReleased: false, paymentId: 'pay_l01c_' + rid(), refundNeeded: true } });
    const acc3 = await acceptReviewedPayment(rev3.id, 'Held stock accepted');
    assert.equal(acc3.ok, true);
    const done3 = await fresh(rev3.id);
    assert.equal(done3.status, 'PAID');
    assert.equal(done3.refundNeeded, false);
    assert.equal(await stockOf(p3.id), 0);
  });

  process.exit(summary() ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(2);
});
