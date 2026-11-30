import { NextResponse, after } from 'next/server';
import { prisma } from '@/lib/prisma';
import { config, siteUrl } from '@/lib/config';
import { getRegion } from '@/lib/region';
import { resolveCurrency } from '@/lib/currency';
import { buildQuote, QuoteError } from '@/lib/pricing';
import { checkoutSchema, addressSchema, addressToShipping, firstError } from '@/lib/validate';
import { rateLimit, clientIp } from '@/lib/rateLimit';
import { getUserFromRequest } from '@/lib/auth/session';
import { placeOrder, CheckoutError } from '@/lib/checkout';
import { cancelUnpaid } from '@/lib/orders';
import { notifyOrderPlaced } from '@/lib/notify/events';
import { createStripeSession, getStripe } from '@/lib/gateways/stripe';
import { createRazorpayOrder } from '@/lib/gateways/razorpay';
import { checkServiceability } from '@/lib/gateways/shiprocket';
import { orderLabel } from '@/lib/format';

export const dynamic = 'force-dynamic';

const fail = (error: string, status = 400, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status });

/** Builds the response the browser needs to continue with an order that already exists (also used for safe retries). */
async function respondFor(order: any): Promise<NextResponse> {
  if (['PAID', 'COD_PLACED', 'CRAFTING', 'IN_TRANSIT', 'DELIVERED'].includes(order.status)) {
    return NextResponse.json({ alreadyPlaced: true, orderId: order.id, gateway: order.paymentGateway });
  }
  if (order.status !== 'PENDING' || !order.gatewayOrderId) {
    return fail('This payment attempt has expired. Please try again.', 409, { retry: true });
  }
  if (order.paymentGateway === 'STRIPE') {
    const session = await getStripe().checkout.sessions.retrieve(order.gatewayOrderId);
    if (session.status === 'open' && session.url) {
      return NextResponse.json({ gateway: 'STRIPE', sessionUrl: session.url, orderId: order.id });
    }
    return fail('This payment attempt has expired. Please try again.', 409, { retry: true });
  }
  if (order.paymentGateway === 'RAZORPAY') {
    return NextResponse.json({
      gateway: 'RAZORPAY',
      orderId: order.id,
      razorpayOrderId: order.gatewayOrderId,
      keyId: process.env.RAZORPAY_KEY_ID,
      amount: Math.round(order.totalAmount * 100),
      currency: 'INR',
      prefill: { name: order.customerName, email: order.customerEmail, contact: order.customerPhone },
    });
  }
  return fail('Unexpected order state.', 409, { retry: true });
}

