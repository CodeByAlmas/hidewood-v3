import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { adminGate, ok, pageParams } from '@/lib/adminApi';
import { orderLabel } from '@/lib/format';
import { returnValueMinor } from '@/lib/returns';

export const dynamic = 'force-dynamic';

const STATUSES = ['REQUESTED', 'APPROVED', 'RECEIVED', 'REFUNDED', 'REJECTED', 'CLOSED'];

export async function GET(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;
  const url = new URL(req.url);
  const { page, pageSize, skip } = pageParams(url);
  const status = url.searchParams.get('status') || '';
  const where = STATUSES.includes(status) ? { status } : {};

  const [rows, total, grouped] = await Promise.all([
    prisma.returnRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: pageSize,
      include: { order: { include: { items: true } } },
    }),
    prisma.returnRequest.count({ where }),
    prisma.returnRequest.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);

  const counts: Record<string, number> = {};
  for (const x of grouped) counts[x.status] = x._count._all;

  return ok({
    returns: rows.map((r) => {
      const items = r.items as { orderItemId: string; quantity: number }[];
      return {
        id: r.id,
        orderId: r.orderId,
        orderLabel: orderLabel(r.order.orderNumber),
        orderStatus: r.order.status,
        paymentMethod: r.order.paymentMethod,
        currency: r.order.currency,
        shippingFee: r.order.shippingFee,
        customerEmail: r.order.customerEmail,
        customerName: r.order.customerName,
        status: r.status,
        reason: r.reason,
        details: r.details,
        adminNote: r.adminNote,
        createdAt: r.createdAt,
        lines: items.map((it) => {
          const oi = r.order.items.find((x) => x.id === it.orderItemId);
          return { name: oi?.name ?? 'Item', size: oi?.size ?? null, quantity: it.quantity, price: oi?.price ?? 0 };
        }),
        valueMinor: returnValueMinor(r.order, items),
      };
    }),
    total,
    page,
    pageSize,
    counts,
  });
}
