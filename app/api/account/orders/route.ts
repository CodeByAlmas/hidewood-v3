import { prisma } from '@/lib/prisma';
import { needUser, json } from '@/lib/auth/http';
import { orderLabel } from '@/lib/format';

export const dynamic = 'force-dynamic';

/** "My orders": newest first, light summary (details are loaded per order). */
export async function GET(req: Request) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const url = new URL(req.url);
  const take = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
  const cursor = url.searchParams.get('cursor');
  const rows = await prisma.order.findMany({
    where: { userId: a.user.id },
    orderBy: { createdAt: 'desc' },
    take: take + 1,
    ...(cursor && /^[a-z0-9]{10,40}$/.test(cursor) ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true, orderNumber: true, status: true, region: true, paymentMethod: true, currency: true, totalAmount: true, createdAt: true, awb: true, courier: true,
      items: { select: { name: true, size: true, quantity: true, image: true } },
    },
  });
  const more = rows.length > take;
  const page = more ? rows.slice(0, take) : rows;
  return json({
    orders: page.map((o) => ({ ...o, orderNumber: orderLabel(o.orderNumber) })),
    nextCursor: more ? page[page.length - 1].id : null,
  });
}
