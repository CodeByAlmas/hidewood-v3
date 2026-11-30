import { NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { adminGate, cleanQuery, likeSafe, ok, pageParams } from '@/lib/adminApi';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;
  const url = new URL(req.url);
  const { page, pageSize, skip } = pageParams(url);
  const q = cleanQuery(url.searchParams.get('q'));
  const flag = url.searchParams.get('flag') || '';

  const and: Prisma.UserWhereInput[] = [{ role: 'PATRON' }];
  if (q) and.push({ OR: [{ email: { contains: likeSafe(q), mode: 'insensitive' } }, { name: { contains: likeSafe(q), mode: 'insensitive' } }, { phone: { contains: likeSafe(q) } }] });
  if (flag === 'cod-blocked') and.push({ codBlocked: true });
  if (flag === 'blocked') and.push({ isBlocked: true });
  const where: Prisma.UserWhereInput = { AND: and };

  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: pageSize,
      select: {
        id: true, email: true, name: true, phone: true, createdAt: true, lastLoginAt: true, codBlocked: true, codFailures: true, isBlocked: true, deletedAt: true,
        _count: { select: { orders: true } },
      },
    }),
    prisma.user.count({ where }),
  ]);
  return ok({ customers: rows.map(({ _count, ...u }) => ({ ...u, orders: _count.orders })), total, page, pageSize });
}
