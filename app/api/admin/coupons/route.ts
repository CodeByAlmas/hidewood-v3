import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { adminGate, fail, ipOf, ok } from '@/lib/adminApi';
import { audit } from '@/lib/audit';
import { couponSchema, couponData } from '@/lib/couponSchema';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;
  const coupons = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' }, take: 500 });
  return ok({ coupons });
}

export async function POST(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;
  const parsed = couponSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message || 'Invalid coupon');
  const exists = await prisma.coupon.findUnique({ where: { code: parsed.data.code }, select: { id: true } });
  if (exists) return fail('A coupon with this code already exists.', 409);
  const coupon = await prisma.coupon.create({ data: couponData(parsed.data) });
  await audit('admin', 'coupon.create', 'Coupon', coupon.id, { code: coupon.code }, ipOf(req));
  return ok({ coupon }, 201);
}
