import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { adminGate, ipOf } from '@/lib/adminApi';
import { audit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

const DEFAULT_CATEGORIES: string[] = [
  'Full-Grain Belts',
  'Wallets & Carry',
  'Outerwear Atelier',
  'Welted Footwear',
];

const postSchema = z.object({
  action: z.enum(['ADD_CATEGORY', 'ADD_SUB', 'DELETE_SUB', 'DELETE_CATEGORY']),
  category: z.string().trim().min(1, 'Valid category name is required.').max(80),
  subCategory: z.string().trim().max(80).optional(),
});

// 1. GET: Public read-only access for storefront navigation (never mutates DB on GET)
export async function GET() {
  try {
    const [allProducts, list] = await Promise.all([
      prisma.product.findMany({ select: { category: true, subCategory: true } }),
      prisma.categoryTaxonomy.findMany({ orderBy: { createdAt: 'asc' } }),
    ]);

    const categoriesMap: Record<string, string[]> = {};
    if (list.length === 0) {
      for (const name of DEFAULT_CATEGORIES) categoriesMap[name] = [];
    } else {
      for (const item of list) {
        categoriesMap[item.name] = [...(item.subCategories || [])];
      }
    }

    for (const prod of allProducts) {
      const cat = prod.category?.trim();
      const sub = prod.subCategory?.trim();
      if (cat && sub && sub !== 'General') {
        if (!categoriesMap[cat]) {
          categoriesMap[cat] = [sub];
        } else if (!categoriesMap[cat].includes(sub)) {
          categoriesMap[cat].push(sub);
        }
      }
    }

    return NextResponse.json({ categories: categoriesMap }, { status: 200 });
  } catch (error: unknown) {
    console.error('Fetch categories error:', error);
    return NextResponse.json({ categories: {} }, { status: 200 });
  }
}

// 2. POST: Secure Admin Only Mutation (rate-limited + authenticated)
export async function POST(req: NextRequest) {
  try {
    const g = await adminGate(req);
    if (g) return g;

    const parsed = postSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Invalid category payload.' }, { status: 400 });
    }
    const { action, category: trimmedCategory, subCategory } = parsed.data;
    const trimmedSub = (subCategory || '').trim();
    const ip = ipOf(req);

    if (action === 'ADD_CATEGORY') {
      const created = await prisma.categoryTaxonomy.upsert({
        where: { name: trimmedCategory },
        update: {},
        create: { name: trimmedCategory, subCategories: [] },
      });
      await audit('admin', 'category.create', 'CategoryTaxonomy', created.id, { category: created.name }, ip);
      return NextResponse.json({ success: true, item: created }, { status: 200 });
    }

    if (action === 'ADD_SUB') {
      if (!trimmedSub) {
        return NextResponse.json({ error: 'Sub-category name is required.' }, { status: 400 });
      }

      const existing = await prisma.categoryTaxonomy.findUnique({
        where: { name: trimmedCategory },
      });

      if (!existing) {
        const created = await prisma.categoryTaxonomy.create({
          data: { name: trimmedCategory, subCategories: [trimmedSub] },
        });
        await audit('admin', 'category.sub.create', 'CategoryTaxonomy', created.id, { category: trimmedCategory, subCategory: trimmedSub }, ip);
      } else {
        const currentSubs = existing.subCategories || [];
        const exists = currentSubs.some((s: string) => s.trim().toLowerCase() === trimmedSub.toLowerCase());

        if (!exists) {
          await prisma.categoryTaxonomy.update({
            where: { name: trimmedCategory },
            data: { subCategories: [...currentSubs, trimmedSub] },
          });
          await audit('admin', 'category.sub.create', 'CategoryTaxonomy', existing.id, { category: trimmedCategory, subCategory: trimmedSub }, ip);
        }
      }

      return NextResponse.json({ success: true }, { status: 200 });
    }

    if (action === 'DELETE_SUB') {
      if (!trimmedSub) {
        return NextResponse.json({ error: 'Sub-category name is required.' }, { status: 400 });
      }

      const existing = await prisma.categoryTaxonomy.findUnique({
        where: { name: trimmedCategory },
      });

      if (!existing) {
        return NextResponse.json({ error: `Category "${trimmedCategory}" not found in database.` }, { status: 404 });
      }

      const currentSubs = existing.subCategories || [];
      const filtered = currentSubs.filter(
        (s: string) => s.trim().toLowerCase() !== trimmedSub.toLowerCase()
      );

      await prisma.categoryTaxonomy.update({
        where: { name: trimmedCategory },
        data: { subCategories: filtered },
      });
      await audit('admin', 'category.sub.delete', 'CategoryTaxonomy', existing.id, { category: trimmedCategory, subCategory: trimmedSub }, ip);

      return NextResponse.json({ success: true, remaining: filtered }, { status: 200 });
    }

    const existing = await prisma.categoryTaxonomy.findFirst({
      where: { name: { equals: trimmedCategory, mode: 'insensitive' } },
    });
    if (!existing) {
      return NextResponse.json({ error: `Category "${trimmedCategory}" not found in database.` }, { status: 404 });
    }

    const productCount = await prisma.product.count({
      where: { category: { equals: existing.name, mode: 'insensitive' } },
    });
    if (productCount > 0) {
      return NextResponse.json(
        { error: `Cannot delete "${existing.name}" because ${productCount} product(s) still belong to it.` },
        { status: 409 }
      );
    }

    const subCount = (existing.subCategories || []).length;
    if (subCount > 0) {
      return NextResponse.json(
        { error: `Cannot delete "${existing.name}" while ${subCount} sub-category item(s) exist. Remove sub-categories first.` },
        { status: 409 }
      );
    }

    await prisma.categoryTaxonomy.delete({
      where: { id: existing.id },
    });
    await audit('admin', 'category.delete', 'CategoryTaxonomy', existing.id, { category: existing.name }, ip);
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('Save category error:', error);
    return NextResponse.json(
      { error: 'Internal database sync failure' },
      { status: 500 }
    );
  }
}
