import { NextResponse } from 'next/server';
import { runMaintenance } from '@/lib/maintenance';
import { safeEqual } from '@/lib/security';
import { prisma } from '@/lib/prisma';
import type { Prisma } from '@prisma/client';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Called by Vercel Cron (it sends `Authorization: Bearer $CRON_SECRET` automatically when CRON_SECRET is set) or by any
 * external pinger (cron-job.org, GitHub Actions) with the same header. Without the secret nobody can run it.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 503 });
  const auth = req.headers.get('authorization') || '';
  if (!safeEqual(auth, `Bearer ${secret}`)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const result = await runMaintenance();
  // one fixed row, overwritten every run: the admin "System" page shows when the scheduler last ran
  const meta = result as unknown as Prisma.InputJsonValue;
  await prisma.auditLog
    .upsert({ where: { id: 'cron:last' }, create: { id: 'cron:last', actor: 'system', action: 'cron.run', meta }, update: { createdAt: new Date(), meta } })
    .catch(() => {});
  return NextResponse.json({ ok: true, at: new Date().toISOString(), result });
}
