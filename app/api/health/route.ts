import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/** Uptime check (UptimeRobot / Better Stack / Vercel): 200 when the database answers, 503 otherwise. Reveals nothing sensitive. */
export async function GET() {
  const t = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ ok: true, db: true, ms: Date.now() - t });
  } catch {
    return NextResponse.json({ ok: false, db: false }, { status: 503 });
  }
}
