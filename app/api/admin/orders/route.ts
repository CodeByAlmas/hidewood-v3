import { NextRequest } from 'next/server';
import type { OrderStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { adminGate, cleanQuery, likeSafe, ok, pageParams } from '@/lib/adminApi';
import { orderLabel } from '@/lib/format';

export const dynamic = 'force-dynamic';

const STATUSES: OrderStatus[] = ['PENDING', 'PAID', 'COD_PLACED', 'CRAFTING', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED', 'REFUNDED', 'PAYMENT_REVIEW', 'RTO'];

/** Things a human has to look at: payment mismatches, refunds that failed or are owed by hand, parcels coming back. */
const NEEDS_ATTENTION: Prisma.OrderWhereInput = {
  OR: [
    { status: 'PAYMENT_REVIEW' },
    { status: 'RTO' },
    { refundNeeded: true },
    { refunds: { some: { status: { in: ['FAILED', 'MANUAL_DUE'] } } } },
  ],
};

export async function GET(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;
  const url = new URL(req.url);
  const { page, pageSize, skip } = pageParams(url);

  const status = url.searchParams.get('status') || '';
  const payment = url.searchParams.get('payment') || '';
  const region = url.searchParams.get('region') || '';
  const q = cleanQuery(url.searchParams.get('q'));
  const attention = url.searchParams.get('attention') === '1';

  const and: Prisma.OrderWhereInput[] = [];
  if (STATUSES.includes(status as OrderStatus)) and.push({ status: status as OrderStatus });
  if (payment === 'ONLINE' || payment === 'COD') and.push({ paymentMethod: payment });
  if (region === 'IN' || region === 'GLOBAL') and.push({ region });
  if (attention) and.push(NEEDS_ATTENTION);
  if (q) {
    const num = /^(?:hw)?0*(\d{1,9})$/i.exec(q);
    and.push({
      OR: [
        { customerEmail: { contains: likeSafe(q), mode: 'insensitive' } },
        { customerName: { contains: likeSafe(q), mode: 'insensitive' } },
        { customerPhone: { contains: likeSafe(q) } },
        { awb: q },
        { paymentId: q },
        { gatewayOrderId: q },
        ...(num ? [{ orderNumber: parseInt(num[1], 10) }] : []),
      ],
    });
  }
  const where: Prisma.OrderWhereInput = and.length ? { AND: and } : {};

  const [rows, total, grouped, attentionCount] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: pageSize,
      include: { items: { select: { quantity: true } }, refunds: { select: { status: true } } },
    }),
    prisma.order.count({ where }),
    prisma.order.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.order.count({ where: NEEDS_ATTENTION }),
  ]);

  const counts: Record<string, number> = {};
  for (const g2 of grouped) counts[g2.status] = g2._count._all;

  return ok({
    orders: rows.map((o) => ({
      id: o.id,
      label: orderLabel(o.orderNumber),
      createdAt: o.createdAt,
      status: o.status,
      paymentMethod: o.paymentMethod,
      paymentGateway: o.paymentGateway,
      region: o.region,
      currency: o.currency,
      totalAmount: o.totalAmount,
      refundedAmount: o.refundedAmount,
      customerName: o.customerName,
      customerEmail: o.customerEmail,
      customerPhone: o.customerPhone,
      units: o.items.reduce((s, i) => s + i.quantity, 0),
      awb: o.awb,
      courier: o.courier,
      flags: {
        review: o.status === 'PAYMENT_REVIEW',
        refundNeeded: o.refundNeeded,
        manualRefundDue: o.refunds.some((r) => r.status === 'MANUAL_DUE'),
        refundFailed: o.refunds.some((r) => r.status === 'FAILED'),
      },
    })),
    total,
    page,
    pageSize,
    counts,
    attention: attentionCount,
  });
}
