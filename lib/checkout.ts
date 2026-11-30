import type { Order } from '@prisma/client';
import { prisma } from './prisma';
import { config, type Region } from './config';
import { reserveStock } from './stock';
import { CouponError, redeemCoupon } from './coupons';
import { addEvent } from './orderCore';
import { minorToMajor, type Quote } from './pricing';
import type { ShippingDetails } from './validate';
import type { SessionUser } from './auth/session';

export class CheckoutError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Creates the order, holds the stock and consumes the coupon in ONE database transaction.
 * Either everything happens or nothing does - there is no half-created order and no stock that is lost.
 * A per-customer advisory lock serialises one customer's checkouts, which is what makes the COD limits and the
 * per-user coupon limit race-free (two tabs cannot both slip under the limit).
 */
export async function placeOrder(p: {
  user: SessionUser;
  region: Region;
  quote: Quote;
  shipping: ShippingDetails;
  paymentMethod: 'ONLINE' | 'COD';
  gateway: 'RAZORPAY' | 'STRIPE' | 'COD';
  key: string;
  ip: string | null;
}): Promise<{ order: Order; created: boolean }> {
  const { user, quote, shipping } = p;
  const isCod = p.paymentMethod === 'COD';

  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${'order:' + user.id}))`;

      const existing = await tx.order.findUnique({ where: { idempotencyKey: p.key } });
      if (existing) {
        if (existing.userId !== user.id) throw new CheckoutError('Invalid checkout reference.', 409);
        return { order: existing, created: false };
      }

      if (isCod) {
        const fresh = await tx.user.findUnique({ where: { id: user.id }, select: { codBlocked: true, codFailures: true, isBlocked: true } });
        if (!fresh || fresh.isBlocked) throw new CheckoutError('Your account cannot place orders. Please contact support.', 403);
        if (fresh.codBlocked || fresh.codFailures >= config.codMaxFailures) {
          throw new CheckoutError('Cash on Delivery is not available for your account right now. Please pay online.', 403, 'COD_BLOCKED');
        }
        const verified = await tx.verifiedPhone.findUnique({ where: { userId_phone: { userId: user.id, phone: shipping.phone } } });
        if (!verified) throw new CheckoutError('Please verify your mobile number with the OTP to use Cash on Delivery.', 403, 'COD_PHONE_UNVERIFIED');
        const open = await tx.order.count({ where: { userId: user.id, paymentMethod: 'COD', status: { in: ['COD_PLACED', 'CRAFTING', 'IN_TRANSIT'] } } });
        if (open >= config.codMaxOpenOrders) {
          throw new CheckoutError(`You already have ${open} Cash on Delivery order${open > 1 ? 's' : ''} on the way. Please wait for ${open > 1 ? 'them' : 'it'} to be delivered, or pay online.`, 403, 'COD_LIMIT');
        }
        const today = await tx.order.count({ where: { userId: user.id, paymentMethod: 'COD', createdAt: { gt: new Date(Date.now() - 24 * 3600_000) } } });
        if (today >= config.codMaxPerDay) {
          throw new CheckoutError('You have reached the daily limit for Cash on Delivery orders. Please pay online or try again tomorrow.', 403, 'COD_LIMIT');
        }
      }

      const order = await tx.order.create({
        data: {
          userId: user.id,
          customerName: shipping.name,
          customerEmail: user.email,
          customerPhone: shipping.phone,
          shippingAddr: shipping,
          region: p.region,
          shippingCountry: shipping.country,
          subtotal: minorToMajor(quote.subtotalMinor),
          discount: minorToMajor(quote.discountMinor),
          couponCode: quote.coupon?.code ?? null,
          shippingFee: minorToMajor(quote.shippingMinor),
          codFee: minorToMajor(quote.codFeeMinor),
          totalAmount: minorToMajor(quote.totalMinor),
          currency: quote.currency,
          fxRate: quote.fxRate,
          paymentMethod: p.paymentMethod,
          paymentGateway: p.gateway,
          status: isCod ? 'COD_PLACED' : 'PENDING',
          idempotencyKey: p.key,
          expiresAt: isCod ? null : new Date(Date.now() + config.orderHoldMinutes * 60_000),
          ip: p.ip && p.ip !== 'unknown' ? p.ip : null,
          items: {
            create: quote.lines.map((l) => ({
              productId: l.productId,
              name: l.name,
              size: l.size,
              color: l.color,
              price: minorToMajor(l.unitMinor),
              quantity: l.quantity,
              image: l.image || null,
              hsnCode: l.hsnCode,
              gstRate: l.gstRate,
            })),
          },
        },
      });

      const held = await reserveStock(tx, quote.lines.map((l) => ({ productId: l.productId, size: l.size, quantity: l.quantity })));
      if (!held.ok) {
        const line = quote.lines.find((l) => l.productId === held.productId && l.size === held.size);
        throw new CheckoutError(`Sorry - "${line?.name ?? 'an item'}"${line ? ` (${line.size})` : ''} just sold out. Please update your bag.`, 409, 'SOLD_OUT');
      }

      if (quote.coupon) {
        try {
          await redeemCoupon(tx, { couponId: quote.coupon.couponId, orderId: order.id, userId: user.id, amountMinor: quote.discountMinor });
        } catch (e) {
          if (e instanceof CouponError) throw new CheckoutError(e.message, 409, 'COUPON');
          throw e;
        }
      }

      await addEvent(tx, order.id, 'PLACED', 'Order placed', { dedupeKey: 'placed' });
      if (isCod) await addEvent(tx, order.id, 'COD_CONFIRMED', 'Confirmed - pay in cash when it arrives', { dedupeKey: 'cod-confirmed' });
      return { order, created: true };
    },
    { timeout: 20_000, maxWait: 10_000 }
  );
}
