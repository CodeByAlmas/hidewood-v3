import { prisma } from './prisma';
import { expireStaleOrders } from './orders';
import { processOutbox, cleanupNotifications, OUTBOX_DEFAULT_BUDGET_MS } from './notify/outbox';
import { syncTracking } from './shipping';
import { refreshFxRates } from './fx';
import { cleanupOtps } from './auth/otp';
import { cleanupSessions } from './auth/session';
import { cleanupRateLimits } from './rateLimit';

/**
 * The housekeeping job (every 5-10 minutes in production, see vercel.json / HIDEWOOD_SETUP.md). Each step is independent:
 * one failing step never stops the others.
 *   1. unpaid online orders: recover paid-but-unconfirmed ones, cancel the rest, give the stock + coupons back
 *   2. send / retry e-mails
 *   3. courier tracking fallback (if a Shiprocket webhook was missed)
 *   4. refresh exchange rates, delete expired OTPs / sessions / rate-limit rows / old webhook ids
 */
const MAINT_LOCK_KEY = 'lock:maintenance';
const MAINT_LEASE_SECONDS = 110;

/** Shared cron secret validation (trimmed minimum 16 chars) used by both cron endpoint and admin diagnostics. */
export function resolveCronSecret(raw = process.env.CRON_SECRET): string | null {
  const secret = (raw || '').trim();
  return secret.length >= 16 ? secret : null;
}

async function acquireMaintenanceLock(): Promise<Date | null> {
  const rows = await prisma.$queryRaw<{ resetAt: Date }[]>`
    INSERT INTO "RateLimit" ("key", "count", "resetAt")
    VALUES (${MAINT_LOCK_KEY}, 1, now() + (${MAINT_LEASE_SECONDS}::double precision * interval '1 second'))
    ON CONFLICT ("key") DO UPDATE SET
      "count"   = "RateLimit"."count" + 1,
      "resetAt" = now() + (${MAINT_LEASE_SECONDS}::double precision * interval '1 second')
    WHERE "RateLimit"."resetAt" <= now()
    RETURNING "resetAt"`;
  return rows[0]?.resetAt ?? null;
}

async function releaseMaintenanceLock(leaseAt: Date) {
  await prisma.$executeRaw`DELETE FROM "RateLimit" WHERE "key" = ${MAINT_LOCK_KEY} AND "resetAt" = ${leaseAt}`.catch(() => {});
}

export async function runMaintenance() {
  const leaseAt = await acquireMaintenanceLock();
  if (!leaseAt) {
    return { skipped: true, reason: 'Maintenance is already running.' };
  }
  const out: Record<string, unknown> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      out[name] = await fn();
    } catch (e: any) {
      console.error(`maintenance step "${name}" failed`, e?.message || e);
      out[name] = { error: String(e?.message || e).slice(0, 200) };
    }
  };

  try {
    await step('orders', () => expireStaleOrders(30));
    await step('emails', () => processOutbox({ limit: 40, budgetMs: OUTBOX_DEFAULT_BUDGET_MS })); // cumulative budget keeps total run well inside maxDuration=60
    await step('tracking', () => syncTracking(20));
    await step('fx', async () => {
      const newest = await prisma.fxRate.findFirst({ orderBy: { fetchedAt: 'desc' }, select: { fetchedAt: true } });
      if (!newest || Date.now() - newest.fetchedAt.getTime() > 12 * 3600_000) return (await refreshFxRates()) ?? 'unchanged';
      return 'fresh';
    });
    await step('cleanup', async () => {
      await Promise.all([
        cleanupOtps(),
        cleanupSessions(),
        cleanupRateLimits(),
        cleanupNotifications(),
        prisma.webhookEvent.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 86400_000) } } }),
      ]);
      return 'done';
    });
    return out;
  } finally {
    await releaseMaintenanceLock(leaseAt);
  }
}
