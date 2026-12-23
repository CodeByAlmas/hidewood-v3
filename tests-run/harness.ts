// Integration-test harness: real PostgreSQL, real route handlers, fake outside world (Razorpay / Stripe / Shiprocket / e-mail / SMS).
import './bootstrapTestEnv';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { createSession } from '@/lib/auth/session';
import { getStripe } from '@/lib/gateways/stripe';
import { adminCookieName, createAdminSession } from '@/lib/adminAuth';

export { assert, prisma };
export const HOST_IN = 'hidewood.in';
export const HOST_COM = 'hidewood.com';
export const rid = () => crypto.randomBytes(6).toString('hex');
export const randomIp = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

// ───────────── tiny test runner ─────────────
export const results: { name: string; ok: boolean; err?: string }[] = [];
const only = process.env.ONLY?.toLowerCase() || null;
export async function test(name: string, fn: () => Promise<void>) {
  if (only && !name.toLowerCase().includes(only)) return;
  resetWorld();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('  ✓ ' + name);
  } catch (e: any) {
    results.push({ name, ok: false, err: String(e?.stack || e) });
    console.log('  ✗ ' + name + '\n' + String(e?.stack || e).split('\n').slice(0, 9).map((l) => '      ' + l).join('\n'));
  }
}
export function section(t: string) {
  console.log('\n' + t);
}
export function summary() {
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed${bad.length ? `, ${bad.length} FAILED` : ''}`);
  return bad.length;
}

// ───────────── the fake outside world ─────────────
export type Call = { url: string; method: string; body: any; headers: Record<string, string> };
export const calls: Call[] = [];
export const world = {
  rzpOrders: {} as Record<string, any>,
  rzpPayments: {} as Record<string, any[]>, // razorpay order id -> payments the gateway "has"
  rzpPaymentById: {} as Record<string, any>, // razorpay payment id -> payment (GET /v1/payments/:id)
  rzpRefunds: [] as { id: string; payment_id: string; amount: number; status?: string; key?: string; notes?: Record<string, string>; created_at?: number }[],
  rzpDown: false,
  rzpRefundFail: false,
  rzpRefundTimeout: false,
  rzpRefundListFail: false,
  rzpRefundStatus: 'processed' as 'processed' | 'pending',
  srFail: null as string | null, // 'awb' | 'create' | 'pickup' ...
  srOrders: 0,
  srCancels: [] as number[],
  srServiceable: true,
  srCod: true,
  stripeSessions: {} as Record<string, any>,
  stripePaymentIntents: {} as Record<string, any>,
  stripeRefunds: [] as any[],
  stripeCreateFail: false,
  lastStripeDiscount: 0,
};
export function resetWorld() {
  calls.length = 0;
  world.rzpOrders = {};
  world.rzpPayments = {};
  world.rzpPaymentById = {};
  world.rzpRefunds = [];
  world.rzpDown = false;
  world.rzpRefundFail = false;
  world.rzpRefundTimeout = false;
  world.rzpRefundListFail = false;
  world.rzpRefundStatus = 'processed';
  world.srFail = null;
  world.srOrders = 0;
  world.srCancels = [];
  world.srServiceable = true;
  world.srCod = true;
  world.stripeSessions = {};
  world.stripePaymentIntents = {};
  world.stripeRefunds = [];
  world.stripeCreateFail = false;
  world.lastStripeDiscount = 0;
  globalThis.__hwSent = [];
}
export const sent = () => globalThis.__hwSent || [];
export const lastOtp = (to: string) => {
  const m = [...sent()].reverse().find((s) => s.to === to);
  const code = m?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error('no OTP was sent to ' + to);
  return code;
};

const jres = (data: any, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
let srAwbCounter = 1000;
const RUN_ID = rid();
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = String(typeof input === 'string' ? input : input.url);
  const method = String(init.method || 'GET').toUpperCase();
  let body: any = init.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {}
  }
  const headers: Record<string, string> = {};
  new Headers(init.headers || {}).forEach((v, k) => (headers[k] = v));
  calls.push({ url, method, body, headers });
  const u = new URL(url);

  if (u.host === 'api.razorpay.com') {
    if (world.rzpDown) return jres({ error: { description: 'gateway down' } }, 503);
    if (method === 'POST' && u.pathname === '/v1/orders') {
      const id = 'order_' + rid();
      world.rzpOrders[id] = body;
      return jres({ id, amount: body.amount, currency: body.currency, status: 'created' });
    }
    const rf = u.pathname.match(/^\/v1\/payments\/([^/]+)\/refund$/);
    if (rf && method === 'POST') {
      if (world.rzpRefundFail) return jres({ error: { description: 'refund rejected' } }, 400);
      const pid = decodeURIComponent(rf[1]);
      const key = headers['x-refund-idempotency'];
      if (key && !/^[A-Za-z0-9_-]{10,64}$/.test(key)) {
        return jres({ error: { description: 'The idempotency key must only contain alphanumeric characters, underscores, and hyphens.' } }, 400);
      }
      const dup = key ? world.rzpRefunds.find((r) => r.key === key) : undefined;
      if (dup) {
        if (world.rzpRefundTimeout) return jres({ error: { description: 'gateway response timed out' } }, 504);
        return jres({ id: dup.id, payment_id: dup.payment_id, amount: dup.amount, status: dup.status || 'processed', notes: dup.notes });
      }
      const r = {
        id: 'rfnd_' + rid(),
        payment_id: pid,
        amount: body.amount,
        status: world.rzpRefundStatus || 'processed',
        key,
        notes: body.notes,
        created_at: Math.floor(Date.now() / 1000),
      };
      world.rzpRefunds.push(r);
      if (world.rzpRefundTimeout) return jres({ error: { description: 'gateway response timed out' } }, 504);
      return jres({ id: r.id, payment_id: r.payment_id, amount: r.amount, status: r.status, notes: r.notes });
    }
    const rfl = u.pathname.match(/^\/v1\/payments\/([^/]+)\/refunds$/);
    if (rfl && method === 'GET') {
      if (world.rzpRefundListFail) return jres({ error: { description: 'gateway unavailable' } }, 503);
      const pid = decodeURIComponent(rfl[1]);
      return jres({
        items: world.rzpRefunds
          .filter((r) => r.payment_id === pid)
          .map((r) => ({ id: r.id, payment_id: r.payment_id, amount: r.amount, status: r.status || 'processed', notes: r.notes, created_at: r.created_at })),
      });
    }
    const pm = u.pathname.match(/^\/v1\/payments\/([^/]+)$/);
    if (pm && method === 'GET') {
      const pay = world.rzpPaymentById[decodeURIComponent(pm[1])];
      return pay ? jres(pay) : jres({ error: { description: 'The id provided does not exist' } }, 400);
    }
    const op = u.pathname.match(/^\/v1\/orders\/([^/]+)\/payments$/);
    if (op && method === 'GET') return jres({ items: world.rzpPayments[decodeURIComponent(op[1])] || [] });
  }

  if (u.host === 'apiv2.shiprocket.in') {
    const p = u.pathname.replace('/v1/external', '');
    if (p === '/auth/login') return jres({ token: 'sr_token' });
    if (p.startsWith('/courier/serviceability')) {
      if (!world.srServiceable) return jres({ data: { available_courier_companies: [] } });
      return jres({ data: { available_courier_companies: [{ cod: world.srCod ? 1 : 0, etd: 'Nov 28, 2026' }] } });
    }
    if (p === '/orders/create/adhoc') {
      if (world.srFail === 'create') return jres({ message: 'Wrong pickup location' }, 422);
      world.srOrders++;
      return jres({ order_id: 9000 + world.srOrders, shipment_id: 7000 + world.srOrders, status: 'NEW' });
    }
    if (p === '/courier/assign/awb') {
      if (world.srFail === 'awb') return jres({ awb_assign_status: 0, message: 'No courier available' });
      return jres({ awb_assign_status: 1, response: { data: { awb_code: 'AWB' + RUN_ID + ++srAwbCounter, courier_name: 'Delhivery Surface', courier_company_id: 10 } } });
    }
    if (p === '/courier/generate/pickup') return jres({ pickup_status: 1 });
    if (p === '/courier/generate/label') return jres({ label_created: 1, label_url: 'https://label.example/x.pdf' });
    if (p === '/orders/cancel') {
      for (const id of body.ids || []) world.srCancels.push(id);
      return jres({ message: 'ok' });
    }
    if (p.startsWith('/courier/track/awb/')) return jres({ tracking_data: { shipment_track: [{ current_status: 'IN TRANSIT' }] } });
  }
  throw new Error(`Unmocked fetch: ${method} ${url}`);
}) as typeof fetch;

// Stripe: patch the singleton client so nothing leaves the machine
const stripe = getStripe() as any;
stripe.checkout.sessions.create = async (params: any, opts: any) => {
  if (world.stripeCreateFail) throw new Error('stripe is down');
  const id = 'cs_test_' + rid();
  const total =
    params.line_items.reduce((s: number, l: any) => s + l.price_data.unit_amount * l.quantity, 0) - (params.discounts?.length ? world.lastStripeDiscount || 0 : 0);
  world.stripeSessions[id] = {
    id,
    status: 'open',
    payment_status: 'unpaid',
    url: 'https://checkout.stripe.com/c/' + id,
    amount_total: total,
    currency: params.line_items[0].price_data.currency,
    payment_intent: null,
    metadata: params.metadata,
    client_reference_id: params.client_reference_id,
    _params: params,
    _key: opts?.idempotencyKey,
  };
  return world.stripeSessions[id];
};
stripe.checkout.sessions.retrieve = async (id: string) => world.stripeSessions[id];
stripe.coupons.create = async (p: any) => {
  (world as any).lastStripeDiscount = p.amount_off;
  return { id: 'co_' + rid() };
};
stripe.refunds.create = async (p: any, o: any) => {
  const dup = o?.idempotencyKey ? world.stripeRefunds.find((r) => r._key === o.idempotencyKey) : undefined;
  if (dup) return dup;
  const r = { id: 're_' + rid(), payment_intent: p.payment_intent, amount: p.amount, status: 'succeeded', metadata: p.metadata, created: Math.floor(Date.now() / 1000), _key: o?.idempotencyKey };
  world.stripeRefunds.push(r);
  return r;
};
stripe.refunds.list = async (p: any) => ({
  data: world.stripeRefunds.filter((r) => !p?.payment_intent || r.payment_intent === p.payment_intent),
});
if (!stripe.paymentIntents) stripe.paymentIntents = {};
stripe.paymentIntents.retrieve = async (id: string) => world.stripePaymentIntents[id];
(world as any).lastStripeDiscount = 0;

// ───────────── builders ─────────────
export const adminToken = () => createAdminSession()!.value;
export function request(path: string, o: { method?: string; host?: string; token?: string; admin?: boolean; body?: any; headers?: Record<string, string>; ip?: string | null } = {}) {
  const host = o.host || HOST_IN;
  const headers: Record<string, string> = {
    host,
    ...(o.ip === null ? {} : { 'x-forwarded-for': o.ip || randomIp() }),
    'content-type': 'application/json',
    ...(o.headers || {}),
  };
  if (o.token) headers.cookie = `hw_session=${o.token}`;
  if (o.admin) headers.cookie = (headers.cookie ? headers.cookie + '; ' : '') + `${adminCookieName()}=${encodeURIComponent(adminToken())}`;
  const hasBody = o.body !== undefined;
  return new Request(`https://${host}${path}`, {
    method: o.method || (hasBody ? 'POST' : 'GET'),
    headers,
    body: hasBody ? (typeof o.body === 'string' ? o.body : JSON.stringify(o.body)) : undefined,
  });
}
export async function call(handler: (req: Request, ctx?: any) => Promise<Response>, path: string, o: Parameters<typeof request>[1] = {}, ctx?: any) {
  const res = await handler(request(path, o), ctx);
  let body: any = null;
  try {
    body = await res.json();
  } catch {}
  return { status: res.status, body, res };
}

