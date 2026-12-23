import { z } from 'zod';

const money = z.coerce.number().finite().positive().max(10_000_000);
const optNullableMoney = z.preprocess(
  (v) => (v === undefined ? undefined : v === '' || v === null ? null : v),
  money.nullable().optional()
);
const cleanText = (max: number) => z.string().trim().max(max);

const safeUrlOrPath = z
  .string()
  .trim()
  .min(1, 'Image URL or path is required')
  .max(500)
  .refine(
    (v) => (v.startsWith('/') && !v.startsWith('//')) || /^https:\/\/[^\s]+$/i.test(v),
    'Must be a site path (/...) or https:// URL'
  );

const optSafeUrlOrPath = z.preprocess(
  (v) => (v === undefined ? undefined : v === '' || v === null ? null : v),
  safeUrlOrPath.nullable().optional()
);

const safeHref = z
  .string()
  .trim()
  .max(200)
  .refine((v) => v.startsWith('/') && !v.startsWith('//'), 'Destination path must start with /');

const baseComboSchema = z.object({
  title: cleanText(120).min(2, 'Title must be at least 2 characters'),
  subTitle: cleanText(240).default(''),
  originalPrice: money,
  comboPrice: money,
  priceUsd: optNullableMoney,
  image: safeUrlOrPath,
  fallbackImage: optSafeUrlOrPath,
  tag: cleanText(60).default('Curated Set'),
  includedItems: z.array(cleanText(80).min(1)).max(20).default([]),
  href: safeHref.default('/reservation'),
  active: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(-1000).max(10000).default(0),
});

export const comboInputSchema = baseComboSchema.refine((d) => d.comboPrice <= d.originalPrice, {
  message: 'Combo price cannot exceed original price',
  path: ['comboPrice'],
});

export const comboUpdateSchema = baseComboSchema
  .partial()
  .refine(
    (d) => d.comboPrice === undefined || d.originalPrice === undefined || d.comboPrice <= d.originalPrice,
    { message: 'Combo price cannot exceed original price', path: ['comboPrice'] }
  );
