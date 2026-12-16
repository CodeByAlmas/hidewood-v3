import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { orderLabel } from './format';
import { buildCreditNoteData, buildInvoiceData, financialYear, type InvoiceData } from './gst';

type Tx = Prisma.TransactionClient;

const PREFIX = { TAX_INVOICE: 'INV', EXPORT_INVOICE: 'EXP', CREDIT_NOTE: 'CN' } as const;

/**
 * Gap-free numbering per financial year and document type, e.g. INV/26-27/000001 (16 characters or less, as GST requires).
 * The counter is incremented inside the same transaction that stores the invoice, so a rollback never burns a number.
 */
async function nextNumber(tx: Tx, kind: keyof typeof PREFIX, when: Date) {
  const fy = financialYear(when);
  const id = `${PREFIX[kind]}-${fy}`;
  const rows = await tx.$queryRaw<{ last: number }[]>`
    INSERT INTO "InvoiceCounter" ("id", "last") VALUES (${id}, 1)
    ON CONFLICT ("id") DO UPDATE SET "last" = "InvoiceCounter"."last" + 1
    RETURNING "last"`;
  const seq = Number(rows[0].last);
  return { fy, seq, number: `${PREFIX[kind]}/${fy}/${String(seq).padStart(6, '0')}` };
}

/** Issues the tax invoice (domestic) or export invoice when an order is shipped. Idempotent. */
export async function issueInvoice(orderId: string, externalTx?: Tx) {
  const run = async (tx: Tx) => {
    const existing = await tx.invoice.findUnique({ where: { dedupeKey: `inv:${orderId}` } });
    if (existing) return existing;
    const o = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
    if (!o) throw new Error('Order not found');
    const kind = o.region === 'IN' ? 'TAX_INVOICE' : 'EXPORT_INVOICE';
    const now = new Date();
    const n = await nextNumber(tx, kind, now);
    const data = buildInvoiceData(
      { ...o, orderLabel: orderLabel(o.orderNumber) },
      kind,
      n.number,
      now
    );
    return tx.invoice.create({
      data: { orderId, kind, number: n.number, fy: n.fy, seq: n.seq, dedupeKey: `inv:${orderId}`, issuedAt: now, data: data as unknown as Prisma.InputJsonValue },
    });
  };
  return externalTx ? run(externalTx) : prisma.$transaction(run);
}

/** Issues a credit note for a processed refund, if an invoice exists for the order. Idempotent. */
export async function issueCreditNote(orderId: string, refundId: string, refundMinor: number) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.invoice.findUnique({ where: { dedupeKey: `cn:${refundId}` } });
    if (existing) return existing;
    const inv = await tx.invoice.findUnique({ where: { dedupeKey: `inv:${orderId}` } });
    if (!inv) return null; // never invoiced (cancelled before dispatch): nothing to reverse
    const now = new Date();
    const n = await nextNumber(tx, 'CREDIT_NOTE', now);
    const data = buildCreditNoteData(inv.data as unknown as InvoiceData, refundMinor, n.number, now);
    return tx.invoice.create({
      data: { orderId, kind: 'CREDIT_NOTE', number: n.number, fy: n.fy, seq: n.seq, dedupeKey: `cn:${refundId}`, issuedAt: now, data: data as unknown as Prisma.InputJsonValue },
    });
  });
}
