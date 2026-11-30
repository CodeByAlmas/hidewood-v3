import { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { adminGate, fail, ipOf, ok } from '@/lib/adminApi';
import { audit } from '@/lib/audit';

export const dynamic = 'force-dynamic';

const qty = { set: z.number().int().min(0).max(100_000).optional(), add: z.number().int().min(-100_000).max(100_000).optional() };
const oneOf = (r: { set?: number; add?: number }) => (r.set === undefined) !== (r.add === undefined);

const schema = z
  .discriminatedUnion('mode', [
    z.object({
      mode: z.literal('size'),
      rows: z.array(z.object({ size: z.string().trim().min(1).max(32), ...qty }).refine(oneOf, 'Give either "set" or "add" for each size')).min(1).max(60),
    }),
    z.object({ mode: z.literal('pool'), ...qty }),
    z.object({ mode: z.literal('untracked') }),
  ])
  .refine((v) => v.mode !== 'pool' || oneOf(v), 'Give either "set" or "add"');

class StockError extends Error {}

/**
 * Stock changes are atomic: "add 5" increments in the database, so it can never overwrite units that customers
 * reserved in the meantime. "set" is for a physical stock-count (it replaces the number).
 */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ productId: string }> }) {
  const g = await adminGate(req);
  if (g) return g;
  const { productId } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message || 'Invalid request');
  const b = parsed.data;

  try {
    await prisma.$transaction(async (tx) => {
      const rowLock = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Product" WHERE id = ${productId} FOR UPDATE`;
      if (rowLock.length === 0) throw new StockError('Product not found');
      const p = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { sizes: true, stockCount: true } });

      if (b.mode === 'untracked') {
        await tx.productStock.deleteMany({ where: { productId } });
        await tx.product.update({ where: { id: productId }, data: { stockCount: null } });
        return;
      }

      if (b.mode === 'pool') {
        await tx.productStock.deleteMany({ where: { productId } });
        const cur = p.stockCount;
        const next = b.set !== undefined ? b.set : (cur ?? 0) + (b.add as number);
        if (next < 0) throw new StockError(`Cannot remove that many: only ${cur ?? 0} in stock.`);
        await tx.product.update({ where: { id: productId }, data: { stockCount: next, inStock: next > 0 } });
        return;
      }

      // per-size
      const existing = await tx.productStock.findMany({ where: { productId } });
      if (existing.length === 0) {
        await tx.productStock.createMany({ data: p.sizes.map((size) => ({ productId, size, quantity: 0 })), skipDuplicates: true });
        await tx.product.update({ where: { id: productId }, data: { stockCount: null } });
      }
      for (const r of b.rows) {
        const size = [...existing.map((e) => e.size), ...p.sizes].find((s) => s.toLowerCase() === r.size.toLowerCase());
        if (!size) throw new StockError(`"${r.size}" is not a size of this product. Add it to the product first.`);
        if (r.set !== undefined) {
          await tx.productStock.upsert({ where: { productId_size: { productId, size } }, create: { productId, size, quantity: r.set }, update: { quantity: r.set } });
        } else {
          const add = r.add as number;
          const cur = await tx.productStock.findUnique({ where: { productId_size: { productId, size } } });
          if (!cur) {
            if (add < 0) throw new StockError(`Cannot remove stock from "${size}": none in stock.`);
            await tx.productStock.create({ data: { productId, size, quantity: add } });
          } else {
            const u = await tx.productStock.updateMany({ where: { productId, size, quantity: { gte: -add } }, data: { quantity: { increment: add } } });
            if (u.count === 0) throw new StockError(`Cannot remove ${-add} from "${size}": only ${cur.quantity} in stock.`);
          }
        }
      }
      const sum = await tx.productStock.aggregate({ _sum: { quantity: true }, where: { productId } });
      await tx.product.update({ where: { id: productId }, data: { inStock: (sum._sum.quantity ?? 0) > 0 } });
    }, {
      maxWait: 10000,
      timeout: 20000,
    });
  } catch (e: any) {
    if (e instanceof StockError) return fail(e.message, e.message === 'Product not found' ? 404 : 409);
    console.error('stock update failed', productId, e?.message || e);
    return fail('Could not update stock. Please try again.', 500);
  }
  await audit('admin', 'stock.update', 'Product', productId, b as unknown as Record<string, unknown>, ipOf(req));
  return ok({ ok: true });
}
