import { after } from 'next/server';
import { prisma } from '../prisma';
import { maskEmail } from '../security';
import { isValidEmailAddress, sanitizeProviderError, sendEmail } from './providers';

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
  const safe = () => fn().catch((e) => console.error('background task failed', sanitizeProviderError(String(e?.message || e))));
  try {
    after(safe);
  } catch {
    void safe();
  }
}

export async function enqueue(n: Outgoing): Promise<string | null> {
  const to = (n.to || '').trim();
  if (!isValidEmailAddress(to) || to.toLowerCase().endsWith('@erased.invalid')) {
    console.warn('enqueue skipped: missing or non-deliverable recipient', to ? maskEmail(to) : '(empty)');
    return null;
  }
  try {
    const row = await prisma.notification.create({
      data: {
        channel: 'EMAIL',
        to,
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
    console.error('enqueue failed', sanitizeProviderError(String(e?.message || e)));
    return null;
  }
}

const backoffMs = (attempts: number) => Math.min(6 * 3600_000, 2 * 60_000 * 2 ** Math.max(0, attempts - 1));
export const OUTBOX_DEFAULT_BUDGET_MS = 25_000;
const OUTBOX_DEFAULT_PACE_MS = 550;

export async function processOutbox(opts: { ids?: string[]; limit?: number; budgetMs?: number; paceMs?: number } = {}) {
  const startedAt = Date.now();
  const budgetMs =
    typeof opts.budgetMs === 'number' && Number.isFinite(opts.budgetMs) && opts.budgetMs > 0
      ? opts.budgetMs
      : OUTBOX_DEFAULT_BUDGET_MS;
  const paceMs =
    typeof opts.paceMs === 'number' && Number.isFinite(opts.paceMs) && opts.paceMs >= 0
      ? opts.paceMs
      : OUTBOX_DEFAULT_PACE_MS;
  // Reserve minimal headroom so a batch close to exhaustion stops before launching another 10s HTTP request
  const minStartHeadroomMs = budgetMs >= 10_000 ? 1_500 : 0;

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
  let processed = 0;
  let stoppedByBudget = false;
  let nextIndex = 0;

  for (let i = 0; i < rows.length; i++) {
    const remainingBefore = budgetMs - (Date.now() - startedAt);
    if (remainingBefore <= 0 || (processed > 0 && remainingBefore < minStartHeadroomMs)) {
      stoppedByBudget = true;
      nextIndex = i;
      break;
    }

    const r = rows[i];
    // lease: whoever flips nextAttemptAt first owns this row for the next 2 minutes
    const lease = await prisma.notification.updateMany({
      where: { id: r.id, status: { in: ['PENDING', 'FAILED'] }, nextAttemptAt: { lte: now } },
      data: { nextAttemptAt: new Date(Date.now() + 120_000), attempts: { increment: 1 } },
    });
    if (lease.count === 0) continue;
    processed++;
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
          lastError: sanitizeProviderError(String(e?.message || e)).slice(0, 300),
          nextAttemptAt: new Date(Date.now() + backoffMs(attempts)),
        },
      });
      if (isDead) {
        dead++;
      } else {
        failed++;
      }
    }
    if (i < rows.length - 1 && paceMs > 0) {
      const remainingAfter = budgetMs - (Date.now() - startedAt);
      if (remainingAfter <= paceMs || (minStartHeadroomMs > 0 && remainingAfter - paceMs < minStartHeadroomMs)) {
        stoppedByBudget = true;
        nextIndex = i + 1;
        break;
      }
      await new Promise((res) => setTimeout(res, paceMs)); // stay under provider rate limits
    }
  }
  return stoppedByBudget ? { sent, failed, dead, stoppedByBudget: true, remaining: rows.length - nextIndex } : { sent, failed, dead };
}

export async function cleanupNotifications() {
  await prisma.notification.deleteMany({ where: { status: 'SENT', createdAt: { lt: new Date(Date.now() - 90 * 86400_000) } } });
}
