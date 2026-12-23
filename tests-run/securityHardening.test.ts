import './bootstrapTestEnv';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { prisma, mkUser, mkProduct, randomIp, rid, call, request, world, calls, checkout, addrIN } from './harness';
import { appSecret, maskEmail } from '@/lib/security';
import { clientIp } from '@/lib/rateLimit';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import { alertAdmin } from '@/lib/notify/events';
import { productInputSchema } from '@/lib/productSchema';
import { createSession } from '@/lib/auth/session';

type RouteHandler = (req: Request, ctx?: unknown) => Promise<Response>;
const asRouteHandler = <Req extends Request, Ctx = undefined>(
  fn: (req: Req, ctx: Ctx) => Promise<Response>
): RouteHandler => (req, ctx) => fn(req as Req, ctx as Ctx);

const results: { name: string; ok: boolean; err?: string }[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('  ✓ ' + name);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.stack || e.message : String(e);
    results.push({ name, ok: false, err: msg });
    console.error('  ✗ ' + name + '\n' + msg.split('\n').slice(0, 7).map((l) => '      ' + l).join('\n'));
  }
}

async function main() {
  console.log('\nTier 1 Security Hardening Regression Suite');

  // SEC-01
  await test('SEC-01: appSecret rejects missing APP_SECRET in production even if ADMIN_SESSION_SECRET is set', () => {
    const env = process.env as Record<string, string | undefined>;
    const origNodeEnv = env.NODE_ENV;
    const origApp = env.APP_SECRET;
    const origAdmin = env.ADMIN_SESSION_SECRET;
    try {
      env.NODE_ENV = 'production';
      env.APP_SECRET = '';
      env.ADMIN_SESSION_SECRET = 'admin-secret-at-least-32-chars-long-0123456789';
      assert.throws(() => appSecret(), /APP_SECRET/);
    } finally {
      env.NODE_ENV = origNodeEnv;
      env.APP_SECRET = origApp;
      env.ADMIN_SESSION_SECRET = origAdmin;
    }
  });

  // SEC-02
  await test('SEC-02: clientIp ignores spoofed leftmost X-Forwarded-For in production and prefers trusted edge headers', () => {
    const env = process.env as Record<string, string | undefined>;
    const origNodeEnv = env.NODE_ENV;
    try {
      env.NODE_ENV = 'production';
      const h1 = new Headers({
        'x-forwarded-for': '1.2.3.4, 198.51.100.22',
        'x-real-ip': '203.0.113.10',
      });
      assert.equal(clientIp(h1), '203.0.113.10');

      const h2 = new Headers({
        'x-forwarded-for': '1.2.3.4, 198.51.100.22',
        'x-vercel-forwarded-for': '203.0.113.99',
      });
      assert.equal(clientIp(h2), '203.0.113.99');

      // When only XFF exists in prod, rightmost proxy-appended IP must be chosen over spoofable leftmost entry
      const h3 = new Headers({ 'x-forwarded-for': '1.2.3.4, 198.51.100.77' });
      assert.equal(clientIp(h3), '198.51.100.77');
    } finally {
      env.NODE_ENV = origNodeEnv;
    }
  });

  // SEC-03
  await test('SEC-03: dynamic JSON-LD components escape `<`, </script>, mixed-case </SCRIPT>, and <!-- across all JSON-LD scripts', async () => {
    const { serializeJsonLd } = await import('@/lib/format');
    for (const payload of ['<', '</script><script>alert(1)</script>', '</SCRIPT>', '<!--']) {
      const out = serializeJsonLd({ name: `Test ${payload}` });
      assert.equal(out.includes('<'), false);
      assert.equal(out.includes('<!--'), false);
      assert.equal(/<\/script>/i.test(out), false);
    }

    for (const rel of [
      'components/ComboSection.tsx',
      'components/ProductsClient.tsx',
      'components/HomeClient.tsx',
      'components/LifestyleBanners.tsx',
      'app/products/[slug]/page.tsx',
      'app/corporate-gifting/page.tsx',
      'app/contact/page.tsx',
      'app/favorites/page.tsx',
      'app/provenance/page.tsx',
      'app/reservation/page.tsx',
    ]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      assert.match(src, /serializeJsonLd\(/, `${rel} must use serializeJsonLd()`);
    }
  });

  // SEC-04
  await test('SEC-04: unauthenticated admin entry gate code-splits dashboard bundle cleanly', () => {
    const entrySrc = fs.readFileSync(path.join(process.cwd(), 'app/hw-internal-panel/page.tsx'), 'utf8');
    const dashPath = path.join(process.cwd(), 'components/admin/AdminMasterDashboard.tsx');
    assert.equal(fs.existsSync(dashPath), true, 'AdminMasterDashboard component must exist');
    assert.match(entrySrc, /dynamic\(\(\)\s*=>\s*import\(['"]@\/components\/admin\/AdminMasterDashboard['"]\)/);
  });

  // SEC-05 & proxy.ts runtime tests
  await test('SEC-05 & proxy.ts: CSRF 403 carries security headers + no-store; /admin rewrites to not found; config disables poweredByHeader', async () => {
    const reqBad = new NextRequest('https://hidewood.in/api/checkout', {
      method: 'POST',
      headers: { host: 'hidewood.in', origin: 'https://evil.example' },
    });
    const resBad = proxy(reqBad);
    assert.equal(resBad.status, 403);
    assert.equal(resBad.headers.get('cache-control'), 'no-store');
    assert.equal(resBad.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(resBad.headers.get('x-frame-options'), 'DENY');

    const reqAdmin = new NextRequest('https://hidewood.in/admin', {
      method: 'GET',
      headers: { host: 'hidewood.in' },
    });
    const resAdmin = proxy(reqAdmin);
    assert.equal(resAdmin.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.equal(resAdmin.headers.get('cache-control'), 'no-store');

    const nextCfg = fs.readFileSync(path.join(process.cwd(), 'next.config.ts'), 'utf8');
    assert.match(nextCfg, /poweredByHeader:\s*false/);
  });

  // SEC-06
  await test('SEC-06: alertAdmin fallback masks customer emails and /api/upload rejects invalid magic bytes + missing prod config (503)', async () => {
    const env = process.env as Record<string, string | undefined>;
    const origNodeEnv = env.NODE_ENV;
    const origCloud = env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    const origKey = env.CLOUDINARY_API_KEY;
    const origSec = env.CLOUDINARY_API_SECRET;
    const origAlert = env.ADMIN_ALERT_EMAIL;
    const { config } = await import('@/lib/config');
    const origCfgAlert = config.adminAlertEmail;
    const warns: string[] = [];
    const origWarn = console.warn;
    console.warn = (...a: unknown[]) => warns.push(a.map(String).join(' '));
    try {
      env.ADMIN_ALERT_EMAIL = '';
      (config as unknown as { adminAlertEmail: string }).adminAlertEmail = '';
      await alertAdmin('Test subject', ['Customer: Secret Buyer <secretbuyer@example.com>']);
      assert.equal(warns.some((w) => w.includes('secretbuyer@example.com')), false, 'Plaintext customer email leaked in warn');
      assert.equal(warns.some((w) => w.includes(maskEmail('secretbuyer@example.com'))), true);

      const uploadMod = await import('@/app/api/upload/route');
      // Invalid magic bytes masquerading as image/png
      const fakePng = 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
      env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = 'demo';
      env.CLOUDINARY_API_KEY = 'k';
      env.CLOUDINARY_API_SECRET = 's';
      const badMagic = await call(asRouteHandler(uploadMod.POST), '/api/upload', { admin: true, body: { image: fakePng } });
      assert.equal(badMagic.status, 400);

      // Missing Cloudinary env in prod fails cleanly with 503
      const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      env.NODE_ENV = 'production';
      env.CLOUDINARY_API_KEY = '';
      const unconf = await call(asRouteHandler(uploadMod.POST), '/api/upload', { admin: true, body: { image: tinyPng } });
      assert.equal(unconf.status, 503);
    } finally {
      console.warn = origWarn;
      env.NODE_ENV = origNodeEnv;
      env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = origCloud;
      env.CLOUDINARY_API_KEY = origKey;
      env.CLOUDINARY_API_SECRET = origSec;
      env.ADMIN_ALERT_EMAIL = origAlert;
      (config as unknown as { adminAlertEmail: string }).adminAlertEmail = origCfgAlert;
    }
  });

  // SEC-07 & Turnstile fail-closed check
  await test('SEC-07: CUID ID checks on addresses/[id] & invoices/[id], strict hex color check, and Turnstile failure rejection', async () => {
    const u = await mkUser('sec07');
    try {
      const addrMod = await import('@/app/api/account/addresses/[id]/route');
      const invMod = await import('@/app/api/account/invoices/[id]/route');

      const badAddr = await addrMod.PATCH(
        request('/api/account/addresses/bad!id', { method: 'PATCH', token: u.token, body: { label: 'x' } }),
        { params: Promise.resolve({ id: 'bad!id' }) }
      );
      assert.equal(badAddr.status, 400);

      const badInv = await invMod.GET(
        request('/api/account/invoices/bad!id', { method: 'GET', token: u.token }),
        { params: Promise.resolve({ id: 'bad!id' }) }
      );
      assert.equal(badInv.status, 400);

      const badColor = productInputSchema.safeParse({
        name: 'Color Belt',
        category: 'Belts',
        price: 1000,
        colors: [{ name: 'Bad', hex: 'javascript:alert(1)' }],
      });
      assert.equal(badColor.success, false);

      const goodColor = productInputSchema.safeParse({
        name: 'Color Belt',
        category: 'Belts',
        price: 1000,
        colors: [{ name: 'Tan', hex: '#8B4513' }],
      });
      assert.equal(goodColor.success, true);

      // Session cap test (prunes oldest beyond 10 active sessions)
      for (let i = 0; i < 12; i++) {
        await createSession(u.id, { ip: randomIp() });
      }
      const sessCount = await prisma.session.count({ where: { userId: u.id } });
      assert.equal(sessCount <= 10, true, `Expected <= 10 active sessions, got ${sessCount}`);

      // Turnstile active enforcement check
      const env = process.env as Record<string, string | undefined>;
      const origTs = env.TURNSTILE_SECRET_KEY;
      try {
        env.TURNSTILE_SECRET_KEY = 'ts_secret_' + rid();
        const { verifyTurnstile } = await import('@/lib/turnstile');
        const missing = await verifyTurnstile(undefined, '10.0.0.1');
        assert.equal(missing, false);
      } finally {
        env.TURNSTILE_SECRET_KEY = origTs;
      }
    } finally {
      await prisma.session.deleteMany({ where: { userId: u.id } });
      await prisma.user.deleteMany({ where: { id: u.id } });
    }
  });

  // Tier 3: FUNC-A1 export completeness & isolation + missing admin/cron coverage
  await test('Tier 3: /api/account/export includes verifiedPhones, returns, reservations, customInquiries cleanly; /api/admin/stock & /api/categories auth; /api/cron/maintenance 503', async () => {
    const u1 = await mkUser('exp1');
    const u2 = await mkUser('exp2');
    const pass1 = 'HW-PASS-' + rid();
    const pass2 = 'HW-PASS-' + rid();
    try {
      await prisma.verifiedPhone.create({ data: { userId: u1.id, phone: '+919876543210' } });
      const res1 = await prisma.reservation.create({
        data: { userId: u1.id, patronName: 'User One', email: u1.email, phone: '+919876543210', passKey: pass1, silhouette: 'Moto' },
      });
      const res2 = await prisma.reservation.create({
        data: { userId: u2.id, patronName: 'User Two', email: u2.email, phone: '+919876543211', passKey: pass2, silhouette: 'Belt' },
      });
      const inq1 = await prisma.customInquiry.create({
        data: { services: ['Belt'], name: 'User One', email: u1.email, notes: 'My custom belt note' },
      });
      const inq2 = await prisma.customInquiry.create({
        data: { services: ['Wallet'], name: 'User Two', email: u2.email, notes: 'Other secret note' },
      });
      try {
        const expMod = await import('@/app/api/account/export/route');
        const dump = await call(asRouteHandler(expMod.GET), '/api/account/export', { token: u1.token });
        assert.equal(dump.status, 200);
        assert.equal(Array.isArray(dump.body.verifiedPhones), true);
        assert.equal(dump.body.verifiedPhones.length, 1);
        assert.equal(dump.body.verifiedPhones[0].phone, '+919876543210');
        assert.equal(Array.isArray(dump.body.returns), true);
        assert.equal(Array.isArray(dump.body.reservations), true);
        assert.equal((dump.body.reservations as Array<{ passKey: string }>).some((r) => r.passKey === pass1), true);
        assert.equal((dump.body.reservations as Array<{ passKey: string }>).some((r) => r.passKey === pass2), false);
        assert.equal(Array.isArray(dump.body.customInquiries), true);
        assert.equal((dump.body.customInquiries as Array<{ notes: string | null }>).some((i) => i.notes === 'My custom belt note'), true);
        assert.equal(JSON.stringify(dump.body).includes(u2.email), false);
        assert.equal(JSON.stringify(dump.body).includes('Other secret note'), false);

        const stockMod = await import('@/app/api/admin/stock/route');
        assert.equal((await call(asRouteHandler(stockMod.GET), '/api/admin/stock')).status, 401);
        const okStock = await call(asRouteHandler(stockMod.GET), '/api/admin/stock', { admin: true });
        assert.equal(okStock.status, 200);
        assert.equal(Array.isArray(okStock.body.products), true);

        const catMod = await import('@/app/api/categories/route');
        assert.equal((await call(asRouteHandler(catMod.POST), '/api/categories', { method: 'POST', body: { action: 'ADD_CATEGORY', category: 'Test' } })).status, 401);
        assert.equal((await call(asRouteHandler(catMod.POST), '/api/categories', { admin: true, method: 'POST', body: { action: 'ADD_CATEGORY', category: '' } })).status, 400);

        const cronMod = await import('@/app/api/cron/maintenance/route');
        const env = process.env as Record<string, string | undefined>;
        const origCron = env.CRON_SECRET;
        try {
          env.CRON_SECRET = '';
          const unconf = await call(asRouteHandler(cronMod.GET), '/api/cron/maintenance');
          assert.equal(unconf.status, 503);
        } finally {
          env.CRON_SECRET = origCron;
        }
      } finally {
        await prisma.reservation.deleteMany({ where: { id: { in: [res1.id, res2.id] } } });
        await prisma.customInquiry.deleteMany({ where: { id: { in: [inq1.id, inq2.id] } } });
      }
    } finally {
      await prisma.verifiedPhone.deleteMany({ where: { userId: u1.id } });
      await prisma.session.deleteMany({ where: { userId: { in: [u1.id, u2.id] } } });
      await prisma.user.deleteMany({ where: { id: { in: [u1.id, u2.id] } } });
    }
  });

  // Tier 4: FUNC-G1 prepaid-only PIN serviceability & FUNC-B2 per-size stock row sync
  await test('Tier 4: FUNC-G1 pincode queries cod=0 for general serviceability; FUNC-B2 PUT product sizes creates 0-qty ProductStock row', async () => {
    const prevSrSvc = world.srServiceable;
    const prevSrCod = world.srCod;
    const prevSrEnv = {
      email: process.env.SHIPROCKET_EMAIL,
      pass: process.env.SHIPROCKET_PASSWORD,
      loc: process.env.SHIPROCKET_PICKUP_LOCATION,
      pin: process.env.SHIPROCKET_PICKUP_PINCODE,
    };
    const p = await mkProduct({ stock: { S: 5, M: 3 } });
    try {
      process.env.SHIPROCKET_EMAIL = 'sr@test.dev';
      process.env.SHIPROCKET_PASSWORD = 'secret';
      process.env.SHIPROCKET_PICKUP_LOCATION = 'Kanpur';
      process.env.SHIPROCKET_PICKUP_PINCODE = '208001';
      world.srServiceable = true;
      world.srCod = false;
      const beforeCalls = calls.length;
      const pinMod = await import('@/app/api/pincode/[pin]/route');
      const pinRes = await call(asRouteHandler(pinMod.GET), '/api/pincode/208003', { ip: randomIp() }, { params: Promise.resolve({ pin: '208003' }) });
      assert.equal(pinRes.status, 200);
      assert.equal(pinRes.body.serviceable, true);
      assert.equal(pinRes.body.codAvailable, false);
      const srCall = calls.slice(beforeCalls).find((c) => c.url.includes('/courier/serviceability'));
      assert.ok(srCall, 'Expected Shiprocket serviceability call');
      assert.equal(new URL(srCall!.url).searchParams.get('cod'), '0');

      const prodMod = await import('@/app/api/products/[id]/route');
      const upd = await call(asRouteHandler(prodMod.PUT), `/api/products/${p.id}`, {
        admin: true,
        method: 'PUT',
        body: { sizes: ['S', 'M', 'XL'] },
      }, { params: Promise.resolve({ id: p.id }) });
      assert.equal(upd.status, 200);
      const rows = await prisma.productStock.findMany({ where: { productId: p.id }, orderBy: { size: 'asc' } });
      assert.equal(rows.find((r) => r.size === 'XL')?.quantity, 0);
      assert.equal(rows.find((r) => r.size === 'S')?.quantity, 5);
      assert.equal(rows.find((r) => r.size === 'M')?.quantity, 3);
    } finally {
      world.srServiceable = prevSrSvc;
      world.srCod = prevSrCod;
      process.env.SHIPROCKET_EMAIL = prevSrEnv.email;
      process.env.SHIPROCKET_PASSWORD = prevSrEnv.pass;
      process.env.SHIPROCKET_PICKUP_LOCATION = prevSrEnv.loc;
      process.env.SHIPROCKET_PICKUP_PINCODE = prevSrEnv.pin;
      await prisma.productStock.deleteMany({ where: { productId: p.id } });
      await prisma.product.deleteMany({ where: { id: p.id } });
    }
  });

  // Tier 5 DB regressions: FUNC-C1 QuoteLine.productSlug + FUNC-B1 OrderItem.color + FUNC-F2 Combo pricing enforcement
  await test('Tier 5: FUNC-C1 QuoteLine exposes productSlug; FUNC-B1 OrderItem persists color; FUNC-F2 Combo API rejects comboPrice > originalPrice', async () => {
    const u = await mkUser('tier5');
    const p = await mkProduct({ pool: 5, price: 2000, priceUsd: 40 });
    const comboIdRef: { id?: string } = {};
    try {
      const { buildQuote } = await import('@/lib/pricing');
      const quote = await buildQuote({
        items: [{ productKey: p.slug, size: 'Free Size', color: 'Chestnut Brown', quantity: 2 }],
        region: 'IN',
        currency: 'INR',
        country: 'IN',
        paymentMethod: 'ONLINE',
      });
      assert.equal(quote.lines.length, 1);
      assert.equal(quote.lines[0].productSlug, p.slug);
      assert.equal(quote.lines[0].productId, p.id);
      assert.equal(quote.lines[0].color, 'Chestnut Brown');

      const placed = await checkout(u, {
        items: [{ productKey: p.id, size: 'Free Size', color: 'Chestnut Brown', quantity: 1 }],
        shippingDetails: addrIN(),
        paymentMethod: 'ONLINE',
      });
      assert.equal(placed.status, 200);
      const ordItem = await prisma.orderItem.findFirst({ where: { orderId: placed.body.orderId } });
      assert.equal(ordItem?.color, 'Chestnut Brown');

      const combosMod = await import('@/app/api/combos/route');
      const comboIdMod = await import('@/app/api/combos/[id]/route');
      const badCreate = await call(asRouteHandler(combosMod.POST), '/api/combos', {
        admin: true,
        method: 'POST',
        body: { title: 'Bad Combo', originalPrice: 1000, comboPrice: 1200, image: '/belt-macro.png' },
      });
      assert.equal(badCreate.status, 400);

      const goodCreate = await call(asRouteHandler(combosMod.POST), '/api/combos', {
        admin: true,
        method: 'POST',
        body: { title: 'Good Combo ' + rid(), originalPrice: 2000, comboPrice: 1500, image: '/belt-macro.png' },
      });
      assert.equal(goodCreate.status, 201);
      comboIdRef.id = goodCreate.body.combo.id;

      const badUpdate = await call(asRouteHandler(comboIdMod.PUT), `/api/combos/${comboIdRef.id}`, {
        admin: true,
        method: 'PUT',
        body: { comboPrice: 2500 },
      }, { params: Promise.resolve({ id: comboIdRef.id! }) });
      assert.equal(badUpdate.status, 400);
    } finally {
      if (comboIdRef.id) await prisma.combo.deleteMany({ where: { id: comboIdRef.id } });
      await prisma.orderEvent.deleteMany({ where: { order: { userId: u.id } } });
      await prisma.orderItem.deleteMany({ where: { order: { userId: u.id } } });
      await prisma.order.deleteMany({ where: { userId: u.id } });
      await prisma.session.deleteMany({ where: { userId: u.id } });
      await prisma.user.deleteMany({ where: { id: u.id } });
      await prisma.product.deleteMany({ where: { id: p.id } });
    }
  });

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  await prisma.$disconnect();
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
