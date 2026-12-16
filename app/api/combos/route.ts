import { NextRequest } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { verifyAdminSession } from '@/lib/adminAuth';
import { adminGate, fail, ipOf, ok } from '@/lib/adminApi';
import { audit } from '@/lib/audit';
import { comboInputSchema } from '@/lib/comboSchema';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const showAll = new URL(req.url).searchParams.get('all') === '1';
  try {
    if (showAll) {
      const g = await adminGate(req);
      if (g) return g;
    }
    const isAdmin = showAll || (await verifyAdminSession(req));
    const combos = await prisma.combo.findMany({
      where: showAll && isAdmin ? undefined : { active: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
    const res = ok({ combos });
    if (showAll) res.headers.set('Cache-Control', 'no-store');
    return res;
  } catch (err) {
    if (!showAll && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2021') {
      console.warn('Combo table is missing in target database; returning empty public list until schema sync.');
      return ok({ combos: [] });
    }
    console.error('Fetch combos error:', err);
    return fail('Failed to load combos', 500);
  }
}

export async function POST(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;

  const raw = await req.json().catch(() => null);
  const parsed = comboInputSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message || 'Invalid combo data', 400);
  }
  const d = parsed.data;
  try {
    const combo = await prisma.combo.create({
      data: {
        title: d.title,
        subTitle: d.subTitle,
        originalPrice: Number(d.originalPrice),
        comboPrice: Number(d.comboPrice),
        priceUsd: d.priceUsd ?? null,
        image: d.image,
        fallbackImage: d.fallbackImage ?? null,
        tag: d.tag || 'Curated Set',
        includedItems: d.includedItems,
        href: d.href || '/reservation',
        active: d.active,
        sortOrder: d.sortOrder,
      },
    });
    await audit('admin', 'combo.create', 'Combo', combo.id, { title: combo.title }, ipOf(req));
    return ok({ combo }, 201);
  } catch (err) {
    console.error('Create combo error:', err);
    return fail('Failed to create combo', 500);
  }
}
