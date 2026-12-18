import crypto from 'crypto';

/**
 * Razorpay requires X-Refund-Idempotency keys to be at least 10 characters and
 * contain only alphanumeric characters, underscores, and hyphens.
 * Keeping generated keys at 38-44 chars satisfies both Razorpay's minimum (10)
 * and conservative gateway header/storage bounds (<= 64).
 */
export const RAZORPAY_REFUND_IDEMPOTENCY_RE = /^[A-Za-z0-9_-]{10,64}$/;

export type RefundKeyScope = 'full' | 'partial' | 'return';

function shortHash(parts: unknown[]): string {
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
}

export function isValidRazorpayRefundIdempotencyKey(key: string): boolean {
  return RAZORPAY_REFUND_IDEMPOTENCY_RE.test(key);
}

/**
 * Deterministic, delimiter-collision-resistant refund idempotency key for order/partial/return refunds.
 * Uses length-delimited JSON tuples hashed via SHA-256 (128-bit prefix) with explicit scope prefixes.
 */
export function buildOrderRefundIdempotencyKey(params: {
  orderId: string;
  scope: RefundKeyScope;
  returnId?: string | null;
  amountMinor: number;
  activeCount: number;
}): string {
  const prefix =
    params.scope === 'full' ? 'refund_full' : params.scope === 'return' ? 'refund_ret' : 'refund_part';
  const digest = shortHash([
    'v1',
    params.scope,
    params.orderId,
    params.returnId ?? null,
    params.amountMinor,
    params.activeCount,
  ]);
  return `${prefix}_${digest}`;
}

export function buildReturnRefundIdempotencyKey(returnId: string): string {
  return `refund_ret_${shortHash(['v1', 'return-direct', returnId])}`;
}

export function buildRetryRefundGatewayKey(baseKey: string, retrySeq: number): string {
  return `refund_rty_${shortHash(['v1', 'retry', baseKey, retrySeq])}`;
}

export function buildStrayRefundIdempotencyKey(paymentId: string): string {
  return `stray_${shortHash(['v1', 'stray', paymentId])}`;
}

/** Supports both new `stray_` keys and pre-existing `stray:` rows cleanly. */
export function isStrayRefundKey(idempotencyKey: string): boolean {
  return idempotencyKey.startsWith('stray_') || idempotencyKey.startsWith('stray:');
}

/** Ensures keys sent to Razorpay's X-Refund-Idempotency header always conform to provider rules, including legacy failed-row retries. */
export function toRazorpayRefundIdempotencyKey(key: string): string {
  if (isValidRazorpayRefundIdempotencyKey(key)) return key;
  return `refund_leg_${shortHash(['v1', 'legacy-map', key])}`;
}
