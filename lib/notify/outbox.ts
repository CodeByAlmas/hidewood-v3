import { after } from 'next/server';
import { prisma } from '../prisma';
import { sendEmail } from './providers';

/**
 * Transactional outbox: every e-mail is first written to the database (so it can never be lost if the
 * provider is down) and is then sent. A cron job retries failures with back-off; after 8 tries it is
 * marked DEAD and shows up in the admin "System" page.
 */
export interface Outgoing {
  to: string;
  template: string;
  subject: string;
  text: string;
  html?: string;
  dedupeKey?: string; // same key => sent at most once, however many times the triggering code runs
}

/** Runs work after the HTTP response is sent (Next.js `after`); outside a request (cron, tests) it just runs. */
export function runAfter(fn: () => Promise<unknown>) {
  const safe = () => fn().catch((e) => console.error('background task failed', e?.message || e));
  try {
    after(safe);
  } catch {
    void safe();
  }
}

export async function enqueue(n: Outgoing): Promise<string | null> {
  try {
    const row = await prisma.notification.create({
      data: {
        channel: 'EMAIL',
        to: n.to,
        template: n.template,
        subject: n.subject,
        body: n.text,
        html: n.html ?? null,
        dedupeKey: n.dedupeKey ?? null,
      },
      select: { id: true },
    });
    runAfter(() => processOutbox({ ids: [row.id] }));
    return row.id;
  } catch (e: any) {
    if (e?.code === 'P2002') return null; // already queued/sent
    console.error('enqueue failed', e?.message || e);
    return null;
  }
}

const backoffMs = (attempts: number) => Math.min(6 * 3600_000, 2 * 60_000 * 2 ** Math.max(0, attempts - 1));

export async function processOutbox(opts: { ids?: string[]; limit?: number } = {}) {
  const now = new Date();
  const rows = await prisma.notification.findMany({
    where: {
      status: { in: ['PENDING', 'FAILED'] },
      nextAttemptAt: { lte: now },
      ...(opts.ids ? { id: { in: opts.ids } } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: opts.limit ?? 20,
  });

  let sent = 0;
  let failed = 0;
  let dead = 0;
  for (const r of rows) {
    // lease: whoever flips nextAttemptAt first owns this row for the next 2 minutes
    const lease = await prisma.notification.updateMany({
      where: { id: r.id, status: { in: ['PENDING', 'FAILED'] }, nextAttemptAt: { lte: now } },
      data: { nextAttemptAt: new Date(Date.now() + 120_000), attempts: { increment: 1 } },
    });
    if (lease.count === 0) continue;
    try {
      const out = await sendEmail({
        to: r.to,
        subject: r.subject || '(no subject)',
        text: r.body,
        html: r.html || undefined,
        idempotencyKey: r.id,
      });
      await prisma.notification.update({
        where: { id: r.id },
        data: { status: 'SENT', sentAt: new Date(), providerId: out.id ?? null, lastError: null },
      });
      sent++;
    } catch (e: any) {
      const attempts = r.attempts + 1;
      const isDead = attempts >= 8;
      await prisma.notification.update({
        where: { id: r.id },
        data: {
          status: isDead ? 'DEAD' : 'FAILED',
          lastError: String(e?.message || e).slice(0, 300),
          nextAttemptAt: new Date(Date.now() + backoffMs(attempts)),
        },
      });
      if (isDead) {
        dead++;
      } else {
        failed++;
      }
    }
    if (rows.length > 1) await new Promise((res) => setTimeout(res, 550)); // stay under provider rate limits
  }
  return { sent, failed, dead };
}

export async function cleanupNotifications() {
  await prisma.notification.deleteMany({ where: { status: 'SENT', createdAt: { lt: new Date(Date.now() - 90 * 86400_000) } } });
}
