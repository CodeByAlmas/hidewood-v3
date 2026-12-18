import { randomIp, test, section, summary, assert, prisma, mkUser, mkProduct, call, rid, sent, world, fresh, placeInOrder, placeLegacyStripeComOrder, rzpWebhook, rzpPayment, HOST_COM, HOST_IN } from './harness';
import { processOutbox } from '@/lib/notify/outbox';

const H = async (p: string) => (await import(p)) as any;
const M = {
  reservation: '@/app/api/reservation/route',
  contact: '@/app/api/contact/route',
  corporate: '@/app/api/corporate-inquiry/route',
  inbox: '@/app/api/admin/inbox/route',
  products: '@/app/api/products/route',
  region: '@/app/api/region/route',
  quote: '@/app/api/checkout/quote/route',
  combos: '@/app/api/combos/route',
  comboId: '@/app/api/combos/[id]/route',
};
type O = { ip?: string; host?: string; admin?: boolean };
async function post(mod: string, body: unknown, o: O = {}) {
  const m = await H(mod);
  return call(m.POST, '/api/x', { method: 'POST', body, ip: o.ip, host: o.host, admin: o.admin });
}
async function get(mod: string, o: O = {}) {
  const m = await H(mod);
  return call(m.GET, '/api/x', { method: 'GET', ip: o.ip, host: o.host, admin: o.admin });
}
const mail = (to: string) => sent().filter((s: any) => s.to === to);
// the persistent test database can hold older queued mail from other suites: send everything that is waiting, so these tests only see their own
const flush = async () => {
  for (let i = 0; i < 60; i++) {
    const r = await processOutbox({ limit: 200 });
    if (r.sent + r.failed + r.dead === 0) break;
  }
  // the app also starts a send of its own right after queuing (in the background); give one that is already running time to finish
  await new Promise((res) => setTimeout(res, 400));
  await processOutbox({ limit: 200 });
};

