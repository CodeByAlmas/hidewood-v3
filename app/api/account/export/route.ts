import { prisma } from '@/lib/prisma';
import { needUser } from '@/lib/auth/http';
import { NextResponse } from 'next/server';
import { orderLabel } from '@/lib/format';

export const dynamic = 'force-dynamic';

/** Right to access: everything we hold about the logged-in customer, as one JSON download. */
export async function GET(req: Request) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const userEmail = a.user.email.trim().toLowerCase();
  const [profile, addresses, orders, verifiedPhones, returns, reservations, customInquiries] = await Promise.all([
    prisma.user.findUnique({ where: { id: a.user.id }, select: { email: true, name: true, phone: true, marketingOptIn: true, preferredCurrency: true, createdAt: true, lastLoginAt: true } }),
    prisma.address.findMany({ where: { userId: a.user.id }, select: { label: true, fullName: true, phone: true, line1: true, line2: true, landmark: true, city: true, state: true, postalCode: true, country: true } }),
    prisma.order.findMany({
      where: { userId: a.user.id },
      orderBy: { createdAt: 'desc' },
      select: { orderNumber: true, status: true, createdAt: true, currency: true, totalAmount: true, paymentMethod: true, shippingAddr: true, items: { select: { name: true, size: true, color: true, quantity: true, price: true } } },
    }),
    prisma.verifiedPhone.findMany({
      where: { userId: a.user.id },
      orderBy: { verifiedAt: 'desc' },
      select: { phone: true, verifiedAt: true },
    }),
    prisma.returnRequest.findMany({
      where: { OR: [{ userId: a.user.id }, { order: { userId: a.user.id } }] },
      orderBy: { createdAt: 'desc' },
      select: { status: true, reason: true, details: true, items: true, createdAt: true, updatedAt: true, order: { select: { orderNumber: true } } },
    }),
    prisma.reservation.findMany({
      where: { OR: [{ userId: a.user.id }, { email: { equals: userEmail, mode: 'insensitive' } }] },
      orderBy: { createdAt: 'desc' },
      select: { patronName: true, email: true, phone: true, passKey: true, silhouette: true, createdAt: true },
    }),
    prisma.customInquiry.findMany({
      where: { email: { equals: userEmail, mode: 'insensitive' } },
      orderBy: { createdAt: 'desc' },
      select: { services: true, name: true, email: true, notes: true, createdAt: true },
    }),
  ]);
  const body = {
    exportedAt: new Date().toISOString(),
    profile,
    addresses,
    verifiedPhones,
    orders: orders.map((o) => ({ ...o, orderNumber: orderLabel(o.orderNumber) })),
    returns: returns.map(({ order, ...r }) => ({ ...r, orderNumber: orderLabel(order.orderNumber) })),
    reservations,
    customInquiries,
  };
  return new NextResponse(JSON.stringify(body, null, 2), {
    headers: { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="my-hidewood-data.json"' },
  });
}
