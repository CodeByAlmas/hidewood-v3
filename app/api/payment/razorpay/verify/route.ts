import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { markOrderPaid } from '@/lib/orders';
import { fetchRazorpayPayment, verifyCheckoutSignature } from '@/lib/gateways/razorpay';
import { rateLimit, clientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const schema = z.object({
  orderId: z.string().min(10).max(40).regex(/^[a-z0-9]+$/),
  razorpay_order_id: z.string().max(64),
  razorpay_payment_id: z.string().max(64),
  razorpay_signature: z.string().max(128),
});

/**
 * Called by the browser right after Razorpay Checkout closes successfully.
 * We do NOT trust the browser: (1) verify Razorpay's HMAC signature, (2) ask Razorpay's API for the real payment,
 * (3) markOrderPaid re-checks amount/currency against our own database.
 * The Razorpay webhook does the same, so a closed tab / dropped connection cannot lose a payment.
 */
export async function POST(req: Request) {
  if (!(await rateLimit(`rzp-verify:${clientIp(req.headers)}`, 20, 60_000))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const d = parsed.data;

  try {
    const order = await prisma.order.findUnique({ where: { id: d.orderId } });
    if (!order || order.paymentGateway !== 'RAZORPAY' || order.gatewayOrderId !== d.razorpay_order_id) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    if (!verifyCheckoutSignature(d.razorpay_order_id, d.razorpay_payment_id, d.razorpay_signature)) {
      return NextResponse.json({ error: 'Payment signature mismatch' }, { status: 400 });
    }

    const payment = await fetchRazorpayPayment(d.razorpay_payment_id);
    if (payment.order_id !== d.razorpay_order_id) {
      return NextResponse.json({ error: 'Payment does not belong to this order' }, { status: 400 });
    }
    if (payment.status !== 'captured') {
      // authorized-but-not-captured is finalised by the webhook (payment.captured)
      return NextResponse.json({ status: 'PENDING' }, { status: 202 });
    }

    const result = await markOrderPaid({
      orderId: order.id,
      gateway: 'RAZORPAY',
      paymentId: payment.id,
      amountMinor: payment.amount,
      currency: payment.currency,
    });
    if (result === 'NOT_FOUND') return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    // LATE_REFUNDED: the session had expired and the item sold out meanwhile, so the money is being returned, not kept.
    // REVIEW: the amount did not match; the shop owner checks it by hand. Everything else means the order is paid.
    const status = result === 'REVIEW' ? 'REVIEW' : result === 'LATE_REFUNDED' ? 'REFUNDING' : 'PAID';
    return NextResponse.json({ status, orderId: order.id });
  } catch (e) {
    console.error('Razorpay verify error', (e as Error)?.message || 'verify error');
    // The webhook will still confirm the payment; tell the browser to keep polling the order status
    return NextResponse.json({ status: 'PENDING' }, { status: 202 });
  }
}
