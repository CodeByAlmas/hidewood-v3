import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { adminGate } from '@/lib/adminApi';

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

    if (action === 'ADD_CATEGORY') {
      const created = await prisma.categoryTaxonomy.upsert({
        where: { name: trimmedCategory },
        update: {},
        create: { name: trimmedCategory, subCategories: [] },
      });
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
        await prisma.categoryTaxonomy.create({
          data: { name: trimmedCategory, subCategories: [trimmedSub] },
        });
      } else {
        const currentSubs = existing.subCategories || [];
        const exists = currentSubs.some((s: string) => s.trim().toLowerCase() === trimmedSub.toLowerCase());

        if (!exists) {
          await prisma.categoryTaxonomy.update({
            where: { name: trimmedCategory },
            data: { subCategories: [...currentSubs, trimmedSub] },
          });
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

      return NextResponse.json({ success: true, remaining: filtered }, { status: 200 });
    }

    await prisma.categoryTaxonomy.deleteMany({
      where: { name: trimmedCategory },
    });
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error('Save category error:', error);
    return NextResponse.json(
      { error: 'Internal database sync failure' },
      { status: 500 }
    );
  }
}
