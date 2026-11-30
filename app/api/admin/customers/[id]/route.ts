import { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { adminGate, fail, ipOf, ok } from '@/lib/adminApi';
import { audit } from '@/lib/audit';
import { destroyAllSessions } from '@/lib/auth/session';
import { orderLabel } from '@/lib/format';

export const dynamic = 'force-dynamic';

const schema = z
  .object({ codBlocked: z.boolean().optional(), isBlocked: z.boolean().optional(), resetCodFailures: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;
  const u = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true, email: true, name: true, phone: true, createdAt: true, lastLoginAt: true, codBlocked: true, codFailures: true, isBlocked: true, deletedAt: true,
      orders: { orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, orderNumber: true, status: true, totalAmount: true, currency: true, paymentMethod: true, createdAt: true } },
    },
  });
  if (!u) return fail('Customer not found', 404);
  return ok({ customer: { ...u, orders: u.orders.map((o) => ({ ...o, label: orderLabel(o.orderNumber) })) } });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message || 'Invalid request');
  const { codBlocked, isBlocked, resetCodFailures } = parsed.data;
  const cur = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
  if (!cur) return fail('Customer not found', 404);
  if (cur.role !== 'PATRON') return fail('Only customer accounts can be changed here.', 403);

  await prisma.user.update({
    where: { id },
    data: {
      ...(codBlocked !== undefined ? { codBlocked, ...(codBlocked === false ? { codFailures: 0 } : {}) } : {}),
      ...(isBlocked !== undefined ? { isBlocked } : {}),
      ...(resetCodFailures ? { codFailures: 0 } : {}),
    },
  });
  if (isBlocked) await destroyAllSessions(id); // a blocked customer is logged out everywhere immediately
  await audit('admin', 'customer.update', 'User', id, parsed.data, ipOf(req));
  return ok({ ok: true });
}
