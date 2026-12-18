import crypto from 'crypto';
import { requireEnv } from '../config';
import { GLOBAL_CURRENCIES } from '../currency';
import { isValidRazorpayRefundIdempotencyKey } from '../refundKey';

const API = 'https://api.razorpay.com/v1';
const SUPPORTED_RAZORPAY_CURRENCIES = new Set(['INR', ...GLOBAL_CURRENCIES]);

function authHeader() {
  const id = requireEnv('RAZORPAY_KEY_ID');
  const secret = requireEnv('RAZORPAY_KEY_SECRET');
  return 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64');
}

async function rzp<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: authHeader(), ...(init?.headers || {}) },
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Razorpay ${res.status}: ${data?.error?.description || 'request failed'}`);
  }
  return data as T;
}

export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

export function createRazorpayOrder(
  orderId: string,
  amountMinor: number,
  currency = 'INR',
  notes?: Record<string, string>
) {
  const normalizedCurrency = String(currency || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(normalizedCurrency) || !SUPPORTED_RAZORPAY_CURRENCIES.has(normalizedCurrency)) {
    throw new Error(`Unsupported Razorpay currency: ${currency}`);
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new Error(`Invalid Razorpay amountMinor: ${amountMinor}`);
  }
  return rzp<RazorpayOrder>('/orders', {
    method: 'POST',
    body: JSON.stringify({
      amount: amountMinor,
      currency: normalizedCurrency,
      receipt: orderId, // our order id
      notes: { ...(notes || {}), orderId },
    }),
  });
}

export interface RazorpayPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string; // created | authorized | captured | refunded | failed
  captured: boolean;
}

export const fetchRazorpayPayment = (paymentId: string) => rzp<RazorpayPayment>(`/payments/${encodeURIComponent(paymentId)}`);

export interface RazorpayRefund {
  id: string;
  payment_id: string;
  amount: number;
  status: string; // pending | processed | failed
  notes?: Record<string, string>;
  created_at?: number;
}

/** Refunds a captured payment. Omit amountMinor for a full refund. The idempotency key makes a retried call safe. */
export const refundRazorpayPayment = (paymentId: string, amountMinor?: number, idempotencyKey?: string) => {
  if (idempotencyKey !== undefined && !isValidRazorpayRefundIdempotencyKey(idempotencyKey)) {
    throw new Error('Invalid Razorpay refund idempotency key format');
  }
  return rzp<RazorpayRefund>(`/payments/${encodeURIComponent(paymentId)}/refund`, {
    method: 'POST',
    headers: idempotencyKey ? { 'X-Refund-Idempotency': idempotencyKey } : undefined,
    body: JSON.stringify({
      ...(amountMinor ? { amount: amountMinor } : {}),
      speed: 'normal',
      ...(idempotencyKey ? { notes: { refundKey: idempotencyKey } } : {}),
    }),
  });
};

/** Lists refunds recorded on a captured payment (used to reconcile timed-out refund attempts before retrying). */
export const fetchRazorpayPaymentRefunds = (paymentId: string) =>
  rzp<{ items: RazorpayRefund[] }>(`/payments/${encodeURIComponent(paymentId)}/refunds`);

/** All payments made against one Razorpay order (used to recover an order whose webhook never arrived). */
export const fetchRazorpayOrderPayments = (razorpayOrderId: string) =>
  rzp<{ items: RazorpayPayment[] }>(`/orders/${encodeURIComponent(razorpayOrderId)}/payments`);

function hmacHex(secret: string, data: string) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

function safeHexEqual(a: string, b: string) {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Verifies the signature Razorpay Checkout hands back to the browser after payment. */
export function verifyCheckoutSignature(razorpayOrderId: string, paymentId: string, signature: string) {
  const expected = hmacHex(requireEnv('RAZORPAY_KEY_SECRET'), `${razorpayOrderId}|${paymentId}`);
  return safeHexEqual(expected, signature);
}

/** Verifies the X-Razorpay-Signature header on webhooks (HMAC of the RAW body). */
export function verifyWebhookSignature(rawBody: string, signature: string) {
  const expected = hmacHex(requireEnv('RAZORPAY_WEBHOOK_SECRET'), rawBody);
  return safeHexEqual(expected, signature);
}
