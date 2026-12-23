import assert from 'node:assert/strict';

/**
 * Pure zero-DB isolated security & reliability test suite for Phase D.2B.5
 * (Shiprocket client, booking integrity, pickup/cancel, courier webhook, regional isolation).
 * Injects an in-memory Prisma store onto globalThis.prisma BEFORE importing routes/libs.
 */

type OrderRow = {
  id: string;
  orderNumber: number;
  userId: string | null;
  customerName: string | null;
  customerEmail: string;
  customerPhone: string | null;
  shippingAddr: Record<string, string>;
  region: string;
  shippingCountry: string;
  subtotal: number;
  discount: number;
  couponCode: string | null;
  shippingFee: number;
  codFee: number;
  totalAmount: number;
  currency: string;
  fxRate: number | null;
  status: string;
  paymentMethod: 'ONLINE' | 'COD';
  paymentId: string | null;
  paymentGateway: string;
  gatewayOrderId: string | null;
  idempotencyKey: string | null;
  expiresAt: Date | null;
  stockReleased: boolean;
  paidAt: Date | null;
  refundNeeded: boolean;
  refundedAmount: number;
  adminNote: string | null;
  shiprocketOrderId: string | null;
  shiprocketShipmentId: string | null;
  shiprocketStatus: string | null;
  awb: string | null;
  courier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  ip: string | null;
  createdAt: Date;
  updatedAt: Date;
  items: Array<{
    id: string;
    orderId: string;
    productId: string | null;
    name: string;
    size: string | null;
    color: string | null;
    price: number;
    quantity: number;
    hsnCode: string;
    gstRate: number;
  }>;
};

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err: unknown) {
    failed++;
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    console.error(`  FAIL  ${name}\n      ${msg}`);
  }
}

