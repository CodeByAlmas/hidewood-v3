import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { getStripe } from '@/lib/gateways/stripe';
import { cancelUnpaid, firstTimeEvent, forgetEvent, markOrderPaid } from '@/lib/orders';
import { failRefund, recordGatewayRefund } from '@/lib/refunds';

export const dynamic = 'force-dynamic';

/**
 * Stripe -> us. Rules:
 *  - signature must verify (raw body) or we do nothing
 *  - signature OK + our DB failed  => HTTP 500 so Stripe retries for up to 3 days (server-down-during-payment case)
 *  - an event we already processed => 200 and ignored
 */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !process.env.STRIPE_SECRET_KEY) {
    console.error('CRITICAL: Stripe env vars missing');
    return NextResponse.json({ error: 'Not configured' }, { status: 500 });
  }

  const raw = await req.text();
  const signature = req.headers.get('stripe-signature') || '';
  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(raw, signature, secret);
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  try {
    if (!(await firstTimeEvent(event.id, 'stripe', event.type))) {
      return NextResponse.json({ received: true, duplicate: true });
    }
    const type = event.type as string;

    if (type === 'checkout.session.completed' || type === 'checkout.session.async_payment_succeeded') {
      const s = event.data.object as Stripe.Checkout.Session;
      const orderId = s.metadata?.orderId || s.client_reference_id;
      if (orderId && s.payment_status === 'paid') {
        const paymentId = typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id || s.id;
        await markOrderPaid({ orderId, gateway: 'STRIPE', paymentId, amountMinor: s.amount_total ?? -1, currency: s.currency ?? '' });
      }
    } else if (type === 'checkout.session.expired') {
      const s = event.data.object as Stripe.Checkout.Session;
      const orderId = s.metadata?.orderId || s.client_reference_id;
      if (orderId) await cancelUnpaid(orderId, 'PAYMENT_EXPIRED'); // gives the stock + coupon back at once
    } else if (type === 'refund.created' || type === 'refund.updated') {
      const rf = event.data.object as unknown as Stripe.Refund;
      const pi = typeof rf.payment_intent === 'string' ? rf.payment_intent : rf.payment_intent?.id;
      if (rf.id && pi) {
        await recordGatewayRefund({ gateway: 'STRIPE', paymentId: pi, gatewayRefundId: rf.id, amountMinor: rf.amount, processed: rf.status === 'succeeded' });
        if (rf.status === 'failed' || rf.status === 'canceled') await failRefund(rf.id, `Stripe refund ${rf.status}`);
      }
    } else if (type === 'refund.failed') {
      const rf = event.data.object as unknown as Stripe.Refund;
      if (rf.id) await failRefund(rf.id, 'Stripe reported that the refund failed');
    }
    // payment_intent.payment_failed is intentionally NOT cancelling the order: the customer can retry the
    // card on the same Stripe page. The order is cancelled only when the session expires.

    return NextResponse.json({ received: true });
  } catch (e) {
    console.error('Stripe webhook processing error', e);
    await forgetEvent(event.id); // so Stripe's retry is processed, not skipped as a duplicate
    return NextResponse.json({ error: 'Temporary failure' }, { status: 500 });
  }
}
