import { prisma } from '@/lib/prisma';
import { needUser, json } from '@/lib/auth/http';
import { getRegion } from '@/lib/region';
import { addressBookSchema, firstError } from '@/lib/validate';

export const dynamic = 'force-dynamic';

const MAX_ADDRESSES = 10;

/** Saved addresses for the store the customer is on (.in => Indian addresses, .com => international ones). */
export async function GET(req: Request) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const region = getRegion(req.headers);
  const rows = await prisma.address.findMany({
    where: { userId: a.user.id, country: region === 'IN' ? 'IN' : { not: 'IN' } },
    orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
  });
  return json({ addresses: rows });
}

export async function POST(req: Request) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const region = getRegion(req.headers);
  const parsed = addressBookSchema(region).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: firstError(parsed.error) }, 400);
  const { _ship, isDefault, ...d } = parsed.data;
  void _ship;

  const count = await prisma.address.count({ where: { userId: a.user.id } });
  if (count >= MAX_ADDRESSES) return json({ error: `You can save up to ${MAX_ADDRESSES} addresses. Delete one first.` }, 400);

  const makeDefault = isDefault === true || count === 0;
  const created = await prisma.$transaction(async (tx) => {
    if (makeDefault) await tx.address.updateMany({ where: { userId: a.user.id }, data: { isDefault: false } });
    return tx.address.create({
      data: { userId: a.user.id, label: d.label || null, fullName: d.fullName, phone: d.phone, line1: d.line1, line2: d.line2 || null, landmark: d.landmark || null, city: d.city, state: d.state, postalCode: d.postalCode, country: d.country, isDefault: makeDefault },
    });
  });
  return json({ address: created }, 201);
}
