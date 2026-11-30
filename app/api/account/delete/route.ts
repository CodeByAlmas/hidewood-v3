import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { needUser, json } from '@/lib/auth/http';
import { NextResponse } from 'next/server';
import { clearedSessionCookie } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

const schema = z.object({ confirm: z.literal('DELETE') });

/**
 * Right to erasure (India's DPDP Act / GDPR style): removes the login, saved addresses and verified phones and
 * anonymises the profile. Order rows are kept (tax law requires invoices to be retained) but are no longer linked to a login.
 * Refused while an order is still in progress, so nothing gets stranded.
 */
export async function POST(req: Request) {
  const a = await needUser(req);
  if (a.res) return a.res;
  if (!schema.safeParse(await req.json().catch(() => null)).success) return json({ error: 'Type DELETE to confirm.' }, 400);

  const open = await prisma.order.count({
    where: { userId: a.user.id, status: { in: ['PENDING', 'PAID', 'COD_PLACED', 'CRAFTING', 'IN_TRANSIT', 'RTO', 'PAYMENT_REVIEW'] } },
  });
  if (open > 0) return json({ error: 'You have orders in progress. Please delete your account after they are delivered or cancelled.' }, 409);

  await prisma.$transaction([
    prisma.session.deleteMany({ where: { userId: a.user.id } }),
    prisma.address.deleteMany({ where: { userId: a.user.id } }),
    prisma.verifiedPhone.deleteMany({ where: { userId: a.user.id } }),
    prisma.account.deleteMany({ where: { userId: a.user.id } }),
    prisma.user.update({
      where: { id: a.user.id },
      data: { email: `erased-${a.user.id}@erased.invalid`, name: null, phone: null, image: null, marketingOptIn: false, deletedAt: new Date() },
    }),
  ]);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(clearedSessionCookie());
  return res;
}
