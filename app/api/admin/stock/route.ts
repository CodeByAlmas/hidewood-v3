import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { adminGate, ok } from '@/lib/adminApi';

export const dynamic = 'force-dynamic';

/** Inventory overview. mode = 'size' (units per size), 'pool' (one number for the whole product) or 'untracked' (never runs out). */
export async function GET(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;
  const products = await prisma.product.findMany({
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, slug: true, category: true, sizes: true, stockCount: true, inStock: true, coverPrimary: true, stock: { select: { size: true, quantity: true } } },
  });
  return ok({
    products: products.map((p) => {
      const mode = p.stock.length > 0 ? 'size' : p.stockCount !== null ? 'pool' : 'untracked';
      const known = new Set(p.stock.map((s) => s.size));
      const rows = [...p.stock.map((s) => ({ size: s.size, quantity: s.quantity })), ...p.sizes.filter((s) => !known.has(s)).map((s) => ({ size: s, quantity: 0 }))];
      const total = mode === 'size' ? p.stock.reduce((n, s) => n + s.quantity, 0) : mode === 'pool' ? p.stockCount : null;
      return { id: p.id, name: p.name, slug: p.slug, category: p.category, image: p.coverPrimary, inStock: p.inStock, mode, pool: p.stockCount, rows: mode === 'size' ? rows : [], sizes: p.sizes, total };
    }),
  });
}
