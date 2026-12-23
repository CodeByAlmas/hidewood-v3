import { prisma } from '@/lib/prisma';
import { needUser, json } from '@/lib/auth/http';

export const dynamic = 'force-dynamic';

const CUID_RE = /^[a-z0-9]{10,40}$/;

/** A customer can open the invoices / credit notes of their own orders only. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const { id } = await params;
  if (!CUID_RE.test(id)) return json({ error: 'Invalid invoice identifier.' }, 400);
  const inv = await prisma.invoice.findUnique({ where: { id }, include: { order: { select: { userId: true } } } });
  if (!inv || inv.order.userId !== a.user.id) return json({ error: 'Invoice not found.' }, 404);
  const res = json({ invoice: { id: inv.id, number: inv.number, kind: inv.kind, issuedAt: inv.issuedAt, data: inv.data } });
  res.headers.set('Cache-Control', 'private, no-store');
  return res;
}
