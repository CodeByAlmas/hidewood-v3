import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { adminGate, fail, ipOf, ok } from '@/lib/adminApi';
import { audit } from '@/lib/audit';
import { comboUpdateSchema } from '@/lib/comboSchema';

export const dynamic = 'force-dynamic';

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;

  const raw = await req.json().catch(() => null);
  const parsed = comboUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    return fail(parsed.error.issues[0]?.message || 'Invalid combo update', 400);
  }
  const d = parsed.data;
  try {
    const existing = await prisma.combo.findUnique({ where: { id }, select: { originalPrice: true, comboPrice: true } });
    if (!existing) return fail('Combo not found', 404);
    const nextOriginal = d.originalPrice !== undefined ? Number(d.originalPrice) : existing.originalPrice;
    const nextCombo = d.comboPrice !== undefined ? Number(d.comboPrice) : existing.comboPrice;
    if (nextCombo > nextOriginal) {
      return fail('Combo price cannot exceed original price', 400);
    }
    const combo = await prisma.combo.update({
      where: { id },
      data: {
        ...(d.title !== undefined && { title: d.title }),
        ...(d.subTitle !== undefined && { subTitle: d.subTitle }),
        ...(d.originalPrice !== undefined && { originalPrice: Number(d.originalPrice) }),
        ...(d.comboPrice !== undefined && { comboPrice: Number(d.comboPrice) }),
        ...(d.priceUsd !== undefined && { priceUsd: d.priceUsd }),
        ...(d.image !== undefined && { image: d.image }),
        ...(d.fallbackImage !== undefined && { fallbackImage: d.fallbackImage }),
        ...(d.tag !== undefined && { tag: d.tag }),
        ...(d.includedItems !== undefined && { includedItems: d.includedItems }),
        ...(d.href !== undefined && { href: d.href }),
        ...(d.active !== undefined && { active: d.active }),
        ...(d.sortOrder !== undefined && { sortOrder: d.sortOrder }),
      },
    });
    await audit('admin', 'combo.update', 'Combo', id, { fields: Object.keys(d) }, ipOf(req));
    return ok({ combo });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === 'P2025') return fail('Combo not found', 404);
    console.error('Update combo error:', err);
    return fail('Failed to update combo', 500);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;

  try {
    await prisma.combo.delete({ where: { id } });
    await audit('admin', 'combo.delete', 'Combo', id, undefined, ipOf(req));
    return ok({ deleted: true });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === 'P2025') return fail('Combo not found', 404);
    console.error('Delete combo error:', err);
    return fail('Failed to delete combo', 500);
  }
}
