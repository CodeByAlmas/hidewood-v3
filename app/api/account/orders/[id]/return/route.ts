import { z } from 'zod';
import { needUser, json } from '@/lib/auth/http';
import { requestReturn, ReturnError, RETURN_REASONS } from '@/lib/returns';
import { rateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const schema = z.object({
  items: z.array(z.object({ orderItemId: z.string().min(10).max(40), quantity: z.number().int().min(1).max(10) })).min(1).max(20),
  reason: z.enum(RETURN_REASONS),
  details: z.string().trim().max(1000).optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await needUser(req);
  if (a.res) return a.res;
  if (!(await rateLimit(`return:${a.user.id}`, 10, 3600_000))) return json({ error: 'Too many requests. Please try again later.' }, 429);
  const { id } = await params;
  if (!/^[a-z0-9]{10,40}$/.test(id)) return json({ error: 'Order not found.' }, 404);
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: 'Please choose the item(s) and a reason.' }, 400);
  try {
    const r = await requestReturn({ userId: a.user.id, orderId: id, ...parsed.data });
    return json({ ok: true, returnId: r.id }, 201);
  } catch (e) {
    if (e instanceof ReturnError) return json({ error: e.message }, e.status);
    console.error('return request error', e);
    return json({ error: 'We could not record your return. Please try again.' }, 500);
  }
}
