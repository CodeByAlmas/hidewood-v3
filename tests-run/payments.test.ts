import crypto from 'crypto';
import { randomIp, test, section, summary, assert, prisma, mkUser, mkProduct, placeInOrder, rzpPayment, rzpWebhook, world, sent, stockOf, fresh, rid, call } from './harness';
import { processOutbox } from '@/lib/notify/outbox';
import { expireStaleOrders } from '@/lib/orders';

const RUN = rid();
const pid = () => `pay_${RUN}_${rid()}`;
const sign = (orderId: string, payId: string) => crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!).update(`${orderId}|${payId}`).digest('hex');
const gatewayHas = (pay: any) => {
  world.rzpPaymentById[pay.id] = pay;
  (world.rzpPayments[pay.order_id] ||= []).push(pay);
};
async function verify(order: { id: string; gatewayOrderId: string | null }, payId: string, over: Record<string, unknown> = {}, ip = randomIp()) {
  const m = await import('@/app/api/payment/razorpay/verify/route');
  return call(m.POST as any, '/api/payment/razorpay/verify', { ip, body: { orderId: order.id, razorpay_order_id: order.gatewayOrderId, razorpay_payment_id: payId, razorpay_signature: sign(order.gatewayOrderId!, payId), ...over } });
}
async function orderStatus(id: string, ip = randomIp()) {
  const m = await import('@/app/api/orders/verify/route');
  return call(m.GET as any, `/api/orders/verify?orderId=${encodeURIComponent(id)}`, { ip });
}
const mails = (to: string, re: RegExp) => sent().filter((m) => m.kind === 'email' && m.to === to && re.test(m.subject + ' ' + m.text));

