import { prisma } from '@/lib/prisma';
import { needUser, json } from '@/lib/auth/http';
import { customerOrderView, ORDER_VIEW_INCLUDE } from '@/lib/orders';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const { id } = await params;
  if (!/^[a-z0-9]{10,40}$/.test(id)) return json({ error: 'Order not found.' }, 404);
  // ownership is part of the query: another customer's order simply does not exist for you
  const o = await prisma.order.findFirst({ where: { id, userId: a.user.id }, include: ORDER_VIEW_INCLUDE });
  if (!o) return json({ error: 'Order not found.' }, 404);
  return json({ order: customerOrderView(o) });
}
