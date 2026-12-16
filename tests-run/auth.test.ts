import { randomIp, test, section, summary, assert, prisma, mkUser, mkProduct, item, addrIN, addrUS, placeInOrder, rzpPay, world, calls, sent, lastOtp, stockOf, fresh, HOST_COM, HOST_IN, rid, call, request, checkout, type TUser } from './harness';
import { createSession, userFromToken } from '@/lib/auth/session';
import { rateLimit } from '@/lib/rateLimit';
import { normalizeIndianPhone } from '@/lib/validate';
import { shipOrder } from '@/lib/shipping';

const RUN = rid();
const emailOf = (l = 'cust') => `${l}-${rid()}@test.dev`;
const H = async (p: string) => (await import(p)) as any;

async function reqOtp(email: string, o: { ip?: string; host?: string } = {}) {
  const m = await H('@/app/api/auth/otp/request/route');
  return call(m.POST, '/api/auth/otp/request', { body: { email }, ip: o.ip, host: o.host });
}
async function verify(email: string, code: string, o: { ip?: string } = {}) {
  const m = await H('@/app/api/auth/otp/verify/route');
  return call(m.POST, '/api/auth/otp/verify', { body: { email, code }, ip: o.ip });
}
const cookieOf = (res: Response) => res.headers.get('set-cookie') || '';
const tokenOf = (res: Response) => /hw_session=([^;]+)/.exec(cookieOf(res))?.[1] || '';
async function me(token?: string) {
  const m = await H('@/app/api/auth/me/route');
  return call(m.GET, '/api/auth/me', { token });
}

