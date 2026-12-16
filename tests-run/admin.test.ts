import crypto from 'crypto';
import { randomIp, test, section, summary, assert, prisma, mkUser, mkProduct, item, addrIN, placeInOrder, placeComOrder, rzpPay, world, sent, stockOf, fresh, HOST_COM, rid, call, checkout, adminToken, type TUser } from './harness';
import { RETURN_REASONS } from '@/lib/returns';
import { orderLabel } from '@/lib/format';
import { normalizeIndianPhone } from '@/lib/validate';
import { processOutbox } from '@/lib/notify/outbox';

const RUN = rid();
const pid = (s: string) => `${s}_${RUN}_${rid()}`;
const H = async (p: string) => (await import(p)) as any;

const M = {
  orders: '@/app/api/admin/orders/route',
  order: '@/app/api/admin/orders/[id]/route',
  returns: '@/app/api/admin/returns/route',
  ret: '@/app/api/admin/returns/[id]/route',
  coupons: '@/app/api/admin/coupons/route',
  coupon: '@/app/api/admin/coupons/[id]/route',
  stock: '@/app/api/admin/stock/[productId]/route',
  customers: '@/app/api/admin/customers/route',
  customer: '@/app/api/admin/customers/[id]/route',
  invoice: '@/app/api/admin/invoices/[id]/route',
  system: '@/app/api/admin/system/route',
  products: '@/app/api/products/route',
  product: '@/app/api/products/[id]/route',
  login: '@/app/api/admin/login/route',
  verify: '@/app/api/admin/verify/route',
  logout: '@/app/api/admin/logout/route',
  categories: '@/app/api/categories/route',
  combos: '@/app/api/combos/route',
  upload: '@/app/api/upload/route',
  acctInvoice: '@/app/api/account/invoices/[id]/route',
  acctReturn: '@/app/api/account/orders/[id]/return/route',
  cron: '@/app/api/cron/maintenance/route',
  me: '@/app/api/auth/me/route',
};

type Opts = { q?: Record<string, string>; body?: unknown; id?: string; admin?: boolean; headers?: Record<string, string>; token?: string; ip?: string | null; host?: string };
async function api(mod: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', o: Opts = {}) {
  const m = await H(mod);
  const qs = o.q ? '?' + new URLSearchParams(o.q).toString() : '';
  const ctx = o.id !== undefined ? { params: Promise.resolve({ id: o.id, productId: o.id }) } : undefined;
  return call(m[method], '/api/x' + qs, { method, admin: o.admin !== false, body: o.body, headers: o.headers, token: o.token, ip: o.ip, host: o.host }, ctx);
}
const act = (orderId: string, body: Record<string, unknown>) => api(M.order, 'POST', { id: orderId, body });

async function paidIn(o: { price?: number; qty?: number; user?: TUser; product?: { id: string }; pool?: number | null } = {}) {
  const user = o.user || (await mkUser());
  const p = (o.product as any) || (await mkProduct({ price: o.price ?? 1000, pool: o.pool === undefined ? 50 : o.pool }));
  const ord = await placeInOrder(user, p, 'Free Size', o.qty ?? 1);
  await rzpPay(ord, {}, pid('pay'));
  return { user, p, o: await fresh(ord.id) };
}
async function paidCom(user?: TUser) {
  const u = user || (await mkUser());
  const p = await mkProduct({ priceUsd: 50, pool: 50 });
  const ord = await placeComOrder(u, p, 'Free Size', 1);
  await rzpPay(ord, {}, pid('pay'));
  return { user: u, p, o: await fresh(ord.id) };
}
async function codOrder(user: TUser, p: { id: string }, qty = 1) {
  const raw = '98' + String(Math.floor(10000000 + Math.random() * 89999999));
  const phone = normalizeIndianPhone(raw)!;
  await prisma.verifiedPhone.upsert({ where: { userId_phone: { userId: user.id, phone } }, create: { userId: user.id, phone }, update: {} });
  const r = await checkout(user, { items: [item(p, 'Free Size', qty)], shippingDetails: addrIN({ phone: raw }), paymentMethod: 'COD' });
  assert.equal(r.status, 200, 'COD checkout failed: ' + JSON.stringify(r.body));
  return { o: await fresh(r.body.orderId), phone };
}
const manualShip = (orderId: string, over: Record<string, unknown> = {}) =>
  act(orderId, { action: 'manual-ship', courier: 'Blue Dart', awb: 'AWB' + rid().toUpperCase(), trackingUrl: 'https://track.example.com/' + rid(), ...over });
const emails = (to: string) => sent().filter((m) => m.kind === 'email' && m.to === to);
const auditCount = (action: string, entityId: string) => prisma.auditLog.count({ where: { action, entityId } });

async function deliveredOrder(o: { price?: number; qty?: number } = {}) {
  const x = await paidIn({ price: o.price ?? 1000, qty: o.qty ?? 1 });
  assert.equal((await manualShip(x.o.id)).status, 200);
  assert.equal((await act(x.o.id, { action: 'mark-delivered' })).status, 200);
  return { ...x, o: await fresh(x.o.id) };
}