async function main() {
  console.log('\n=== Phase D.2B.5 Shiprocket Shipping Reliability & Security Tests ===');

  const orders = new Map<string, OrderRow>();
  const events: Array<{ orderId: string; type: string; title: string; detail: string | null; dedupeKey: string | null }> = [];
  const invoices: Array<{ id: string; orderId: string; kind: string; number: string; dedupeKey: string }> = [];
  const invoiceCounters = new Map<string, number>();
  const webhookEvents = new Set<string>();
  const notifications: Array<{ id: string; to: string; template: string; dedupeKey: string | null }> = [];
  const products = new Map<string, { id: string; weightGrams: number; stockCount: number }>();
  const users = new Map<string, { id: string; codFailures: number; codBlocked: boolean }>();
  let orderSeq = 1;
  let invSeq = 1;
  let notifSeq = 1;
  let forceWebhookError = false;

  const txQueue = new Map<string, Promise<void>>();

  const makeDb = () => ({
    $queryRaw: async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      const sql = strings.join('?');
      if (sql.includes('InvoiceCounter')) {
        const key = String(vals[0]);
        const next = (invoiceCounters.get(key) || 0) + 1;
        invoiceCounters.set(key, next);
        return [{ last: next }];
      }
      return [];
    },
    order: {
      findUnique: async ({ where }: { where: { id?: string; orderNumber?: number } }) => {
        if (where.id) {
          const o = orders.get(where.id);
          return o ? { ...o, items: [...o.items] } : null;
        }
        if (where.orderNumber !== undefined) {
          for (const o of orders.values()) {
            if (o.orderNumber === where.orderNumber) return { ...o, items: [...o.items] };
          }
        }
        return null;
      },
      findMany: async ({ where }: { where?: { awb?: string } }) => {
        const out: OrderRow[] = [];
        for (const o of orders.values()) {
          if (where?.awb && o.awb !== where.awb) continue;
          out.push({ ...o, items: [...o.items] });
        }
        return out;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<OrderRow> }) => {
        const o = orders.get(where.id);
        if (!o) throw new Error('Order not found');
        Object.assign(o, data, { updatedAt: new Date() });
        return { ...o, items: [...o.items] };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; shiprocketStatus?: string; shiprocketOrderId?: string };
        data: Partial<OrderRow>;
      }) => {
        const o = orders.get(where.id);
        if (!o) return { count: 0 };
        if (where.shiprocketStatus !== undefined && o.shiprocketStatus !== where.shiprocketStatus) return { count: 0 };
        if (where.shiprocketOrderId !== undefined && o.shiprocketOrderId !== where.shiprocketOrderId) return { count: 0 };
        Object.assign(o, data, { updatedAt: new Date() });
        return { count: 1 };
      },
    },
    product: {
      findMany: async () => Array.from(products.values()),
      update: async ({ where }: { where: { id: string } }) => products.get(where.id),
    },
    orderEvent: {
      createMany: async ({
        data,
      }: {
        data: Array<{ orderId: string; type: string; title: string; detail?: string | null; dedupeKey?: string | null }>;
      }) => {
        for (const d of data) {
          if (d.dedupeKey && events.some((e) => e.orderId === d.orderId && e.dedupeKey === d.dedupeKey)) continue;
          events.push({ orderId: d.orderId, type: d.type, title: d.title, detail: d.detail ?? null, dedupeKey: d.dedupeKey ?? null });
        }
        return { count: data.length };
      },
    },
    invoice: {
      findUnique: async ({ where }: { where: { dedupeKey: string } }) =>
        invoices.find((i) => i.dedupeKey === where.dedupeKey) || null,
      create: async ({ data }: { data: { orderId: string; kind: string; number: string; dedupeKey: string } }) => {
        const inv = { id: `inv_${invSeq++}`, orderId: data.orderId, kind: data.kind, number: data.number, dedupeKey: data.dedupeKey };
        invoices.push(inv);
        return inv;
      },
    },
    webhookEvent: {
      createMany: async ({ data }: { data: Array<{ id: string }> }) => {
        let count = 0;
        for (const item of data) {
          if (!webhookEvents.has(item.id)) {
            webhookEvents.add(item.id);
            count++;
          }
        }
        return { count };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        webhookEvents.delete(where.id);
        return { id: where.id };
      },
    },
    notification: {
      create: async ({ data }: { data: { to: string; template: string; dedupeKey?: string | null } }) => {
        if (data.dedupeKey && notifications.some((n) => n.dedupeKey === data.dedupeKey)) {
          const err = new Error('Unique constraint') as Error & { code?: string };
          err.code = 'P2002';
          throw err;
        }
        const n = { id: `notif_${notifSeq++}`, to: data.to, template: data.template, dedupeKey: data.dedupeKey ?? null };
        notifications.push(n);
        return { id: n.id };
      },
      findMany: async () => [],
    },
    user: {
      update: async ({ where, data }: { where: { id: string }; data: { codFailures?: { increment: number }; codBlocked?: boolean } }) => {
        const u = users.get(where.id) || { id: where.id, codFailures: 0, codBlocked: false };
        if (data.codFailures?.increment) u.codFailures += data.codFailures.increment;
        if (data.codBlocked !== undefined) u.codBlocked = data.codBlocked;
        users.set(where.id, u);
        return u;
      },
    },
  });

  const baseDb = makeDb();
  const mockPrisma = {
    ...baseDb,
    $transaction: async <T>(fn: (tx: ReturnType<typeof makeDb>) => Promise<T>) => {
      if (forceWebhookError) throw new Error('Simulated DB transient failure');
      // Serialize transactions per process to emulate PostgreSQL SELECT ... FOR UPDATE row locking
      const prev = txQueue.get('global') || Promise.resolve();
      let done!: () => void;
      const cur = new Promise<void>((r) => {
        done = r;
      });
      txQueue.set('global', prev.then(() => cur));
      await prev;
      try {
        return await fn(makeDb());
      } finally {
        done();
      }
    },
  };

  (globalThis as unknown as { prisma: unknown }).prisma = mockPrisma;
  (globalThis as unknown as { __hwSent: unknown[] }).__hwSent = [];

  const env = process.env as Record<string, string | undefined>;
  const origFetch = globalThis.fetch;

  const {
    shiprocketConfigured,
    resetShiprocketTokenCache,
    generateLabel,
    trackAwb,
    assignAwb,
  } = await import('@/lib/gateways/shiprocket');
  const { shipOrder, manualShip, cancelShipment, applyTrackingUpdate } = await import('@/lib/shipping');
  const { POST: courierWebhookPOST } = await import('@/app/api/webhook/courier/route');

  const withEnv = async (patch: Record<string, string | undefined>, fn: () => Promise<void> | void) => {
    const prev: Record<string, string | undefined> = {};
    for (const k of Object.keys(patch)) {
      prev[k] = env[k];
      if (patch[k] === undefined) delete env[k];
      else env[k] = patch[k];
    }
    try {
      await fn();
    } finally {
      for (const k of Object.keys(patch)) {
        if (prev[k] === undefined) delete env[k];
        else env[k] = prev[k];
      }
    }
  };

  const makeOrder = (overrides: Partial<OrderRow> = {}): OrderRow => {
    const num = orderSeq++;
    const id = `ord_sr_${num}`;
    const row: OrderRow = {
      id,
      orderNumber: num,
      userId: `user_${num}`,
      customerName: 'Asha Rao',
      customerEmail: 'asha@example.com',
      customerPhone: '+919876543210',
      shippingAddr: { name: 'Asha Rao', address: '12 MG Road', city: 'Mumbai', state: 'Maharashtra', pincode: '400001', country: 'IN', phone: '+919876543210' },
      region: 'IN',
      shippingCountry: 'IN',
      subtotal: 2000,
      discount: 0,
      couponCode: null,
      shippingFee: 0,
      codFee: 0,
      totalAmount: 2000,
      currency: 'INR',
      fxRate: null,
      status: 'PAID',
      paymentMethod: 'ONLINE',
      paymentId: `pay_${num}`,
      paymentGateway: 'RAZORPAY',
      gatewayOrderId: `rzp_${num}`,
      idempotencyKey: `idem_${num}`,
      expiresAt: null,
      stockReleased: false,
      paidAt: new Date(),
      refundNeeded: false,
      refundedAmount: 0,
      adminNote: null,
      shiprocketOrderId: null,
      shiprocketShipmentId: null,
      shiprocketStatus: null,
      awb: null,
      courier: null,
      trackingNumber: null,
      trackingUrl: null,
      shippedAt: null,
      deliveredAt: null,
      cancelledAt: null,
      cancelReason: null,
      ip: '203.0.113.5',
      createdAt: new Date(),
      updatedAt: new Date(),
      items: [
        {
          id: `item_${num}`,
          orderId: id,
          productId: 'prod_belt',
          name: 'Bridle Belt',
          size: '32',
          color: 'Tan',
          price: 2000,
          quantity: 1,
          hsnCode: '4203',
          gstRate: 18,
        },
      ],
      ...overrides,
    };
    orders.set(id, row);
    products.set('prod_belt', { id: 'prod_belt', weightGrams: 500, stockCount: 10 });
    return row;
  };

  let fetchCalls: Array<{ path: string; method: string; headers: Record<string, string>; body: unknown }> = [];
  let routeMock: (srPath: string, body: unknown, authHeader: string) => Promise<Response> | Response = () =>
    new Response(JSON.stringify({}), { status: 200 });

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.startsWith('https://apiv2.shiprocket.in/v1/external')) {
      throw new Error(`Blocked unexpected outbound request: ${url}`);
    }
    const srPath = url.slice('https://apiv2.shiprocket.in/v1/external'.length);
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) headers[k] = v;
    }
    let body: unknown = null;
    try {
      body = init?.body ? JSON.parse(String(init.body)) : null;
    } catch {}
    fetchCalls.push({ path: srPath, method: init?.method || 'GET', headers, body });
    return routeMock(srPath, body, headers.Authorization || '');
  };

  const validSrEnv = {
    NODE_ENV: 'production',
    SHIPROCKET_EMAIL: 'api-user@hidewood.in',
    SHIPROCKET_PASSWORD: 'sr_secret_password_123',
    SHIPROCKET_PICKUP_LOCATION: 'Primary',
    SHIPROCKET_PICKUP_PINCODE: '208001',
    SHIPROCKET_WEBHOOK_TOKEN: 'sr_wh_secret_0123456789abcdef',
    APP_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
  };

  try {
    // -------------------------------------------------------
    // 1. AUTHENTICATION TESTS
    // -------------------------------------------------------
    await test('Auth: missing or malformed Shiprocket credentials fail safely without network calls', async () => {
      fetchCalls = [];
      for (const badEnv of [
        { ...validSrEnv, SHIPROCKET_EMAIL: undefined },
        { ...validSrEnv, SHIPROCKET_EMAIL: 'not-an-email' },
        { ...validSrEnv, SHIPROCKET_PASSWORD: '   ' },
        { ...validSrEnv, SHIPROCKET_PICKUP_LOCATION: '' },
      ]) {
        resetShiprocketTokenCache();
        await withEnv(badEnv, async () => {
          assert.equal(shiprocketConfigured(), false);
          const o = makeOrder();
          const res = await shipOrder(o.id);
          assert.equal(res.ok, false);
        });
      }
      assert.equal(fetchCalls.length, 0);
    });

    await test('Auth: login failure (422), timeout, concurrent refresh coalescing, and 401 bounded retry + redaction', async () => {
      resetShiprocketTokenCache();
      fetchCalls = [];

      await withEnv(validSrEnv, async () => {
        // 1. 422 auth error never leaks credentials
        routeMock = () =>
          new Response(
            JSON.stringify({ message: `Invalid creds for ${validSrEnv.SHIPROCKET_EMAIL} pass ${validSrEnv.SHIPROCKET_PASSWORD}` }),
            { status: 422 }
          );
        await assert.rejects(
          () => trackAwb('AWB1'),
          (err: unknown) => {
            assert.ok(err instanceof Error);
            assert.equal(err.message.includes(validSrEnv.SHIPROCKET_PASSWORD), false);
            assert.equal(err.message.includes(validSrEnv.SHIPROCKET_EMAIL), false);
            return true;
          }
        );

        // 2. Concurrent refresh coalescing -> exactly ONE /auth/login
        resetShiprocketTokenCache();
        fetchCalls = [];
        let loginCount = 0;
        routeMock = async (p) => {
          if (p === '/auth/login') {
            loginCount++;
            await new Promise((r) => setTimeout(r, 25));
            return new Response(JSON.stringify({ token: 'tok_coalesced_1' }), { status: 200 });
          }
          return new Response(JSON.stringify({ tracking_data: { shipment_track: [{ current_status: 'IN TRANSIT' }] } }), { status: 200 });
        };
        await Promise.all([trackAwb('AWB1'), trackAwb('AWB2'), trackAwb('AWB3'), trackAwb('AWB4')]);
        assert.equal(loginCount, 1);

        // 3. Expired token triggers bounded single 401 refresh; perpetual 401 never infinite-loops and redacts token
        fetchCalls = [];
        const badTok = 'tok_expired_secret_value';
        let authHits = 0;
        routeMock = (p) => {
          if (p === '/auth/login') {
            authHits++;
            return new Response(JSON.stringify({ token: badTok }), { status: 200 });
          }
          return new Response(JSON.stringify({ message: `Rejected ${badTok}` }), { status: 401 });
        };
        await assert.rejects(
          () => trackAwb('AWB9'),
          (err: unknown) => err instanceof Error && !err.message.includes(badTok) && /401/.test(err.message)
        );
        assert.equal(authHits, 1); // initial token cached, retried once on 401 => 1 re-auth

        // 4. Login timeout fails cleanly
        resetShiprocketTokenCache();
        routeMock = () => {
          throw new DOMException('Aborted timeout', 'AbortError');
        };
        await assert.rejects(() => trackAwb('AWB1'), /Abort/i);
      });
    });

    // -------------------------------------------------------
    // 2. SHIPMENT BOOKING, CONCURRENCY, AMBIGUOUS TIMEOUT & URLS
    // -------------------------------------------------------
    await test('Booking: ineligible orders (PENDING, CANCELLED, REFUNDED, IN_TRANSIT) are rejected with 0 provider calls', async () => {
      resetShiprocketTokenCache();
      fetchCalls = [];
      await withEnv(validSrEnv, async () => {
        for (const st of ['PENDING', 'CANCELLED', 'REFUNDED', 'IN_TRANSIT', 'DELIVERED']) {
          const o = makeOrder({ status: st });
          const r = await shipOrder(o.id);
          assert.equal(r.ok, false, `Status ${st} must be rejected`);
        }
        assert.equal(fetchCalls.length, 0);
      });
    });

    await test('Booking: concurrent shipOrder requests issue exactly ONE Shiprocket order and invoice', async () => {
      resetShiprocketTokenCache();
      fetchCalls = [];
      let createCalls = 0;
      let awbCalls = 0;
      routeMock = async (p) => {
        if (p === '/auth/login') return new Response(JSON.stringify({ token: 'tok_ship_1' }), { status: 200 });
        if (p === '/orders/create/adhoc') {
          createCalls++;
          await new Promise((r) => setTimeout(r, 25));
          return new Response(JSON.stringify({ order_id: 901, shipment_id: 701, status: 'NEW' }), { status: 200 });
        }
        if (p === '/courier/assign/awb') {
          awbCalls++;
          return new Response(JSON.stringify({ awb_assign_status: 1, response: { data: { awb_code: 'AWB901', courier_name: 'Bluedart' } } }), { status: 200 });
        }
        if (p === '/courier/generate/pickup') return new Response(JSON.stringify({ pickup_status: 1 }), { status: 200 });
        if (p === '/courier/generate/label') return new Response(JSON.stringify({ label_url: 'https://labels.example/l.pdf' }), { status: 200 });
        return new Response(JSON.stringify({}), { status: 200 });
      };

      await withEnv(validSrEnv, async () => {
        const o = makeOrder();
        const rs = await Promise.all([shipOrder(o.id), shipOrder(o.id), shipOrder(o.id), shipOrder(o.id)]);
        assert.equal(rs.filter((r) => r.ok).length, 1);
        assert.equal(createCalls, 1);
        assert.equal(awbCalls, 1);
        const saved = orders.get(o.id)!;
        assert.equal(saved.status, 'CRAFTING');
        assert.equal(saved.awb, 'AWB901');
        assert.equal(saved.shiprocketStatus, 'NEW');
        assert.equal(invoices.filter((i) => i.orderId === o.id).length, 1);
      });
    });

    await test('Booking: ambiguous timeout on createDomesticOrder warns admin, records SHIPROCKET_TIMEOUT, and releases lock', async () => {
      resetShiprocketTokenCache();
      fetchCalls = [];
      let createAttempts = 0;
      routeMock = (p) => {
        if (p === '/auth/login') return new Response(JSON.stringify({ token: 'tok_to' }), { status: 200 });
        if (p === '/orders/create/adhoc') {
          createAttempts++;
          throw new DOMException('Request aborted due to timeout', 'AbortError');
        }
        return new Response(JSON.stringify({}), { status: 200 });
      };

      await withEnv(validSrEnv, async () => {
        const o = makeOrder();
        const res = await shipOrder(o.id);
        assert.equal(res.ok, false);
        assert.equal(createAttempts, 1, 'Must never blindly auto-retry POST /orders/create/adhoc');
        if (!res.ok) assert.match(res.error, /timed out.*Verify in Shiprocket/i);
        const saved = orders.get(o.id)!;
        assert.equal(saved.shiprocketOrderId, null);
        assert.equal(saved.shiprocketStatus, null);
        assert.equal(events.some((e) => e.orderId === o.id && e.type === 'SHIPROCKET_TIMEOUT'), true);
      });
    });

    await test('Booking: missing/malformed AWB fails cleanly and safe retry recovers without creating duplicate order', async () => {
      resetShiprocketTokenCache();
      let createCount = 0;
      let awbSuccess = false;
      routeMock = (p) => {
        if (p === '/auth/login') return new Response(JSON.stringify({ token: 'tok_retry' }), { status: 200 });
        if (p === '/orders/create/adhoc') {
          createCount++;
          return new Response(JSON.stringify({ order_id: 902, shipment_id: 702 }), { status: 200 });
        }
        if (p === '/courier/assign/awb') {
          if (!awbSuccess) return new Response(JSON.stringify({ awb_assign_status: 1, response: { data: { awb_code: '   ' } } }), { status: 200 });
          return new Response(JSON.stringify({ awb_assign_status: 1, response: { data: { awb_code: 'AWB902', courier_name: 'Delhivery' } } }), { status: 200 });
        }
        if (p === '/courier/generate/pickup') return new Response(JSON.stringify({ pickup_status: 1 }), { status: 200 });
        if (p === '/courier/generate/label') return new Response(JSON.stringify({ label_url: 'javascript:alert(1)' }), { status: 200 });
        return new Response(JSON.stringify({}), { status: 200 });
      };

      await withEnv(validSrEnv, async () => {
        const o = makeOrder();
        const failRes = await shipOrder(o.id);
        assert.equal(failRes.ok, false);
        assert.equal(orders.get(o.id)!.shiprocketOrderId, '902');
        assert.equal(orders.get(o.id)!.awb, null);

        awbSuccess = true;
        const retryRes = await shipOrder(o.id);
        assert.equal(retryRes.ok, true);
        assert.equal(createCount, 1, 'Retry must reuse persisted shiprocketOrderId');
        if (retryRes.ok) {
          assert.equal(retryRes.awb, 'AWB902');
          assert.equal(retryRes.labelUrl, null, 'Unsafe javascript: labelUrl must be stripped to null');
        }
        // Unsafe track_url validation
        assert.equal(await generateLabel(702), null);
        routeMock = () =>
          new Response(JSON.stringify({ tracking_data: { shipment_track: [{ current_status: 'IN TRANSIT' }], track_url: 'javascript:evil()' } }), { status: 200 });
        const trk = await trackAwb('AWB902');
        assert.equal(trk.trackUrl, null);
        await assert.rejects(() => assignAwb(702), /could not assign/);
      });
    });

    // -------------------------------------------------------
    // 3. PICKUP & CANCELLATION TESTS
    // -------------------------------------------------------
    await test('Pickup & Cancel: null/failed pickup never emits premature shipped mail; cancel is idempotent', async () => {
      resetShiprocketTokenCache();
      let pickupResp: unknown = null;
      let cancelCalls = 0;
      routeMock = (p) => {
        if (p === '/auth/login') return new Response(JSON.stringify({ token: 'tok_pk' }), { status: 200 });
        if (p === '/orders/create/adhoc') return new Response(JSON.stringify({ order_id: 903, shipment_id: 703 }), { status: 200 });
        if (p === '/courier/assign/awb') return new Response(JSON.stringify({ awb_assign_status: 1, response: { data: { awb_code: 'AWB903', courier_name: 'Xpress' } } }), { status: 200 });
        if (p === '/courier/generate/pickup') return new Response(JSON.stringify(pickupResp), { status: 200 });
        if (p === '/courier/generate/label') return new Response(JSON.stringify({ label_url: 'https://labels.example/903.pdf' }), { status: 200 });
        if (p === '/orders/cancel') {
          cancelCalls++;
          return new Response(JSON.stringify({ message: 'cancelled' }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      };

      await withEnv(validSrEnv, async () => {
        const o1 = makeOrder();
        pickupResp = { pickup_status: 0 };
        const r1 = await shipOrder(o1.id);
        assert.equal(r1.ok, true);
        assert.equal(notifications.some((n) => n.dedupeKey === `order-shipped:${o1.id}:${orders.get(o1.id)!.awb}`), false);

        const o2 = makeOrder();
        pickupResp = { pickup_status: 1 };
        const r2 = await shipOrder(o2.id);
        assert.equal(r2.ok, true);
        assert.equal(notifications.some((n) => n.dedupeKey === `order-shipped:${o2.id}:${orders.get(o2.id)!.awb}`), true);

        // Idempotent cancellation
        await cancelShipment(o2.id);
        await cancelShipment(o2.id);
        assert.equal(cancelCalls, 1);
        assert.equal(orders.get(o2.id)!.shiprocketStatus, 'CANCELLED');
      });
    });

    // -------------------------------------------------------
    // 4. TRACKING WEBHOOK SECURITY & STATE ORDERING
    // -------------------------------------------------------
    await test('Webhook: enforces token (503/401), rejects malformed JSON, dedupes duplicates, blocks out-of-order regression, redacts logs', async () => {
      await withEnv({ ...validSrEnv, SHIPROCKET_WEBHOOK_TOKEN: undefined }, async () => {
        const r503 = await courierWebhookPOST(
          new Request('https://hidewood.in/api/webhook/courier', { method: 'POST', headers: { 'x-api-key': 'anything' }, body: '{}' })
        );
        assert.equal(r503.status, 503);
      });

      await withEnv(validSrEnv, async () => {
        const r401a = await courierWebhookPOST(new Request('https://hidewood.in/api/webhook/courier', { method: 'POST', body: '{}' }));
        const r401b = await courierWebhookPOST(
          new Request('https://hidewood.in/api/webhook/courier', { method: 'POST', headers: { 'x-api-key': 'wrong' }, body: '{}' })
        );
        assert.equal(r401a.status, 401);
        assert.equal(r401b.status, 401);

        // Malformed payload rejected
        const rBad = await courierWebhookPOST(
          new Request('https://hidewood.in/api/webhook/courier', {
            method: 'POST',
            headers: { 'x-api-key': validSrEnv.SHIPROCKET_WEBHOOK_TOKEN, 'content-type': 'application/json' },
            body: JSON.stringify([null]),
          })
        );
        assert.equal(rBad.status, 400);

        // Unknown shipment safe 200 without crashing
        const rUnk = await courierWebhookPOST(
          new Request('https://hidewood.in/api/webhook/courier', {
            method: 'POST',
            headers: { 'x-api-key': validSrEnv.SHIPROCKET_WEBHOOK_TOKEN, 'content-type': 'application/json' },
            body: JSON.stringify({ awb: 'UNKNOWN_AWB', current_status: 'IN TRANSIT', current_timestamp: '2026-12-23 12:00:00' }),
          })
        );
        assert.equal(rUnk.status, 200);

        // Valid tracking + duplicate idempotency + out-of-order regression block
        const o = makeOrder({ status: 'CRAFTING', awb: 'AWB_WH_1', shiprocketStatus: 'NEW' });
        const payload = { awb: 'AWB_WH_1', order_id: `HW${String(o.orderNumber).padStart(6, '0')}`, current_status: 'DELIVERED', current_timestamp: '2026-12-23 13:00:00' };
        const ok1 = await courierWebhookPOST(
          new Request('https://hidewood.in/api/webhook/courier', {
            method: 'POST',
            headers: { 'x-api-key': validSrEnv.SHIPROCKET_WEBHOOK_TOKEN, 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
        );
        assert.equal(ok1.status, 200);
        assert.equal(orders.get(o.id)!.status, 'DELIVERED');
        const evBeforeDup = events.filter((e) => e.orderId === o.id).length;
        const okDup = await courierWebhookPOST(
          new Request('https://hidewood.in/api/webhook/courier', {
            method: 'POST',
            headers: { 'x-api-key': validSrEnv.SHIPROCKET_WEBHOOK_TOKEN, 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
        );
        assert.equal(okDup.status, 200);
        assert.equal(events.filter((e) => e.orderId === o.id).length, evBeforeDup);

        // Out-of-order stale IN TRANSIT on DELIVERED order must be IGNORED and never overwrite shiprocketStatus
        const outOfOrder = await applyTrackingUpdate({ awb: 'AWB_WH_1', status: 'IN TRANSIT', at: new Date() });
        assert.equal(outOfOrder, 'IGNORED');
        assert.equal(orders.get(o.id)!.status, 'DELIVERED');
        assert.equal(orders.get(o.id)!.shiprocketStatus, 'DELIVERED');

        // Cancelled order ignores late tracking
        const oCan = makeOrder({ status: 'CANCELLED', awb: 'AWB_CAN_1', shiprocketStatus: 'CANCELLED' });
        assert.equal(await applyTrackingUpdate({ awb: 'AWB_CAN_1', status: 'PICKED UP' }), 'IGNORED');
        assert.equal(orders.get(oCan.id)!.status, 'CANCELLED');

        // Error log redaction check
        const errLogs: string[] = [];
        const origErr = console.error;
        console.error = (...a: unknown[]) => errLogs.push(a.map(String).join(' '));
        forceWebhookError = true;
        try {
          const r500 = await courierWebhookPOST(
            new Request('https://hidewood.in/api/webhook/courier', {
              method: 'POST',
              headers: { 'x-api-key': validSrEnv.SHIPROCKET_WEBHOOK_TOKEN, 'content-type': 'application/json' },
              body: JSON.stringify({ awb: 'AWB_WH_1', current_status: 'OUT FOR DELIVERY', current_timestamp: '2026-12-23 14:00:00' }),
            })
          );
          assert.equal(r500.status, 500);
          assert.equal(errLogs.some((l) => l.includes(validSrEnv.SHIPROCKET_WEBHOOK_TOKEN)), false);
        } finally {
          forceWebhookError = false;
          console.error = origErr;
        }
      });
    });

    // -------------------------------------------------------
    // 5. REGIONAL BEHAVIOR (.IN VS .COM / MANUAL SHIP)
    // -------------------------------------------------------
    await test('Regional: international .com / non-IN / non-INR orders never enter Shiprocket; manualShip enforces safe URLs and concurrency', async () => {
      resetShiprocketTokenCache();
      fetchCalls = [];

      await withEnv(validSrEnv, async () => {
        for (const intl of [
          makeOrder({ region: 'GLOBAL', shippingCountry: 'US', currency: 'USD' }),
          makeOrder({ region: 'IN', shippingCountry: 'AE', currency: 'INR' }),
          makeOrder({ region: 'IN', shippingCountry: 'IN', currency: 'USD' }),
        ]) {
          const res = await shipOrder(intl.id);
          assert.equal(res.ok, false);
        }
        assert.equal(fetchCalls.length, 0, 'International/non-INR orders must never invoke Shiprocket API');

        const oGlobal = makeOrder({ region: 'GLOBAL', shippingCountry: 'US', currency: 'USD' });
        const badUrl = await manualShip(oGlobal.id, { courier: 'DHL', awb: 'DHL12345', trackingUrl: 'javascript:alert(1)' });
        assert.equal(badUrl.ok, false);

        const okManual = await manualShip(oGlobal.id, { courier: 'DHL Express', awb: 'DHL12345', trackingUrl: 'https://dhl.com/track/DHL12345' });
        assert.equal(okManual.ok, true);
        const saved = orders.get(oGlobal.id)!;
        assert.equal(saved.status, 'IN_TRANSIT');
        assert.equal(invoices.some((i) => i.orderId === oGlobal.id && i.kind === 'EXPORT_INVOICE'), true);

        // Duplicate manualShip blocked once AWB is assigned
        const dupManual = await manualShip(oGlobal.id, { courier: 'FedEx', awb: 'FDX999' });
        assert.equal(dupManual.ok, false);
      });
    });
  } finally {
    globalThis.fetch = origFetch;
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  assert.equal(passed + failed, 9, `Expected all 9 tests to execute, got ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

let mainDone = false;
process.on('beforeExit', () => {
  if (!mainDone) {
    console.error('Test runner drained before main() completed');
    process.exit(1);
  }
});

main()
  .then(() => {
    mainDone = true;
  })
  .catch((err) => {
    mainDone = true;
    console.error(err);
    process.exit(1);
  });
