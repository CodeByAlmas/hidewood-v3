import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { needUser, json } from '@/lib/auth/http';
import { GLOBAL_CURRENCIES } from '@/lib/currency';

export const dynamic = 'force-dynamic';

const clean = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
const schema = z.object({
  name: z.string().transform(clean).pipe(z.string().min(2).max(80)).optional(),
  marketingOptIn: z.boolean().optional(),
  preferredCurrency: z.string().max(3).optional(),
});

export async function GET(req: Request) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const u = await prisma.user.findUnique({ where: { id: a.user.id }, select: { email: true, name: true, phone: true, marketingOptIn: true, preferredCurrency: true, createdAt: true } });
  return json({ profile: u });
}

export async function PATCH(req: Request) {
  const a = await needUser(req);
  if (a.res) return a.res;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message || 'Invalid details.' }, 400);
  const d = parsed.data;
  const cur = d.preferredCurrency?.toUpperCase();
  const updated = await prisma.user.update({
    where: { id: a.user.id },
    data: {
      ...(d.name !== undefined ? { name: d.name } : {}),
      ...(d.marketingOptIn !== undefined ? { marketingOptIn: d.marketingOptIn } : {}),
      ...(cur && GLOBAL_CURRENCIES.includes(cur) ? { preferredCurrency: cur } : {}),
    },
    select: { email: true, name: true, phone: true, marketingOptIn: true, preferredCurrency: true },
  });
  return json({ profile: updated });
}
