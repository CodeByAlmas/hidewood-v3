import type { Prisma } from '@prisma/client';
import type { prisma } from './prisma';
import type { StockLine } from './stock';

export type Tx = Prisma.TransactionClient;
export type Db = Tx | typeof prisma;
export type OrderWithItems = Prisma.OrderGetPayload<{ include: { items: true } }>;

/**
 * Locks the order row (SELECT ... FOR UPDATE) for the rest of the transaction, then returns it.
 * Every state change goes through this, so two requests that touch the same order (payment webhook + browser
 * return + cron + customer cancel) are processed one after the other, never interleaved.
 */
export async function lockOrder(tx: Tx, id: string): Promise<OrderWithItems | null> {
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
  return tx.order.findUnique({ where: { id }, include: { items: true } });
}

/** Timeline entry. Uses ON CONFLICT DO NOTHING so a repeated event never aborts the surrounding transaction. */
export async function addEvent(
  db: Db,
  orderId: string,
  type: string,
  title: string,
  opts: { detail?: string; visible?: boolean; dedupeKey?: string; at?: Date } = {}
) {
  await db.orderEvent.createMany({
    data: [{ orderId, type, title, detail: opts.detail ?? null, visible: opts.visible ?? true, dedupeKey: opts.dedupeKey ?? null, ...(opts.at ? { createdAt: opts.at } : {}) }],
    skipDuplicates: true,
  });
}

export const note = (prev: string | null | undefined, text: string) =>
  `${prev ? prev + '\n' : ''}[${new Date().toISOString()}] ${text}`;

export const stockLines = (items: { productId: string | null; size: string | null; quantity: number }[]): StockLine[] =>
  items.filter((i) => i.productId).map((i) => ({ productId: i.productId as string, size: i.size || '', quantity: i.quantity }));

export const toMinor = (n: number) => Math.round(n * 100);