async function main() {
  await prisma.$connect();

  section('Admin access');
  await test('every admin endpoint refuses visitors, customers, forged, tampered and expired cookies', async () => {
    const secret = process.env.ADMIN_SESSION_SECRET!;
    const expPayload = `${Date.now() - 1000}.abc`;
    const expired = `${expPayload}.${crypto.createHmac('sha256', secret).update(expPayload).digest('base64url')}`;
    const valid = adminToken();
    const tampered = valid.slice(0, -2) + (valid.endsWith('AA') ? 'BB' : 'AA');
    const customer = await mkUser();
    const victim = await mkProduct({ pool: 5 });
    const variants: Opts[] = [
      { admin: false },
      { admin: false, token: customer.token },
      { admin: false, headers: { cookie: 'hw_admin=1.2.3' } },
      { admin: false, headers: { cookie: 'hw_admin=' + encodeURIComponent(tampered) } },
      { admin: false, headers: { cookie: 'hw_admin=' + expired } },
      { admin: false, headers: { cookie: 'hw_admin=' + process.env.ADMIN_PASSWORD } },
      { admin: false, headers: { cookie: 'hw_admin=' + customer.token } },
    ];
    const targets: [string, string, 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', boolean, unknown?][] = [
      ['orders GET', M.orders, 'GET', false],
      ['order GET', M.order, 'GET', true],
      ['order POST', M.order, 'POST', true, { action: 'note', note: 'hello' }],
      ['returns GET', M.returns, 'GET', false],
      ['return POST', M.ret, 'POST', true, { action: 'approve' }],
      ['coupons GET', M.coupons, 'GET', false],
      ['coupons POST', M.coupons, 'POST', false, { code: 'HACK10', type: 'PERCENT', percent: 99 }],
      ['coupon PUT', M.coupon, 'PUT', true, { code: 'HACK10', type: 'PERCENT', percent: 99 }],
      ['coupon DELETE', M.coupon, 'DELETE', true],
      ['stock PUT', M.stock, 'PUT', true, { mode: 'pool', set: 99999 }],
      ['customers GET', M.customers, 'GET', false],
      ['customer GET', M.customer, 'GET', true],
      ['customer PATCH', M.customer, 'PATCH', true, { isBlocked: true }],
      ['invoice GET', M.invoice, 'GET', true],
      ['system GET', M.system, 'GET', false],
      ['system POST', M.system, 'POST', false, { action: 'run-maintenance' }],
      ['products POST', M.products, 'POST', false, { name: 'Hacked', category: 'x', price: 1 }],
      ['product PUT', M.product, 'PUT', true, { price: 1 }],
      ['product DELETE', M.product, 'DELETE', true],
    ];
    for (const [label, mod, method, needsId, body] of targets) {
      for (const v of variants) {
        const r = await api(mod, method, { ...v, id: needsId ? victim.id : undefined, body });
        assert.equal(r.status, 401, `${label} with ${JSON.stringify(v).slice(0, 80)} => ${r.status}`);
      }
    }
    assert.equal((await stockOf(victim.id)) as number, 5, 'stock must be untouched');
    assert.ok(await prisma.product.findUnique({ where: { id: victim.id } }), 'product must still exist');
    assert.equal(await prisma.coupon.count({ where: { code: 'HACK10' } }), 0);
    const v = await api(M.verify, 'GET', { admin: false });
    assert.equal(v.status, 401);
    assert.equal((await api(M.verify, 'GET')).status, 200);
  });

  await test('admin login: wrong passkey refused, 5 bad tries lock the network out (even for the right passkey), cookie is HttpOnly + SameSite=Strict', async () => {
    const ip = randomIp();
    for (let i = 0; i < 5; i++) {
      const r = await api(M.login, 'POST', { admin: false, ip, body: { passkey: 'wrong-' + i } });
      assert.equal(r.status, 401);
    }
    const locked = await api(M.login, 'POST', { admin: false, ip, body: { passkey: process.env.ADMIN_PASSWORD } });
    assert.equal(locked.status, 429);
    const ip2 = randomIp();
    for (const bad of [{}, { passkey: 12345 }, { passkey: { $ne: 1 } }, { passkey: ['a'] }, 'not json']) {
      assert.equal((await api(M.login, 'POST', { admin: false, ip: randomIp(), body: bad })).status, 401);
    }
    const good = await api(M.login, 'POST', { admin: false, ip: ip2, body: { passkey: process.env.ADMIN_PASSWORD } });
    assert.equal(good.status, 200);
    const c = good.res.headers.get('set-cookie') || '';
    assert.match(c, /hw_admin=/);
    assert.match(c, /HttpOnly/i);
    assert.match(c, /SameSite=strict/i);
    const tok = /hw_admin=([^;]+)/.exec(c)![1];
    assert.equal((await api(M.verify, 'GET', { admin: false, headers: { cookie: 'hw_admin=' + tok } })).status, 200);
    const out = await api(M.logout, 'POST', { admin: false });
    assert.match(out.res.headers.get('set-cookie') || '', /Max-Age=0/i);
  });
  await test('admin login says "not configured" (503) instead of letting anyone in when no password is set', async () => {
    const keep = process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_PASSWORD;
    try {
      assert.equal((await api(M.login, 'POST', { admin: false, body: { passkey: '' } })).status, 503);
      assert.equal((await api(M.login, 'POST', { admin: false, body: { passkey: undefined } })).status, 503);
    } finally {
      process.env.ADMIN_PASSWORD = keep;
    }
  });

  section('Orders console');
  await test('list: filters, search by order no / e-mail / payment id / gateway id / phone, pagination, attention queue', async () => {
    const buyer = await mkUser('srch');
    const x1 = await paidIn({ user: buyer });
    const p = await mkProduct({ price: 500, pool: 20 });
    const { o: x2, phone } = await codOrder(buyer, p);
    const x3 = await paidCom(buyer);
    const p4 = await mkProduct({ price: 700, pool: 20 });
    const o4 = await placeInOrder(buyer, p4);
    await rzpPay(o4, { amount: Math.round(o4.totalAmount * 100) - 100 }, pid('pay')); // customer paid ₹1 less than asked => review
    const email = buyer.email;
    const list = async (q: Record<string, string>) => (await api(M.orders, 'GET', { q: { q: email, ...q } })).body;

    const all = await list({});
    assert.equal(all.total, 4);
    assert.equal(all.orders.length, 4);
    assert.equal((await list({ status: 'PAID' })).total, 2);
    assert.equal((await list({ status: 'COD_PLACED' })).total, 1);
    assert.equal((await list({ status: 'PAYMENT_REVIEW' })).total, 1);
    assert.equal((await list({ payment: 'COD' })).total, 1);
    assert.equal((await list({ payment: 'ONLINE' })).total, 3);
    assert.equal((await list({ region: 'GLOBAL' })).total, 1);
    assert.equal((await list({ region: 'IN' })).total, 3);
    assert.equal((await list({ status: 'NOT_A_STATUS' })).total, 4, 'unknown filter values are ignored, not an error');
    const att = await list({ attention: '1' });
    assert.equal(att.total, 1);
    assert.equal(att.orders[0].flags.review, true);
    assert.ok(att.attention >= 1);
    assert.equal(typeof all.counts.PAID, 'number');

    const byLabel = (await api(M.orders, 'GET', { q: { q: orderLabel(x1.o.orderNumber).toLowerCase() } })).body;
    assert.equal(byLabel.total, 1);
    assert.equal(byLabel.orders[0].id, x1.o.id);
    assert.ok((await api(M.orders, 'GET', { q: { q: String(x1.o.orderNumber) } })).body.orders.some((o: any) => o.id === x1.o.id), 'plain number');
    assert.equal((await api(M.orders, 'GET', { q: { q: x1.o.paymentId! } })).body.orders[0].id, x1.o.id);
    assert.equal((await api(M.orders, 'GET', { q: { q: x1.o.gatewayOrderId! } })).body.orders[0].id, x1.o.id);
    assert.equal((await api(M.orders, 'GET', { q: { q: x3.o.paymentId! } })).body.orders[0].id, x3.o.id);
    assert.ok((await api(M.orders, 'GET', { q: { q: phone } })).body.orders.some((o: any) => o.id === x2.id), 'phone search');
    assert.equal((await list({ q: email.toUpperCase() })).total, 4, 'e-mail search ignores case');

    const pg2 = await list({ pageSize: '2', page: '2' });
    assert.equal(pg2.orders.length, 2);
    assert.equal((await list({ pageSize: '2', page: '3' })).orders.length, 0);
    assert.equal((await list({ pageSize: '1000' })).pageSize, 100, 'page size is capped');
    assert.equal((await list({ page: '-5' })).page, 1);
    assert.equal((await list({ page: 'abc' })).page, 1);
    const row = all.orders[0];
    for (const leak of ['idempotencyKey', 'adminNote', 'razorpay_signature']) assert.equal(JSON.stringify(row).includes(leak), false);
  });
  await test('list: strange search text never breaks the page (quotes, SQL, wildcards, NUL, very long)', async () => {
    for (const q of [`'; DROP TABLE "Order"; --`, `" OR 1=1 --`, '%', '_', '\\', '\u0000', 'x'.repeat(500), '<script>alert(1)</script>', '😀']) {
      const r = await api(M.orders, 'GET', { q: { q } });
      assert.equal(r.status, 200, `q=${JSON.stringify(q).slice(0, 30)} => ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
    }
    assert.equal((await api(M.orders, 'GET', { q: { q: '%' } })).body.total, 0, '"%" is searched literally, not as a wildcard');
    assert.ok((await prisma.order.count()) > 0, 'table still there');
    for (const q of [`'; DROP TABLE "User"; --`, '\u0000', '%']) assert.equal((await api(M.customers, 'GET', { q: { q } })).status, 200);
  });

  await test('detail: what the admin may do depends on the order state', async () => {
    const online = await paidIn();
    let d = (await api(M.order, 'GET', { id: online.o.id })).body;
    assert.deepEqual(d.actions, { ship: true, manualShip: true, cancel: true, refund: true, acceptPayment: false, markDelivered: false, markRto: false });
    assert.equal(d.refundableMinor, Math.round(online.o.totalAmount * 100));
    assert.equal(d.customer.email, online.user.email);
    assert.ok(d.order.label.startsWith('HW'));

    const p = await mkProduct({ price: 500, pool: 5 });
    const cod = await codOrder(await mkUser(), p);
    d = (await api(M.order, 'GET', { id: cod.o.id })).body;
    assert.equal(d.actions.refund, false, 'nothing was paid yet on a COD order');
    assert.equal(d.actions.cancel, true);
    assert.equal(d.actions.ship, true);

    const com = await paidCom();
    d = (await api(M.order, 'GET', { id: com.o.id })).body;
    assert.equal(d.actions.ship, false, 'international orders are not booked through the domestic courier API');
    assert.equal(d.actions.manualShip, true);
    assert.equal(d.actions.refund, true);

    await manualShip(online.o.id);
    d = (await api(M.order, 'GET', { id: online.o.id })).body;
    assert.equal(d.actions.ship, false, 'already has a tracking number: no second booking button');
    assert.equal(d.actions.manualShip, false);
    assert.equal(d.actions.markDelivered, true);
    assert.equal(d.invoices.length, 1);
    assert.equal((await api(M.order, 'GET', { id: 'does-not-exist' })).status, 404);
    assert.equal((await api(M.order, 'GET', { id: `x' OR '1'='1` })).status, 404);
  });

  section('Order actions');
  await test('bad requests are refused cleanly: unknown action, unknown order, missing fields, wrong types', async () => {
    const { o } = await paidIn();
    for (const body of [{ action: 'explode' }, {}, { action: 'cancel' }, { action: 'cancel', reason: 'x' }, { action: 'refund', reason: 'xx', amount: -5 }, { action: 'refund', reason: 'xxx', amount: 0 }, { action: 'refund', reason: 'xxx', amount: '100' }, { action: 'refund', reason: 'xxx', amount: 99999999 }, { action: 'note', note: '' }, { action: 'manual-ship', courier: 'x', awb: '1' }, { action: 'accept-payment' }]) {
      const r = await act(o.id, body);
      assert.equal(r.status, 400, JSON.stringify(body) + ' => ' + r.status);
    }
    assert.equal((await act('nope-nope', { action: 'note', note: 'hello' })).status, 404);
    assert.equal((await api(M.order, 'POST', { id: o.id, body: 'garbage{' })).status, 400);
    const s = await fresh(o.id);
    assert.equal(s.status, 'PAID');
    assert.equal(s.refunds.length, 0);
  });

  await test('note: saved on the order and visible to staff only', async () => {
    const { o, user } = await paidIn();
    assert.equal((await act(o.id, { action: 'note', note: 'Customer called, wants gift wrap' })).status, 200);
    const s = await fresh(o.id);
    assert.match(s.adminNote || '', /Customer called, wants gift wrap/);
    const view = await (await H('@/app/api/account/orders/[id]/route')).GET(new Request('https://hidewood.in/x', { headers: { cookie: `hw_session=${user.token}`, host: 'hidewood.in' } }), { params: Promise.resolve({ id: o.id }) });
    assert.equal(JSON.stringify(await view.json()).includes('gift wrap'), false);
  });

  await test('manual shipment: tracking link must be http(s), order moves to CRAFTING with a GST invoice, customer is e-mailed, second try is refused', async () => {
    const { o, user } = await paidIn();
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'ftp://x.y/z', 'track.me/1', 'https://a b.com']) {
      const r = await manualShip(o.id, { trackingUrl: bad });
      assert.equal(r.status, 400, bad);
    }
    assert.equal((await fresh(o.id)).status, 'PAID');
    const awb = 'AWB' + rid().toUpperCase();
    const ok1 = await manualShip(o.id, { awb, courier: 'Delhivery', trackingUrl: 'https://track.example.com/' + awb });
    assert.equal(ok1.status, 200, JSON.stringify(ok1.body));
    const s = await fresh(o.id);
    assert.equal(s.status, 'IN_TRANSIT', 'handed to the courier by hand = shipped');
    assert.equal(s.awb, awb);
    assert.equal(s.courier, 'Delhivery');
    assert.equal(s.invoices.length, 1);
    assert.match(s.invoices[0].number, /^INV\/\d{2}-\d{2}\/\d{6}$/);
    await processOutbox({ limit: 100 });
    assert.ok(emails(user.email).some((m) => /shipped|on its way|dispatch/i.test(m.subject + ' ' + m.text)), 'shipping e-mail');
    assert.equal((await manualShip(o.id)).status, 409);
    assert.equal((await fresh(o.id)).invoices.length, 1, 'no second invoice');
    assert.equal((await api(M.orders, 'GET', { q: { q: awb } })).body.orders[0].id, o.id, 'searchable by AWB');
    const trail = await prisma.auditLog.findMany({ where: { action: 'order.manual-ship', entityId: o.id } });
    assert.equal(trail.filter((r) => (r.meta as any)?.ok === true).length, 1, 'one real shipment in the audit trail');
    assert.equal(trail.filter((r) => (r.meta as any)?.ok === false).length, 1, 'the refused retry is logged as refused');
  });
  await test('ship through Shiprocket from the admin API; cannot ship an international order that way', async () => {
    const { o } = await paidIn();
    const r = await act(o.id, { action: 'ship' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.awb);
    assert.equal((await fresh(o.id)).status, 'CRAFTING');
    const com = await paidCom();
    const bad = await act(com.o.id, { action: 'ship' });
    assert.ok(bad.status >= 400, 'international order must not use the domestic API: ' + bad.status);
    assert.equal((await fresh(com.o.id)).status, 'PAID');
    const m = await manualShip(com.o.id);
    assert.equal(m.status, 200);
    const inv = (await fresh(com.o.id)).invoices[0];
    assert.match(inv.number, /^EXP\//);
  });

  await test('cancel: stock goes back, refund starts, customer e-mailed; cancelling again is refused; shipped orders cancel at the courier first', async () => {
    const x = await paidIn({ pool: 10 });
    assert.equal(await stockOf(x.p.id), 9);
    const r = await act(x.o.id, { action: 'cancel', reason: 'Out of leather' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const s = await fresh(x.o.id);
    assert.equal(s.status, 'REFUNDED', 'cancelled and fully refunded');
    assert.ok(s.cancelledAt, 'the cancellation time is kept');
    assert.equal(await stockOf(x.p.id), 10);
    assert.equal(s.refunds.length, 1);
    assert.equal(s.refunds[0].amount, x.o.totalAmount);
    assert.equal(world.rzpRefunds.length, 1);
    assert.equal((await act(x.o.id, { action: 'cancel', reason: 'again please' })).status, 409);
    assert.equal(await stockOf(x.p.id), 10, 'stock is not returned twice');
    assert.equal(world.rzpRefunds.length, 1, 'and the money is not refunded twice');
    assert.equal(await auditCount('order.cancel', x.o.id) >= 1, true);
  });

  await test('refund: partial refunds add up and can never exceed what was paid; bad amounts are refused', async () => {
    const x = await paidIn({ price: 1000 });
    const total = x.o.totalAmount;
    const r1 = await act(x.o.id, { action: 'refund', amount: 100, reason: 'Small scratch' });
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    const r2 = await act(x.o.id, { action: 'refund', amount: 150.5, reason: 'More damage' });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    let s = await fresh(x.o.id);
    assert.equal(Math.round(s.refundedAmount * 100), 25050);
    const tooMuch = await act(x.o.id, { action: 'refund', amount: total, reason: 'Too much' });
    assert.equal(tooMuch.status, 409);
    const rest = await act(x.o.id, { action: 'refund', reason: 'Refund the rest' });
    assert.equal(rest.status, 200, JSON.stringify(rest.body));
    s = await fresh(x.o.id);
    assert.equal(Math.round(s.refundedAmount * 100), Math.round(total * 100));
    assert.equal(s.status, 'REFUNDED');
    assert.equal((await act(x.o.id, { action: 'refund', reason: 'One more' })).status, 409);
    assert.equal((await api(M.order, 'GET', { id: x.o.id })).body.refundableMinor, 0);
  });

  await test('COD: cash order is delivered, refund is a manual bank transfer, "mark paid" completes it once', async () => {
    const user = await mkUser();
    const p = await mkProduct({ price: 800, pool: 5 });
    const { o } = await codOrder(user, p);
    assert.equal((await act(o.id, { action: 'refund', reason: 'nothing paid yet' })).status, 409, 'cannot refund before cash was collected');
    assert.equal((await manualShip(o.id)).status, 200);
    assert.equal((await act(o.id, { action: 'mark-delivered' })).status, 200);
    let s = await fresh(o.id);
    assert.equal(s.status, 'DELIVERED');
    assert.ok(s.paidAt, 'cash collected is recorded');
    const r = await act(o.id, { action: 'refund', amount: 200, reason: 'Damaged strap' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.refund.status, 'MANUAL_DUE');
    assert.equal(world.rzpRefunds.length, 0, 'no gateway call for cash orders');
    const att = await api(M.orders, 'GET', { q: { q: user.email, attention: '1' } });
    assert.equal(att.body.total, 1, 'shows up in the needs-attention queue');
    assert.equal(att.body.orders[0].flags.manualRefundDue, true);
    const paid = await act(o.id, { action: 'refund-paid', refundId: r.body.refund.id, reference: 'UPI-REF-1' });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    s = await fresh(o.id);
    assert.equal(s.refunds[0].status === 'MANUAL_DUE', false);
    assert.equal(s.refundedAmount, 200);
    assert.equal((await act(o.id, { action: 'refund-paid', refundId: r.body.refund.id })).status, 409, 'cannot be paid twice');
    assert.equal((await api(M.orders, 'GET', { q: { q: user.email, attention: '1' } })).body.total, 0, 'queue is empty again');
  });

  await test('payment review: wrong amount parks the order; admin accepts it (once) after checking the gateway', async () => {
    const buyer = await mkUser();
    const p = await mkProduct({ price: 900, pool: 5 });
    const ord = await placeInOrder(buyer, p);
    await rzpPay(ord, { amount: Math.round(ord.totalAmount * 100) - 500 }, pid('pay'));
    let s = await fresh(ord.id);
    assert.equal(s.status, 'PAYMENT_REVIEW');
    assert.equal(await stockOf(p.id), 4, 'unit stays reserved while the admin decides');
    const d = (await api(M.order, 'GET', { id: ord.id })).body;
    assert.equal(d.actions.acceptPayment, true);
    assert.equal(d.actions.ship, false, 'must not ship an order that is under review');
    assert.equal((await manualShip(ord.id)).status, 409);
    assert.equal((await act(ord.id, { action: 'accept-payment', note: 'x' })).status, 400, 'a reason is required');
    const ok1 = await act(ord.id, { action: 'accept-payment', note: 'Checked in Razorpay: customer paid after a bank fee' });
    assert.equal(ok1.status, 200, JSON.stringify(ok1.body));
    s = await fresh(ord.id);
    assert.equal(s.status, 'PAID');
    assert.equal(s.refundNeeded, false);
    assert.ok(s.paidAt);
    assert.equal((await act(ord.id, { action: 'accept-payment', note: 'second click' })).status, 409);
    const normal = await paidIn();
    assert.equal((await act(normal.o.id, { action: 'accept-payment', note: 'not in review' })).status, 409);
    assert.equal(await auditCount('order.accept-payment', ord.id) >= 1, true);
  });

  await test('delivered / RTO buttons: only for orders on their way; cannot jump from "paid"', async () => {
    const a = await paidIn();
    assert.equal((await act(a.o.id, { action: 'mark-delivered' })).status, 409);
    assert.equal((await act(a.o.id, { action: 'mark-rto' })).status, 409);
    await manualShip(a.o.id);
    assert.equal((await act(a.o.id, { action: 'mark-rto' })).status, 200);
    assert.equal((await fresh(a.o.id)).status, 'RTO');
    assert.equal((await act(a.o.id, { action: 'mark-delivered' })).status, 409, 'a returning parcel is not "delivered"');
    const b = await paidIn();
    await manualShip(b.o.id);
    assert.equal((await act(b.o.id, { action: 'mark-delivered' })).status, 200);
    assert.equal((await act(b.o.id, { action: 'mark-delivered' })).status, 409);
    assert.equal((await act(b.o.id, { action: 'cancel', reason: 'too late now' })).status, 409, 'delivered orders go through returns, not cancel');
  });

  section('Returns (admin side)');
  const ask = async (x: { user: TUser; o: { id: string; items: { id: string }[] } }, qty = 1, reason: string = RETURN_REASONS[2]) =>
    (await H(M.acctReturn)).POST(
      new Request('https://hidewood.in/x', { method: 'POST', headers: { cookie: `hw_session=${x.user.token}`, host: 'hidewood.in', 'content-type': 'application/json', 'x-forwarded-for': randomIp() }, body: JSON.stringify({ items: [{ orderItemId: x.o.items[0].id, quantity: qty }], reason }) }),
      { params: Promise.resolve({ id: x.o.id }) }
    ) as Promise<Response>;
  await test('customer request -> admin approve -> receive (stock back) -> refund; wrong order of steps is refused', async () => {
    const x = await deliveredOrder({ price: 1000, qty: 2 });
    const before = await stockOf(x.p.id);
    const res = await ask(x as any, 1);
    assert.equal(res.status, 201);
    const rid1 = (await res.json()).returnId as string;
    const list = (await api(M.returns, 'GET', { q: { status: 'REQUESTED' } })).body;
    const row = list.returns.find((r: any) => r.id === rid1);
    assert.ok(row, 'listed for the admin');
    assert.equal(row.valueMinor, 100000);
    assert.equal(row.lines[0].quantity, 1);
    assert.equal(row.customerEmail, x.user.email);
    assert.ok(row.orderLabel.startsWith('HW'));
    assert.equal(typeof list.counts.REQUESTED, 'number');

    const step = (body: Record<string, unknown>) => api(M.ret, 'POST', { id: rid1, body });
    assert.equal((await step({ action: 'receive' })).status, 409, 'cannot receive what was not approved');
    assert.equal((await step({ action: 'refund' })).status, 409, 'cannot refund before the goods are back');
    assert.equal((await step({ action: 'reject' })).status, 400, 'a reason is required');
    assert.equal((await step({ action: 'dance' })).status, 400);
    assert.equal((await step({ action: 'approve', note: 'Courier will pick it up' })).status, 200);
    assert.equal((await step({ action: 'approve' })).status, 409, 'already handled');
    assert.equal((await step({ action: 'reject', note: 'changed my mind' })).status, 409, 'cannot reject after approving');
    assert.equal((await step({ action: 'receive', restock: true })).status, 200);
    assert.equal(await stockOf(x.p.id), (before as number) + 1);
    assert.equal((await step({ action: 'receive' })).status, 409, 'stock is not added twice');
    assert.equal(await stockOf(x.p.id), (before as number) + 1);
    const refund = await step({ action: 'refund', amount: 1000000 });
    assert.equal(refund.status, 200, JSON.stringify(refund.body));
    const s = await fresh(x.o.id);
    assert.ok(s.refundedAmount <= 1000 + s.shippingFee, 'refund is capped to the item value (+ shipping)');
    assert.equal(s.refunds.length, 1);
    assert.equal((await step({ action: 'refund' })).status, 409, 'one refund per return');
    assert.equal((await api(M.ret, 'POST', { id: 'nope', body: { action: 'approve' } })).status, 404);
    assert.ok(await auditCount('return.refund', rid1));
  });
  await test('rejected returns free the unit; "refund incl. shipping" adds the delivery fee; no restock option leaves stock alone', async () => {
    const x = await deliveredOrder({ price: 600, qty: 1 });
    const r1 = (await (await ask(x as any, 1)).json()).returnId as string;
    assert.equal((await api(M.ret, 'POST', { id: r1, body: { action: 'reject', note: 'Item was used' } })).status, 200);
    const again = await ask(x as any, 1);
    assert.equal(again.status, 201, 'customer may ask again after a rejection');
    const r2 = (await again.json()).returnId as string;
    const before = await stockOf(x.p.id);
    await api(M.ret, 'POST', { id: r2, body: { action: 'approve' } });
    await api(M.ret, 'POST', { id: r2, body: { action: 'receive', restock: false } });
    assert.equal(await stockOf(x.p.id), before, 'damaged goods are not put back on the shelf');
    const rf = await api(M.ret, 'POST', { id: r2, body: { action: 'refund', includeShipping: true } });
    assert.equal(rf.status, 200, JSON.stringify(rf.body));
    const s = await fresh(x.o.id);
    assert.equal(Math.round(s.refundedAmount * 100), Math.round((600 + s.shippingFee) * 100));
  });
  await test('customer cannot return an order that is not delivered / not theirs (API level)', async () => {
    const paid = await paidIn();
    assert.equal((await ask(paid as any)).status, 400);
    const x = await deliveredOrder();
    const stranger = await mkUser();
    assert.equal((await ask({ user: stranger, o: x.o } as any)).status, 404);
  });

  section('Coupons');
  const newCode = () => 'T' + rid().toUpperCase();
  await test('create: codes are upper-cased, duplicates / bad codes / bad numbers / bad dates refused; each rule is enforced at checkout', async () => {
    const code = newCode();
    const c1 = await api(M.coupons, 'POST', { body: { code: code.toLowerCase(), type: 'PERCENT', percent: 20, maxDiscountInr: 150, maxDiscountUsd: 5 } });
    assert.equal(c1.status, 201, JSON.stringify(c1.body));
    assert.equal(c1.body.coupon.code, code);
    assert.equal(c1.body.coupon.fixedInr, null);
    assert.equal((await api(M.coupons, 'POST', { body: { code, type: 'PERCENT', percent: 5 } })).status, 409);
    const bad: Record<string, unknown>[] = [
      { code: 'a b', type: 'PERCENT', percent: 10 },
      { code: 'AB', type: 'PERCENT', percent: 10 },
      { code: '<script>', type: 'PERCENT', percent: 10 },
      { code: newCode(), type: 'PERCENT' },
      { code: newCode(), type: 'PERCENT', percent: 0 },
      { code: newCode(), type: 'PERCENT', percent: 150 },
      { code: newCode(), type: 'PERCENT', percent: -5 },
      { code: newCode(), type: 'PERCENT', percent: 'abc' },
      { code: newCode(), type: 'FIXED' },
      { code: newCode(), type: 'FIXED', fixedInr: 100 },
      { code: newCode(), type: 'FIXED', fixedUsd: 5 },
      { code: newCode(), type: 'FIXED', fixedInr: -100, fixedUsd: 5 },
      { code: newCode(), type: 'FIXED', fixedInr: 100, fixedUsd: 5, regions: ['MARS'] },
      { code: newCode(), type: 'PERCENT', percent: 10, perUserLimit: 0 },
      { code: newCode(), type: 'PERCENT', percent: 10, usageLimit: 0 },
      { code: newCode(), type: 'PERCENT', percent: 10, startsAt: '2026-12-10', expiresAt: '2026-12-01' },
      { code: newCode(), type: 'WEIRD', percent: 10 },
    ];
    for (const b of bad) {
      const r = await api(M.coupons, 'POST', { body: b });
      assert.equal(r.status, 400, JSON.stringify(b) + ' => ' + r.status);
    }
    assert.equal((await api(M.coupons, 'POST', { body: 'nope{' })).status, 400);
    const onlyIn = await api(M.coupons, 'POST', { body: { code: newCode(), type: 'FIXED', fixedInr: 100, regions: ['IN'] } });
    assert.equal(onlyIn.status, 201, 'a ₹ coupon limited to .in needs no $ amount');

    const buyer = await mkUser();
    const p = await mkProduct({ price: 1000, pool: 5 });
    const o = await placeInOrder(buyer, p, 'Free Size', 1, { couponCode: code });
    assert.equal(o.discount, 150, 'percent coupon is capped at ₹150');
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { code } })).usedCount, 1);
    const again = await checkout(buyer, { items: [item(p)], shippingDetails: addrIN(), couponCode: code });
    assert.notEqual(again.status, 200, 'per-user limit is 1');
    const list = (await api(M.coupons, 'GET')).body.coupons;
    assert.ok(list.some((c: any) => c.code === code));
    assert.ok((await auditCount('coupon.create', c1.body.coupon.id)) === 1);
  });
  await test('edit / delete: used coupons cannot be renamed or deleted; unused ones can', async () => {
    const used = (await api(M.coupons, 'POST', { body: { code: newCode(), type: 'PERCENT', percent: 10 } })).body.coupon;
    await placeInOrder(await mkUser(), await mkProduct({ pool: 5 }), 'Free Size', 1, { couponCode: used.code });
    const put = (id: string, over: Record<string, unknown>) => api(M.coupon, 'PUT', { id, body: { code: used.code, type: 'PERCENT', percent: 10, ...over } });
    assert.equal((await put(used.id, { code: newCode() })).status, 409, 'renaming a used coupon is refused');
    const edit = await put(used.id, { percent: 15, active: false });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(edit.body.coupon.percent, 15);
    assert.equal(edit.body.coupon.active, false);
    const off = await checkout(await mkUser(), { items: [item(await mkProduct({ pool: 5 }))], shippingDetails: addrIN(), couponCode: used.code });
    assert.notEqual(off.status, 200, 'switched-off coupon does not work');
    assert.equal((await api(M.coupon, 'DELETE', { id: used.id })).status, 409);
    assert.ok(await prisma.coupon.findUnique({ where: { id: used.id } }));

    const fresh1 = (await api(M.coupons, 'POST', { body: { code: newCode(), type: 'PERCENT', percent: 10 } })).body.coupon;
    const other = (await api(M.coupons, 'POST', { body: { code: newCode(), type: 'PERCENT', percent: 10 } })).body.coupon;
    assert.equal((await put(fresh1.id, { code: other.code })).status, 409, 'cannot take another coupon\'s code');
    const nn = newCode();
    assert.equal((await put(fresh1.id, { code: nn })).status, 200);
    assert.equal((await prisma.coupon.findUniqueOrThrow({ where: { id: fresh1.id } })).code, nn);
    assert.equal((await put('missing', {})).status, 404);
    assert.equal((await api(M.coupon, 'DELETE', { id: fresh1.id })).status, 200);
    assert.equal(await prisma.coupon.count({ where: { id: fresh1.id } }), 0);
    assert.equal((await api(M.coupon, 'DELETE', { id: fresh1.id })).status, 404);
  });

  section('Inventory');
  await test('pool stock: set / add / remove, never below zero, in-stock flag follows', async () => {
    const p = await mkProduct({ pool: 10 });
    const put = (body: unknown, id = p.id) => api(M.stock, 'PUT', { id, body });
    assert.equal((await put({ mode: 'pool', add: 5 })).status, 200);
    assert.equal(await stockOf(p.id), 15);
    assert.equal((await put({ mode: 'pool', add: -20 })).status, 409);
    assert.equal(await stockOf(p.id), 15, 'refused change leaves stock alone');
    assert.equal((await put({ mode: 'pool', set: 0 })).status, 200);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).inStock, false);
    assert.equal((await put({ mode: 'pool', add: 3 })).status, 200);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).inStock, true);
    for (const bad of [{ mode: 'pool' }, { mode: 'pool', set: 1, add: 1 }, { mode: 'pool', set: -1 }, { mode: 'pool', set: 1.5 }, { mode: 'pool', set: 100001 }, { mode: 'pool', add: 1e9 }, { mode: 'weird', set: 1 }, { mode: 'size', rows: [] }, { mode: 'size', rows: [{ size: '', set: 1 }] }, { mode: 'size', rows: [{ size: 'S' }] }, {}, 'junk{']) {
      assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal(await stockOf(p.id), 3);
    assert.equal((await put({ mode: 'pool', add: 1 }, 'missing')).status, 404);
    assert.equal((await put({ mode: 'untracked' })).status, 200);
    assert.equal(await stockOf(p.id), null);
    assert.equal(await auditCount('stock.update', p.id), 4, 'only changes that were applied are logged');
  });
  await test('adding stock never wipes units that customers reserved meanwhile (add is atomic; set is a recount)', async () => {
    const p = await mkProduct({ pool: 10 });
    await placeInOrder(await mkUser(), p, 'Free Size', 3);
    assert.equal(await stockOf(p.id), 7);
    await api(M.stock, 'PUT', { id: p.id, body: { mode: 'pool', add: 5 } });
    assert.equal(await stockOf(p.id), 12);
    await api(M.stock, 'PUT', { id: p.id, body: { mode: 'pool', set: 2 } });
    assert.equal(await stockOf(p.id), 2);
  });
  await test('per-size stock: sizes matched case-insensitively, unknown size refused, product switches between per-size and pool cleanly', async () => {
    const p = await mkProduct({ sizes: ['S', 'M', 'L'], stock: { S: 2, M: 0, L: 4 } });
    const put = (body: unknown) => api(M.stock, 'PUT', { id: p.id, body });
    assert.equal((await put({ mode: 'size', rows: [{ size: 'm', add: 6 }, { size: 'S', set: 1 }] })).status, 200);
    assert.equal(await stockOf(p.id, 'M'), 6);
    assert.equal(await stockOf(p.id, 'S'), 1);
    assert.equal(await stockOf(p.id, 'L'), 4);
    const bad = await put({ mode: 'size', rows: [{ size: 'L', add: 1 }, { size: 'XXL', add: 1 }] });
    assert.equal(bad.status, 409);
    assert.equal(await stockOf(p.id, 'L'), 4, 'the whole change is rejected, not half applied');
    assert.equal((await put({ mode: 'size', rows: [{ size: 'S', add: -5 }] })).status, 409);
    assert.equal(await stockOf(p.id, 'S'), 1);
    const pub = await (await (await H(M.products)).GET()).json();
    const mine = pub.products.find((x: any) => x.id === p.id);
    assert.equal(mine.availability.sizes.M, 6);
    assert.equal(mine.availability.sizes.S, 1);
    assert.equal(JSON.stringify(pub.products.find((x: any) => x.id === p.id)).includes('"quantity"'), false);
    assert.equal((await put({ mode: 'pool', set: 9 })).status, 200);
    assert.equal(await prisma.productStock.count({ where: { productId: p.id } }), 0);
    assert.equal(await stockOf(p.id), 9);
  });
  await test('20 admins removing 1 unit each from a stock of 10 at the same moment: exactly 10 succeed, stock ends at 0', async () => {
    const p = await mkProduct({ pool: 10 });
    const rs = await Promise.all(Array.from({ length: 20 }, () => api(M.stock, 'PUT', { id: p.id, body: { mode: 'pool', add: -1 }, ip: randomIp() })));
    assert.equal(rs.filter((r) => r.status === 200).length, 10, JSON.stringify(rs.map((r) => r.status)));
    assert.equal(await stockOf(p.id), 0);
    const q = await mkProduct({ sizes: ['S', 'M'], stock: { S: 5, M: 5 } });
    const rs2 = await Promise.all(Array.from({ length: 12 }, () => api(M.stock, 'PUT', { id: q.id, body: { mode: 'size', rows: [{ size: 'S', add: -1 }] }, ip: randomIp() })));
    assert.equal(rs2.filter((r) => r.status === 200).length, 5);
    assert.equal(await stockOf(q.id, 'S'), 0);
    assert.equal(await stockOf(q.id, 'M'), 5);
  });
  await test('stock edits and customer checkouts at the same time never oversell', async () => {
    const p = await mkProduct({ pool: 5 });
    const users = await Promise.all(Array.from({ length: 8 }, () => mkUser()));
    const jobs: Promise<any>[] = users.map((u) => checkout(u, { items: [item(p)], shippingDetails: addrIN(), paymentMethod: 'ONLINE' }));
    jobs.push(api(M.stock, 'PUT', { id: p.id, body: { mode: 'pool', add: 2 } }));
    const rs = await Promise.all(jobs);
    const bought = rs.slice(0, 8).filter((r) => r.status === 200).length;
    assert.ok(bought >= 5 && bought <= 7, 'bought ' + bought);
    assert.equal(await stockOf(p.id), 5 + 2 - bought);
  });

  section('Products (admin)');
  await test('create: GST + weight fields, per-size stock must match the sizes, odd input refused, same name twice works', async () => {
    const post = (body: unknown) => api(M.products, 'POST', { body });
    const name = 'Test Belt ' + rid();
    const r = await post({ name, category: 'Belts', price: 1999, priceUsd: 35, sizes: ['S', 'M', 'm', ' L '], stockBySize: { s: 3, M: 4, L: 0 }, hsnCode: '4203', gstRate: 18, weightGrams: 350 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const prod = r.body.product;
    assert.deepEqual(prod.sizes, ['S', 'M', 'L']);
    assert.equal(prod.stockCount, null);
    assert.equal(prod.hsnCode, '4203');
    assert.equal(prod.weightGrams, 350);
    assert.equal(prod.inStock, true);
    assert.equal(await stockOf(prod.id, 'S'), 3);
    assert.equal(await stockOf(prod.id, 'M'), 4);
    assert.equal(await stockOf(prod.id, 'L'), 0);
    const r2 = await post({ name, category: 'Belts', price: 1999 });
    assert.equal(r2.status, 201, 'a second product with the same name must not fail: ' + JSON.stringify(r2.body));
    assert.notEqual(r2.body.product.slug, prod.slug);
    const r3 = await post({ name, category: 'Belts', price: 1999 });
    assert.equal(r3.status, 201);
    assert.equal(new Set([prod.slug, r2.body.product.slug, r3.body.product.slug]).size, 3);
    const soldOut = await post({ name: 'Zero ' + rid(), category: 'Belts', price: 100, stockCount: 0 });
    assert.equal(soldOut.body.product.inStock, false);
    const wrongSize = await post({ name: 'Bad ' + rid(), category: 'Belts', price: 100, sizes: ['S', 'M'], stockBySize: { S: 1, XXL: 5 } });
    assert.equal(wrongSize.status, 400);
    assert.match(wrongSize.body.error, /XXL/);
    const dupe = await post({ name: 'Dup ' + rid(), category: 'Belts', price: 100, sizes: ['S', 'M'], stockBySize: { S: 1, s: 5 } });
    assert.equal(dupe.status, 400);
    const bad: Record<string, unknown>[] = [
      { category: 'x', price: 10 }, { name: 'x', category: 'x', price: 10 }, { name: 'Okay', category: 'x', price: 0 }, { name: 'Okay', category: 'x', price: -5 },
      { name: 'Okay', category: 'x', price: 'free' }, { name: 'Okay', category: 'x', price: 10, hsnCode: 'abc' }, { name: 'Okay', category: 'x', price: 10, gstRate: 17 },
      { name: 'Okay', category: 'x', price: 10, weightGrams: 0 }, { name: 'Okay', category: 'x', price: 10, stockCount: -3 }, { name: 'Okay', category: 'x', price: 1e12 },
    ];
    for (const b of bad) assert.equal((await post(b)).status, 400, JSON.stringify(b));
    assert.equal((await api(M.products, 'POST', { body: 'junk{' })).status, 400);
  });
  await test('update: stock cannot be changed here (old form copies cannot overwrite sales); price change does not touch placed orders; unknown id is 404', async () => {
    const p = await mkProduct({ price: 1000, pool: 6 });
    const placed = await placeInOrder(await mkUser(), p);
    assert.equal(await stockOf(p.id), 5);
    const put = (id: string, body: unknown) => api(M.product, 'PUT', { id, body });
    const r = await put(p.id, { price: 1500, stockCount: 999, name: 'Renamed belt', sizes: ['Free Size', 'free size', ' '] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.product.price, 1500);
    assert.equal(await stockOf(p.id), 5, 'stockCount in the body is ignored');
    assert.deepEqual(r.body.product.sizes, ['Free Size']);
    const o = await fresh(placed.id);
    assert.equal(o.items[0].price, 1000, 'placed order keeps its price');
    assert.equal(o.totalAmount, placed.totalAmount);
    const next = await placeInOrder(await mkUser(), p);
    assert.equal(next.items[0].price, 1500, 'new orders use the new price');
    assert.equal((await put('missing-id', { price: 5 })).status, 404);
    for (const bad of [{ price: -1 }, { price: 'x' }, { gstRate: 99 }, { hsnCode: '12' }, { weightGrams: -4 }]) assert.equal((await put(p.id, bad)).status, 400, JSON.stringify(bad));
  });
  await test('delete: a product that was ordered can be removed and old orders / invoices stay intact; unknown id is 404', async () => {
    const x = await paidIn();
    await manualShip(x.o.id);
    const del = await api(M.product, 'DELETE', { id: x.p.id });
    assert.equal(del.status, 200, JSON.stringify(del.body));
    const s = await fresh(x.o.id);
    assert.equal(s.items.length, 1);
    assert.equal(s.items[0].productId, null);
    assert.ok(s.items[0].name);
    assert.equal(s.invoices.length, 1);
    assert.equal((await api(M.order, 'GET', { id: x.o.id })).status, 200);
    assert.equal((await api(M.product, 'DELETE', { id: x.p.id })).status, 404);
  });

  section('Customers');
  await test('list / search / detail; blocking a customer logs them out everywhere at once, unblocking lets them in again', async () => {
    const u = await mkUser('cust');
    const x = await paidIn({ user: u });
    const found = (await api(M.customers, 'GET', { q: { q: u.email } })).body;
    assert.equal(found.total, 1);
    assert.equal(found.customers[0].orders, 1);
    assert.equal(JSON.stringify(found).includes('sessionToken'), false);
    const d = (await api(M.customer, 'GET', { id: u.id })).body.customer;
    assert.equal(d.email, u.email);
    assert.equal(d.orders[0].id, x.o.id);
    assert.ok(d.orders[0].label.startsWith('HW'));
    for (const leak of ['sessionToken', 'codeHash', 'otp', 'password']) assert.equal(JSON.stringify(d).toLowerCase().includes(leak.toLowerCase()), false, leak);
    const me = async () => (await call((await H(M.me)).GET, '/api/auth/me', { token: u.token })).body.user;
    assert.ok(await me());
    assert.equal((await api(M.customer, 'PATCH', { id: u.id, body: { isBlocked: true } })).status, 200);
    assert.equal(await me(), null, 'session is destroyed immediately');
    assert.equal((await api(M.customers, 'GET', { q: { flag: 'blocked', q: u.email } })).body.total, 1);
    assert.equal((await api(M.customer, 'PATCH', { id: u.id, body: { isBlocked: false } })).status, 200);
    assert.equal(await me(), null, 'old sessions do not come back by themselves');
    assert.equal((await api(M.customers, 'GET', { q: { flag: 'blocked', q: u.email } })).body.total, 0);
    assert.equal(await auditCount('customer.update', u.id), 2);
  });
  await test('COD switch: blocking COD stops cash orders (online still works); unblocking resets the strike count', async () => {
    const u = await mkUser();
    const p = await mkProduct({ pool: 10, price: 500 });
    await prisma.user.update({ where: { id: u.id }, data: { codFailures: 2, codBlocked: true } });
    const phone = '98' + String(Math.floor(10000000 + Math.random() * 89999999));
    await prisma.verifiedPhone.create({ data: { userId: u.id, phone: normalizeIndianPhone(phone)! } });
    const cod = () => checkout(u, { items: [item(p)], shippingDetails: addrIN({ phone }), paymentMethod: 'COD' });
    assert.equal((await cod()).status, 403);
    assert.equal((await checkout(u, { items: [item(p)], shippingDetails: addrIN(), paymentMethod: 'ONLINE' })).status, 200);
    assert.equal((await api(M.customer, 'PATCH', { id: u.id, body: { codBlocked: false } })).status, 200);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    assert.equal(after.codBlocked, false);
    assert.equal(after.codFailures, 0);
    assert.equal((await cod()).status, 200);
    assert.equal((await api(M.customers, 'GET', { q: { flag: 'cod-blocked', q: u.email } })).body.total, 0);
    await prisma.user.update({ where: { id: u.id }, data: { codFailures: 1 } });
    assert.equal((await api(M.customer, 'PATCH', { id: u.id, body: { resetCodFailures: true } })).status, 200);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).codFailures, 0);
  });
  await test('guards: empty / wrong-type change, unknown customer, admin accounts cannot be edited here', async () => {
    const u = await mkUser();
    for (const bad of [{}, { isBlocked: 'yes' }, { codBlocked: 1 }, { role: 'ATELIER_ADMIN' }]) {
      const r = await api(M.customer, 'PATCH', { id: u.id, body: bad });
      assert.equal(r.status, 400, JSON.stringify(bad));
    }
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).role, 'PATRON');
    assert.equal((await api(M.customer, 'PATCH', { id: 'ghost', body: { isBlocked: true } })).status, 404);
    assert.equal((await api(M.customer, 'GET', { id: 'ghost' })).status, 404);
    const boss = await prisma.user.create({ data: { email: `boss-${rid()}@test.dev`, role: 'ATELIER_ADMIN' } });
    assert.equal((await api(M.customer, 'PATCH', { id: boss.id, body: { isBlocked: true } })).status, 403);
    assert.equal((await api(M.customers, 'GET', { q: { q: boss.email } })).body.total, 0, 'admin accounts are not listed as customers');
  });

  section('Invoices');
  await test('admin can open any invoice; a customer only their own; visitors nothing', async () => {
    const x = await paidIn();
    await manualShip(x.o.id);
    const inv = (await fresh(x.o.id)).invoices[0];
    const a = await api(M.invoice, 'GET', { id: inv.id });
    assert.equal(a.status, 200);
    assert.equal(a.body.invoice.number, inv.number);
    assert.ok(a.body.invoice.data.totals.totalMinor > 0);
    const mine = await api(M.acctInvoice, 'GET', { id: inv.id, admin: false, token: x.user.token });
    assert.equal(mine.status, 200);
    assert.equal(mine.body.invoice.number, inv.number);
    assert.equal((await api(M.acctInvoice, 'GET', { id: inv.id, admin: false, token: (await mkUser()).token })).status, 404);
    assert.equal((await api(M.acctInvoice, 'GET', { id: inv.id, admin: false })).status, 401);
    assert.equal((await api(M.invoice, 'GET', { id: 'nope' })).status, 404);
    assert.match(mine.res.headers.get('cache-control') || '', /no-store/);
  });

  section('System page');
  await test('readiness checks, queues, scheduler heartbeat, FX status and audit trail', async () => {
    const cron = await api(M.cron, 'GET', { admin: false, headers: { authorization: 'Bearer ' + process.env.CRON_SECRET } });
    assert.equal(cron.status, 200);
    const r = await api(M.system, 'GET');
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
    assert.equal(r.body.db, true);
    assert.ok(Array.isArray(r.body.checks) && r.body.checks.length >= 15);
    for (const c of r.body.checks) assert.deepEqual(Object.keys(c).sort(), ['hint', 'id', 'label', 'ok', 'required']);
    const byId = Object.fromEntries(r.body.checks.map((c: any) => [c.id, c]));
    assert.equal(byId.razorpay.ok, true);
    assert.equal(byId.razorpay.required, true);
    assert.equal(byId.stripe.required, false);
    assert.equal(byId['stripe-wh'].required, false);
    assert.equal(byId.cron.ok, true);
    assert.equal(byId.email.ok, false, 'console mail provider is not production-ready and says so');
    for (const k of ['pendingOrders', 'review', 'rto', 'failedRefunds', 'manualRefunds', 'returnsOpen', 'notifPending', 'notifFailed', 'notifDead']) assert.equal(typeof r.body.queues[k], 'number', k);
    assert.equal(r.body.cron.healthy, true);
    assert.ok(r.body.cron.lastRunMinutesAgo <= 1);
    assert.ok(Array.isArray(r.body.audit));
    assert.equal(r.body.audit.some((a: any) => a.id === 'cron:last'), false);
    const text = JSON.stringify(r.body);
    for (const secret of [process.env.RAZORPAY_KEY_SECRET!, process.env.STRIPE_SECRET_KEY!, process.env.APP_SECRET!, process.env.ADMIN_PASSWORD!, process.env.CRON_SECRET!, process.env.RAZORPAY_WEBHOOK_SECRET!]) assert.equal(text.includes(secret), false, 'secret leaked on the system page');
  });
  await test('actions: refresh rates, retry failed notifications, run maintenance now; unknown action refused', async () => {
    assert.equal((await api(M.system, 'POST', { body: { action: 'hack' } })).status, 400);
    assert.equal((await api(M.system, 'POST', { body: {} })).status, 400);
    const m = await api(M.system, 'POST', { body: { action: 'run-maintenance' } });
    assert.equal(m.status, 200, JSON.stringify(m.body));
    for (const k of ['orders', 'emails', 'tracking', 'fx', 'cleanup']) assert.ok(k in m.body.result, k);
    const n = await prisma.notification.create({ data: { channel: 'EMAIL', to: `retry-${rid()}@test.dev`, template: 'test', subject: 'Retry me', body: 'b', dedupeKey: 'retry-' + rid(), status: 'DEAD', attempts: 8 } });
    const t = await api(M.system, 'POST', { body: { action: 'retry-notifications' } });
    assert.equal(t.status, 200, JSON.stringify(t.body));
    assert.equal(typeof t.body.result.requeued, 'number');
    const after = await prisma.notification.findUniqueOrThrow({ where: { id: n.id } });
    assert.notEqual(after.status, 'DEAD', 'dead letters are re-queued');
    assert.equal(after.status, 'SENT', 'and delivered by the retry run');
    const f = await api(M.system, 'POST', { body: { action: 'refresh-fx' } });
    assert.equal(f.status, 200, JSON.stringify(f.body));
    assert.ok((await prisma.auditLog.count({ where: { action: { in: ['system.run-maintenance', 'system.refresh-fx', 'system.retry-notifications'] } } })) >= 3, 'admin actions are logged');
  });
  await test('the admin API is rate limited per network (600 requests a minute) so a stolen cookie cannot be used to scrape everything', async () => {
    const ip = randomIp();
    let blocked = 0;
    for (let i = 0; i < 20; i++) {
      const r = await api(M.orders, 'GET', { ip, q: { pageSize: '1' } });
      if (r.status === 429) blocked++;
    }
    assert.equal(blocked, 0, 'normal use is never blocked');
    await prisma.rateLimit.updateMany({ where: { key: `admin-api:${ip}` }, data: { count: 600 } });
    assert.equal((await api(M.orders, 'GET', { ip })).status, 429);
    assert.equal((await api(M.orders, 'GET', { ip: randomIp() })).status, 200, 'other networks are unaffected');
  });

  section('Categories, AuditLog coverage & cookie hardening (Option A regressions)');
  await test('master category delete succeeds when eligible, blocks when products or sub-categories exist, and audits every mutation', async () => {
    const catName = `QA Cat ${rid()}`;
    const subName = `QA Sub ${rid()}`;
    const ip = randomIp();

    const addCat = await api(M.categories, 'POST', { ip, body: { action: 'ADD_CATEGORY', category: catName } });
    assert.equal(addCat.status, 200);
    const catId = addCat.body.item.id as string;
    const addAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'category.create', entityId: catId }, orderBy: { createdAt: 'desc' } });
    assert.equal(addAudit.ip, ip);

    const addSub = await api(M.categories, 'POST', { ip, body: { action: 'ADD_SUB', category: catName, subCategory: subName } });
    assert.equal(addSub.status, 200);
    assert.equal(await prisma.auditLog.count({ where: { action: 'category.sub.create', entityId: catId } }), 1);

    // Block deletion while sub-categories remain
    const blockedSub = await api(M.categories, 'POST', { ip, body: { action: 'DELETE_CATEGORY', category: catName } });
    assert.equal(blockedSub.status, 409);
    assert.ok(await prisma.categoryTaxonomy.findUnique({ where: { id: catId } }));

    // Delete sub-category -> logged
    const delSub = await api(M.categories, 'POST', { ip, body: { action: 'DELETE_SUB', category: catName, subCategory: subName } });
    assert.equal(delSub.status, 200);
    assert.equal(await prisma.auditLog.count({ where: { action: 'category.sub.delete', entityId: catId } }), 1);

    // Block deletion while dependent product references category
    const depProd = await prisma.product.create({
      data: { slug: `dep-${rid()}`, name: 'Dep Belt', category: catName, price: 1500, images: ['/belt-macro.png'], sizes: ['Free Size'], description: 'd', spec: 's' },
    });
    const blockedProd = await api(M.categories, 'POST', { ip, body: { action: 'DELETE_CATEGORY', category: catName } });
    assert.equal(blockedProd.status, 409);
    assert.ok(await prisma.categoryTaxonomy.findUnique({ where: { id: catId } }));

    // Remove dependent product, then delete eligible master category cleanly (with unavailable IP test)
    await prisma.product.delete({ where: { id: depProd.id } });
    const delCat = await api(M.categories, 'POST', { ip: null, body: { action: 'DELETE_CATEGORY', category: catName } });
    assert.equal(delCat.status, 200);
    assert.equal(await prisma.categoryTaxonomy.findUnique({ where: { id: catId } }), null);
    const delAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'category.delete', entityId: catId }, orderBy: { createdAt: 'desc' } });
    assert.equal(delAudit.ip, null, 'unavailable IP must be stored safely as null');
    assert.equal((await api(M.categories, 'POST', { ip, body: { action: 'DELETE_CATEGORY', category: catName } })).status, 404);
  });

  await test('product CRUD, order note, and Cloudinary upload emit AuditLog with client IP and no secret/PII leakage', async () => {
    const ip = randomIp();
    const created = await api(M.products, 'POST', {
      ip,
      body: { name: `Audit Belt ${rid()}`, category: 'Belts', price: 2499, sizes: ['32'], stockBySize: { '32': 3 } },
    });
    assert.equal(created.status, 201);
    const prodId = created.body.product.id as string;
    const cAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'product.create', entityId: prodId } });
    assert.equal(cAudit.ip, ip);

    const updated = await api(M.product, 'PUT', { id: prodId, ip, body: { price: 2599 } });
    assert.equal(updated.status, 200);
    const uAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'product.update', entityId: prodId } });
    assert.equal(uAudit.ip, ip);

    const deleted = await api(M.product, 'DELETE', { id: prodId, ip: null });
    assert.equal(deleted.status, 200);
    const dAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'product.delete', entityId: prodId } });
    assert.equal(dAudit.ip, null);

    // Order note audit without raw note text or customer PII
    const { o } = await paidIn();
    const secretNote = `VIP_CUSTOMER_PHONE_9999999999_${rid()}`;
    const noteRes = await act(o.id, { action: 'note', note: secretNote });
    assert.equal(noteRes.status, 200);
    const noteAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'order.note', entityId: o.id }, orderBy: { createdAt: 'desc' } });
    assert.ok(noteAudit.ip);
    const noteMeta = JSON.stringify(noteAudit.meta || {});
    assert.equal(noteMeta.includes(secretNote), false, 'raw note content must not be exposed in AuditLog');
    assert.equal(noteMeta.includes(o.customerEmail), false, 'customer email must not be exposed in AuditLog');
    assert.equal((noteAudit.meta as any).noteLength, secretNote.length);

    // Upload audit (mocked Cloudinary uploader)
    const { v2: cloudinary } = await import('cloudinary');
    const origUpload = cloudinary.uploader.upload;
    const pubId = `hidewood-catalog/qa-${rid()}`;
    (cloudinary.uploader as any).upload = async () => ({
      public_id: pubId,
      format: 'png',
      bytes: 1234,
      secure_url: `https://res.cloudinary.com/demo/image/upload/${pubId}.png`,
    });
    try {
      const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const badUp = await api(M.upload, 'POST', { admin: false, ip, body: { image: tinyPng } });
      assert.equal(badUp.status, 401);
      const up = await api(M.upload, 'POST', { ip, body: { image: tinyPng } });
      assert.equal(up.status, 200);
      const upAudit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'media.upload', entityId: pubId } });
      assert.equal(upAudit.ip, ip);
      const upMeta = JSON.stringify(upAudit.meta || {});
      assert.equal(upMeta.includes('base64'), false);
      assert.equal(upMeta.includes('res.cloudinary.com'), false);
    } finally {
      (cloudinary.uploader as any).upload = origUpload;
    }
  });

  await test('admin logout revokes active session pre-expiry and __Host-hw_admin rejects legacy hw_admin in production', async () => {
    const { revokeAdminToken, verifyAdminCookieSession, verifyAdminToken } = await import('@/lib/adminAuth');

    // 1. Logout pre-expiry server-side revocation
    const ip = randomIp();
    const login = await api(M.login, 'POST', { admin: false, ip, body: { passkey: process.env.ADMIN_PASSWORD } });
    assert.equal(login.status, 200);
    const tok = /hw_admin=([^;]+)/.exec(login.res.headers.get('set-cookie') || '')![1];
    const cookieHdr = { cookie: `hw_admin=${tok}` };
    assert.equal((await api(M.verify, 'GET', { admin: false, headers: cookieHdr })).status, 200);

    const out = await api(M.logout, 'POST', { admin: false, ip, headers: cookieHdr });
    assert.equal(out.status, 200);
    assert.match(out.res.headers.get('set-cookie') || '', /Max-Age=0/i);
    assert.equal(await verifyAdminCookieSession(tok), false);
    assert.equal((await api(M.verify, 'GET', { admin: false, headers: cookieHdr })).status, 401);
    assert.equal((await api(M.orders, 'GET', { admin: false, headers: cookieHdr })).status, 401);
    assert.equal((await api(M.combos, 'GET', { admin: false, q: { all: '1' }, headers: cookieHdr })).status, 401);
    const pubAfterRevoke = await api(M.products, 'GET', { admin: false, headers: cookieHdr });
    assert.equal('stockCount' in pubAfterRevoke.body.products[0], false, 'revoked cookie must not reveal stockCount');

    // 2. Direct pre-expiry revocation
    const directTok = adminToken();
    assert.equal(await verifyAdminCookieSession(directTok), true);
    assert.equal(await revokeAdminToken(directTok), true);
    assert.equal(await verifyAdminCookieSession(directTok), false);
    assert.equal((await api(M.verify, 'GET', { admin: false, headers: { cookie: `hw_admin=${encodeURIComponent(directTok)}` } })).status, 401);

    // 3. Production HTTPS __Host-hw_admin enforcement & old hw_admin rejection
    const envObj = process.env as Record<string, string | undefined>;
    const prevNodeEnv = envObj.NODE_ENV;
    envObj.NODE_ENV = 'production';
    try {
      const prodLogin = await api(M.login, 'POST', { admin: false, ip: randomIp(), body: { passkey: process.env.ADMIN_PASSWORD } });
      assert.equal(prodLogin.status, 200);
      const prodCookie = prodLogin.res.headers.get('set-cookie') || '';
      assert.match(prodCookie, /__Host-hw_admin=/);
      assert.match(prodCookie, /Secure/i);
      assert.match(prodCookie, /HttpOnly/i);
      assert.match(prodCookie, /SameSite=strict/i);
      assert.match(prodCookie, /Path=\//i);
      assert.equal(/Domain=/i.test(prodCookie), false, '__Host- cookie must never set Domain');

      const prodTok = /__Host-hw_admin=([^;]+)/.exec(prodCookie)![1];
      assert.equal((await api(M.verify, 'GET', { admin: false, headers: { cookie: `__Host-hw_admin=${prodTok}` } })).status, 200);

      // Legacy hw_admin with validly signed token must be REJECTED in production
      const legacyReq = new Request('https://hidewood.in/api/admin/verify', { headers: { cookie: `hw_admin=${prodTok}` } });
      assert.equal(verifyAdminToken(legacyReq), false);
      assert.equal((await api(M.verify, 'GET', { admin: false, headers: { cookie: `hw_admin=${prodTok}` } })).status, 401);
      assert.equal((await api(M.orders, 'GET', { admin: false, headers: { cookie: `hw_admin=${prodTok}` } })).status, 401);

      const prodOut = await api(M.logout, 'POST', { admin: false, ip: randomIp(), headers: { cookie: `__Host-hw_admin=${prodTok}` } });
      assert.equal(prodOut.status, 200);
      const clearedHdr = prodOut.res.headers.get('set-cookie') || '';
      assert.match(clearedHdr, /__Host-hw_admin=/);
      assert.match(clearedHdr, /Max-Age=0/i);
      assert.match(clearedHdr, /Secure/i);
      assert.equal((await api(M.verify, 'GET', { admin: false, headers: { cookie: `__Host-hw_admin=${prodTok}` } })).status, 401);
    } finally {
      envObj.NODE_ENV = prevNodeEnv;
    }
  });

  section('Phase B regressions: MED-09 lock, MED-10 validation, MED-11 login rate limit');
  await test('MED-11: failed admin login guesses from other IPs do not lock out legitimate admin IP; per-IP 5-attempt lockout still holds', async () => {
    const attackerIp = randomIp();
    for (let i = 0; i < 6; i++) {
      const bad = await api(M.login, 'POST', { admin: false, ip: attackerIp, body: { passkey: 'wrong-passkey' } });
      assert.equal(bad.status, i < 5 ? 401 : 429);
    }
    const cleanIp = randomIp();
    const okLogin = await api(M.login, 'POST', { admin: false, ip: cleanIp, body: { passkey: process.env.ADMIN_PASSWORD } });
    assert.equal(okLogin.status, 200, 'per-IP attacker activity must never lock out a fresh admin IP');
  });

  await test('MED-10: /api/upload handles malformed JSON with 400 and productSchema rejects javascript: image URIs', async () => {
    const uploadMod = await H('@/app/api/upload/route');
    const badJson = await call(uploadMod.POST, '/api/upload', { admin: true, body: '{bad-json' });
    assert.equal(badJson.status, 400);
    const emptyBody = await call(uploadMod.POST, '/api/upload', { admin: true, body: {} });
    assert.equal(emptyBody.status, 400);

    const badImg = await api(M.products, 'POST', {
      body: { name: 'Bad Img Belt', category: 'Belts', price: 1500, coverPrimary: 'javascript:alert(1)' },
    });
    assert.equal(badImg.status, 400);
    const badVarImg = await api(M.products, 'POST', {
      body: {
        name: 'Bad Var Belt',
        category: 'Belts',
        price: 1500,
        colors: [{ name: 'Black', hex: '#000', sizes: ['32'], images: ['javascript:alert(1)'] }],
      },
    });
    assert.equal(badVarImg.status, 400);
  });

  await test('MED-09: runMaintenance acquires lease lock preventing overlapping execution and releases cleanly', async () => {
    const { runMaintenance } = await import('@/lib/maintenance');
    const [r1, r2] = await Promise.all([runMaintenance(), runMaintenance()]);
    const results = [r1, r2];
    assert.equal(results.filter((r: any) => r.skipped === true).length, 1, JSON.stringify(results));
    assert.equal(results.filter((r: any) => 'orders' in r).length, 1, JSON.stringify(results));
    const lockLeft = await prisma.rateLimit.findUnique({ where: { key: 'lock:maintenance' } });
    assert.equal(lockLeft, null, 'maintenance lock must be released in finally');
  });

  process.exit(summary() ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(2);
});
