import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { adminGate, fail, ipOf, ok } from '@/lib/adminApi';
import { audit } from '@/lib/audit';
import { couponSchema, couponData } from '@/lib/couponSchema';

export const dynamic = 'force-dynamic';

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;
  const parsed = couponSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message || 'Invalid coupon');
  const cur = await prisma.coupon.findUnique({ where: { id } });
  if (!cur) return fail('Coupon not found', 404);
  if (parsed.data.code !== cur.code) {
    // the code is what customers type and what past orders refer to: never rename a coupon that has been used
    if (cur.usedCount > 0) return fail('A coupon that has been used cannot be renamed. Create a new one instead.', 409);
    const clash = await prisma.coupon.findUnique({ where: { code: parsed.data.code }, select: { id: true } });
    if (clash) return fail('A coupon with this code already exists.', 409);
  }
  const coupon = await prisma.coupon.update({ where: { id }, data: couponData(parsed.data) });
  await audit('admin', 'coupon.update', 'Coupon', id, { code: coupon.code, active: coupon.active }, ipOf(req));
  return ok({ coupon });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;
  const cur = await prisma.coupon.findUnique({ where: { id }, select: { code: true, usedCount: true, _count: { select: { redemptions: true } } } });
  if (!cur) return fail('Coupon not found', 404);
  if (cur.usedCount > 0 || cur._count.redemptions > 0) return fail('This coupon has been used on orders, so it is kept for the records. Switch it off instead.', 409);
  await prisma.coupon.delete({ where: { id } });
  await audit('admin', 'coupon.delete', 'Coupon', id, { code: cur.code }, ipOf(req));
  return ok({ ok: true });
}
