import { NextRequest } from 'next/server';
import { z } from 'zod';
import { adminGate, fail, ipOf, ok } from '@/lib/adminApi';
import { audit } from '@/lib/audit';
import { ReturnError, decideReturn, receiveReturn, refundReturn } from '@/lib/returns';
import { toMinor } from '@/lib/orderCore';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), note: z.string().trim().max(500).optional() }),
  z.object({ action: z.literal('reject'), note: z.string().trim().min(3, 'Tell the customer why it was declined').max(500) }),
  z.object({ action: z.literal('receive'), restock: z.boolean().default(true) }),
  z.object({ action: z.literal('refund'), amount: z.number().positive().max(10_000_000).optional(), includeShipping: z.boolean().optional() }),
]);

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await adminGate(req);
  if (g) return g;
  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message || 'Invalid request');
  const a = parsed.data;
  try {
    if (a.action === 'approve') await decideReturn(id, 'APPROVE', a.note);
    else if (a.action === 'reject') await decideReturn(id, 'REJECT', a.note);
    else if (a.action === 'receive') await receiveReturn(id, a.restock);
    else await refundReturn(id, { amountMinor: a.amount === undefined ? undefined : toMinor(a.amount), includeShipping: a.includeShipping, by: 'ADMIN' });
    await audit('admin', `return.${a.action}`, 'ReturnRequest', id, a as unknown as Record<string, unknown>, ipOf(req));
    return ok({ ok: true });
  } catch (e: any) {
    if (e instanceof ReturnError) return fail(e.message, e.status);
    console.error('admin return action failed', a.action, id, e?.message || e);
    return fail('Something went wrong. Please try again.', 500);
  }
}
