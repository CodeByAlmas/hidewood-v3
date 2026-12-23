import { prisma } from './prisma';
import { config, type Region } from './config';
import { usdToMinor, FX_RATES } from './currency';
import { getFxRates } from './fx';
import { loadAvailability } from './stock';
import { CouponError, evaluateCoupon } from './coupons';
import type { CartItemInput } from './validate';

export class QuoteError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface QuoteLine {
  productId: string;
  productSlug: string;
  name: string;
  size: string;
  color: string | null;
  quantity: number;
  unitMinor: number;
  image: string;
  hsnCode: string;
  gstRate: number;
  returnable: boolean;
  available: number | null; // units left for this size (null = not tracked)
}

export interface Quote {
  region: Region;
  currency: string;
  fxRate: number | null; // USD -> currency (GLOBAL only)
  lines: QuoteLine[];
  subtotalMinor: number;
  discountMinor: number;
  coupon: { couponId: string; code: string } | null;
  couponError: string | null; // only in lenient mode (cart preview)
  shippingMinor: number;
  codFeeMinor: number;
  totalMinor: number;
  totalWeightGrams: number;
}

interface QuoteInput {
  items: CartItemInput[];
  region: Region;
  currency: string; // already resolved by resolveCurrency()
  country: string;
  paymentMethod: 'ONLINE' | 'COD';
  userId?: string | null;
  couponCode?: string | null;
  /** lenient: a bad coupon is reported in `couponError` instead of failing the whole quote (cart preview). */
  couponMode?: 'strict' | 'lenient';
}

/**
 * THE one place where money is calculated. The browser only ever sends: which product, which size, how many (+ a coupon code).
 * Prices, currency, FX, discount, shipping, COD fee and totals are all computed here from the database + server config.
 * All math is done in integer minor units (paise / cents).
 */
