import { prisma } from '@/lib/prisma';
import { needUser } from '@/lib/auth/http';
import { NextResponse } from 'next/server';
import { orderLabel } from '@/lib/format';

export const dynamic = 'force-dynamic';

/** Right to access: everything we hold about the logged-in customer, as one JSON download. */
export async function GET(req: Request) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const [profile, addresses, orders] = await Promise.all([
    prisma.user.findUnique({ where: { id: a.user.id }, select: { email: true, name: true, phone: true, marketingOptIn: true, createdAt: true, lastLoginAt: true } }),
    prisma.address.findMany({ where: { userId: a.user.id }, select: { label: true, fullName: true, phone: true, line1: true, line2: true, landmark: true, city: true, state: true, postalCode: true, country: true } }),
    prisma.order.findMany({
      where: { userId: a.user.id },
      orderBy: { createdAt: 'desc' },
      select: { orderNumber: true, status: true, createdAt: true, currency: true, totalAmount: true, paymentMethod: true, shippingAddr: true, items: { select: { name: true, size: true, quantity: true, price: true } } },
    }),
  ]);
  const body = { exportedAt: new Date().toISOString(), profile, addresses, orders: orders.map((o) => ({ ...o, orderNumber: orderLabel(o.orderNumber) })) };
  return new NextResponse(JSON.stringify(body, null, 2), {
    headers: { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="my-hidewood-data.json"' },
  });
}
