import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { adminGate, fail, ok } from '@/lib/adminApi';

export const dynamic = 'force-dynamic';

/** Invoice / credit note snapshot for printing (admin may open any invoice). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;
  const inv = await prisma.invoice.findUnique({ where: { id } });
  if (!inv) return fail('Invoice not found', 404);
  return ok({ invoice: { id: inv.id, number: inv.number, kind: inv.kind, issuedAt: inv.issuedAt, data: inv.data } });
}
