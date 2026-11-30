import { z } from 'zod';
import { needUser, json } from '@/lib/auth/http';
import { cancelOrder } from '@/lib/orders';
import { rateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const schema = z.object({ reason: z.string().trim().max(200).optional() });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await needUser(req);
  if (a.res) return a.res;
  if (!(await rateLimit(`cancel:${a.user.id}`, 10, 3600_000))) return json({ error: 'Too many requests. Please try again later.' }, 429);
  const { id } = await params;
  if (!/^[a-z0-9]{10,40}$/.test(id)) return json({ error: 'Order not found.' }, 404);
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  const reason = (parsed.success && parsed.data.reason) || 'Cancelled by customer';
  try {
    const r = await cancelOrder(id, { by: 'CUSTOMER', reason, code: 'CUSTOMER_REQUEST', ownerId: a.user.id });
    if (!r.ok) return json({ error: r.error }, r.error === 'Order not found.' ? 404 : 409);
    return json({ ok: true, refunded: r.refunded });
  } catch (e) {
    console.error('customer cancel error', e);
    return json({ error: 'We could not cancel the order right now. Please try again.' }, 500);
  }
}