export type TUser = { id: string; email: string; token: string };
export async function mkUser(label = 'u'): Promise<TUser> {
  const email = `${label}-${rid()}@test.dev`;
  const user = await prisma.user.create({ data: { email, emailVerifiedAt: new Date() } });
  const s = await createSession(user.id);
  return { id: user.id, email, token: s.token };
}

export async function mkProduct(o: { name?: string; price?: number; priceUsd?: number | null; mrp?: number; sizes?: string[]; stock?: Record<string, number> | null; pool?: number | null; hsnCode?: string; gstRate?: number; returnable?: boolean; weightGrams?: number; inStock?: boolean } = {}) {
  const slug = 'p-' + rid();
  const sizes = o.sizes || (o.stock ? Object.keys(o.stock) : ['Free Size']);
  return prisma.product.create({
    data: {
      slug,
      name: o.name || 'Test Wallet ' + slug,
      category: 'Wallets',
      price: o.price ?? 1000,
      mrp: o.mrp ?? o.price ?? 1000,
      priceUsd: o.priceUsd === undefined ? 20 : o.priceUsd,
      sizes,
      description: 'desc',
      spec: 'spec',
      images: ['/belt-macro.png'],
      stockCount: o.stock ? null : o.pool === undefined ? null : o.pool,
      inStock: o.inStock ?? true,
      hsnCode: o.hsnCode ?? '4202',
      gstRate: o.gstRate ?? 18,
      returnable: o.returnable ?? true,
      weightGrams: o.weightGrams ?? 600,
      stock: o.stock ? { create: Object.entries(o.stock).map(([size, quantity]) => ({ size, quantity })) } : undefined,
    },
  });
}
export async function stockOf(productId: string, size?: string): Promise<number | null> {
  const rows = await prisma.productStock.findMany({ where: { productId } });
  if (rows.length) return rows.find((r) => r.size === size)?.quantity ?? null;
  return (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockCount;
}

export const addrIN = (over: Record<string, unknown> = {}) => ({ name: 'Test Buyer', address: '12 MG Road, Civil Lines', city: 'Kanpur', state: 'Uttar Pradesh', phone: '9876543210', pincode: '208001', ...over });
export const addrUS = (over: Record<string, unknown> = {}) => ({ name: 'Jane Buyer', address: '500 Congress Ave', city: 'Austin', state: 'TX', phone: '+15125550123', pincode: '73301', country: 'US', ...over });

export const item = (p: { id: string }, size = 'Free Size', quantity = 1) => ({ productKey: p.id, size, quantity });

export async function checkout(user: TUser, body: Record<string, unknown>, o: { host?: string; key?: string; ip?: string } = {}) {
  const { POST } = await import('@/app/api/checkout/route');
  return call(POST as any, '/api/checkout', { token: user.token, host: o.host, ip: o.ip, body, headers: { 'idempotency-key': o.key || 'k' + rid() + rid() } });
}
/** Places an online India order through the real route; returns the order row. */
export async function placeInOrder(user: TUser, p: { id: string }, size = 'Free Size', qty = 1, extra: Record<string, unknown> = {}) {
  const r = await checkout(user, { items: [item(p, size, qty)], shippingDetails: addrIN(), paymentMethod: 'ONLINE', ...extra });
  assert.equal(r.status, 200, 'checkout failed: ' + JSON.stringify(r.body));
  return prisma.order.findUniqueOrThrow({ where: { id: r.body.orderId }, include: { items: true } });
}
export async function placeComOrder(user: TUser, p: { id: string }, size = 'Free Size', qty = 1, extra: Record<string, unknown> = {}) {
  const r = await checkout(user, { items: [item(p, size, qty)], shippingDetails: addrUS(), paymentMethod: 'ONLINE', ...extra }, { host: HOST_COM });
  assert.equal(r.status, 200, 'checkout failed: ' + JSON.stringify(r.body));
  return prisma.order.findUniqueOrThrow({ where: { id: r.body.orderId }, include: { items: true } });
}
/** Creates a synthetic legacy STRIPE order in DB + fake Stripe session so historical Stripe compatibility stays tested. */
export async function placeLegacyStripeComOrder(user: TUser, p: { id: string }, size = 'Free Size', qty = 1) {
  const { placeOrder } = await import('@/lib/checkout');
  const { buildQuote } = await import('@/lib/pricing');
  const { addressSchema } = await import('@/lib/validate');
  const shipping = addressSchema('GLOBAL').parse(addrUS());
  const quote = await buildQuote({
    items: [item(p, size, qty)],
    region: 'GLOBAL',
    currency: 'USD',
    country: shipping.country,
    paymentMethod: 'ONLINE',
    userId: user.id,
    couponMode: 'strict',
  });
  const sessionUser = await prisma.user.findUniqueOrThrow({
    where: { id: user.id },
    select: { id: true, email: true, name: true, phone: true, codBlocked: true, codFailures: true, marketingOptIn: true, createdAt: true },
  });
  const key = 'legacy_' + rid() + rid();
  const { order } = await placeOrder({ user: sessionUser, region: 'GLOBAL', quote, shipping, paymentMethod: 'ONLINE', gateway: 'STRIPE', key, ip: null });
  const csId = 'cs_legacy_' + rid();
  world.stripeSessions[csId] = {
    id: csId,
    status: 'open',
    payment_status: 'unpaid',
    url: 'https://checkout.stripe.com/c/' + csId,
    amount_total: quote.totalMinor,
    currency: 'usd',
    payment_intent: null,
    metadata: { orderId: order.id },
    client_reference_id: order.id,
  };
  await prisma.order.update({ where: { id: order.id }, data: { gatewayOrderId: csId } });
  return prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } });
}

