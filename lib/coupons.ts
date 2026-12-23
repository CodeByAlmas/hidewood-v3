import type { Prisma } from '@prisma/client';
import type { prisma } from './prisma';
import { usdToMinor } from './currency';
import type { Region } from './config';

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

export class CouponError extends Error {}

export const normalizeCoupon = (c: unknown) => (typeof c === 'string' ? c.trim().toUpperCase() : '');
export const isCouponFormat = (c: string) => /^[A-Z0-9_-]{3,32}$/.test(c);

export interface CouponResult {
  couponId: string;
  code: string;
  discountMinor: number;
}

/** Checks a coupon against the cart. Throws CouponError with a customer-friendly message. Does NOT consume it. */
export async function evaluateCoupon(
  db: Db,
  p: {
    code: string;
    region: Region;
    currency: string;
    subtotalMinor: number;
    subtotalUsdMinor: number;
    userId: string | null;
    rates: Record<string, number>;
  }
): Promise<CouponResult> {
  const code = normalizeCoupon(p.code);
  if (!isCouponFormat(code)) throw new CouponError('This coupon code is not valid.');
  const c = await db.coupon.findUnique({ where: { code } });
  const now = new Date();
  if (!c || !c.active) throw new CouponError('This coupon code is not valid.');
  if (c.startsAt && c.startsAt > now) throw new CouponError('This coupon is not active yet.');
  if (c.expiresAt && c.expiresAt < now) throw new CouponError('This coupon has expired.');
  if (c.regions.length > 0 && !c.regions.includes(p.region)) throw new CouponError('This coupon is not valid on this store.');
  if (c.usageLimit !== null && c.usedCount >= c.usageLimit) throw new CouponError('This coupon has been fully redeemed.');

  const min = p.region === 'IN' ? c.minSubtotalInr : c.minSubtotalUsd;
  const subtotalForMin = p.region === 'IN' ? p.subtotalMinor : p.subtotalUsdMinor;
  if (min && subtotalForMin < Math.round(min * 100)) {
    throw new CouponError(`Add items worth ${p.region === 'IN' ? '₹' : '$'}${min} or more to use this coupon.`);
  }

  if (p.userId && c.perUserLimit > 0) {
    const used = await db.couponRedemption.count({ where: { couponId: c.id, userId: p.userId, releasedAt: null } });
    if (used >= c.perUserLimit) throw new CouponError('You have already used this coupon.');
  }

  let discount = 0;
  if (c.type === 'PERCENT') {
    if (!c.percent || c.percent <= 0 || c.percent > 100) throw new CouponError('This coupon is not valid.');
    discount = Math.floor((p.subtotalMinor * c.percent) / 100);
    const cap = p.region === 'IN' ? c.maxDiscountInr : c.maxDiscountUsd;
    if (cap) {
      const capMinor = p.region === 'IN' ? Math.round(cap * 100) : usdToMinor(cap, p.currency, p.rates);
      discount = Math.min(discount, capMinor);
    }
  } else {
    const fixed = p.region === 'IN' ? c.fixedInr : c.fixedUsd;
    if (!fixed || fixed <= 0) throw new CouponError('This coupon is not valid on this store.');
    discount = p.region === 'IN' ? Math.round(fixed * 100) : usdToMinor(fixed, p.currency, p.rates);
  }
  discount = Math.max(0, Math.min(discount, p.subtotalMinor));
  if (discount === 0) throw new CouponError('This coupon does not apply to your bag.');
  return { couponId: c.id, code: c.code, discountMinor: discount };
}

/** Consumes one use. Atomic: active, date-window, and usage limits are enforced inside the transaction. */
export async function redeemCoupon(tx: Tx, p: { couponId: string; orderId: string; userId: string | null; amountMinor: number }) {
  const claimed = await tx.$executeRaw`
    UPDATE "Coupon" SET "usedCount" = "usedCount" + 1, "updatedAt" = now()
    WHERE id = ${p.couponId}
      AND active = true
      AND ("startsAt" IS NULL OR "startsAt" <= now())
      AND ("expiresAt" IS NULL OR "expiresAt" >= now())
      AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")`;
  if (claimed === 0) throw new CouponError('This coupon is no longer active or has just been fully redeemed.');
  // Per-customer limit, re-checked INSIDE the transaction. The quote-time check can be raced by two tabs; the
  // customer's advisory lock (taken by placeOrder) makes this count see every earlier checkout of the same customer.
  if (p.userId) {
    const c = await tx.coupon.findUnique({ where: { id: p.couponId }, select: { perUserLimit: true } });
    if (c && c.perUserLimit > 0) {
      const used = await tx.couponRedemption.count({ where: { couponId: p.couponId, userId: p.userId, releasedAt: null } });
      if (used >= c.perUserLimit) throw new CouponError('You have already used this coupon.');
    }
  }
  await tx.couponRedemption.create({ data: { couponId: p.couponId, orderId: p.orderId, userId: p.userId, amountMinor: p.amountMinor } });
}

/** Gives the use back (order cancelled / expired). Safe to call repeatedly. */
export async function releaseCoupon(tx: Tx, orderId: string) {
  const r = await tx.couponRedemption.updateMany({ where: { orderId, releasedAt: null }, data: { releasedAt: new Date() } });
  if (r.count > 0) {
    const red = await tx.couponRedemption.findUnique({ where: { orderId }, select: { couponId: true } });
    if (red) await tx.$executeRaw`UPDATE "Coupon" SET "usedCount" = GREATEST("usedCount" - 1, 0), "updatedAt" = now() WHERE id = ${red.couponId}`;
  }
}

/** Takes the use back on late revival ONLY if global usageLimit and perUserLimit are still respected. */
export async function reclaimCoupon(tx: Tx, orderId: string): Promise<{ reclaimed: boolean; code?: string } | null> {
  const red = await tx.couponRedemption.findUnique({
    where: { orderId },
    include: { coupon: { select: { id: true, code: true, perUserLimit: true } } },
  });
  if (!red || !red.releasedAt) return null;

  if (red.userId && red.coupon.perUserLimit > 0) {
    // Match placeOrder()'s per-user advisory lock so concurrent checkout and late-payment revival cannot race past perUserLimit.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('order:' || ${red.userId}))`;
    const activeForUser = await tx.couponRedemption.count({
      where: { couponId: red.couponId, userId: red.userId, releasedAt: null },
    });
    if (activeForUser >= red.coupon.perUserLimit) {
      return { reclaimed: false, code: red.coupon.code };
    }
  }

  const bumped = await tx.$executeRaw`
    UPDATE "Coupon" SET "usedCount" = "usedCount" + 1, "updatedAt" = now()
    WHERE id = ${red.couponId} AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")`;
  if (bumped === 0) {
    return { reclaimed: false, code: red.coupon.code };
  }

  await tx.couponRedemption.updateMany({
    where: { id: red.id, releasedAt: { not: null } },
    data: { releasedAt: null },
  });
  return { reclaimed: true, code: red.coupon.code };
}
