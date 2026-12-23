import { prisma } from '@/lib/prisma';
import { needUser, json } from '@/lib/auth/http';
import { getRegion } from '@/lib/region';
import { addressBookSchema, firstError } from '@/lib/validate';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

const CUID_RE = /^[a-z0-9]{10,40}$/;

export async function PATCH(req: Request, { params }: Ctx) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const { id } = await params;
  if (!CUID_RE.test(id)) return json({ error: 'Invalid address identifier.' }, 400);
  const mine = await prisma.address.findFirst({ where: { id, userId: a.user.id }, select: { id: true } });
  if (!mine) return json({ error: 'Address not found.' }, 404);

  const parsed = addressBookSchema(getRegion(req.headers)).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: firstError(parsed.error) }, 400);
  const { _ship, isDefault, ...d } = parsed.data;
  void _ship;

  const updated = await prisma.$transaction(async (tx) => {
    if (isDefault === true) await tx.address.updateMany({ where: { userId: a.user.id }, data: { isDefault: false } });
    return tx.address.update({
      where: { id },
      data: { label: d.label || null, fullName: d.fullName, phone: d.phone, line1: d.line1, line2: d.line2 || null, landmark: d.landmark || null, city: d.city, state: d.state, postalCode: d.postalCode, country: d.country, ...(isDefault === true ? { isDefault: true } : {}) },
    });
  });
  return json({ address: updated });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const { id } = await params;
  if (!CUID_RE.test(id)) return json({ error: 'Invalid address identifier.' }, 400);
  const gone = await prisma.address.deleteMany({ where: { id, userId: a.user.id } });
  if (gone.count === 0) return json({ error: 'Address not found.' }, 404);
  // keep one default if any address is left
  const left = await prisma.address.findMany({ where: { userId: a.user.id }, orderBy: { updatedAt: 'desc' } });
  if (left.length && !left.some((x) => x.isDefault)) await prisma.address.update({ where: { id: left[0].id }, data: { isDefault: true } });
  return json({ ok: true });
}