async function main() {
  section('Early-access list (waitlist) - the sign-up is really saved');
  await test('a new sign-up is stored, gets a server-made pass key and an e-mail with it', async () => {
    const email = `Wait-${rid()}@Test.dev`;
    const r = await post(M.reservation, { email, name: 'Asha Rao', phone: '98765 43210', category: 'Belts' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.match(r.body.passKey, /^HW-P2-[A-HJ-NP-Z2-9]{6}$/);
    const row = await prisma.reservation.findFirstOrThrow({ where: { email: email.toLowerCase() } });
    assert.equal(row.passKey, r.body.passKey);
    assert.equal(row.patronName, 'Asha Rao');
    assert.equal(row.phone, '9876543210');
    assert.equal(row.silhouette, 'Belts');
    await flush();
    const m = mail(email.toLowerCase());
    assert.equal(m.length, 1, 'one e-mail expected');
    assert.ok(m[0].text.includes(r.body.passKey), 'e-mail must carry the pass key');
  });
  await test('pressing the button twice never creates a second pass and never leaks the first key', async () => {
    const email = `dup-${rid()}@test.dev`;
    const a = await post(M.reservation, { email });
    const b = await post(M.reservation, { email });
    assert.equal(a.status, 201);
    assert.equal(b.status, 200);
    assert.equal(b.body.existing, true);
    assert.equal(b.body.passKey, undefined, 'an existing key must only go to the mailbox owner');
    assert.equal(await prisma.reservation.count({ where: { email } }), 1);
    await flush();
    assert.equal(mail(email).length, 1, 'same-day repeat must not send a second e-mail');
  });
  await test('a pass key sent by the browser is ignored; bad e-mail is refused; angle brackets are stripped', async () => {
    const email = `evil-${rid()}@test.dev`;
    const r = await post(M.reservation, { email, passKey: 'HW-P2-HACKED', name: '<img src=x onerror=alert(1)>Bob' });
    assert.equal(r.status, 201);
    assert.notEqual(r.body.passKey, 'HW-P2-HACKED');
    const row = await prisma.reservation.findFirstOrThrow({ where: { email } });
    assert.ok(!/[<>]/.test(row.patronName), row.patronName);
    const bad = await post(M.reservation, { email: 'not-an-email' });
    assert.equal(bad.status, 400);
    const none = await post(M.reservation, {});
    assert.equal(none.status, 400);
  });
  await test('sign-up spam from one address is rate limited', async () => {
    const ip = randomIp();
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await post(M.reservation, { email: `spam-${rid()}@test.dev` }, { ip })).status);
    assert.deepEqual(codes.slice(0, 5), [201, 201, 201, 201, 201]);
    assert.ok(codes.slice(5).every((c) => c === 429), JSON.stringify(codes));
  });

  section('Contact form - saved first, owner alerted, customer acknowledged');
  await test('a message is stored, the owner is e-mailed and the customer gets an acknowledgement', async () => {
    const email = `cust-${rid()}@test.dev`;
    const r = await post(M.contact, { name: 'Ravi Kumar', email, phone: '+91 98765-43210', topic: 'Order help', size: '34', message: 'My belt is too loose, what can I do?' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const row = await prisma.customInquiry.findFirstOrThrow({ where: { email } });
    assert.deepEqual(row.services, ['CONTACT', 'TOPIC_Order help']);
    assert.ok(row.notes?.includes('too loose') && row.notes.includes('+919876543210'), row.notes || '');
    await flush();
    assert.ok(mail('owner@hidewood.in').some((m: any) => m.subject.includes('New customer message') && m.text.includes('too loose')), 'owner alert missing');
    assert.ok(mail(email).some((m: any) => /received your message/i.test(m.subject)), 'customer acknowledgement missing');
  });
  await test('bots (honeypot) get a fake success but nothing is stored or sent', async () => {
    const email = `bot-${rid()}@test.dev`;
    const r = await post(M.contact, { name: 'Bot Bot', email, message: 'buy cheap pills now', website: 'http://spam.example' });
    assert.equal(r.status, 200);
    assert.equal(await prisma.customInquiry.count({ where: { email } }), 0);
    await flush();
    assert.equal(mail(email).length, 0);
  });
  await test('invalid contact input is refused with a readable error and HTML is stripped', async () => {
    assert.equal((await post(M.contact, { name: 'A', email: 'x@y.dev', message: 'hello there' })).status, 400, 'name too short');
    assert.equal((await post(M.contact, { name: 'Valid Name', email: 'nope', message: 'hello there' })).status, 400, 'bad e-mail');
    const short = await post(M.contact, { name: 'Valid Name', email: 'v@y.dev', message: 'hey' });
    assert.equal(short.status, 400);
    assert.ok(typeof short.body.error === 'string' && short.body.error.length > 10);
    const huge = await post(M.contact, { name: 'Valid Name', email: 'v@y.dev', message: 'x'.repeat(2001) });
    assert.equal(huge.status, 400, 'message over 2000 chars');
    const email = `xss-${rid()}@test.dev`;
    assert.equal((await post(M.contact, { name: 'Valid Name', email, message: '<script>alert(1)</script> hello' })).status, 201);
    const row = await prisma.customInquiry.findFirstOrThrow({ where: { email } });
    assert.ok(!/[<>]/.test(row.notes || ''), row.notes || '');
  });
  await test('contact spam from one address is rate limited', async () => {
    const ip = randomIp();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await post(M.contact, { name: 'Spam Person', email: `s-${rid()}@test.dev`, message: 'hello hello' }, { ip })).status);
    assert.equal(codes[5], 429, JSON.stringify(codes));
  });
  await test('corporate gifting enquiries now alert the owner too', async () => {
    const email = `corp-${rid()}@test.dev`;
    const r = await post(M.corporate, { companyName: 'Acme Ltd', name: 'Priya S', email, phone: '9876543210', quantity: 50, budget: '5 lakh' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(await prisma.user.findUnique({ where: { email } }), null, 'MED-11: corporate enquiry must NOT create an unverified User row');
    await flush();
    assert.ok(mail('owner@hidewood.in').some((m: any) => m.subject.includes('corporate gifting') && m.text.includes('Acme Ltd')), 'owner alert missing');
  });

  section('Admin inbox');
  await test('inbox is admin-only and lists messages and the waitlist', async () => {
    const email = `inbox-${rid()}@test.dev`;
    await post(M.contact, { name: 'Inbox Person', email, message: 'please call me' });
    await post(M.reservation, { email: `inbox-wl-${rid()}@test.dev` });
    assert.equal((await get(M.inbox, { admin: false })).status, 401);
    const r = await get(M.inbox, { admin: true });
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 200));
    assert.ok(r.body.inquiries.some((i: any) => i.email === email), 'new message must be listed');
    assert.ok(r.body.totals.reservations >= 1 && r.body.reservations.length >= 1);
    assert.ok(Object.keys(r.body.reservations[0]).every((k) => ['id', 'patronName', 'email', 'phone', 'passKey', 'silhouette', 'createdAt'].includes(k)));
  });

  section('Public product list never exposes exact stock');
  await test('stockCount is admin-only; availability is capped so competitors cannot read inventory', async () => {
    const p = await mkProduct({ stock: { '32': 25, '34': 3, '36': 0 } });
    const pool = await mkProduct({ pool: 7 });
    const pub = await get(M.products, { admin: false });
    assert.equal(pub.status, 200);
    const mine = pub.body.products.find((x: any) => x.id === p.id);
    assert.ok(mine, 'product missing from list');
    const poolPub = pub.body.products.find((x: any) => x.id === pool.id);
    assert.ok(!('stockCount' in mine) && !('stockCount' in poolPub), 'stockCount must not be public');
    assert.deepEqual(mine.availability.sizes, { '32': 10, '34': 3, '36': 0 }, 'per-size units are capped at 10');
    const adm = await get(M.products, { admin: true });
    const poolAdm = adm.body.products.find((x: any) => x.id === pool.id);
    assert.equal(poolAdm.stockCount, 7, 'the admin panel still needs the real number');
  });

  section('Region info and legacy products');
  await test('region API tells each store its own delivery fee, return window and support contact', async () => {
    const india = await get(M.region, { host: HOST_IN });
    assert.equal(india.body.region, 'IN');
    assert.equal(india.body.shipping.currency, 'INR');
    assert.ok(india.body.shipping.freeAbove > 0 && india.body.shipping.fee >= 0);
    assert.equal(india.body.returnWindowDays, 7);
    assert.equal(india.body.contact.email, 'support@hidewood.in');
    const com = await get(M.region, { host: HOST_COM });
    assert.equal(com.body.region, 'GLOBAL');
    assert.equal(com.body.shipping.currency, 'USD');
    assert.ok(!com.body.countries.includes('IN'), 'India must not be a delivery country on .com');
  });
  await test('an older product without a size list can still be bought as "Free Size" and nothing else', async () => {
    const p = await mkProduct({ sizes: [] });
    assert.deepEqual(p.sizes, []);
    const ok = await post(M.quote, { items: [{ productKey: p.id, size: 'Free Size', quantity: 1 }], paymentMethod: 'ONLINE' }, { host: HOST_IN });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const bad = await post(M.quote, { items: [{ productKey: p.id, size: '34', quantity: 1 }], paymentMethod: 'ONLINE' }, { host: HOST_IN });
    assert.equal(bad.status, 400, 'an invented size must still be refused');
  });
  section('Scheduler never lets stuck orders block newer ones');
  await test('orders the gateway cannot answer for step aside, so a newer expired order still gets cancelled', async () => {
    const { expireStaleOrders } = await import('@/lib/orders');
    const stuck: string[] = [];
    for (let i = 0; i < 3; i++) {
      const o = await placeLegacyStripeComOrder(await mkUser(), await mkProduct({ pool: 5 })); // a legacy Stripe order
      await prisma.order.update({ where: { id: o.id }, data: { expiresAt: new Date(Date.now() - 3 * 86_400_000) } });
      stuck.push(o.id);
    }
    world.stripeSessions = {}; // Stripe no longer answers for these sessions => the lookup fails
    const good = await placeInOrder(await mkUser(), await mkProduct({ pool: 5 }));
    await prisma.order.update({ where: { id: good.id }, data: { expiresAt: new Date(Date.now() - 2 * 86_400_000) } });
    let cancelled = false;
    for (let i = 0; i < 8 && !cancelled; i++) {
      await expireStaleOrders(3); // batch size = number of stuck orders: they used to fill it every single run
      cancelled = (await fresh(good.id)).status === 'CANCELLED';
    }
    assert.ok(cancelled, 'the newer expired order was starved by orders that could not be checked');
    for (const id of stuck) {
      const s = await fresh(id);
      assert.equal(s.status, 'PENDING', 'an order that could not be checked must never be cancelled on a guess');
      assert.ok(s.expiresAt && s.expiresAt.getTime() > Date.now(), 'it must be retried later, not every run');
    }
  });

  section('Combos DB persistence, validation, and admin authorization');
  await test('combos CRUD is admin-only, validates input, persists across reads, and respects active visibility', async () => {
    const combosMod = await H(M.combos);
    const comboIdMod = await H(M.comboId);
    const title = 'Test Executive Combo ' + rid();
    let createdId = '';
    try {
      const unauthPost = await call(combosMod.POST, '/api/combos', { method: 'POST', admin: false, body: { title, originalPrice: 5000, comboPrice: 3999, image: '/belt-macro.png' } });
      assert.equal(unauthPost.status, 401);

      const unauthAll = await call(combosMod.GET, '/api/combos?all=1', { method: 'GET', admin: false });
      assert.equal(unauthAll.status, 401);

      const badImg = await call(combosMod.POST, '/api/combos', { method: 'POST', admin: true, body: { title, originalPrice: 5000, comboPrice: 3999, image: 'http://insecure.example/x.png' } });
      assert.equal(badImg.status, 400);

      const created = await call(combosMod.POST, '/api/combos', {
        method: 'POST',
        admin: true,
        body: {
          title,
          subTitle: 'Belt + Wallet Set',
          originalPrice: 5000,
          comboPrice: 3999,
          priceUsd: 65,
          image: '/belt-macro.png',
          tag: 'QA Bundle',
          includedItems: ['Belt', 'Wallet'],
          active: true,
          sortOrder: 1,
        },
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      createdId = created.body.combo.id;
      assert.equal(created.body.combo.priceUsd, 65);

      const pubList1 = await call(combosMod.GET, '/api/combos', { method: 'GET', admin: false });
      assert.equal(pubList1.status, 200);
      assert.ok(pubList1.body.combos.some((c: any) => c.id === createdId), 'created active combo must appear on public list');

      const unauthPut = await call(comboIdMod.PUT, `/api/combos/${createdId}`, { method: 'PUT', admin: false, body: { comboPrice: 1 } }, { params: Promise.resolve({ id: createdId }) });
      assert.equal(unauthPut.status, 401);

      const updated = await call(
        comboIdMod.PUT,
        `/api/combos/${createdId}`,
        { method: 'PUT', admin: true, body: { active: false, priceUsd: null, comboPrice: 3499 } },
        { params: Promise.resolve({ id: createdId }) }
      );
      assert.equal(updated.status, 200);
      assert.equal(updated.body.combo.active, false);
      assert.equal(updated.body.combo.priceUsd, null);
      assert.equal(updated.body.combo.comboPrice, 3499);

      const pubList2 = await call(combosMod.GET, '/api/combos', { method: 'GET', admin: false });
      assert.ok(!pubList2.body.combos.some((c: any) => c.id === createdId), 'hidden combo must not appear on public list');

      const admList = await call(combosMod.GET, '/api/combos?all=1', { method: 'GET', admin: true });
      assert.ok(admList.body.combos.some((c: any) => c.id === createdId), 'admin ?all=1 must include hidden combos');

      const unauthDel = await call(comboIdMod.DELETE, `/api/combos/${createdId}`, { method: 'DELETE', admin: false }, { params: Promise.resolve({ id: createdId }) });
      assert.equal(unauthDel.status, 401);

      const del = await call(comboIdMod.DELETE, `/api/combos/${createdId}`, { method: 'DELETE', admin: true }, { params: Promise.resolve({ id: createdId }) });
      assert.equal(del.status, 200);
      const deletedId = createdId;
      createdId = '';

      const delAgain = await call(comboIdMod.DELETE, `/api/combos/${deletedId}`, { method: 'DELETE', admin: true }, { params: Promise.resolve({ id: deletedId }) });
      assert.equal(delAgain.status, 404);
    } finally {
      if (createdId) await prisma.combo.delete({ where: { id: createdId } }).catch(() => {});
    }
  });
  await test('GET /api/combos degrades gracefully on missing Combo table (P2021) for public reads while failing closed for admin ?all=1', async () => {
    const combosMod = await H(M.combos);
    const { Prisma } = await import('@prisma/client');
    const origFindMany = prisma.combo.findMany;
    const p2021 = new Prisma.PrismaClientKnownRequestError('Missing table public.Combo', { code: 'P2021', clientVersion: '5.22.0' });
    try {
      (prisma.combo as unknown as { findMany: typeof origFindMany }).findMany = (() => Promise.reject(p2021)) as typeof origFindMany;
      const pubRes = await call(combosMod.GET, '/api/combos', { method: 'GET', admin: false });
      assert.equal(pubRes.status, 200);
      assert.deepEqual(pubRes.body.combos, []);
      const admRes = await call(combosMod.GET, '/api/combos?all=1', { method: 'GET', admin: true });
      assert.equal(admRes.status, 500);
    } finally {
      (prisma.combo as unknown as { findMany: typeof origFindMany }).findMany = origFindMany;
    }
  });

  section('Admin route configuration validation');
  await test('getAdminBasePath fails closed on missing, short, reserved, or admin-prefixed paths', async () => {
    const { getAdminBasePath } = await import('@/lib/adminRoute');
    const prev = process.env.ADMIN_ROUTE_PATH;
    try {
      delete process.env.ADMIN_ROUTE_PATH;
      assert.equal(getAdminBasePath(), null);
      process.env.ADMIN_ROUTE_PATH = 'admin-secret';
      assert.equal(getAdminBasePath(), null);
      process.env.ADMIN_ROUTE_PATH = '/products';
      assert.equal(getAdminBasePath(), null);
      process.env.ADMIN_ROUTE_PATH = 'short';
      assert.equal(getAdminBasePath(), null);
      process.env.ADMIN_ROUTE_PATH = 'Vault-Custom-9x2K';
      assert.equal(getAdminBasePath(), '/vault-custom-9x2k');
    } finally {
      if (prev === undefined) delete process.env.ADMIN_ROUTE_PATH;
      else process.env.ADMIN_ROUTE_PATH = prev;
    }
  });

  section('Phase 2 security & edge-case regressions');
  await test('buildQuote merges id + slug lines before enforcing maxQtyPerLine and stock reserve/release matches size case-insensitively', async () => {
    const prod = await prisma.product.create({
      data: {
        name: `P2 Edge ${rid()}`,
        slug: `p2-edge-${rid()}`,
        category: 'Classic Belts',
        price: 1800,
        mrp: 2000,
        priceUsd: 40,
        sizes: ['M'],
        inStock: true,
        stockCount: null,
        images: ['/belt-macro.png'],
        coverPrimary: '/belt-macro.png',
        description: 'Edge test',
        spec: 'Full grain',
        stock: { create: [{ size: 'm', quantity: 20 }] },
      },
    });
    const rSplit = await post(
      M.quote,
      {
        items: [
          { productKey: prod.id, size: 'M', quantity: 6 },
          { productKey: prod.slug, size: 'M', quantity: 6 },
        ],
      },
      { host: HOST_IN }
    );
    assert.equal(rSplit.status, 400);

    const { reserveStock, releaseStock } = await import('@/lib/stock');
    await prisma.$transaction(async (tx) => {
      const res = await reserveStock(tx, [{ productId: prod.id, size: 'M', quantity: 2 }]);
      assert.equal(res.ok, true);
      const afterHold = await tx.productStock.findUniqueOrThrow({ where: { productId_size: { productId: prod.id, size: 'm' } } });
      assert.equal(afterHold.quantity, 18);
      await releaseStock(tx, [{ productId: prod.id, size: 'M', quantity: 2 }]);
      const afterRel = await tx.productStock.findUniqueOrThrow({ where: { productId_size: { productId: prod.id, size: 'm' } } });
      assert.equal(afterRel.quantity, 20);
    });
  });

  await test('verifyAdminToken returns false on malformed cookie encoding and markManualRefundPaid enforces orderId', async () => {
    const { verifyAdminToken } = await import('@/lib/adminAuth');
    const req = new Request('http://localhost/api/admin/orders', { headers: { cookie: 'hw_admin=%E0%A4%A' } });
    assert.equal(verifyAdminToken(req), false);

    const u = await mkUser();
    const o1 = await prisma.order.create({
      data: {
        userId: u.id, customerEmail: u.email, shippingAddr: {}, region: 'IN', shippingCountry: 'IN',
        subtotal: 1000, totalAmount: 1000, currency: 'INR', paymentMethod: 'COD', paymentGateway: 'COD',
        status: 'DELIVERED', deliveredAt: new Date(), paidAt: new Date(),
      },
    });
    const o2 = await prisma.order.create({
      data: {
        userId: u.id, customerEmail: u.email, shippingAddr: {}, region: 'IN', shippingCountry: 'IN',
        subtotal: 1000, totalAmount: 1000, currency: 'INR', paymentMethod: 'COD', paymentGateway: 'COD',
        status: 'DELIVERED', deliveredAt: new Date(), paidAt: new Date(),
      },
    });
    const { createRefund } = await import('@/lib/refunds');
    const { markManualRefundPaid } = await import('@/lib/adminOps');
    const rf = await createRefund({ orderId: o2.id, amountMinor: 50000, reason: 'Manual', initiatedBy: 'ADMIN' });
    assert.equal(rf.ok, true);
    if (rf.ok) {
      const wrongOrder = await markManualRefundPaid(rf.refund.id, 'UTR1', o1.id);
      assert.equal(wrongOrder.ok, false);
      const rightOrder = await markManualRefundPaid(rf.refund.id, 'UTR1', o2.id);
      assert.equal(rightOrder.ok, true);
    }
  });

  await test('COD OTP is scoped per userId and failed return refund actually retries gateway', async () => {
    const uA = await mkUser();
    const uB = await mkUser();
    const phone = '+9198' + String(Math.floor(10000000 + Math.random() * 89999999));
    const { issueOtp, verifyOtp } = await import('@/lib/auth/otp');
    const issued = await issueOtp({ purpose: 'COD_PHONE', channel: 'SMS', target: phone, userId: uA.id });
    assert.equal(issued.ok, true);
    const badB = await verifyOtp({ purpose: 'COD_PHONE', target: phone, code: '000000', userId: uB.id });
    assert.deepEqual(badB, { ok: false, reason: 'NONE' });
    if (issued.ok) {
      const goodA = await verifyOtp({ purpose: 'COD_PHONE', target: phone, code: issued.code, userId: uA.id });
      assert.equal(goodA.ok, true);
    }

    const p = await mkProduct({ price: 2000, pool: 5 });
    const placed = await placeInOrder(uA, p);
    const payHook = await rzpWebhook('payment.captured', { payment: { entity: rzpPayment(placed) } });
    assert.equal(payHook.status, 200);
    const oId = placed.id;
    await prisma.order.update({ where: { id: oId }, data: { status: 'DELIVERED', deliveredAt: new Date() } });
    const ord = await fresh(oId);
    const { requestReturn, decideReturn, receiveReturn, refundReturn } = await import('@/lib/returns');
    const ret = await requestReturn({
      userId: uA.id,
      orderId: oId,
      items: [{ orderItemId: ord.items[0].id, quantity: 1 }],
      reason: 'Size / fit is not right',
    });
    await decideReturn(ret.id, 'APPROVE');
    await receiveReturn(ret.id, true);

    world.rzpRefundFail = true;
    await assert.rejects(() => refundReturn(ret.id, { by: 'ADMIN' }));
    const { buildReturnRefundIdempotencyKey } = await import('@/lib/refundKey');
    const failedRow = await prisma.refund.findUniqueOrThrow({ where: { idempotencyKey: buildReturnRefundIdempotencyKey(ret.id) } });
    assert.equal(failedRow.status, 'FAILED');
    assert.match(failedRow.idempotencyKey, /^[A-Za-z0-9_-]{10,64}$/);

    world.rzpRefundFail = false;
    const retried = await refundReturn(ret.id, { by: 'ADMIN' });
    const afterRow = await prisma.refund.findUniqueOrThrow({ where: { id: retried.id } });
    assert.equal(afterRow.status, 'PROCESSED');
    assert.equal((await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } })).status, 'REFUNDED');
  });
}

main()
  .then(() => process.exit(summary() ? 1 : 0))
  .catch((e) => {
    console.error(e);
    process.exit(2);
  });