// ───────────── gateway events ─────────────
export async function rzpWebhook(event: string, payload: any, o: { id?: string; badSig?: boolean } = {}) {
  const { POST } = await import('@/app/api/webhook/razorpay/route');
  const raw = JSON.stringify({ event, payload });
  const sig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest('hex');
  const res = await POST(new Request('https://hidewood.in/api/webhook/razorpay', { method: 'POST', headers: { 'x-razorpay-signature': o.badSig ? 'bad' : sig, 'x-razorpay-event-id': o.id || 'evt_' + rid() }, body: raw }));
  return { status: res.status, body: await res.json() };
}
export const rzpPayment = (o: { gatewayOrderId: string | null; totalAmount: number; currency?: string }, id = 'pay_' + rid(), over: Record<string, unknown> = {}) => ({
  id,
  order_id: o.gatewayOrderId,
  status: 'captured',
  captured: true,
  amount: Math.round(o.totalAmount * 100),
  currency: o.currency || 'INR',
  ...over,
});
export async function rzpPay(order: { gatewayOrderId: string | null; totalAmount: number; currency?: string }, over: Record<string, unknown> = {}, id?: string) {
  const pay = rzpPayment(order, id, over);
  const r = await rzpWebhook('payment.captured', { payment: { entity: pay } });
  return { ...r, pay };
}
export async function stripeWebhook(type: string, object: any, o: { id?: string; badSig?: boolean } = {}) {
  const { POST } = await import('@/app/api/webhook/stripe/route');
  const raw = JSON.stringify({ id: o.id || 'evt_' + rid(), object: 'event', api_version: '2024-06-20', created: Math.floor(Date.now() / 1000), type, data: { object } });
  const header = (getStripe().webhooks as any).generateTestHeaderString({ payload: raw, secret: process.env.STRIPE_WEBHOOK_SECRET! });
  const res = await POST(new Request('https://hidewood.com/api/webhook/stripe', { method: 'POST', headers: { 'stripe-signature': o.badSig ? 't=1,v1=bad' : header }, body: raw }));
  return { status: res.status, body: await res.json() };
}
export async function stripePay(order: { gatewayOrderId: string | null; id: string }, over: Record<string, unknown> = {}, piId = 'pi_' + rid()) {
  const s = world.stripeSessions[order.gatewayOrderId!];
  assert.ok(s, 'no stripe session for order');
  const obj = { ...s, status: 'complete', payment_status: 'paid', payment_intent: piId, ...over };
  delete (obj as any)._params;
  delete (obj as any)._key;
  world.stripeSessions[s.id] = { ...s, status: 'complete', payment_status: 'paid', payment_intent: piId };
  const r = await stripeWebhook('checkout.session.completed', obj);
  return { ...r, piId };
}

export const fresh = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { items: true, events: true, refunds: true, invoices: true, returns: true } });
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