export async function buildQuote(input: QuoteInput): Promise<Quote> {
  const { region, currency, paymentMethod } = input;

  if (region === 'IN' && input.country !== 'IN') {
    throw new QuoteError('The India store delivers only within India.');
  }
  if (region === 'GLOBAL' && config.blockIndiaOnGlobal && input.country === 'IN') {
    throw new QuoteError('Please use hidewood.in for deliveries within India.');
  }
  if (paymentMethod === 'COD') {
    if (region !== 'IN' || !config.codEnabled) {
      throw new QuoteError('Cash on Delivery is available only in India.');
    }
  }

  const keys = [...new Set(input.items.map((l) => l.productKey))];
  const products = await prisma.product.findMany({
    where: { OR: [{ id: { in: keys } }, { slug: { in: keys } }] },
  });

  // Merge duplicate lines AFTER resolving product id/slug so mixing id + slug cannot dodge maxQtyPerLine.
  const merged = new Map<string, CartItemInput>();
  for (const it of input.items) {
    const p = products.find((x) => x.id === it.productKey || x.slug === it.productKey);
    if (!p) throw new QuoteError('One of the products in your bag is no longer available.');
    const key = `${p.id}|${it.size.toLowerCase()}|${(it.color || '').toLowerCase()}`;
    const prev = merged.get(key);
    merged.set(key, prev ? { ...prev, productKey: p.id, quantity: prev.quantity + it.quantity } : { ...it, productKey: p.id });
  }
  const lines = [...merged.values()];
  if (lines.some((l) => l.quantity > config.maxQtyPerLine)) {
    throw new QuoteError(`You can order at most ${config.maxQtyPerLine} units of one item.`);
  }
  if (lines.reduce((s, l) => s + l.quantity, 0) > config.maxUnitsPerOrder) {
    throw new QuoteError(`You can order at most ${config.maxUnitsPerOrder} items at once.`);
  }

  const availability = await loadAvailability(prisma, products);
  const rates = region === 'GLOBAL' ? await getFxRates() : FX_RATES;

  const unitsPerSize = new Map<string, number>();
  const unitsPerProduct = new Map<string, number>();
  const quoteLines: QuoteLine[] = [];
  let subtotalMinor = 0;
  let subtotalUsdMinor = 0;
  let totalWeightGrams = 0;

  for (const l of lines) {
    const p = products.find((x) => x.id === l.productKey || x.slug === l.productKey);
    if (!p) throw new QuoteError('One of the products in your bag is no longer available.');
    if (!p.inStock) throw new QuoteError(`"${p.name}" is currently sold out.`, 409, 'SOLD_OUT');

    const sizeOptions = p.sizes && p.sizes.length > 0 ? p.sizes : ['Free Size']; // older products may have no size list
    const size = sizeOptions.find((s) => s.toLowerCase() === l.size.toLowerCase());
    if (!size) throw new QuoteError(`Size "${l.size}" is not available for "${p.name}".`);

    let unitMinor: number;
    if (region === 'IN') {
      if (!Number.isFinite(p.price) || p.price <= 0) throw new QuoteError(`"${p.name}" is not available right now.`);
      unitMinor = Math.round(p.price * 100);
    } else {
      if (!p.priceUsd || !Number.isFinite(p.priceUsd) || p.priceUsd <= 0) {
        throw new QuoteError(`"${p.name}" is not available for international delivery yet.`);
      }
      unitMinor = usdToMinor(p.priceUsd, currency, rates);
      subtotalUsdMinor += Math.round(p.priceUsd * 100) * l.quantity;
    }

    // Stock: per size when the product has size rows, otherwise one pool for the product
    const av = availability.get(p.id)!;
    const sizeKey = `${p.id}|${size}`;
    const usedSize = (unitsPerSize.get(sizeKey) || 0) + l.quantity;
    const usedProduct = (unitsPerProduct.get(p.id) || 0) + l.quantity;
    unitsPerSize.set(sizeKey, usedSize);
    unitsPerProduct.set(p.id, usedProduct);
    const limit = av.perSize ? av.forSize(size) : av.pool;
    const used = av.perSize ? usedSize : usedProduct;
    if (limit !== null && used > limit) {
      throw new QuoteError(
        limit <= 0
          ? `"${p.name}" (${size}) is currently sold out.`
          : `Only ${limit} unit${limit === 1 ? '' : 's'} of "${p.name}" (${size}) ${limit === 1 ? 'is' : 'are'} left.`,
        409,
        'SOLD_OUT'
      );
    }

    subtotalMinor += unitMinor * l.quantity;
    totalWeightGrams += (p.weightGrams ?? 600) * l.quantity;
    quoteLines.push({
      productId: p.id,
      productSlug: p.slug,
      name: p.name,
      size,
      color: l.color || null,
      quantity: l.quantity,
      unitMinor,
      image: p.coverPrimary || p.images?.[0] || '',
      hsnCode: p.hsnCode,
      gstRate: p.gstRate,
      returnable: p.returnable,
      available: limit,
    });
  }

  // Coupon (discount is computed here, from the database, never taken from the browser)
  let discountMinor = 0;
  let coupon: Quote['coupon'] = null;
  let couponError: string | null = null;
  if (input.couponCode && input.couponCode.trim()) {
    try {
      const c = await evaluateCoupon(prisma, {
        code: input.couponCode,
        region,
        currency,
        subtotalMinor,
        subtotalUsdMinor,
        userId: input.userId ?? null,
        rates,
      });
      discountMinor = c.discountMinor;
      coupon = { couponId: c.couponId, code: c.code };
    } catch (e) {
      if (!(e instanceof CouponError) || input.couponMode !== 'lenient') {
        if (e instanceof CouponError) throw new QuoteError(e.message);
        throw e;
      }
      couponError = e.message;
    }
  }

  const discountedSubtotal = subtotalMinor - discountMinor;
  let shippingMinor: number;
  if (region === 'IN') {
    shippingMinor = discountedSubtotal >= config.freeShippingInInr * 100 ? 0 : Math.round(config.shippingFeeInInr * 100);
  } else {
    const discountedUsd = subtotalMinor > 0 ? Math.round((subtotalUsdMinor * discountedSubtotal) / subtotalMinor) : 0;
    shippingMinor = discountedUsd >= config.freeShippingGlobalUsd * 100 ? 0 : usdToMinor(config.shippingFeeGlobalUsd, currency, rates);
  }

  const codFeeMinor = paymentMethod === 'COD' ? Math.round(config.codFeeInr * 100) : 0;
  const totalMinor = discountedSubtotal + shippingMinor + codFeeMinor;

  if (paymentMethod === 'COD' && totalMinor > config.codMaxInr * 100) {
    throw new QuoteError(
      `Cash on Delivery is available for orders up to ₹${config.codMaxInr.toLocaleString('en-IN')}. Please pay online.`
    );
  }
  if (totalMinor <= 0) throw new QuoteError('Invalid order total.');
  // gateway limit & sanity cap
  if (totalMinor > 5_000_000_00) throw new QuoteError('Order value is too high. Please contact support.');

  return {
    region,
    currency,
    fxRate: region === 'GLOBAL' ? (currency === 'USD' ? 1 : rates[currency] ?? null) : null,
    lines: quoteLines,
    subtotalMinor,
    discountMinor,
    coupon,
    couponError,
    shippingMinor,
    codFeeMinor,
    totalMinor,
    totalWeightGrams: Math.max(100, totalWeightGrams),
  };
}

export const minorToMajor = (minor: number) => minor / 100;
export const majorToMinor = (major: number) => Math.round(major * 100);
export { FX_RATES };
