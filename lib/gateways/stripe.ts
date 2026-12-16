import Stripe from 'stripe';
import { requireEnv } from '../config';

let client: Stripe | null = null;
export function getStripe(): Stripe {
  if (!client) client = new Stripe(requireEnv('STRIPE_SECRET_KEY'));
  return client;
}

export interface StripeOrderInput {
  orderId: string;
  orderLabel: string;
  email: string;
  currency: string; // lowercase iso
  baseUrl: string;
  lines: { name: string; image: string; unitMinor: number; quantity: number }[];
  extras: { name: string; amountMinor: number }[]; // shipping etc.
  discountMinor?: number; // coupon: applied as a one-off Stripe coupon so line items stay at their real price
  expiresInMinutes: number;
  /**
   * Export-of-goods compliance (RBI / Stripe India): every cross-border payment must carry the buyer's name,
   * billing address, a description of what was bought and the shipping address with country.
   */
  shipping: {
    name: string;
    phone?: string;
    address: { line1: string; line2?: string; city: string; state?: string; postal_code: string; country: string };
  };
}

const absolute = (img: string, baseUrl: string) =>
  img.startsWith('https://') ? img : img.startsWith('/') ? `${baseUrl}${img}` : '';

export async function createStripeSession(i: StripeOrderInput) {
  const stripe = getStripe();
  const line_items: Stripe.Checkout.SessionCreateParams.LineItem[] = i.lines.map((l) => {
    const img = absolute(l.image, i.baseUrl);
    return {
      price_data: {
        currency: i.currency,
        product_data: { name: l.name, ...(img.startsWith('https://') ? { images: [img] } : {}) },
        unit_amount: l.unitMinor,
      },
      quantity: l.quantity,
    };
  });
  for (const e of i.extras) {
    if (e.amountMinor > 0) {
      line_items.push({
        price_data: { currency: i.currency, product_data: { name: e.name }, unit_amount: e.amountMinor },
        quantity: 1,
      });
    }
  }

  // A one-off coupon (amount off) keeps the displayed line prices honest and the Stripe total equal to ours.
  let discounts: Stripe.Checkout.SessionCreateParams.Discount[] | undefined;
  if (i.discountMinor && i.discountMinor > 0) {
    const coupon = await stripe.coupons.create(
      { amount_off: i.discountMinor, currency: i.currency, duration: 'once', max_redemptions: 1, name: 'Discount', metadata: { orderId: i.orderId } },
      { idempotencyKey: `coupon-${i.orderId}` }
    );
    discounts = [{ coupon: coupon.id }];
  }

  return stripe.checkout.sessions.create(
    {
      mode: 'payment',
      payment_method_types: ['card'],
      customer_email: i.email,
      client_reference_id: i.orderId,
      line_items,
      ...(discounts ? { discounts } : {}),
      billing_address_collection: 'required',
      expires_at: Math.floor(Date.now() / 1000) + i.expiresInMinutes * 60,
      success_url: `${i.baseUrl}/order/success?orderId=${i.orderId}`,
      cancel_url: `${i.baseUrl}/order/failed?orderId=${i.orderId}`,
      metadata: { orderId: i.orderId, orderLabel: i.orderLabel },
      payment_intent_data: {
        metadata: { orderId: i.orderId, orderLabel: i.orderLabel },
        description: `Hidewood order ${i.orderLabel} - handcrafted leather goods`,
        shipping: { name: i.shipping.name, phone: i.shipping.phone, address: i.shipping.address },
      },
    },
    // Same order => same Stripe session even if our request is retried
    { idempotencyKey: `checkout-${i.orderId}` }
  );
}

/** Refund (full when amountMinor is omitted). The idempotency key makes a retried call safe. */
export async function refundStripePayment(paymentIntentId: string, amountMinor?: number, idempotencyKey?: string) {
  return getStripe().refunds.create(
    {
      payment_intent: paymentIntentId,
      ...(amountMinor ? { amount: amountMinor } : {}),
      ...(idempotencyKey ? { metadata: { refundKey: idempotencyKey } } : {}),
    },
    idempotencyKey ? { idempotencyKey } : undefined
  );
}

/** Retrieves a PaymentIntent (used to check actual captured amount/currency on PAYMENT_REVIEW refunds). */
export async function retrieveStripePaymentIntent(paymentIntentId: string) {
  return getStripe().paymentIntents.retrieve(paymentIntentId);
}

/** Lists refunds created for a PaymentIntent (used to reconcile timed-out refund calls before retrying). */
export async function listStripePaymentRefunds(paymentIntentId: string) {
  return getStripe().refunds.list({ payment_intent: paymentIntentId, limit: 100 });
}

/** Looks a Checkout Session up again (used to recover an order whose webhook was missed). */
export async function retrieveStripeSession(sessionId: string) {
  return getStripe().checkout.sessions.retrieve(sessionId);
}