async function main() {
  await prisma.$connect();

  section('Back from Razorpay Checkout (browser verify)');
  await test('paid: signature ok + captured => order PAID, e-mailed once; refresh / back-button / double call changes nothing', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1200, pool: 5 });
    const o = await placeInOrder(user, p);
    const payId = pid();
    gatewayHas(rzpPayment(o, payId));
    const r1 = await verify(o, payId);
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(r1.body.status, 'PAID');
    const r2 = await verify(o, payId);
    assert.equal(r2.status, 200);
    assert.equal(r2.body.status, 'PAID');
    const s = await fresh(o.id);
    assert.equal(s.status, 'PAID');
    assert.equal(s.paymentId, payId);
    assert.equal(s.events.filter((e) => e.type === 'PAID').length, 1);
    assert.equal(await stockOf(p.id), 4, 'stock taken once');
    await processOutbox({ limit: 100 });
    assert.equal(mails(user.email, /confirmed/i).length, 1, 'one confirmation e-mail');
    assert.equal(world.rzpRefunds.length, 0, 'nothing refunded');
  });
  await test('browser verify and the Razorpay webhook land at the same moment: one payment, one e-mail, no duplicate refund', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 900, pool: 5 });
    const o = await placeInOrder(user, p);
    const payId = pid();
    const pay = rzpPayment(o, payId);
    gatewayHas(pay);
    const rs = await Promise.all([verify(o, payId), rzpWebhook('payment.captured', { payment: { entity: pay } }), verify(o, payId), rzpWebhook('payment.captured', { payment: { entity: pay } })]);
    for (const r of rs) assert.ok(r.status === 200, JSON.stringify(r.body));
    const s = await fresh(o.id);
    assert.equal(s.status, 'PAID');
    assert.equal(s.events.filter((e) => e.type === 'PAID').length, 1);
    assert.equal(await stockOf(p.id), 4);
    await processOutbox({ limit: 100 });
    assert.equal(mails(user.email, /confirmed/i).length, 1);
    assert.equal(world.rzpRefunds.length, 0);
  });
  await test('forged / wrong signature, payment of another Razorpay order, unknown order: nothing is marked paid', async () => {
    const user = await mkUser();
    const p = await mkProduct({ pool: 5 });
    const o = await placeInOrder(user, p);
    const other = await placeInOrder(await mkUser(), p);
    const payId = pid();
    gatewayHas(rzpPayment(o, payId));
    assert.equal((await verify(o, payId, { razorpay_signature: 'deadbeef' })).status, 400);
    assert.equal((await verify(o, payId, { razorpay_signature: sign(o.gatewayOrderId!, 'pay_other') })).status, 400, 'signature of a different payment');
    assert.equal((await verify(o, payId, { razorpay_signature: '' })).status, 400);
    // attacker pays a cheap order and tries to attach that payment to a dearer one
    const cheapPay = pid();
    gatewayHas(rzpPayment(other, cheapPay));
    const swap = await verify(o, cheapPay, { razorpay_signature: sign(o.gatewayOrderId!, cheapPay) });
    assert.equal(swap.status, 400, 'payment belongs to a different order: ' + JSON.stringify(swap.body));
    assert.equal((await verify(o, payId, { razorpay_order_id: 'order_doesnotexist' })).status, 404);
    assert.equal((await verify(o, payId, { orderId: 'clx0000000000000000000000' })).status, 404);
    assert.equal((await fresh(o.id)).status, 'PENDING');
    assert.equal((await fresh(other.id)).status, 'PENDING');
    assert.equal(await stockOf(p.id), 3);
  });
  await test('a legacy Stripe / COD order can never be completed through the Razorpay endpoint', async () => {
    const user = await mkUser();
    const p = await mkProduct({ pool: 5, priceUsd: 30 });
    const { placeLegacyStripeComOrder } = await import('./harness');
    const o = await placeLegacyStripeComOrder(user, p);
    const payId = pid();
    const r = await verify({ id: o.id, gatewayOrderId: o.gatewayOrderId }, payId);
    assert.equal(r.status, 404);
    assert.equal((await fresh(o.id)).status, 'PENDING');
  });
  await test('.com Razorpay USD order verifies cleanly via browser endpoint; INR payment on USD order goes to PAYMENT_REVIEW', async () => {
    const user = await mkUser();
    const p = await mkProduct({ pool: 5, priceUsd: 40 });
    const { placeComOrder } = await import('./harness');
    const o = await placeComOrder(user, p);
    const payId = pid();
    gatewayHas(rzpPayment(o, payId));
    const okRes = await verify(o, payId);
    assert.equal(okRes.status, 200, JSON.stringify(okRes.body));
    assert.equal(okRes.body.status, 'PAID');
    assert.equal((await fresh(o.id)).status, 'PAID');

    const o2 = await placeComOrder(user, p);
    const badPay = pid();
    gatewayHas(rzpPayment(o2, badPay, { currency: 'INR' }));
    const mismatchRes = await verify(o2, badPay);
    assert.equal(mismatchRes.status, 200);
    assert.equal(mismatchRes.body.status, 'REVIEW');
    assert.equal((await fresh(o2.id)).status, 'PAYMENT_REVIEW');
  });
  await test('payment only "authorized" (not captured yet): browser is told to wait (202); the webhook finishes it later', async () => {
    const user = await mkUser();
    const p = await mkProduct({ pool: 5 });
    const o = await placeInOrder(user, p);
    const payId = pid();
    gatewayHas(rzpPayment(o, payId, { status: 'authorized', captured: false }));
    const r = await verify(o, payId);
    assert.equal(r.status, 202);
    assert.equal(r.body.status, 'PENDING');
    assert.equal((await fresh(o.id)).status, 'PENDING');
    const cap = rzpPayment(o, payId);
    gatewayHas(cap);
    await rzpWebhook('payment.captured', { payment: { entity: cap } });
    assert.equal((await fresh(o.id)).status, 'PAID');
    assert.equal((await orderStatus(o.id)).body.status, 'PAID');
  });
  await test('Razorpay API is down while the browser verifies: 202 "still confirming"; nothing breaks; webhook completes it exactly once', async () => {
    const user = await mkUser();
    const p = await mkProduct({ pool: 5 });
    const o = await placeInOrder(user, p);
    const payId = pid();
    const pay = rzpPayment(o, payId);
    gatewayHas(pay);
    world.rzpDown = true;
    const r = await verify(o, payId);
    assert.equal(r.status, 202);
    assert.equal(r.body.status, 'PENDING');
    world.rzpDown = false;
    assert.equal((await fresh(o.id)).status, 'PENDING');
    await rzpWebhook('payment.captured', { payment: { entity: pay } });
    const again = await verify(o, payId);
    assert.equal(again.body.status, 'PAID');
    assert.equal((await fresh(o.id)).events.filter((e) => e.type === 'PAID').length, 1);
  });
  await test('amount does not match the order: customer sees "under review" (not "paid"), order is parked for the owner', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1000, pool: 5 });
    const o = await placeInOrder(user, p);
    const payId = pid();
    gatewayHas(rzpPayment(o, payId, { amount: Math.round(o.totalAmount * 100) - 100 }));
    const r = await verify(o, payId);
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'REVIEW');
    assert.equal((await fresh(o.id)).status, 'PAYMENT_REVIEW');
    assert.equal((await orderStatus(o.id)).body.status, 'PAYMENT_REVIEW');
  });
  await test('customer pays after the 36-minute hold expired: item still there => order revived; item sold out meanwhile => told "refunding", money returned automatically', async () => {
    const earliestPending = await prisma.order.findFirst({
      where: { status: 'PENDING', paymentMethod: 'ONLINE', expiresAt: { not: null } },
      orderBy: { expiresAt: 'asc' },
      select: { expiresAt: true },
    });
    const isolatedExpiredAt = (offsetMs: number) =>
      new Date((earliestPending?.expiresAt ? Math.min(earliestPending.expiresAt.getTime(), Date.now()) : Date.now()) - offsetMs);

    const p1 = await mkProduct({ price: 800, pool: 3 });
    const u1 = await mkUser();
    const o1 = await placeInOrder(u1, p1);
    const p2 = await mkProduct({ price: 800, pool: 1 });
    const u2 = await mkUser();
    const o2 = await placeInOrder(u2, p2);
    const u3 = await mkUser();
    let o3Id: string | null = null;
    try {
      await prisma.order.update({ where: { id: o1.id }, data: { expiresAt: isolatedExpiredAt(20 * 60_000) } });
      await expireStaleOrders();
      assert.equal((await fresh(o1.id)).status, 'CANCELLED');
      const pay1 = pid();
      gatewayHas(rzpPayment(o1, pay1));
      const r1 = await verify(o1, pay1);
      assert.equal(r1.body.status, 'PAID', JSON.stringify(r1.body));
      assert.equal((await fresh(o1.id)).status, 'PAID');
      assert.equal(await stockOf(p1.id), 2);

      await prisma.order.update({ where: { id: o2.id }, data: { expiresAt: isolatedExpiredAt(10 * 60_000) } });
      await expireStaleOrders();
      assert.equal((await fresh(o2.id)).status, 'CANCELLED');
      const o3 = await placeInOrder(u3, p2); // someone else grabs the last unit
      o3Id = o3.id;
      assert.equal(await stockOf(p2.id), 0);
      const pay2 = pid();
      gatewayHas(rzpPayment(o2, pay2));
      const r2 = await verify(o2, pay2);
      assert.equal(r2.status, 200);
      assert.equal(r2.body.status, 'REFUNDING', 'must NOT say PAID: ' + JSON.stringify(r2.body));
      assert.equal(world.rzpRefunds.filter((r) => r.payment_id === pay2).length, 1, 'refund issued automatically');
      assert.notEqual((await fresh(o2.id)).status, 'PAID');
      assert.equal(await stockOf(p2.id), 0, 'stock not oversold');
    } finally {
      const createdOrderIds = [o1.id, o2.id, ...(o3Id ? [o3Id] : [])];
      await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
      await prisma.product.deleteMany({ where: { id: { in: [p1.id, p2.id] } } });
      await prisma.user.deleteMany({ where: { id: { in: [u1.id, u2.id, u3.id] } } });
    }
  });

  section('Input checks and abuse');
  await test('malformed requests are refused with 400, never a crash', async () => {
    const m = await import('@/app/api/payment/razorpay/verify/route');
    const send = (body: unknown) => call(m.POST as any, '/api/payment/razorpay/verify', { body: body as any, ip: randomIp() });
    for (const b of [{}, 'not json{', { orderId: 'x' }, { orderId: 'A'.repeat(30), razorpay_order_id: 'o', razorpay_payment_id: 'p', razorpay_signature: 's' }, { orderId: 'clx0000000000000000000000', razorpay_order_id: 'o'.repeat(100), razorpay_payment_id: 'p', razorpay_signature: 's' }, { orderId: ["clx0000000000000000000000"], razorpay_order_id: 1, razorpay_payment_id: null, razorpay_signature: {} }]) {
      const r = await send(b);
      assert.equal(r.status, 400, JSON.stringify(b).slice(0, 60) + ' => ' + r.status);
    }
  });
  await test('verify endpoint is rate limited per network (20 / minute); order status endpoint 60 / minute', async () => {
    const o = { id: 'clx0000000000000000000000', gatewayOrderId: 'order_x' };
    const ip = randomIp();
    const codes: number[] = [];
    for (let i = 0; i < 23; i++) codes.push((await verify(o, 'pay_x', {}, ip)).status);
    assert.equal(codes.filter((c) => c === 429).length, 3, JSON.stringify(codes));
    const ip2 = randomIp();
    const c2: number[] = [];
    for (let i = 0; i < 63; i++) c2.push((await orderStatus('clx0000000000000000000000', ip2)).status);
    assert.equal(c2.filter((c) => c === 429).length, 3);
  });
  await test('order status page: only status / amount / date; bad or unknown ids give clean 400 / 404', async () => {
    const user = await mkUser();
    const o = await placeInOrder(user, await mkProduct({ pool: 3 }));
    const r = await orderStatus(o.id);
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), ['order', 'status']);
    assert.deepEqual(Object.keys(r.body.order).sort(), ['currency', 'date', 'id', 'paymentMethod', 'totalAmount']);
    const text = JSON.stringify(r.body);
    for (const leak of [user.email, 'Test Buyer', 'MG Road', '9876543210', o.gatewayOrderId!]) assert.equal(text.includes(leak), false, 'leaked ' + leak);
    assert.equal((await orderStatus(o.id.toUpperCase())).status, 400);
    assert.equal((await orderStatus('x')).status, 400);
    assert.equal((await orderStatus(`' OR 1=1 --`)).status, 400);
    assert.equal((await orderStatus('clx0000000000000000000000')).status, 404);
    const m = await import('@/app/api/orders/verify/route');
    assert.equal((await call(m.GET as any, '/api/orders/verify', { ip: randomIp() })).status, 400);
  });

  section('Phase B regressions: MED-02 replay status ordering & MED-03 PAYMENT_REVIEW captured amount refunds');
  await test('MED-02: /api/payment/razorpay/verify returns REVIEW (not PAID) when replayed on a PAYMENT_REVIEW order', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1000, pool: 3 });
    const o = await placeInOrder(user, p);
    const payId = pid();
    gatewayHas(rzpPayment(o, payId, { amount: Math.round(o.totalAmount * 100) - 200 }));
    const first = await verify(o, payId);
    assert.equal(first.body.status, 'REVIEW');
    const replay = await verify(o, payId);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.status, 'REVIEW', 'replaying verify on PAYMENT_REVIEW must never say PAID');
  });

  await test('MED-03: PAYMENT_REVIEW refund uses actual captured payment amount and fails closed when gateway capture lookup fails', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1000, pool: 3 }); // totalAmount 1450 (145000 minor)
    const o = await placeInOrder(user, p);
    const payId = pid();
    await rzpWebhook('payment.captured', { payment: { entity: rzpPayment(o, payId, { amount: 180000, currency: 'INR' }) } });
    assert.equal((await fresh(o.id)).status, 'PAYMENT_REVIEW');

    const { createRefund } = await import('@/lib/refunds');
    world.rzpDown = true;
    const failLookup = await createRefund({ orderId: o.id, reason: 'Overpaid review', initiatedBy: 'ADMIN' });
    assert.equal(failLookup.ok, false);
    world.rzpDown = false;

    world.rzpPaymentById[payId] = { id: payId, order_id: o.gatewayOrderId, status: 'captured', captured: true, amount: 180000, currency: 'INR' };
    const over = await createRefund({ orderId: o.id, amountMinor: 190000, reason: 'Too high', initiatedBy: 'ADMIN' });
    assert.equal(over.ok, false);

    const exact = await createRefund({ orderId: o.id, reason: 'Full overpaid capture refund', initiatedBy: 'ADMIN' });
    assert.equal(exact.ok, true, JSON.stringify(exact));
    assert.equal(world.rzpRefunds.find((r) => r.payment_id === payId)?.amount, 180000);
    const end = await fresh(o.id);
    assert.equal(end.status, 'REFUNDED');
    assert.equal(end.refundNeeded, false);
  });

  await test('FUNC-D1: admin cancelling a PAYMENT_REVIEW order initiates refund of captured payment and does not claim no payment was taken', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1000, pool: 3 });
    const o = await placeInOrder(user, p);
    const payId = pid();
    await rzpWebhook('payment.captured', { payment: { entity: rzpPayment(o, payId, { amount: 120000, currency: 'INR' }) } });
    assert.equal((await fresh(o.id)).status, 'PAYMENT_REVIEW');

    world.rzpPaymentById[payId] = { id: payId, order_id: o.gatewayOrderId, status: 'captured', captured: true, amount: 120000, currency: 'INR' };
    const { cancelOrder } = await import('@/lib/orders');
    const c = await cancelOrder(o.id, { by: 'ADMIN', reason: 'Underpaid mismatch cancelled' });
    assert.equal(c.ok, true);
    if (c.ok) assert.equal(c.refunded, true, 'Admin cancel on captured PAYMENT_REVIEW order must initiate captured refund');
    const end = await fresh(o.id);
    assert.equal(end.status, 'REFUNDED');
    assert.equal(end.refundNeeded, false);
    assert.equal(end.refunds[0]?.amount, 1200);
    const cancelMail = sent().find((m) => m.to === user.email && m.subject?.includes('cancelled'));
    assert.ok(cancelMail, 'Cancellation email queued');
    assert.equal(/no payment had been taken/i.test(cancelMail.text), false);
  });

  await test('FUNC-D2: asynchronous webhook completion of an underpaid PAYMENT_REVIEW refund transitions order to REFUNDED', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1000, pool: 3 });
    const o = await placeInOrder(user, p);
    const payId = pid();
    await rzpWebhook('payment.captured', { payment: { entity: rzpPayment(o, payId, { amount: 120000, currency: 'INR' }) } });
    assert.equal((await fresh(o.id)).status, 'PAYMENT_REVIEW');

    // Create PENDING refund directly (simulating Razorpay async refund processing before webhook)
    const { buildOrderRefundIdempotencyKey } = await import('@/lib/refundKey');
    const gwRfId = 'rfnd_' + rid();
    await prisma.refund.create({
      data: {
        orderId: o.id,
        amount: 1200,
        currency: 'INR',
        gateway: 'RAZORPAY',
        status: 'PENDING',
        reason: 'Underpaid review async test',
        initiatedBy: 'ADMIN',
        gatewayRefundId: gwRfId,
        idempotencyKey: buildOrderRefundIdempotencyKey({ orderId: o.id, scope: 'full', amountMinor: 120000, activeCount: 0 }),
      },
    });
    world.rzpPaymentById[payId] = { id: payId, order_id: o.gatewayOrderId, status: 'captured', captured: true, amount: 120000, currency: 'INR' };

    await rzpWebhook('refund.processed', {
      refund: { entity: { id: gwRfId, payment_id: payId, amount: 120000, currency: 'INR', status: 'processed' } },
    });
    const end = await fresh(o.id);
    assert.equal(end.refunds[0].status, 'PROCESSED');
    assert.equal(end.status, 'REFUNDED', 'Async full refund of underpaid capture must mark order REFUNDED, not stay PAYMENT_REVIEW');
    assert.equal(end.refundNeeded, false);
  });

  await test('D.2A.1: cancelled underpaid PAYMENT_REVIEW order settles via async refund.processed webhook with safe transient retry & idempotency', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1000, pool: 3 }); // totalAmount 1450 (145000 minor)
    const o = await placeInOrder(user, p);
    const payId = pid();
    const capturedMinor = 120000; // underpaid vs 145000 order total
    await rzpWebhook('payment.captured', { payment: { entity: rzpPayment(o, payId, { amount: capturedMinor, currency: 'INR' }) } });
    assert.equal((await fresh(o.id)).status, 'PAYMENT_REVIEW');

    world.rzpPaymentById[payId] = { id: payId, order_id: o.gatewayOrderId, status: 'captured', captured: true, amount: capturedMinor, currency: 'INR' };
    world.rzpRefundStatus = 'pending';
    const { cancelOrder } = await import('@/lib/orders');
    const c = await cancelOrder(o.id, { by: 'ADMIN', reason: 'Underpaid review cancelled with async refund' });
    assert.equal(c.ok, true);
    if (c.ok) assert.equal(c.refunded, true);

    const mid = await fresh(o.id);
    assert.equal(mid.status, 'CANCELLED');
    assert.equal(mid.paidAt, null);
    assert.equal(mid.refundNeeded, true);
    assert.equal(mid.refunds.length, 1);
    assert.equal(mid.refunds[0].status, 'PENDING');
    assert.equal(mid.refunds[0].amount, 1200);
    const gwRfId = mid.refunds[0].gatewayRefundId!;
    assert.ok(gwRfId, 'gatewayRefundId recorded before webhook');

    // Transient gateway outage during capture lookup must propagate (HTTP 500) rather than substitute totalAmount
    const evtId = 'evt_retry_' + rid();
    world.rzpDown = true;
    const transientRes = await rzpWebhook(
      'refund.processed',
      { refund: { entity: { id: gwRfId, payment_id: payId, amount: capturedMinor, currency: 'INR', status: 'processed' } } },
      { id: evtId }
    );
    assert.equal(transientRes.status, 500, 'Transient capture lookup error must return 500 so Razorpay retries webhook');
    const stillPending = await fresh(o.id);
    assert.equal(stillPending.status, 'CANCELLED');
    assert.equal(stillPending.refundNeeded, true);
    assert.equal(stillPending.refunds[0].status, 'PENDING');

    // Gateway recovers -> same webhook event id retries cleanly and finalizes to REFUNDED with actual captured amount (1200, not 1450)
    world.rzpDown = false;
    const retryRes = await rzpWebhook(
      'refund.processed',
      { refund: { entity: { id: gwRfId, payment_id: payId, amount: capturedMinor, currency: 'INR', status: 'processed' } } },
      { id: evtId }
    );
    assert.equal(retryRes.status, 200);
    const done = await fresh(o.id);
    assert.equal(done.status, 'REFUNDED');
    assert.equal(done.refundNeeded, false);
    assert.equal(done.refundedAmount, 1200);
    assert.equal(done.refunds.length, 1);
    assert.equal(done.refunds[0].status, 'PROCESSED');

    // Duplicate webhook delivery: same event id returns duplicate:true, and a new event id remains idempotent even if gateway lookup is down
    const sameEvtDup = await rzpWebhook(
      'refund.processed',
      { refund: { entity: { id: gwRfId, payment_id: payId, amount: capturedMinor, currency: 'INR', status: 'processed' } } },
      { id: evtId }
    );
    assert.equal(sameEvtDup.status, 200);
    assert.equal(sameEvtDup.body.duplicate, true);
    world.rzpDown = true;
    const newEvtDup = await rzpWebhook('refund.processed', {
      refund: { entity: { id: gwRfId, payment_id: payId, amount: capturedMinor, currency: 'INR', status: 'processed' } },
    });
    assert.equal(newEvtDup.status, 200);
    world.rzpDown = false;
    const afterDup = await fresh(o.id);
    assert.equal(afterDup.refunds.length, 1);
    assert.equal(afterDup.status, 'REFUNDED');
    assert.equal(afterDup.refundedAmount, 1200);
  });

  await test('D.2A.1: cancelled PAYMENT_REVIEW order where capture equals order total settles via async refund.processed webhook', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 1000, pool: 3 }); // totalAmount 1450 (145000 minor)
    const o = await placeInOrder(user, p);
    const payId = pid();
    const eqMinor = Math.round(o.totalAmount * 100);
    await prisma.order.update({ where: { id: o.id }, data: { status: 'PAYMENT_REVIEW', paidAt: null, paymentId: payId } });
    assert.equal((await fresh(o.id)).status, 'PAYMENT_REVIEW');

    world.rzpPaymentById[payId] = { id: payId, order_id: o.gatewayOrderId, status: 'captured', captured: true, amount: eqMinor, currency: 'INR' };
    world.rzpRefundStatus = 'pending';
    const { cancelOrder } = await import('@/lib/orders');
    const c = await cancelOrder(o.id, { by: 'ADMIN', reason: 'Same-currency review cancelled async' });
    assert.equal(c.ok, true);
    const mid = await fresh(o.id);
    assert.equal(mid.status, 'CANCELLED');
    assert.equal(mid.refundNeeded, true);
    const gwRfId = mid.refunds[0].gatewayRefundId!;

    const hookRes = await rzpWebhook('refund.processed', {
      refund: { entity: { id: gwRfId, payment_id: payId, amount: eqMinor, currency: 'INR', status: 'processed' } },
    });
    assert.equal(hookRes.status, 200);
    const end = await fresh(o.id);
    assert.equal(end.status, 'REFUNDED');
    assert.equal(end.refundNeeded, false);
    assert.equal(end.refundedAmount, o.totalAmount);
    assert.equal(end.refunds[0].status, 'PROCESSED');
    assert.equal(end.refunds[0].amount, o.totalAmount);
  });

  process.exit(summary() ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(2);
});
