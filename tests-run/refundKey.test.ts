import assert from 'node:assert/strict';
import {
  buildOrderRefundIdempotencyKey,
  buildRetryRefundGatewayKey,
  buildReturnRefundIdempotencyKey,
  buildStrayRefundIdempotencyKey,
  isStrayRefundKey,
  isValidRazorpayRefundIdempotencyKey,
  toRazorpayRefundIdempotencyKey,
  RAZORPAY_REFUND_IDEMPOTENCY_RE,
} from '@/lib/refundKey';
import { refundRazorpayPayment } from '@/lib/gateways/razorpay';

let passed = 0;
let failed = 0;

async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err: unknown) {
    failed++;
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`  FAIL  ${name}: ${msg}`);
  }
}

async function main() {
  console.log('\n=== Phase C.3.6 Refund Idempotency Key Unit Tests ===');

  await check('1. All generated keys match Razorpay ^[A-Za-z0-9_-]{10,64}$ with zero colons', () => {
    const keys = [
      buildOrderRefundIdempotencyKey({ orderId: 'cmxrkm1jh0002sho5csfg8z3e', scope: 'full', amountMinor: 9300, activeCount: 0 }),
      buildOrderRefundIdempotencyKey({ orderId: 'cmxrkm1jh0002sho5csfg8z3e', scope: 'partial', amountMinor: 4000, activeCount: 0 }),
      buildOrderRefundIdempotencyKey({ orderId: 'cmxrkm1jh0002sho5csfg8z3e', scope: 'return', returnId: 'ret_123', amountMinor: 6800, activeCount: 1 }),
      buildReturnRefundIdempotencyKey('ret_cmxrkm1jh0002sho5csfg8z3e'),
      buildRetryRefundGatewayKey('refund_full_0123456789abcdef0123456789abcdef', 1),
      buildStrayRefundIdempotencyKey('pay_UD8KdE5LT5aK3A'),
      toRazorpayRefundIdempotencyKey('refund:cmxrkm1jh0002sho5csfg8z3e:order:9300:0'),
    ];
    for (const k of keys) {
      assert.equal(RAZORPAY_REFUND_IDEMPOTENCY_RE.test(k), true, `Invalid key: ${k}`);
      assert.equal(k.includes(':'), false, `Unexpected colon in: ${k}`);
      assert.ok(k.length >= 10 && k.length <= 64, `Unexpected length ${k.length} for ${k}`);
    }
  });

  await check('2. Key generation is deterministic for identical refund operations', () => {
    const a1 = buildOrderRefundIdempotencyKey({ orderId: 'ord_123', scope: 'full', amountMinor: 9300, activeCount: 0 });
    const a2 = buildOrderRefundIdempotencyKey({ orderId: 'ord_123', scope: 'full', amountMinor: 9300, activeCount: 0 });
    assert.equal(a1, a2);
    assert.equal(buildReturnRefundIdempotencyKey('ret_abc'), buildReturnRefundIdempotencyKey('ret_abc'));
    assert.equal(buildRetryRefundGatewayKey(a1, 2), buildRetryRefundGatewayKey(a2, 2));
    assert.equal(buildStrayRefundIdempotencyKey('pay_abc'), buildStrayRefundIdempotencyKey('pay_abc'));
  });

  await check('3. Distinct refund operations and delimiter-adjacent inputs never collide', () => {
    const k1 = buildOrderRefundIdempotencyKey({ orderId: 'a-b', scope: 'partial', returnId: 'c', amountMinor: 100, activeCount: 0 });
    const k2 = buildOrderRefundIdempotencyKey({ orderId: 'a', scope: 'partial', returnId: 'b-c', amountMinor: 100, activeCount: 0 });
    const k3 = buildOrderRefundIdempotencyKey({ orderId: 'ord_1', scope: 'partial', amountMinor: 100, activeCount: 0 });
    const k4 = buildOrderRefundIdempotencyKey({ orderId: 'ord_1', scope: 'partial', amountMinor: 100, activeCount: 1 });
    const k5 = buildOrderRefundIdempotencyKey({ orderId: 'ord_1', scope: 'partial', amountMinor: 200, activeCount: 0 });
    const r1 = buildRetryRefundGatewayKey(k3, 1);
    const r2 = buildRetryRefundGatewayKey(k3, 2);
    const set = new Set([k1, k2, k3, k4, k5, r1, r2]);
    assert.equal(set.size, 7);
  });

  await check('4. Full vs partial vs return scopes are explicitly distinguishable even at identical amounts', () => {
    const full = buildOrderRefundIdempotencyKey({ orderId: 'ord_99', scope: 'full', amountMinor: 5000, activeCount: 0 });
    const partial = buildOrderRefundIdempotencyKey({ orderId: 'ord_99', scope: 'partial', amountMinor: 5000, activeCount: 0 });
    const ret = buildOrderRefundIdempotencyKey({ orderId: 'ord_99', scope: 'return', returnId: null, amountMinor: 5000, activeCount: 0 });
    assert.ok(full.startsWith('refund_full_'));
    assert.ok(partial.startsWith('refund_part_'));
    assert.ok(ret.startsWith('refund_ret_'));
    assert.notEqual(full, partial);
    assert.notEqual(partial, ret);
    assert.notEqual(full, ret);
  });

  await check('5. Retry mapping preserves valid keys and safely maps legacy colon keys', () => {
    const valid = buildOrderRefundIdempotencyKey({ orderId: 'ord_1', scope: 'full', amountMinor: 9300, activeCount: 0 });
    assert.equal(toRazorpayRefundIdempotencyKey(valid), valid);
    const legacy = 'refund:cmxrkm1jh0002sho5csfg8z3e:order:9300:0';
    const mapped = toRazorpayRefundIdempotencyKey(legacy);
    assert.ok(mapped.startsWith('refund_leg_'));
    assert.equal(isValidRazorpayRefundIdempotencyKey(mapped), true);
    assert.equal(toRazorpayRefundIdempotencyKey(legacy), mapped);
    assert.equal(isStrayRefundKey('stray:pay_123'), true);
    assert.equal(isStrayRefundKey(buildStrayRefundIdempotencyKey('pay_123')), true);
    assert.equal(isStrayRefundKey(valid), false);
  });

  await check('6. refundRazorpayPayment fails closed on invalid idempotency keys before issuing HTTP fetch', async () => {
    const origFetch = globalThis.fetch;
    let fetchCalled = false;
    globalThis.fetch = (async () => {
      fetchCalled = true;
      throw new Error('fetch must not be called');
    }) as typeof fetch;
    try {
      assert.throws(() => refundRazorpayPayment('pay_123', 9300, 'refund:ord:order:9300:0'), /Invalid Razorpay refund idempotency key/i);
      assert.throws(() => refundRazorpayPayment('pay_123', 9300, 'too_short'), /Invalid Razorpay refund idempotency key/i);
      assert.equal(fetchCalled, false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main();
