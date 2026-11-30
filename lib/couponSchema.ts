import { z } from 'zod';
import type { Prisma } from '@prisma/client';

const num = (max: number) => z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().finite().positive().max(max).nullable());
const date = z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.date().nullable());

export const couponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .transform((s) => s.toUpperCase())
      .refine((s) => /^[A-Z0-9_-]{3,32}$/.test(s), 'Code: 3-32 letters, numbers, - or _'),
    description: z.string().trim().max(200).optional().nullable(),
    type: z.enum(['PERCENT', 'FIXED']),
    percent: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().min(1).max(100).nullable()),
    fixedInr: num(1_000_000),
    fixedUsd: num(100_000),
    maxDiscountInr: num(1_000_000),
    maxDiscountUsd: num(100_000),
    minSubtotalInr: num(10_000_000),
    minSubtotalUsd: num(1_000_000),
    regions: z.array(z.enum(['IN', 'GLOBAL'])).max(2).default([]),
    startsAt: date,
    expiresAt: date,
    usageLimit: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : v), z.coerce.number().int().min(1).max(10_000_000).nullable()),
    perUserLimit: z.coerce.number().int().min(1).max(100).default(1),
    active: z.boolean().default(true),
  })
  .superRefine((c, ctx) => {
    const onIn = c.regions.length === 0 || c.regions.includes('IN');
    const onGlobal = c.regions.length === 0 || c.regions.includes('GLOBAL');
    if (c.type === 'PERCENT' && !c.percent) ctx.addIssue({ code: 'custom', path: ['percent'], message: 'Enter the discount percentage.' });
    if (c.type === 'FIXED') {
      if (onIn && !c.fixedInr) ctx.addIssue({ code: 'custom', path: ['fixedInr'], message: 'Enter the ₹ amount for the .in store (or limit the coupon to the .com store).' });
      if (onGlobal && !c.fixedUsd) ctx.addIssue({ code: 'custom', path: ['fixedUsd'], message: 'Enter the $ amount for the .com store (or limit the coupon to the .in store).' });
    }
    if (c.startsAt && c.expiresAt && c.expiresAt <= c.startsAt) ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'The end date must be after the start date.' });
  });

export type CouponInput = z.infer<typeof couponSchema>;

export const couponData = (c: CouponInput): Prisma.CouponCreateInput => ({
  code: c.code,
  description: c.description || null,
  type: c.type,
  percent: c.type === 'PERCENT' ? c.percent : null,
  fixedInr: c.type === 'FIXED' ? c.fixedInr : null,
  fixedUsd: c.type === 'FIXED' ? c.fixedUsd : null,
  maxDiscountInr: c.type === 'PERCENT' ? c.maxDiscountInr : null,
  maxDiscountUsd: c.type === 'PERCENT' ? c.maxDiscountUsd : null,
  minSubtotalInr: c.minSubtotalInr,
  minSubtotalUsd: c.minSubtotalUsd,
  regions: c.regions,
  startsAt: c.startsAt,
  expiresAt: c.expiresAt,
  usageLimit: c.usageLimit,
  perUserLimit: c.perUserLimit,
  active: c.active,
});