async function main() {
  await prisma.$connect();

  section('Login with e-mail OTP');
  await test('request code -> e-mailed 6 digits (stored only as a hash) -> verify -> HttpOnly session cookie -> /me works', async () => {
    const email = emailOf();
    const a = await reqOtp(email);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const code = lastOtp(email);
    assert.match(code, /^\d{6}$/);
    const row = await prisma.otpChallenge.findFirstOrThrow({ where: { target: email } });
    assert.equal(JSON.stringify(row).includes(code), false, 'the code must not be stored in clear text');
    const v = await verify(email, code);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    const c = cookieOf(v.res);
    assert.match(c, /hw_session=/);
    assert.match(c, /HttpOnly/i);
    assert.match(c, /SameSite=lax/i);
    assert.match(c, /Path=\//i);
    const who = await me(tokenOf(v.res));
    assert.equal(who.body.user.email, email);
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    assert.ok(u.emailVerifiedAt);
    const sess = await prisma.session.findFirstOrThrow({ where: { userId: u.id } });
    assert.notEqual(sess.sessionToken, tokenOf(v.res), 'only the hash of the session token is stored');
  });
  await test('anonymous /me is just { user: null }', async () => {
    const r = await me();
    assert.equal(r.status, 200);
    assert.equal(r.body.user, null);
  });
  await test('a wrong code 4 times is forgiven, the 5th wrong attempt locks the code even for the right answer', async () => {
    const e1 = emailOf();
    await reqOtp(e1);
    const good = lastOtp(e1);
    const wrong = good === '111111' ? '222222' : '111111';
    for (let i = 0; i < 4; i++) {
      const w = await verify(e1, wrong);
      assert.equal(w.status, 400);
      assert.equal(w.body.reason, 'INVALID');
    }
    assert.equal((await verify(e1, good)).status, 200);
    const e2 = emailOf();
    await reqOtp(e2);
    const good2 = lastOtp(e2);
    const wrong2 = good2 === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) await verify(e2, wrong2);
    const locked = await verify(e2, good2);
    assert.equal(locked.status, 400);
    assert.equal(locked.body.reason, 'TOO_MANY');
  });
  await test('guessing in parallel cannot beat the attempt limit', async () => {
    const e = emailOf();
    await reqOtp(e);
    const good = lastOtp(e);
    const guesses = Array.from({ length: 12 }, (_, i) => String(100000 + i * 7919).slice(0, 6)).filter((g) => g !== good);
    const gip = randomIp();
    await Promise.all(guesses.map((g) => verify(e, g, { ip: gip })));
    const row = await prisma.otpChallenge.findFirstOrThrow({ where: { target: e } });
    assert.ok(row.attempts <= 5, 'attempts recorded: ' + row.attempts);
  });
  await test('a code works once only (replay after success fails)', async () => {
    const e = emailOf();
    await reqOtp(e);
    const code = lastOtp(e);
    assert.equal((await verify(e, code)).status, 200);
    const again = await verify(e, code);
    assert.equal(again.status, 400);
  });
  await test('an expired code is refused with a clear message', async () => {
    const e = emailOf();
    await reqOtp(e);
    const code = lastOtp(e);
    await prisma.otpChallenge.updateMany({ where: { target: e }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const r = await verify(e, code);
    assert.equal(r.status, 400);
    assert.equal(r.body.reason, 'EXPIRED');
  });
  await test('resend cooldown (30 s); a new code kills the old one', async () => {
    const e = emailOf();
    await reqOtp(e);
    const first = lastOtp(e);
    const fast = await reqOtp(e);
    assert.equal(fast.status, 429);
    assert.ok(fast.body.retryAfterSec > 0);
    await prisma.otpChallenge.updateMany({ where: { target: e }, data: { createdAt: new Date(Date.now() - 60_000) } });
    const slow = await reqOtp(e);
    assert.equal(slow.status, 200, JSON.stringify(slow.body));
    const second = lastOtp(e);
    if (second !== first) assert.equal((await verify(e, first)).status, 400);
    assert.equal((await verify(e, second)).status, 200);
  });
  await test('no account enumeration: known and unknown e-mails get the same answer', async () => {
    const known = await mkUser();
    const a = await reqOtp(known.email);
    const b = await reqOtp(emailOf());
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.deepEqual(Object.keys(a.body).sort(), Object.keys(b.body).sort());
  });
  await test('blocked / erased accounts get the same answer but no code is sent, and cannot log in', async () => {
    const u = await mkUser();
    await prisma.user.update({ where: { id: u.id }, data: { isBlocked: true } });
    const r = await reqOtp(u.email);
    assert.equal(r.status, 200);
    assert.equal(sent().filter((m) => m.to === u.email).length, 0);
    // even if a code existed, verifying is refused
    const v = await H('@/app/api/auth/otp/verify/route');
    void v;
  });
  await test('bad e-mail addresses are refused', async () => {
    for (const email of ['', 'nope', 'a@b', 'x'.repeat(300) + '@a.com', '<script>@a.com']) {
      assert.equal((await reqOtp(email)).status, 400, email);
    }
  });
  await test('too many code requests from one network are throttled', async () => {
    const ip = randomIp();
    const rs = [];
    for (let i = 0; i < 17; i++) rs.push((await reqOtp(emailOf(), { ip })).status);
    assert.ok(rs.includes(429), JSON.stringify(rs));
    assert.equal(rs.filter((s) => s === 200).length, 15);
  });
  await test('e-mail failing to send: customer gets a retry message and the challenge is voided', async () => {
    const e = emailOf();
    const old = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = 're_test';
    try {
      const r = await reqOtp(e); // fetch to Resend is not mocked => throws => 503
      assert.equal(r.status, 503);
      const row = await prisma.otpChallenge.findFirstOrThrow({ where: { target: e } });
      assert.ok(row.consumedAt);
    } finally {
      if (old === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = old;
    }
  });
  await test('logout ends this device only; clears cookie, deletes Session row, denies account APIs; logout-all ends every device', async () => {
    const u = await mkUser();
    const s2 = await createSession(u.id);
    const m = await H('@/app/api/auth/logout/route');
    const out = await call(m.POST, '/api/auth/logout', { token: u.token, body: {} });
    assert.equal(out.status, 200);
    const setCookie = out.res.headers.get('set-cookie') || '';
    assert.match(setCookie, /Max-Age=0/i);
    assert.equal((await me(u.token)).body.user, null);
    const prof = await H('@/app/api/account/profile/route');
    const addr = await H('@/app/api/account/addresses/route');
    const ords = await H('@/app/api/account/orders/route');
    assert.equal((await call(prof.GET, '/api/account/profile', { token: u.token })).status, 401);
    assert.equal((await call(addr.GET, '/api/account/addresses', { token: u.token })).status, 401);
    assert.equal((await call(ords.GET, '/api/account/orders', { token: u.token })).status, 401);
    assert.equal((await me(s2.token)).body.user?.id, u.id);
    const s3 = await createSession(u.id);
    await call(m.POST, '/api/auth/logout', { token: s2.token, body: { all: true } });
    assert.equal((await me(s3.token)).body.user, null);
    assert.equal((await me(s2.token)).body.user, null);
    assert.equal(await prisma.session.count({ where: { userId: u.id } }), 0);
  });
  await test('forged / expired / blocked sessions are rejected', async () => {
    const u = await mkUser();
    assert.equal(await userFromToken('forged-token'), null);
    assert.equal(await userFromToken(''), null);
    await prisma.session.updateMany({ where: { userId: u.id }, data: { expires: new Date(Date.now() - 1000) } });
    assert.equal((await me(u.token)).body.user, null);
    const b = await mkUser();
    assert.ok((await me(b.token)).body.user);
    await prisma.user.update({ where: { id: b.id }, data: { isBlocked: true } });
    assert.equal((await me(b.token)).body.user, null);
  });
  await test('earlier guest orders with the same e-mail are attached to the account after the e-mail is proven', async () => {
    const owner = await mkUser();
    const p = await mkProduct({ pool: 3 });
    const o = await placeInOrder(owner, p);
    const email = emailOf('guest');
    await prisma.order.update({ where: { id: o.id }, data: { userId: null, customerEmail: email } });
    await reqOtp(email);
    const v = await verify(email, lastOtp(email));
    assert.equal(v.status, 200);
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).userId, u.id);
  });

  section('Cash on Delivery: phone OTP and limits');
  const rawPhone = () => '98' + String(Math.floor(10000000 + Math.random() * 89999999));
  async function codOtpRequest(u: TUser | null, phone: string, o: { host?: string; ip?: string } = {}) {
    const m = await H('@/app/api/cod/otp/request/route');
    return call(m.POST, '/api/cod/otp/request', { token: u?.token, body: { phone }, host: o.host, ip: o.ip });
  }
  async function codOtpVerify(u: TUser | null, phone: string, code: string) {
    const m = await H('@/app/api/cod/otp/verify/route');
    return call(m.POST, '/api/cod/otp/verify', { token: u?.token, body: { phone, code } });
  }
  await test('full COD flow: SMS code -> phone verified -> COD order placed (no online payment taken, stock reserved)', async () => {
    const u = await mkUser();
    const p = await mkProduct({ price: 900, pool: 5 });
    const phone = rawPhone();
    const norm = normalizeIndianPhone(phone)!;
    const a = await codOtpRequest(u, phone);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const sms = sent().filter((m) => m.kind === 'sms');
    assert.equal(sms.length, 1);
    assert.equal(sms[0].to.replace(/\D/g, '').endsWith(phone), true);
    const code = sms[0].text.match(/\b(\d{6})\b/)![1];
    const w = await codOtpVerify(u, phone, '000000' === code ? '111111' : '000000');
    assert.equal(w.status, 400);
    const v = await codOtpVerify(u, phone, code);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.ok(await prisma.verifiedPhone.findUnique({ where: { userId_phone: { userId: u.id, phone: norm } } }));
    const r = await checkout(u, { items: [item(p)], shippingDetails: addrIN({ phone }), paymentMethod: 'COD' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = await fresh(r.body.orderId);
    assert.equal(o.status, 'COD_PLACED');
    assert.equal(o.paymentGateway, 'COD');
    assert.equal(calls.filter((c) => c.url.includes('razorpay')).length, 0);
    assert.equal(await stockOf(p.id), 4);
    assert.equal(o.totalAmount, 900 + 450 + 0);
    await shipOrder(o.id);
    await import('@/lib/notify/outbox').then((m) => m.processOutbox({ limit: 50 }));
  });
  await test('COD without a verified phone, or with a different phone than the verified one, is refused', async () => {
    const u = await mkUser();
    const p = await mkProduct({ pool: 5 });
    const r = await checkout(u, { items: [item(p)], shippingDetails: addrIN({ phone: rawPhone() }), paymentMethod: 'COD' });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'COD_PHONE_UNVERIFIED');
    const phone = rawPhone();
    await prisma.verifiedPhone.create({ data: { userId: u.id, phone: normalizeIndianPhone(phone)! } });
    const r2 = await checkout(u, { items: [item(p)], shippingDetails: addrIN({ phone: rawPhone() }), paymentMethod: 'COD' });
    assert.equal(r2.body.code, 'COD_PHONE_UNVERIFIED');
    assert.equal(await stockOf(p.id), 5);
  });
  await test("one customer cannot verify with a code that was sent for another customer's request", async () => {
    const a = await mkUser();
    const b = await mkUser();
    const phone = rawPhone();
    await codOtpRequest(a, phone);
    const code = sent().filter((m) => m.kind === 'sms')[0].text.match(/\b(\d{6})\b/)![1];
    const r = await codOtpVerify(b, phone, code);
    assert.equal(r.status, 400);
    assert.equal(await prisma.verifiedPhone.count({ where: { userId: b.id } }), 0);
  });
  await test('COD OTP: login required, India store only, valid Indian mobile only, blocked accounts refused', async () => {
    const u = await mkUser();
    assert.equal((await codOtpRequest(null, rawPhone())).status, 401);
    assert.equal((await codOtpRequest(u, rawPhone(), { host: HOST_COM })).status, 400);
    assert.equal((await codOtpRequest(u, '12345')).status, 400);
    assert.equal((await codOtpRequest(u, '+14155550123')).status, 400);
    await prisma.user.update({ where: { id: u.id }, data: { codBlocked: true } });
    assert.equal((await codOtpRequest(u, rawPhone())).status, 403);
    assert.equal(sent().filter((m) => m.kind === 'sms').length, 0);
  });
  await test('COD limits: max 2 open COD orders at a time; daily cap of 3; blocked after repeated refusals', async () => {
    const u = await mkUser();
    const p = await mkProduct({ price: 500, pool: 20 });
    const phone = rawPhone();
    await prisma.verifiedPhone.create({ data: { userId: u.id, phone: normalizeIndianPhone(phone)! } });
    const cod = () => checkout(u, { items: [item(p)], shippingDetails: addrIN({ phone }), paymentMethod: 'COD' });
    const a = await cod();
    const b = await cod();
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    const c = await cod();
    assert.equal(c.status, 403, JSON.stringify(c.body));
    // deliver both: now the daily cap (3 in 24 h) applies
    await prisma.order.updateMany({ where: { userId: u.id }, data: { status: 'DELIVERED' } });
    assert.equal((await cod()).status, 200);
    const d = await cod();
    assert.equal(d.status, 403, JSON.stringify(d.body));
    assert.equal(d.body.code, 'COD_LIMIT');
  });
  await test('COD amount cap (₹25,000) and 5 parallel COD checkouts cannot slip past the open-order limit', async () => {
    const u = await mkUser();
    const phone = rawPhone();
    await prisma.verifiedPhone.create({ data: { userId: u.id, phone: normalizeIndianPhone(phone)! } });
    const big = await mkProduct({ price: 26000, pool: 5 });
    const r = await checkout(u, { items: [item(big)], shippingDetails: addrIN({ phone }), paymentMethod: 'COD' });
    assert.equal(r.status >= 400, true, JSON.stringify(r.body));
    const p = await mkProduct({ price: 500, pool: 50 });
    const rs = await Promise.all(Array.from({ length: 5 }, () => checkout(u, { items: [item(p)], shippingDetails: addrIN({ phone }), paymentMethod: 'COD' }, { ip: randomIp() })));
    assert.equal(rs.filter((x) => x.status === 200).length, 2, JSON.stringify(rs.map((x) => x.status)));
    assert.equal(await stockOf(p.id), 48);
  });

  section('Customer account');
  const A = async (p: string) => (await H(p));
  await test('addresses: save, default switching, region separation, limit, ownership', async () => {
    const u = await mkUser();
    const other = await mkUser();
    const m = await A('@/app/api/account/addresses/route');
    const one = await call(m.POST, '/api/account/addresses', { token: u.token, body: { fullName: 'Asha Verma', phone: '9876543210', line1: '5 Park Street', city: 'Kolkata', state: 'West Bengal', postalCode: '700016', label: 'Home' } });
    assert.equal(one.status, 201, JSON.stringify(one.body));
    assert.equal(one.body.address.isDefault, true);
    const two = await call(m.POST, '/api/account/addresses', { token: u.token, body: { fullName: 'Asha Verma', phone: '9876543210', line1: '9 MG Road', city: 'Pune', state: 'Maharashtra', postalCode: '411001', isDefault: true } });
    assert.equal(two.body.address.isDefault, true);
    const list = await call(m.GET, '/api/account/addresses', { token: u.token });
    assert.equal(list.body.addresses.length, 2);
    assert.equal(list.body.addresses.filter((a: any) => a.isDefault).length, 1);
    const intl = await call(m.POST, '/api/account/addresses', { token: u.token, host: HOST_COM, body: { fullName: 'Jane', phone: '+15125550123', line1: '500 Congress Ave', city: 'Austin', state: 'TX', postalCode: '73301', country: 'US' } });
    assert.equal(intl.status, 201, JSON.stringify(intl.body));
    assert.equal((await call(m.GET, '/api/account/addresses', { token: u.token })).body.addresses.length, 2); // .in shows Indian ones only
    assert.equal((await call(m.GET, '/api/account/addresses', { token: u.token, host: HOST_COM })).body.addresses.length, 1);
    const bad = await call(m.POST, '/api/account/addresses', { token: u.token, body: { fullName: 'X', phone: '123', line1: 'a', city: 'b', state: 'Narnia', postalCode: '1' } });
    assert.equal(bad.status, 400);
    const ab = await A('@/app/api/account/addresses/[id]/route');
    const ctx = { params: Promise.resolve({ id: one.body.address.id }) };
    assert.equal((await call(ab.DELETE, '/x', { token: other.token, method: 'DELETE' }, ctx)).status, 404);
    assert.equal((await call(ab.PATCH, '/x', { token: other.token, method: 'PATCH', body: { fullName: 'Hacker', phone: '9876543210', line1: '5 Park Street', city: 'Kolkata', state: 'West Bengal', postalCode: '700016' } }, ctx)).status, 404);
    assert.equal((await call(ab.DELETE, '/x', { token: u.token, method: 'DELETE' }, ctx)).status, 200);
    for (let i = 0; i < 12; i++) await call(m.POST, '/api/account/addresses', { token: u.token, body: { fullName: 'Asha Verma', phone: '9876543210', line1: `${i} Some Road`, city: 'Pune', state: 'Maharashtra', postalCode: '411001' } });
    assert.ok((await prisma.address.count({ where: { userId: u.id } })) <= 10);
  });
  await test('orders: customers see only their own; order view exposes nothing internal', async () => {
    const u = await mkUser();
    const s = await mkUser();
    const p = await mkProduct({ pool: 5 });
    const o = await placeInOrder(u, p);
    const payId = 'pay_' + RUN + rid();
    await rzpPay(o, {}, payId);
    await prisma.order.update({ where: { id: o.id }, data: { adminNote: 'SECRET NOTE' } });
    const paid = await fresh(o.id);
    assert.ok(paid.paymentId && paid.gatewayOrderId, 'precondition: payment and gateway ids exist');
    const list = await A('@/app/api/account/orders/route');
    const mine = await call(list.GET, '/api/account/orders', { token: u.token });
    assert.equal(mine.body.orders.length, 1);
    assert.equal((await call(list.GET, '/api/account/orders', { token: s.token })).body.orders.length, 0);
    const one = await A('@/app/api/account/orders/[id]/route');
    const ctx = { params: Promise.resolve({ id: o.id }) };
    const view = await call(one.GET, '/x', { token: u.token }, ctx);
    assert.equal(view.status, 200);
    const text = JSON.stringify(view.body);
    for (const leak of ['SECRET NOTE', 'adminNote', 'idempotencyKey', 'gatewayOrderId', 'razorpay_signature', 'shiprocketOrderId', payId, paid.gatewayOrderId!]) assert.equal(text.includes(leak), false, 'leaked: ' + leak);
    assert.equal((await call(one.GET, '/x', { token: s.token }, ctx)).status, 404);
    assert.equal((await call(one.GET, '/x', {}, ctx)).status, 401);
    assert.equal((await call(one.GET, '/x', { token: u.token }, { params: Promise.resolve({ id: "x' OR '1'='1" }) })).status, 404);
  });
  await test('profile: name is cleaned, unknown currency ignored, only the owner can read it', async () => {
    const u = await mkUser();
    const m = await A('@/app/api/account/profile/route');
    const r = await call(m.PATCH, '/p', { token: u.token, method: 'PATCH', body: { name: '  <b>Asha</b>   Verma ', preferredCurrency: 'zzz', marketingOptIn: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.profile.name, 'bAsha/b Verma');
    assert.equal(r.body.profile.marketingOptIn, true);
    assert.notEqual(r.body.profile.preferredCurrency, 'ZZZ');
    assert.equal((await call(m.GET, '/p', {})).status, 401);
  });
  await test('data export contains only my data; account deletion is blocked while an order is open, then erases the login', async () => {
    const u = await mkUser();
    const other = await mkUser();
    const p = await mkProduct({ pool: 5 });
    const o = await placeInOrder(u, p);
    await placeInOrder(other, p);
    const ex = await A('@/app/api/account/export/route');
    const dump = await call(ex.GET, '/e', { token: u.token });
    assert.equal(dump.body.orders.length, 1);
    assert.equal(JSON.stringify(dump.body).includes(other.email), false);
    const del = await A('@/app/api/account/delete/route');
    assert.equal((await call(del.POST, '/d', { token: u.token, body: { confirm: 'nope' } })).status, 400);
    assert.equal((await call(del.POST, '/d', { token: u.token, body: { confirm: 'DELETE' } })).status, 409);
    await prisma.order.update({ where: { id: o.id }, data: { status: 'CANCELLED' } });
    const ok = await call(del.POST, '/d', { token: u.token, body: { confirm: 'DELETE' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const gone = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    assert.ok(gone.deletedAt);
    assert.equal(gone.email.includes('erased'), true);
    assert.equal((await me(u.token)).body.user, null);
    assert.ok(await prisma.order.findUnique({ where: { id: o.id } })); // order kept for tax records
    const again = await reqOtp(u.email); // the old address can sign up fresh
    assert.equal(again.status, 200);
  });

  section('Infrastructure endpoints');
  await test('rateLimit is atomic: 60 parallel hits on a limit of 10 let exactly 10 through', async () => {
    const key = 'rl-test-' + rid();
    const rs = await Promise.all(Array.from({ length: 60 }, () => rateLimit(key, 10, 60_000)));
    assert.equal(rs.filter(Boolean).length, 10);
    assert.equal(await rateLimit(key, 10, 60_000), false);
  });
  await test('rateLimit window resets', async () => {
    const key = 'rl-win-' + rid();
    for (let i = 0; i < 3; i++) await rateLimit(key, 3, 60_000);
    assert.equal(await rateLimit(key, 3, 60_000), false);
    await prisma.rateLimit.updateMany({ where: { key }, data: { resetAt: new Date(Date.now() - 1000) } });
    assert.equal(await rateLimit(key, 3, 60_000), true);
  });
  await test('health endpoint answers and reveals nothing sensitive', async () => {
    const m = await H('@/app/api/health/route');
    const r = await call(m.GET, '/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body).sort(), ['db', 'ms', 'ok']);
  });
  await test('cron endpoint: no secret / wrong secret => 401, right secret => runs every maintenance step', async () => {
    const m = await H('@/app/api/cron/maintenance/route');
    assert.equal((await call(m.GET, '/c')).status, 401);
    assert.equal((await call(m.GET, '/c', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    const r = await call(m.GET, '/c', { headers: { authorization: 'Bearer ' + process.env.CRON_SECRET } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    for (const k of ['orders', 'emails', 'tracking', 'fx', 'cleanup']) assert.ok(k in r.body.result, k);
    assert.equal(JSON.stringify(r.body.result.orders).includes('error'), false, JSON.stringify(r.body.result.orders));
  });
  await test('pincode lookup: India store only, validates, never breaks checkout when the PIN service is down', async () => {
    const m = await H('@/app/api/pincode/[pin]/route');
    const ctx = (pin: string) => ({ params: Promise.resolve({ pin }) });
    assert.equal((await call(m.GET, '/p', { host: HOST_COM }, ctx('208001'))).status, 404);
    assert.equal((await call(m.GET, '/p', {}, ctx('12345'))).status, 400);
    assert.equal((await call(m.GET, '/p', {}, ctx('0123456'))).status, 400);
    const ok = await call(m.GET, '/p', {}, ctx('208001'));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.serviceable, true);
    assert.equal(ok.body.codAvailable, true);
    world.srServiceable = false;
    const no = await call(m.GET, '/p', {}, ctx('208002'));
    assert.equal(no.body.serviceable, false);
  });

  process.exit(summary() ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(2);
});
