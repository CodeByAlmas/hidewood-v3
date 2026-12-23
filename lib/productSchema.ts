import { z } from 'zod';

const money = z.coerce.number().finite().positive().max(10_000_000);
const optMoney = z.preprocess((v) => (v === '' || v === null ? undefined : v), money.optional());
const optNullableMoney = z.preprocess((v) => (v === undefined ? undefined : v === '' || v === null ? null : v), money.nullable().optional());
const stock = z.preprocess(
  (v) => (v === '' || v === undefined ? undefined : v === null ? null : v),
  z.coerce.number().int().min(0).max(100000).nullable().optional()
);
const text = (max: number) => z.string().max(max);
const safeImagePath = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (v) => (v.startsWith('/') && !v.startsWith('//')) || /^https:\/\/[^\s]+$/i.test(v),
    'Image must be a relative path (/...) or https:// URL'
  );
const optSafeImagePath = z.preprocess(
  (v) => (v === undefined ? undefined : v === '' || v === null ? null : v),
  safeImagePath.nullable().optional()
);
const colorVariantSchema = z.object({
  name: z.string().trim().min(1).max(60),
  hex: z
    .string()
    .trim()
    .max(24)
    .refine((v) => v === '' || /^#[0-9a-fA-F]{3,8}$/.test(v), 'Color hex must be a #RGB or #RRGGBB hex code')
    .optional()
    .default(''),
  sizes: z.array(text(32)).max(30).optional().default([]),
  images: z.array(safeImagePath).max(20).optional().default([]),
});

export const productInputSchema = z.object({
  name: text(160).min(2),
  category: text(80).min(1),
  subCategory: text(80).optional().nullable(),
  mrp: optMoney,
  price: money,
  priceUsd: optNullableMoney,
  stockCount: stock,
  isNewArrival: z.boolean().optional(),
  coverPrimary: optSafeImagePath,
  coverHover: optSafeImagePath,
  images: z.array(safeImagePath).max(20).optional(),
  sizes: z.array(text(32)).max(30).optional(),
  hasColors: z.boolean().optional(),
  colors: z.array(colorVariantSchema).max(20).optional(),
  description: text(10000).optional(),
  spec: text(10000).optional(),
  hsnCode: z.string().trim().regex(/^\d{4,8}$/, 'HSN code must be 4 to 8 digits (4202 for bags / wallets, 4203 for belts)').optional(),
  gstRate: z.coerce.number().refine((v) => [0, 0.25, 3, 5, 12, 18, 28].includes(v), 'GST rate must be 0, 3, 5, 12, 18 or 28').optional(),
  weightGrams: z.coerce.number().int().min(1, 'Weight must be at least 1 gram').max(50000).optional(),
  returnable: z.boolean().optional(),
  /** Only on create: units per size, e.g. { "S": 5, "M": 8 }. Later changes go through Admin → Inventory. */
  stockBySize: z.record(z.string().max(32), z.coerce.number().int().min(0).max(100000)).optional(),
});

// Stock is deliberately NOT editable here: saving an old copy of the form must never overwrite units that customers
// have bought since. Stock changes go through Admin -> Inventory (atomic add / set).
export const productUpdateSchema = productInputSchema.partial().omit({ stockCount: true, stockBySize: true }).extend({
  inStock: z.boolean().optional(),
  featuredSale: z.boolean().optional(),
});

/** Trim, drop blanks and remove duplicates ("M" and "m" are the same size; the first spelling wins). */
export function normalizeSizes(sizes: string[] | undefined): string[] | undefined {
  if (!sizes) return undefined;
  const seen = new Map<string, string>();
  for (const raw of sizes) {
    const s = raw.trim();
    if (s && !seen.has(s.toLowerCase())) seen.set(s.toLowerCase(), s);
  }
  return [...seen.values()];
}

/**
 * Checks "units per size" against the product's sizes and returns rows spelled exactly like the sizes
 * (checkout matches sizes exactly, so the stock rows must use the same spelling).
 */
export function stockRowsFor(sizes: string[], stockBySize: Record<string, number> | undefined): { rows: { size: string; quantity: number }[] } | { error: string } {
  const entries = Object.entries(stockBySize ?? {});
  if (entries.length === 0) return { rows: [] };
  const canon = new Map(sizes.map((s) => [s.toLowerCase(), s]));
  const out = new Map<string, number>();
  for (const [k, q] of entries) {
    const size = canon.get(k.trim().toLowerCase());
    if (!size) return { error: `Stock was entered for "${k}", but that is not one of the product's sizes (${sizes.join(', ')}).` };
    if (out.has(size)) return { error: `Stock for size "${size}" was entered twice.` };
    out.set(size, q);
  }
  return { rows: [...out].map(([size, quantity]) => ({ size, quantity })) };
}