export async function POST(req: Request) {
  const ip = clientIp(req.headers);
  if (!(await rateLimit(`checkout:ip:${ip}`, 30, 60_000))) {
    return fail('Too many attempts. Please wait a minute and try again.', 429);
  }

  try {
    // ---- 0. Orders need a logged-in customer ------------------------------------------------------
    const user = await getUserFromRequest(req);
    if (!user) return fail('Please log in to place your order.', 401, { loginRequired: true });
    if (!(await rateLimit(`checkout:user:${user.id}`, 10, 60_000))) {
      return fail('Too many attempts. Please wait a minute and try again.', 429);
    }

    // ---- 1. Parse + validate EVERYTHING the browser sent ------------------------------------------
    const key = req.headers.get('idempotency-key') || '';
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) return fail('Missing checkout reference. Please refresh and try again.');

    const parsed = checkoutSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return fail(firstError(parsed.error));
    const { items, paymentMethod } = parsed.data;

    // Which store is this? Decided by the domain the request came to, never by the request body.
    const region = getRegion(req.headers);

    // Address: a saved address of THIS customer, or one typed in the form. Both are validated the same way.
    let rawAddress: unknown = parsed.data.shippingDetails;
    if (parsed.data.addressId) {
      const saved = await prisma.address.findFirst({ where: { id: parsed.data.addressId, userId: user.id } });
      if (!saved) return fail('That saved address was not found. Please choose another one.');
      rawAddress = addressToShipping(saved);
    }
    const addr = addressSchema(region).safeParse(rawAddress);
    if (!addr.success) return fail(firstError(addr.error));
    const shipping = addr.data;
    const currency = resolveCurrency(region, parsed.data.currency);

    // ---- 2. Safe retry: same key => same order, never a second charge ----------------------------
    const existing = await prisma.order.findUnique({ where: { idempotencyKey: key } });
    if (existing) {
      if (existing.userId !== user.id) return fail('Invalid checkout reference.', 409, { retry: true });
      return respondFor(existing);
    }

    // ---- 3. Serviceability (India) ---------------------------------------------------------------
    if (region === 'IN') {
      const ok = await checkServiceability(shipping.pincode, paymentMethod === 'COD');
      if (ok === false) {
        return fail(
          paymentMethod === 'COD'
            ? 'Cash on Delivery is not available for this PIN code. Please pay online.'
            : 'We cannot deliver to this PIN code yet.',
          400,
          { code: paymentMethod === 'COD' ? 'COD_UNSERVICEABLE' : 'UNSERVICEABLE' }
        );
      }
    }

    // ---- 4. Price everything on the server ---------------------------------------------------------
    const quote = await buildQuote({
      items,
      region,
      currency,
      country: shipping.country,
      paymentMethod,
      userId: user.id,
      couponCode: parsed.data.couponCode,
      couponMode: 'strict',
    });

    // ---- 5. Create order + hold stock + consume coupon, atomically ---------------------------------
    const isCod = paymentMethod === 'COD';
    const gateway = isCod ? 'COD' : region === 'IN' ? 'RAZORPAY' : 'STRIPE';
    const { order, created } = await placeOrder({ user, region, quote, shipping, paymentMethod, gateway, key, ip });
    if (!created) return respondFor(order);

    // Remember the customer's details (never overwrites what they already saved)
    await prisma.user
      .updateMany({ where: { id: user.id, name: null }, data: { name: shipping.name } })
      .catch(() => {});
    if (parsed.data.saveAddress && !parsed.data.addressId) {
      prisma.address
        .findFirst({ where: { userId: user.id, postalCode: shipping.pincode, line1: shipping.address.slice(0, 120) } })
        .then(async (dup) => {
          if (dup) return;
          const count = await prisma.address.count({ where: { userId: user.id } });
          if (count >= 10) return;
          await prisma.address.create({
            data: {
              userId: user.id,
              fullName: shipping.name,
              phone: shipping.phone,
              line1: shipping.address.slice(0, 120),
              city: shipping.city,
              state: shipping.state,
              postalCode: shipping.pincode,
              country: shipping.country,
              isDefault: count === 0,
            },
          });
        })
        .catch(() => {});
    }

    if (isCod) {
      try {
        after(() => notifyOrderPlaced(order.id).catch((e) => console.error('notify failed', e?.message)));
      } catch {
        void notifyOrderPlaced(order.id).catch(() => {});
      }
      return NextResponse.json({ gateway: 'COD', orderId: order.id });
    }

    // ---- 6. Hand over to the payment gateway -----------------------------------------------------
    try {
      if (gateway === 'RAZORPAY') {
        const rz = await createRazorpayOrder(order.id, quote.totalMinor);
        await prisma.order.update({ where: { id: order.id }, data: { gatewayOrderId: rz.id } });
        return NextResponse.json({
          gateway: 'RAZORPAY',
          orderId: order.id,
          razorpayOrderId: rz.id,
          keyId: process.env.RAZORPAY_KEY_ID,
          amount: quote.totalMinor,
          currency: 'INR',
          prefill: { name: shipping.name, email: user.email, contact: shipping.phone },
        });
      }

      const session = await createStripeSession({
        orderId: order.id,
        orderLabel: orderLabel(order.orderNumber),
        email: user.email,
        currency: quote.currency.toLowerCase(),
        baseUrl: siteUrl(region),
        lines: quote.lines.map((l) => ({
          name: `${l.name} (Size: ${l.size})`,
          image: l.image,
          unitMinor: l.unitMinor,
          quantity: l.quantity,
        })),
        extras: [{ name: 'International Shipping', amountMinor: quote.shippingMinor }],
        discountMinor: quote.discountMinor,
        expiresInMinutes: config.checkoutSessionMinutes,
        shipping: {
          name: shipping.name,
          phone: shipping.phone,
          address: {
            line1: shipping.address.slice(0, 200),
            city: shipping.city,
            ...(shipping.state ? { state: shipping.state } : {}),
            postal_code: shipping.pincode,
            country: shipping.country,
          },
        },
      });
      await prisma.order.update({ where: { id: order.id }, data: { gatewayOrderId: session.id } });
      return NextResponse.json({ gateway: 'STRIPE', sessionUrl: session.url, orderId: order.id });
    } catch (gwErr) {
      console.error('Payment gateway error for order', order.id, gwErr);
      await cancelUnpaid(order.id, 'GATEWAY_ERROR'); // gives the stock + coupon back immediately
      return fail('Payment service is unavailable right now. Please try again in a minute.', 502, { retry: true });
    }
  } catch (e) {
    if (e instanceof QuoteError) return fail(e.message, e.status, e.code ? { code: e.code } : {});
    if (e instanceof CheckoutError) return fail(e.message, e.status, e.code ? { code: e.code } : {});
    console.error('Checkout error:', e);
    return fail('Something went wrong while starting your payment. You have not been charged. Please try again.', 500, {
      retry: true,
    });
  }
}
