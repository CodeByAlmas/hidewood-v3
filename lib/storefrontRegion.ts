/**
 * Pure region-aware storefront display & availability helpers.
 * Kept framework-agnostic so UI components and unit tests share one source of truth.
 */
export type StoreRegion = 'IN' | 'GLOBAL' | null | undefined;

export function hasValidUsdPrice(priceUsd: number | null | undefined): priceUsd is number {
  return typeof priceUsd === 'number' && Number.isFinite(priceUsd) && priceUsd > 0;
}

export function isAvailableInRegion(
  product: { priceUsd?: number | null },
  region: StoreRegion
): boolean {
  if (region === 'GLOBAL') return hasValidUsdPrice(product.priceUsd);
  return true;
}

export function pickQuickAddSize(
  sizes?: string[] | null,
  availability?: { sizes?: Record<string, number | null | undefined> } | null
): string {
  const list = (sizes || []).map((s) => s.trim()).filter(Boolean);
  if (list.length === 0) return 'Free Size';
  const sizeStock = availability?.sizes;
  if (sizeStock) {
    const inStockSize = list.find((sz) => sizeStock[sz] !== 0);
    if (inStockSize) return inStockSize;
  }
  return list[0];
}

export function convertUsdForDisplay(
  priceUsd: number | null | undefined,
  currency: string,
  rates?: Record<string, number> | null,
  qty = 1
): number | null {
  if (!hasValidUsdPrice(priceUsd)) return null;
  if (currency === 'USD') return priceUsd * qty;
  const candidate = rates?.[currency];
  const rate = typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0 ? candidate : 1;
  return priceUsd * rate * qty;
}

const INDIA_COD_THRESHOLD_RE = /\s*(?:[•·|,-]\s*)?Online\s+Checkout\s+Only\s+Above\s+(?:₹|Rs\.?|INR)\s*25k\b\s*(?:[•·|,-]\s*)?/gi;

export function regionalizeProductText(
  text: string | null | undefined,
  region: StoreRegion
): string {
  const raw = (text || '').trim();
  if (!raw) return '';
  if (region === 'IN') return raw;

  return raw
    .replace(INDIA_COD_THRESHOLD_RE, ' • ')
    .replace(/\s*[•·]\s*(?:[•·]\s*)+/g, ' • ')
    .replace(/^[\s•·|,-]+|[\s•·|,-]+$/g, '')
    .trim();
}

export function resolveSupportEmail(
  region: StoreRegion,
  configuredEmail?: string | null
): string | null {
  const clean = (configuredEmail || '').trim();
  if (clean) return clean;
  if (region === 'GLOBAL') return 'support@hidewood.com';
  if (region === 'IN') return 'support@hidewood.in';
  return null;
}
