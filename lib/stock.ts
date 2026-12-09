import type { Prisma } from '@prisma/client';
import type { prisma } from './prisma';

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

export interface StockLine {
  productId: string;
  size: string;
  quantity: number;
}

/**
 * Stock model
 *  - If a product has rows in ProductStock, stock is tracked per size and those rows are authoritative.
 *  - Otherwise Product.stockCount is a single pool (null = not tracked, unlimited).
 * Reserving is a conditional UPDATE ("... WHERE quantity >= n"), so two customers can never take the same last unit.
 * Always call inside the same transaction that creates / changes the order, so both succeed or both roll back.
 */
const ordered = (lines: StockLine[]) =>
  [...lines].sort((a, b) => (a.productId + '|' + a.size).localeCompare(b.productId + '|' + b.size)); // same lock order => no deadlocks

export async function reserveStock(
  tx: Tx,
  lines: StockLine[]
): Promise<{ ok: true } | { ok: false; productId: string; size: string }> {
  const taken: StockLine[] = [];
  for (const l of ordered(lines)) {
    const rows = await tx.productStock.findMany({ where: { productId: l.productId }, select: { id: true, size: true } });
    const perSize = rows.length > 0;
    let ok = true;
    if (perSize) {
      const match = rows.find((row) => row.size.toLowerCase() === l.size.toLowerCase());
      if (!match) {
        ok = false;
      } else {
        const r = await tx.productStock.updateMany({
          where: { id: match.id, quantity: { gte: l.quantity } },
          data: { quantity: { decrement: l.quantity } },
        });
        ok = r.count === 1;
      }
    } else {
      const p = await tx.product.findUnique({ where: { id: l.productId }, select: { stockCount: true } });
      if (p && p.stockCount !== null) {
        const r = await tx.product.updateMany({
          where: { id: l.productId, stockCount: { gte: l.quantity } },
          data: { stockCount: { decrement: l.quantity } },
        });
        ok = r.count === 1;
      }
    }
    if (!ok) {
      await releaseStock(tx, taken);
      return { ok: false, productId: l.productId, size: l.size };
    }
    taken.push(l);
  }
  return { ok: true };
}

export async function releaseStock(tx: Tx, lines: StockLine[]) {
  for (const l of ordered(lines)) {
    const rows = await tx.productStock.findMany({ where: { productId: l.productId }, select: { id: true, size: true } });
    if (rows.length > 0) {
      const match = rows.find((row) => row.size.toLowerCase() === l.size.toLowerCase());
      if (match) {
        await tx.productStock.updateMany({
          where: { id: match.id },
          data: { quantity: { increment: l.quantity } },
        });
      }
    } else {
      await tx.product.updateMany({
        where: { id: l.productId, stockCount: { not: null } },
        data: { stockCount: { increment: l.quantity } },
      });
    }
  }
}

export interface Availability {
  /** units available for this size; null = unlimited / not tracked */
  forSize: (size: string) => number | null;
  /** units available for the whole product when stock is a single pool (used to cap the sum across sizes) */
  pool: number | null;
  perSize: boolean;
}

export async function loadAvailability(db: Db, products: { id: string; stockCount: number | null }[]): Promise<Map<string, Availability>> {
  const rows = await db.productStock.findMany({ where: { productId: { in: products.map((p) => p.id) } } });
  const out = new Map<string, Availability>();
  for (const p of products) {
    const mine = rows.filter((r) => r.productId === p.id);
    if (mine.length > 0) {
      out.set(p.id, {
        perSize: true,
        pool: null,
        forSize: (size) => mine.find((r) => r.size.toLowerCase() === size.toLowerCase())?.quantity ?? 0,
      });
    } else {
      out.set(p.id, { perSize: false, pool: p.stockCount, forSize: () => p.stockCount });
    }
  }
  return out;
}
