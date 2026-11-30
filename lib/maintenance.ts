import { prisma } from './prisma';
import { expireStaleOrders } from './orders';
import { processOutbox, cleanupNotifications } from './notify/outbox';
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
export async function runMaintenance() {
  const out: Record<string, unknown> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      out[name] = await fn();
    } catch (e: any) {
      console.error(`maintenance step "${name}" failed`, e?.message || e);
      out[name] = { error: String(e?.message || e).slice(0, 200) };
    }
  };

  await step('orders', () => expireStaleOrders(50));
  await step('emails', () => processOutbox({ limit: 60 })); // about 60 sends fit comfortably inside the 60 s limit
  await step('tracking', () => syncTracking(25));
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
}
