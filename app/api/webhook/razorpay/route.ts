import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { addEvent, firstTimeEvent, forgetEvent, markOrderPaid } from '@/lib/orders';
import { failRefund, recordGatewayRefund } from '@/lib/refunds';
import { verifyWebhookSignature } from '@/lib/gateways/razorpay';

export const dynamic = 'force-dynamic';

/**
 * Razorpay -> us.
 *  - signature (raw body) must verify, otherwise nothing happens
 *  - signature OK + our database failed => HTTP 500 so Razorpay retries (this is the "server was down while the customer paid" case)
 *  - an event we already processed => 200 and ignored
 * Events used: payment.captured / order.paid (money received), payment.failed (diagnostics), refund.processed / refund.failed.
 */
export async function POST(req: Request) {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET || !process.env.RAZORPAY_KEY_SECRET) {
    console.error('CRITICAL: Razorpay env vars missing');
    return NextResponse.json({ error: 'Not configured' }, { status: 500 });
  }

  const raw = await req.text();
  const signature = req.headers.get('x-razorpay-signature') || '';
  if (!signature || !verifyWebhookSignature(raw, signature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  let event: any;
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Bad payload' }, { status: 400 });
  }

  const eventId =
    req.headers.get('x-razorpay-event-id') ||
    `${event.event}:${event.payload?.refund?.entity?.id || event.payload?.payment?.entity?.id}`;

  try {
    if (!(await firstTimeEvent(eventId, 'razorpay', String(event.event)))) {
      return NextResponse.json({ received: true, duplicate: true });
    }

    if (event.event === 'payment.captured' || event.event === 'order.paid') {
      const pay = event.payload?.payment?.entity;
      if (pay?.order_id && pay.status === 'captured') {
        const order = await prisma.order.findUnique({ where: { gatewayOrderId: pay.order_id }, select: { id: true } });
        if (order) {
          await markOrderPaid({ orderId: order.id, gateway: 'RAZORPAY', paymentId: pay.id, amountMinor: pay.amount, currency: pay.currency });
        }
      }
    } else if (event.event === 'payment.failed') {
      const pay = event.payload?.payment?.entity;
      if (pay?.order_id) {
        const order = await prisma.order.findUnique({ where: { gatewayOrderId: pay.order_id }, select: { id: true } });
        if (order) {
          await addEvent(prisma, order.id, 'PAYMENT_FAILED', 'A payment attempt failed', {
            visible: false,
            detail: String(pay.error_description || pay.error_reason || 'unknown').slice(0, 200),
            dedupeKey: `pf:${pay.id}`,
          });
        }
      }
      // the customer can retry on the same Razorpay order - nothing to cancel here
    } else if (event.event === 'refund.processed' || event.event === 'refund.created') {
      const rf = event.payload?.refund?.entity;
      if (rf?.id && rf.payment_id) {
        await recordGatewayRefund({
          gateway: 'RAZORPAY',
          paymentId: rf.payment_id,
          gatewayRefundId: rf.id,
          amountMinor: rf.amount,
          processed: event.event === 'refund.processed' || rf.status === 'processed',
        });
      }
    } else if (event.event === 'refund.failed') {
      const rf = event.payload?.refund?.entity;
      if (rf?.id) await failRefund(rf.id, 'Razorpay reported that the refund failed');
    }

    return NextResponse.json({ received: true });
  } catch (e) {
    console.error('Razorpay webhook processing error', e);
    await forgetEvent(eventId);
    return NextResponse.json({ error: 'Temporary failure' }, { status: 500 });
  }
}
