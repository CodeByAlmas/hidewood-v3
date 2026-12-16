import { test, section, summary, assert, prisma, mkUser, mkProduct, checkout, item, addrIN, addrUS, placeInOrder, placeComOrder, placeLegacyStripeComOrder, rzpPay, rzpWebhook, stripePay, stripeWebhook, world, calls, sent, stockOf, fresh, HOST_COM, HOST_IN, rid, call, request } from './harness';
import { markOrderPaid, expireStaleOrders, cancelOrder } from '@/lib/orders';

const RUN = rid();
async function main() {
  await prisma.$connect();

  section('Pricing and region lock');
  await test('India store prices come from the server in INR; client-sent price / currency / region are ignored', async () => {
    const p = await mkProduct({ price: 1000, priceUsd: 20 });
    const u = await mkUser();
    const r = await checkout(u, { items: [{ ...item(p, 'Free Size', 2), price: 1, unitMinor: 1, currency: 'USD', region: 'GLOBAL' }], shippingDetails: addrIN(), paymentMethod: 'ONLINE', currency: 'USD', region: 'GLOBAL', totalAmount: 1 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = await fresh(r.body.orderId);
    assert.equal(o.region, 'IN');
    assert.equal(o.currency, 'INR');
    assert.equal(o.subtotal, 2000);
    assert.equal(o.shippingFee, 450);
    assert.equal(o.totalAmount, 2450);
    assert.equal(o.items[0].price, 1000);
    assert.equal(Object.values(world.rzpOrders)[0].amount, 245000);
  });
  await test('Free shipping applies at the India threshold', async () => {
    const p = await mkProduct({ price: 5000 });
    const o = await placeInOrder(await mkUser(), p);
    assert.equal(o.shippingFee, 0);
    assert.equal(o.totalAmount, 5000);
  });
  await test('.com store: USD by default with its own USD prices, Razorpay order carries exact USD minor totals + notes', async () => {
    const p = await mkProduct({ price: 1000, priceUsd: 20 });
    const o = await placeComOrder(await mkUser(), p, 'Free Size', 2);
    assert.equal(o.region, 'GLOBAL');
    assert.equal(o.currency, 'USD');
    assert.equal(o.paymentGateway, 'RAZORPAY');
    assert.equal(o.subtotal, 40);
    assert.equal(o.shippingFee, 25);
    assert.equal(o.totalAmount, 65);
    const rz = world.rzpOrders[o.gatewayOrderId!];
    assert.equal(rz.amount, 6500);
    assert.equal(rz.currency, 'USD');
    assert.deepEqual(rz.notes, { region: 'GLOBAL', country: 'US', orderId: o.id });
  });
  await test('.com customer can choose any supported global currency; fresh + retry responses return exact stored currency; unknown / INR falls back to USD', async () => {
    const { GLOBAL_CURRENCIES } = await import('@/lib/currency');
    const { createRazorpayOrder } = await import('@/lib/gateways/razorpay');
    const p = await mkProduct({ price: 1000, priceUsd: 20, pool: 50 });
    const u = await mkUser();
    for (const cur of GLOBAL_CURRENCIES) {
      const cu = await mkUser('cur_' + cur.toLowerCase());
      const key = `cur_${cur}_` + rid() + rid();
      const res1 = await checkout(cu, { items: [item(p)], shippingDetails: addrUS(), currency: cur }, { host: HOST_COM, key });
      assert.equal(res1.status, 200, `${cur}: ${JSON.stringify(res1.body)}`);
      assert.equal(res1.body.gateway, 'RAZORPAY');
      assert.equal(res1.body.currency, cur);
      const oe = await fresh(res1.body.orderId);
      assert.equal(oe.currency, cur);
      assert.equal(res1.body.amount, Math.round(oe.totalAmount * 100));
      assert.equal(world.rzpOrders[oe.gatewayOrderId!].currency, cur);
      assert.equal(world.rzpOrders[oe.gatewayOrderId!].amount, Math.round(oe.totalAmount * 100));
      // Idempotency retry returns the stored currency, never hardcoded INR
      const res2 = await checkout(cu, { items: [item(p)], shippingDetails: addrUS(), currency: cur }, { host: HOST_COM, key });
      assert.equal(res2.status, 200);
      assert.equal(res2.body.orderId, res1.body.orderId);
      assert.equal(res2.body.currency, cur);
      assert.equal(res2.body.amount, res1.body.amount);
    }
    const inr = await checkout(u, { items: [item(p)], shippingDetails: addrUS(), currency: 'INR' }, { host: HOST_COM });
    assert.equal(inr.body.currency, 'USD');
    assert.equal((await fresh(inr.body.orderId)).currency, 'USD');
    const bad = await checkout(u, { items: [item(p)], shippingDetails: addrUS(), currency: 'XXX' }, { host: HOST_COM });
    assert.equal(bad.body.currency, 'USD');
    assert.equal((await fresh(bad.body.orderId)).currency, 'USD');
    assert.throws(() => createRazorpayOrder('ord_bad', 1000, 'XXX'), /Unsupported Razorpay currency/);
    assert.throws(() => createRazorpayOrder('ord_bad', 10.5, 'USD'), /Invalid Razorpay amountMinor/);
    assert.throws(() => createRazorpayOrder('ord_bad', 0, 'USD'), /Invalid Razorpay amountMinor/);
  });
  await test('Cannot use the .in store to ship abroad', async () => {
    const p = await mkProduct();
    const r = await checkout(await mkUser(), { items: [item(p)], shippingDetails: addrUS() }, { host: HOST_IN });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(await prisma.order.count({ where: { items: { some: { productId: p.id } } } }), 0);
  });
  await test('Cannot use the .com store for an address in India', async () => {
    const p = await mkProduct();
    const r = await checkout(await mkUser(), { items: [item(p)], shippingDetails: addrUS({ country: 'IN', state: 'UP', pincode: '208001' }) }, { host: HOST_COM });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });
  await test('Product without a USD price cannot be bought on .com; INR-only price cannot leak', async () => {
    const p = await mkProduct({ priceUsd: null });
    const r = await checkout(await mkUser(), { items: [item(p)], shippingDetails: addrUS() }, { host: HOST_COM });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /international/i);
  });
  await test('Cash on Delivery is refused on the .com store', async () => {
    const p = await mkProduct();
    const r = await checkout(await mkUser(), { items: [item(p)], shippingDetails: addrUS(), paymentMethod: 'COD' }, { host: HOST_COM });
    assert.equal(r.status, 400);
  });
  await test('Unknown host defaults to the global store (never to India pricing)', async () => {
    const p = await mkProduct({ price: 1, priceUsd: 50 });
    const r = await checkout(await mkUser(), { items: [item(p)], shippingDetails: addrUS() }, { host: 'evil.example.org' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = await fresh(r.body.orderId);
    assert.equal(o.region, 'GLOBAL');
    assert.equal(o.subtotal, 50);
  });

  section('Quantity / input tampering');
  for (const [label, qty] of [['zero', 0], ['negative', -3], ['over per-line limit', 11], ['fraction', 1.5], ['string', '2'], ['NaN-ish', null]] as [string, any][]) {
    await test(`rejects ${label} quantity`, async () => {
      const p = await mkProduct({ pool: 100 });
      const r = await checkout(await mkUser(), { items: [{ productKey: p.id, size: 'Free Size', quantity: qty }], shippingDetails: addrIN() });
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.equal(await stockOf(p.id), 100);
    });
  }
  await test('splitting one product over several lines cannot dodge the per-item limit', async () => {
    const p = await mkProduct({ pool: 100 });
    const r = await checkout(await mkUser(), { items: [item(p, 'Free Size', 6), item(p, 'free size', 6)], shippingDetails: addrIN() });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });
  await test('unknown product / size / sold-out flag / more than stock are all refused without touching stock', async () => {
    const p = await mkProduct({ stock: { S: 2, M: 0 } });
    const u = await mkUser();
    assert.equal((await checkout(u, { items: [{ productKey: 'nope', size: 'S', quantity: 1 }], shippingDetails: addrIN() })).status, 400);
    assert.equal((await checkout(u, { items: [item(p, 'XL')], shippingDetails: addrIN() })).status, 400);
    assert.equal((await checkout(u, { items: [item(p, 'M')], shippingDetails: addrIN() })).status >= 400, true);
    assert.equal((await checkout(u, { items: [item(p, 'S', 3)], shippingDetails: addrIN() })).status >= 400, true);
    const off = await mkProduct({ inStock: false });
    assert.equal((await checkout(u, { items: [item(off)], shippingDetails: addrIN() })).status, 409);
    assert.equal(await stockOf(p.id, 'S'), 2);
  });
  await test('login is required to check out', async () => {
    const p = await mkProduct();
    const { POST } = await import('@/app/api/checkout/route');
    const r = await call(POST as any, '/api/checkout', { body: { items: [item(p)], shippingDetails: addrIN() }, headers: { 'idempotency-key': 'k' + rid() + rid() } });
    assert.equal(r.status, 401);
    assert.equal(r.body.loginRequired, true);
  });
  await test('missing / malformed idempotency key is refused', async () => {
    const p = await mkProduct();
    const u = await mkUser();
    const { POST } = await import('@/app/api/checkout/route');
    const r = await call(POST as any, '/api/checkout', { token: u.token, body: { items: [item(p)], shippingDetails: addrIN() } });
    assert.equal(r.status, 400);
    const r2 = await call(POST as any, '/api/checkout', { token: u.token, body: { items: [item(p)], shippingDetails: addrIN() }, headers: { 'idempotency-key': 'short' } });
    assert.equal(r2.status, 400);
  });

  section('Checkout: retries, gateway failures');
  await test('same Idempotency-Key twice => one order, one Razorpay order, one stock hold', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 5 } });
    const u = await mkUser();
    const key = 'retry' + rid() + rid();
    const a = await checkout(u, { items: [item(p, 'Free Size', 2)], shippingDetails: addrIN() }, { key });
    const b = await checkout(u, { items: [item(p, 'Free Size', 2)], shippingDetails: addrIN() }, { key });
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(a.body.orderId, b.body.orderId);
    assert.equal(a.body.razorpayOrderId, b.body.razorpayOrderId);
    assert.equal(calls.filter((c) => c.url.endsWith('/v1/orders') && c.method === 'POST').length, 1);
    assert.equal(await stockOf(p.id, 'Free Size'), 3);
  });
  await test('10 parallel identical requests (double-click storm) => exactly one order', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 20 } });
    const u = await mkUser();
    const key = 'storm' + rid() + rid();
    const rs = await Promise.all(Array.from({ length: 10 }, () => checkout(u, { items: [item(p)], shippingDetails: addrIN() }, { key, ip: '9.9.9.9' })));
    const ids = new Set(rs.filter((r) => r.status === 200).map((r) => r.body.orderId));
    assert.equal(ids.size, 1, JSON.stringify(rs.map((r) => [r.status, r.body.error])));
    assert.equal(await prisma.order.count({ where: { items: { some: { productId: p.id } } } }), 1);
    assert.equal(await stockOf(p.id, 'Free Size'), 19);
  });
  await test('one customer cannot reuse another customer\'s checkout key', async () => {
    const p = await mkProduct({ pool: 5 });
    const key = 'shared' + rid() + rid();
    const a = await checkout(await mkUser(), { items: [item(p)], shippingDetails: addrIN() }, { key });
    const b = await checkout(await mkUser(), { items: [item(p)], shippingDetails: addrIN() }, { key });
    assert.equal(a.status, 200);
    assert.equal(b.status, 409);
  });
  await test('Razorpay down at checkout => no order is left behind, stock is returned, customer is told to retry', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 3 } });
    world.rzpDown = true;
    const r = await checkout(await mkUser(), { items: [item(p, 'Free Size', 2)], shippingDetails: addrIN() });
    assert.equal(r.status, 502);
    assert.equal(r.body.retry, true);
    assert.equal(await stockOf(p.id, 'Free Size'), 3);
    const orders = await prisma.order.findMany({ where: { items: { some: { productId: p.id } } } });
    assert.equal(orders.length, 1);
    assert.equal(orders[0].status, 'CANCELLED');
  });
  await test('.com Razorpay down at checkout => same clean failure (order cancelled, stock returned)', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 3 } });
    world.rzpDown = true;
    const r = await checkout(await mkUser(), { items: [item(p)], shippingDetails: addrUS() }, { host: HOST_COM });
    assert.equal(r.status, 502);
    assert.equal(await stockOf(p.id, 'Free Size'), 3);
  });

  section('Overselling');
  await test('last unit: 8 customers race for 1 item => exactly one order, stock 0, nobody oversold', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 1 } });
    const users = await Promise.all(Array.from({ length: 8 }, () => mkUser()));
    const rs = await Promise.all(users.map((u) => checkout(u, { items: [item(p)], shippingDetails: addrIN() })));
    const won = rs.filter((r) => r.status === 200);
    const lost = rs.filter((r) => r.status !== 200);
    assert.equal(won.length, 1, JSON.stringify(rs.map((r) => [r.status, r.body.error])));
    assert.ok(lost.every((r) => r.status === 409 && r.body.code === 'SOLD_OUT'), JSON.stringify(lost.map((r) => r.body)));
    assert.equal(await stockOf(p.id, 'Free Size'), 0);
    assert.equal(await prisma.order.count({ where: { items: { some: { productId: p.id } } } }), 1);
  });
  await test('pool stock (single number): 12 buyers x 1 unit for 5 units => exactly 5 orders', async () => {
    const p = await mkProduct({ pool: 5 });
    const users = await Promise.all(Array.from({ length: 12 }, () => mkUser()));
    const rs = await Promise.all(users.map((u) => checkout(u, { items: [item(p)], shippingDetails: addrIN() })));
    assert.equal(rs.filter((r) => r.status === 200).length, 5);
    assert.equal(await stockOf(p.id), 0);
  });
  await test('stock is per size: selling out M does not block S', async () => {
    const p = await mkProduct({ stock: { S: 3, M: 1 } });
    const a = await placeInOrder(await mkUser(), p, 'M');
    const b = await checkout(await mkUser(), { items: [item(p, 'M')], shippingDetails: addrIN() });
    assert.equal(b.status, 409);
    const c = await placeInOrder(await mkUser(), p, 'S', 2);
    assert.equal(await stockOf(p.id, 'S'), 1);
    assert.equal(await stockOf(p.id, 'M'), 0);
    assert.ok(a && c);
  });
  await test('size lookup is case-insensitive but stock rows keep the canonical size', async () => {
    const p = await mkProduct({ stock: { Large: 2 } });
    const r = await checkout(await mkUser(), { items: [item(p, 'lArGe')], shippingDetails: addrIN() });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await stockOf(p.id, 'Large'), 1);
  });

  section('Payment success, failure, duplicates');
  await test('Razorpay webhook marks the order PAID once; replaying the same event and a second event for the same payment change nothing', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 2 } });
    const o = await placeInOrder(await mkUser(), p);
    const first = await rzpPay(o, {}, 'pay_ok1_' + RUN);
    assert.equal(first.status, 200);
    const after = await fresh(o.id);
    assert.equal(after.status, 'PAID');
    assert.equal(after.paymentId, 'pay_ok1_' + RUN);
    assert.ok(after.paidAt);
    assert.equal(after.expiresAt, null);
    const evId = 'evt_same_' + rid();
    await rzpWebhook('payment.captured', { payment: { entity: { id: 'pay_ok1_' + RUN, order_id: o.gatewayOrderId, status: 'captured', amount: 245000 - 0, currency: 'INR' } } }, { id: evId });
    const dup = await rzpWebhook('payment.captured', { payment: { entity: { id: 'pay_ok1_' + RUN, order_id: o.gatewayOrderId, status: 'captured', amount: 245000, currency: 'INR' } } }, { id: evId });
    assert.equal(dup.body.duplicate, true);
    const again = await rzpPay(o, {}, 'pay_ok1_' + RUN); // different event id, same payment
    assert.equal(again.status, 200);
    const end = await fresh(o.id);
    assert.equal(end.status, 'PAID');
    assert.equal(end.events.filter((e) => e.type === 'PAID').length, 1);
    assert.equal(world.rzpRefunds.length, 0);
    assert.equal(await stockOf(p.id, 'Free Size'), 1);
    assert.equal(sent().filter((m) => m.kind === 'email' && /confirm|received|placed/i.test(m.subject || '')).length <= 1, true);
  });
  await test('webhook with a bad signature is rejected and changes nothing', async () => {
    const p = await mkProduct({ pool: 2 });
    const o = await placeInOrder(await mkUser(), p);
    const r = await rzpWebhook('payment.captured', { payment: { entity: rzpPayEntity(o) } }, { badSig: true });
    assert.equal(r.status, 400);
    assert.equal((await fresh(o.id)).status, 'PENDING');
  });
  await test('20 simultaneous payment confirmations (webhook + browser + cron) => one PAID, nothing refunded', async () => {
    const p = await mkProduct({ pool: 3 });
    const o = await placeInOrder(await mkUser(), p);
    const rs = await Promise.all(Array.from({ length: 20 }, () => markOrderPaid({ orderId: o.id, gateway: 'RAZORPAY', paymentId: 'pay_conc_' + RUN, amountMinor: Math.round(o.totalAmount * 100), currency: 'INR' })));
    assert.equal(rs.filter((r) => r === 'PAID').length, 1, JSON.stringify(rs));
    assert.ok(rs.every((r) => r === 'PAID' || r === 'ALREADY_PAID'));
    assert.equal(world.rzpRefunds.length, 0);
    assert.equal((await fresh(o.id)).events.filter((e) => e.type === 'PAID').length, 1);
  });
  await test('customer pays TWICE with two different payments => second payment is refunded automatically', async () => {
    const p = await mkProduct({ pool: 3 });
    const o = await placeInOrder(await mkUser(), p);
    await rzpPay(o, {}, 'pay_first_' + RUN);
    const second = await rzpPay(o, {}, 'pay_second_' + RUN);
    assert.equal(second.status, 200);
    assert.equal(world.rzpRefunds.length, 1);
    assert.equal(world.rzpRefunds[0].payment_id, 'pay_second_' + RUN);
    const end = await fresh(o.id);
    assert.equal(end.status, 'PAID');
    assert.equal(end.paymentId, 'pay_first_' + RUN);
    assert.equal(end.refundedAmount, 0); // the stray refund is not counted against the order
  });
  await test('amount mismatch (underpayment) never confirms the order: it goes to PAYMENT_REVIEW and the admin is alerted', async () => {
    const p = await mkProduct({ pool: 3 });
    const o = await placeInOrder(await mkUser(), p);
    const r = await rzpPay(o, { amount: 100 }, 'pay_short_' + RUN);
    assert.equal(r.status, 200);
    const end = await fresh(o.id);
    assert.equal(end.status, 'PAYMENT_REVIEW');
    assert.equal(end.refundNeeded, true);
    assert.equal(await stockOf(p.id), 2); // still held, not given away
    await import('@/lib/notify/outbox').then((m) => m.processOutbox({ limit: 50 }));
    assert.ok(sent().some((m) => m.to === 'owner@hidewood.in' && /review/i.test(m.subject || '')), JSON.stringify(sent().map((m) => m.subject)));
  });
  await test('wrong currency / wrong gateway is also a mismatch', async () => {
    const p = await mkProduct({ pool: 5 });
    const o = await placeInOrder(await mkUser(), p);
    const r1 = await markOrderPaid({ orderId: o.id, gateway: 'RAZORPAY', paymentId: 'pay_usd_' + RUN, amountMinor: Math.round(o.totalAmount * 100), currency: 'USD' });
    assert.equal(r1, 'REVIEW');
    const o2 = await placeInOrder(await mkUser(), p);
    const r2 = await markOrderPaid({ orderId: o2.id, gateway: 'STRIPE', paymentId: 'pi_wrong_' + RUN, amountMinor: Math.round(o2.totalAmount * 100), currency: 'INR' });
    assert.equal(r2, 'REVIEW');
  });
  await test('payment for a non-existent order is ignored safely', async () => {
    const r = await markOrderPaid({ orderId: 'does-not-exist', gateway: 'RAZORPAY', paymentId: 'pay_x_' + RUN, amountMinor: 100, currency: 'INR' });
    assert.equal(r, 'NOT_FOUND');
  });
  await test('payment arriving for an order the customer already cancelled is refunded, not shipped', async () => {
    const p = await mkProduct({ pool: 3 });
    const u = await mkUser();
    const o = await placeInOrder(u, p);
    const c = await cancelOrder(o.id, { by: 'CUSTOMER', reason: 'Changed my mind', ownerId: u.id });
    assert.equal(c.ok, true);
    assert.equal(await stockOf(p.id), 3);
    await rzpPay(o, {}, 'pay_after_cancel_' + RUN);
    assert.equal(world.rzpRefunds.length, 1);
    assert.equal((await fresh(o.id)).status, 'CANCELLED');
    assert.equal(await stockOf(p.id), 3);
  });

  section('Razorpay international webhooks & legacy Stripe compatibility');
  await test('.com Razorpay payment.captured and order.paid work in foreign currencies; currency mismatch hits PAYMENT_REVIEW', async () => {
    const p = await mkProduct({ pool: 6, priceUsd: 40 });
    const rEur = await checkout(await mkUser(), { items: [item(p)], shippingDetails: addrUS(), currency: 'EUR' }, { host: HOST_COM });
    const oEur = await fresh(rEur.body.orderId);
    await rzpPay(oEur, {}, 'pay_eur_' + RUN);
    assert.equal((await fresh(oEur.id)).status, 'PAID');
    const oUsd = await placeComOrder(await mkUser(), p, 'Free Size', 1);
    await rzpWebhook('order.paid', { payment: { entity: { id: 'pay_ordpaid_' + RUN, order_id: oUsd.gatewayOrderId, status: 'captured', amount: Math.round(oUsd.totalAmount * 100), currency: 'USD' } } });
    assert.equal((await fresh(oUsd.id)).status, 'PAID');
    const oMismatch = await placeComOrder(await mkUser(), p, 'Free Size', 1);
    await rzpPay(oMismatch, { currency: 'INR' }, 'pay_curmix_' + RUN);
    assert.equal((await fresh(oMismatch.id)).status, 'PAYMENT_REVIEW');
  });
  await test('.com Razorpay lost webhook recovered by scheduler in USD', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 2 }, priceUsd: 35 });
    const o = await placeComOrder(await mkUser(), p);
    world.rzpPayments[o.gatewayOrderId!] = [{ id: 'pay_com_lost_' + RUN, order_id: o.gatewayOrderId, status: 'captured', amount: Math.round(o.totalAmount * 100), currency: 'USD' }];
    await prisma.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 10 * 86_400_000) } });
    const r = await expireStaleOrders();
    assert.ok(r.recovered >= 1, JSON.stringify(r));
    assert.equal((await fresh(o.id)).status, 'PAID');
  });
  await test('Legacy Stripe checkout.session.completed marks the order PAID (exactly once, replay-safe)', async () => {
    const p = await mkProduct({ pool: 4 });
    const o = await placeLegacyStripeComOrder(await mkUser(), p, 'Free Size', 1);
    const a = await stripePay(o);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const end = await fresh(o.id);
    assert.equal(end.status, 'PAID');
    assert.equal(end.paymentId, a.piId);
    const b = await stripePay(o, {}, a.piId);
    assert.equal(b.status, 200);
    assert.equal(world.stripeRefunds.length, 0);
    assert.equal((await fresh(o.id)).events.filter((e) => e.type === 'PAID').length, 1);
  });
  await test('Legacy Stripe webhook with a bad signature is rejected', async () => {
    const r = await stripeWebhook('checkout.session.completed', { id: 'cs_x' }, { badSig: true });
    assert.equal(r.status, 400);
  });
  await test('Legacy Stripe session expiry gives stock back at once', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 2 } });
    const o = await placeLegacyStripeComOrder(await mkUser(), p);
    assert.equal(await stockOf(p.id, 'Free Size'), 1);
    const r = await stripeWebhook('checkout.session.expired', { id: o.gatewayOrderId, metadata: { orderId: o.id }, client_reference_id: o.id });
    assert.equal(r.status, 200);
    assert.equal((await fresh(o.id)).status, 'CANCELLED');
    assert.equal(await stockOf(p.id, 'Free Size'), 2);
  });
  await test('Legacy Stripe: paid in the wrong amount => PAYMENT_REVIEW', async () => {
    const p = await mkProduct({ pool: 4 });
    const o = await placeLegacyStripeComOrder(await mkUser(), p);
    await stripePay(o, { amount_total: 100 });
    assert.equal((await fresh(o.id)).status, 'PAYMENT_REVIEW');
  });

  section('Abandoned checkouts, expiry and late payments');
  await test('expired unpaid order: cancelled by the scheduler, stock + coupon returned', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 2 } });
    const coupon = await prisma.coupon.create({ data: { code: 'EXP' + rid().toUpperCase(), type: 'PERCENT', percent: 10, usageLimit: 5, perUserLimit: 1 } });
    const o = await placeInOrder(await mkUser(), p, 'Free Size', 1, { couponCode: coupon.code });
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount, 1);
    await prisma.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 10 * 86_400_000) } });
    const r = await expireStaleOrders();
    assert.ok(r.expired >= 1, JSON.stringify(r));
    const end = await fresh(o.id);
    assert.equal(end.status, 'CANCELLED');
    assert.equal(end.cancelReason, 'PAYMENT_EXPIRED');
    assert.equal(await stockOf(p.id, 'Free Size'), 2);
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).usedCount, 0);
  });
  await test('webhook was lost: scheduler asks Razorpay, finds a captured payment, recovers the order instead of cancelling it', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 2 } });
    const o = await placeInOrder(await mkUser(), p);
    world.rzpPayments[o.gatewayOrderId!] = [{ id: 'pay_lost_hook_' + RUN, order_id: o.gatewayOrderId, status: 'captured', amount: Math.round(o.totalAmount * 100), currency: 'INR' }];
    await prisma.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 10 * 86_400_000) } });
    const r = await expireStaleOrders();
    assert.ok(r.recovered >= 1, JSON.stringify(r));
    const end = await fresh(o.id);
    assert.equal(end.status, 'PAID');
    assert.equal(end.paymentId, 'pay_lost_hook_' + RUN);
    assert.equal(await stockOf(p.id, 'Free Size'), 1);
  });
  await test('gateway unreachable during reconciliation: order is NOT cancelled (never cancel on a guess)', async () => {
    const p = await mkProduct({ pool: 2 });
    const o = await placeInOrder(await mkUser(), p);
    await prisma.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 10 * 86_400_000) } });
    world.rzpDown = true;
    const r = await expireStaleOrders();
    assert.ok(r.skipped >= 1, JSON.stringify(r));
    assert.equal((await fresh(o.id)).status, 'PENDING');
  });
  await test('payment lands AFTER the hold expired and the order was cancelled: stock available => order is revived', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 2 } });
    const o = await placeInOrder(await mkUser(), p);
    await prisma.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 10 * 86_400_000) } });
    await expireStaleOrders();
    assert.equal((await fresh(o.id)).status, 'CANCELLED');
    assert.equal(await stockOf(p.id, 'Free Size'), 2);
    const r = await rzpPay(o, {}, 'pay_late_ok_' + RUN);
    assert.equal(r.status, 200);
    const end = await fresh(o.id);
    assert.equal(end.status, 'PAID');
    assert.equal(await stockOf(p.id, 'Free Size'), 1);
    assert.equal(world.rzpRefunds.length, 0);
  });
  await test('payment lands after expiry and the item sold out meanwhile: customer is refunded automatically', async () => {
    const p = await mkProduct({ stock: { 'Free Size': 1 } });
    const slow = await placeInOrder(await mkUser(), p);
    await prisma.order.update({ where: { id: slow.id }, data: { expiresAt: new Date(Date.now() - 10 * 60_000) } });
    await expireStaleOrders();
    const quick = await placeInOrder(await mkUser(), p); // somebody else buys the freed unit
    assert.ok(quick);
    assert.equal(await stockOf(p.id, 'Free Size'), 0);
    const r = await rzpPay(slow, {}, 'pay_late_soldout_' + RUN);
    assert.equal(r.status, 200);
    assert.equal(world.rzpRefunds.length, 1);
    assert.equal(world.rzpRefunds[0].payment_id, 'pay_late_soldout_' + RUN);
    assert.equal(world.rzpRefunds[0].amount, Math.round(slow.totalAmount * 100));
    assert.equal(await stockOf(p.id, 'Free Size'), 0); // the other customer's unit is untouched
  });

  section('Coupons');
  await test('coupon with usage limit 1: 5 customers race, exactly one gets it', async () => {
    const p = await mkProduct({ pool: 50 });
    const c = await prisma.coupon.create({ data: { code: 'RACE' + rid().toUpperCase(), type: 'FIXED', fixedInr: 100, fixedUsd: 2, usageLimit: 1, perUserLimit: 1 } });
    const users = await Promise.all(Array.from({ length: 5 }, () => mkUser()));
    const rs = await Promise.all(users.map((u) => checkout(u, { items: [item(p)], shippingDetails: addrIN(), couponCode: c.code })));
    assert.equal(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(rs.map((r) => [r.status, r.body.error])));
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: c.id } })).usedCount, 1);
    assert.equal(await stockOf(p.id), 49); // failed attempts did not keep stock
  });
  await test('per-user limit: same customer cannot use a coupon twice, even from two tabs at once', async () => {
    const p = await mkProduct({ pool: 50 });
    const c = await prisma.coupon.create({ data: { code: 'ONCE' + rid().toUpperCase(), type: 'PERCENT', percent: 10, perUserLimit: 1 } });
    const u = await mkUser();
    const rs = await Promise.all([1, 2, 3].map(() => checkout(u, { items: [item(p)], shippingDetails: addrIN(), couponCode: c.code }, { ip: '8.8.8.8' })));
    assert.equal(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(rs.map((r) => [r.status, r.body.error])));
  });
  await test('percent coupon is capped, applied to the server subtotal, and the Razorpay amount includes it', async () => {
    const p = await mkProduct({ price: 2000 });
    const c = await prisma.coupon.create({ data: { code: 'CAP' + rid().toUpperCase(), type: 'PERCENT', percent: 50, maxDiscountInr: 300 } });
    const o = await placeInOrder(await mkUser(), p, 'Free Size', 1, { couponCode: c.code });
    assert.equal(o.discount, 300);
    assert.equal(o.totalAmount, 2000 - 300 + 450);
    assert.equal(Object.values(world.rzpOrders).slice(-1)[0].amount, Math.round(o.totalAmount * 100));
  });
  await test('coupon rules: store restriction, expiry, minimum bag, unknown code', async () => {
    const p = await mkProduct({ price: 1000 });
    const u = await mkUser();
    const comOnly = await prisma.coupon.create({ data: { code: 'COM' + rid().toUpperCase(), type: 'PERCENT', percent: 10, regions: ['GLOBAL'] } });
    const expired = await prisma.coupon.create({ data: { code: 'OLD' + rid().toUpperCase(), type: 'PERCENT', percent: 10, expiresAt: new Date(Date.now() - 86400_000) } });
    const big = await prisma.coupon.create({ data: { code: 'BIG' + rid().toUpperCase(), type: 'PERCENT', percent: 10, minSubtotalInr: 5000 } });
    for (const code of [comOnly.code, expired.code, big.code, 'NOSUCHCODE']) {
      const r = await checkout(u, { items: [item(p)], shippingDetails: addrIN(), couponCode: code });
      assert.equal(r.status >= 400, true, code + ' should be rejected: ' + JSON.stringify(r.body));
    }
  });
  await test('discount on the .com store is in the order currency and Razorpay total matches', async () => {
    const p = await mkProduct({ priceUsd: 100 });
    const c = await prisma.coupon.create({ data: { code: 'USD' + rid().toUpperCase(), type: 'FIXED', fixedInr: 500, fixedUsd: 10 } });
    const o = await placeComOrder(await mkUser(), p, 'Free Size', 1, { couponCode: c.code });
    assert.equal(o.discount, 10);
    assert.equal(o.totalAmount, 100 - 10 + 25);
    assert.equal(world.rzpOrders[o.gatewayOrderId!].amount, Math.round(o.totalAmount * 100));
    assert.equal(world.rzpOrders[o.gatewayOrderId!].currency, 'USD');
  });

  section('Phase B regressions: MED-06 Shiprocket COD & weight, MED-07 coupon reclaim & tx dates');
  await test('MED-06: COD checkout checks Serviceability.cod (rejects non-COD PINs) and passes calculated parcel weightKg', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1500, pool: 5, weightGrams: 1200 });
    await prisma.verifiedPhone.create({ data: { userId: user.id, phone: '9876543210' } });

    world.srServiceable = true;
    world.srCod = false;
    const codDenied = await checkout(user, { items: [item(p, 'Free Size', 2)], shippingDetails: addrIN(), paymentMethod: 'COD' });
    assert.equal(codDenied.status, 400);
    assert.equal(codDenied.body.code, 'COD_UNSERVICEABLE');
    const srReq = calls.filter((c) => c.url.includes('/courier/serviceability')).slice(-1)[0];
    assert.ok(srReq.url.includes('weight=2.4'), 'expected calculated parcel weight 2.4kg, got ' + srReq.url);

    // Online checkout still works when serviceable=true & cod=false
    const onlineOk = await checkout(user, { items: [item(p, 'Free Size', 2)], shippingDetails: addrIN(), paymentMethod: 'ONLINE' });
    assert.equal(onlineOk.status, 200);
  });

  await test('MED-07: expired/unstarted coupon rejected inside redeemCoupon TX, and reclaimCoupon never exceeds usageLimit', async () => {
    const p = await mkProduct({ price: 1000, pool: 5 });
    const c = await prisma.coupon.create({ data: { code: 'LIM1' + rid().toUpperCase(), type: 'FIXED', fixedInr: 100, fixedUsd: 2, usageLimit: 1, perUserLimit: 2 } });

    // Buyer 1 places order consuming the 1 slot, then expires (releases slot back to 0)
    const slow = await placeInOrder(await mkUser(), p, 'Free Size', 1, { couponCode: c.code });
    await prisma.order.update({ where: { id: slow.id }, data: { expiresAt: new Date(Date.now() - 10 * 60_000) } });
    await expireStaleOrders();
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: c.id } })).usedCount, 0);

    // Buyer 2 places order claiming the only slot (usedCount = 1)
    await placeInOrder(await mkUser(), p, 'Free Size', 1, { couponCode: c.code });
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: c.id } })).usedCount, 1);

    // Late payment arrives for slow order: payment settles, and usedCount stays capped at 1 (never 2!)
    const hook = await rzpPay(slow, {}, 'pay_lim_rev_' + RUN);
    assert.equal(hook.status, 200);
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: c.id } })).usedCount, 1);
    assert.equal((await fresh(slow.id)).events.some((e) => e.type === 'COUPON_LIMIT_EXCEEDED'), true);

    // redeemCoupon directly rejects expired coupon inside TX
    const expC = await prisma.coupon.create({ data: { code: 'TXEXP' + rid().toUpperCase(), type: 'PERCENT', percent: 10, expiresAt: new Date(Date.now() - 60_000) } });
    const { redeemCoupon } = await import('@/lib/coupons');
    await assert.rejects(() => prisma.$transaction((tx) => redeemCoupon(tx, { couponId: expC.id, orderId: slow.id, userId: null, amountMinor: 100 })), /no longer active/i);
  });

  process.exit(summary() ? 1 : 0);
}
function rzpPayEntity(o: { gatewayOrderId: string | null; totalAmount: number }) {
  return { id: 'pay_' + rid(), order_id: o.gatewayOrderId, status: 'captured', amount: Math.round(o.totalAmount * 100), currency: 'INR' };
}
main().catch((e) => {
  console.error(e);
  process.exit(2);
});
