import { NextRequest } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { adminGate, fail, ipOf, ok } from '@/lib/adminApi';
import { adminConfigured } from '@/lib/adminAuth';
import { getAdminBasePath } from '@/lib/adminRoute';
import { audit } from '@/lib/audit';
import { fxStatus, refreshFxRates, resetFxCache } from '@/lib/fx';
import { runMaintenance, resolveCronSecret } from '@/lib/maintenance';
import { processOutbox } from '@/lib/notify/outbox';
import { emailProviderName, emailSenderConfigured, inspectSmsConfig } from '@/lib/notify/providers';
import { inspectCloudinaryConfig } from '@/lib/cloudinary';
import { shiprocketConfigured } from '@/lib/gateways/shiprocket';
import { turnstileConfigured } from '@/lib/turnstile';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const has = (...names: string[]) => names.every((n) => Boolean(process.env[n] && String(process.env[n]).trim()));
const isProd = process.env.NODE_ENV === 'production';

type Check = { id: string; label: string; ok: boolean; required: boolean; hint: string };

function readiness(): Check[] {
  const c = (id: string, label: string, okay: boolean, required: boolean, hint: string): Check => ({ id, label, ok: okay, required, hint });
  const siteOk = (u: string) => /^https:\/\//.test(u) && !/localhost/.test(u);
  const smsDiag = inspectSmsConfig();
  const cldDiag = inspectCloudinaryConfig();
  const cldOk = cldDiag.ok && cldDiag.configured;
  const cldHint = !cldDiag.ok
    ? 'CLOUDINARY_* configuration is missing or invalid (no spaces or special chars in cloud name/keys)'
    : 'CLOUDINARY_* keys';
  return [
    c('db', 'Database URL', has('DATABASE_URL'), true, 'DATABASE_URL (Neon pooled connection string)'),
    c('secret', 'APP_SECRET (32+ chars)', (process.env.APP_SECRET || '').length >= 32, true, 'Random 48+ character string. Used to sign OTPs and sessions.'),
    c('admin', 'Admin login', adminConfigured(), true, 'ADMIN_PASSWORD (12+ chars) and ADMIN_SESSION_SECRET (32+ chars)'),
    c('admin-route', 'Private admin path', Boolean(getAdminBasePath()), true, 'ADMIN_ROUTE_PATH (private single-segment URL path, 8+ chars, never /admin, never NEXT_PUBLIC_)'),
    c('urls', 'Site URLs (https)', siteOk(config.siteUrlIn) && siteOk(config.siteUrlGlobal), isProd, 'SITE_URL_IN and SITE_URL_GLOBAL must be your real https:// domains'),
    c('india-hosts', 'India host list', config.indiaHosts.length > 0, true, 'INDIA_HOSTS = your .in domains, comma separated'),
    c('razorpay', 'Razorpay keys (India & international payments)', has('RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'), true, 'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET'),
    c('razorpay-wh', 'Razorpay webhook secret', has('RAZORPAY_WEBHOOK_SECRET'), true, 'Dashboard → Webhooks → /api/webhook/razorpay'),
    c('stripe', 'Stripe key (legacy fallback, optional)', has('STRIPE_SECRET_KEY'), false, 'STRIPE_SECRET_KEY (optional for historical Stripe orders)'),
    c('stripe-wh', 'Stripe webhook secret (legacy fallback, optional)', has('STRIPE_WEBHOOK_SECRET'), false, 'Dashboard → Webhooks → /api/webhook/stripe (optional for historical Stripe orders)'),
    c('shiprocket', 'Shiprocket (domestic shipping)', shiprocketConfigured() && has('SHIPROCKET_PICKUP_PINCODE'), true, 'SHIPROCKET_EMAIL / PASSWORD (API user) / PICKUP_LOCATION / PICKUP_PINCODE'),
    c('shiprocket-wh', 'Shiprocket tracking webhook token', has('SHIPROCKET_WEBHOOK_TOKEN'), false, 'SHIPROCKET_WEBHOOK_TOKEN → webhook URL /api/webhook/courier. Without it tracking is polled every cron run.'),
    c('email', `E-mail sending (${emailProviderName()})`, emailProviderName() === 'resend' && emailSenderConfigured(), true, 'RESEND_API_KEY and EMAIL_FROM (a verified sender). Login codes and order mails need this.'),
    c('sms', smsDiag.label, smsDiag.ok, config.codEnabled, 'SMS_PROVIDER=msg91 (+ MSG91_AUTH_KEY, MSG91_OTP_TEMPLATE_ID) or twilio. Cash on Delivery needs a phone OTP.'),
    c('turnstile', 'Bot protection (Turnstile)', turnstileConfigured(), false, 'TURNSTILE_SECRET_KEY + NEXT_PUBLIC_TURNSTILE_SITE_KEY. Strongly recommended: stops SMS-pumping and OTP spam.'),
    c('cron', 'Scheduler secret', Boolean(resolveCronSecret()), true, 'CRON_SECRET (16+ non-whitespace chars) and a scheduler calling /api/cron/maintenance every 5-10 minutes'),
    c('cloudinary', 'Image uploads (Cloudinary)', cldOk, false, cldHint),
    c('gst', 'Seller GST details', has('SELLER_GSTIN', 'SELLER_ADDRESS') && Boolean(config.seller.stateCode), true, 'SELLER_GSTIN, SELLER_LEGAL_NAME, SELLER_ADDRESS, SELLER_STATE_CODE. Printed on every invoice.'),
    c('export', 'Export details (IEC / LUT)', has('SELLER_IEC'), false, 'SELLER_IEC and SELLER_LUT_ARN are printed on export invoices for the .com store'),
    c('support', 'Support + grievance contact', has('SUPPORT_EMAIL', 'GRIEVANCE_OFFICER_NAME'), true, 'SUPPORT_EMAIL, SUPPORT_PHONE, GRIEVANCE_OFFICER_NAME (legally required for Indian e-commerce)'),
    c('alerts', 'Admin alert e-mail', has('ADMIN_ALERT_EMAIL'), false, 'ADMIN_ALERT_EMAIL gets an e-mail for failed refunds, payment mismatches and RTOs'),
  ];
}

export async function GET(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;
  const [pendingOrders, review, rto, failedRefunds, manualRefunds, returnsOpen, notifPending, notifFailed, notifDead, cron, fx, recent, dbPing] = await Promise.all([
    prisma.order.count({ where: { status: 'PENDING' } }),
    prisma.order.count({ where: { status: 'PAYMENT_REVIEW' } }),
    prisma.order.count({ where: { status: 'RTO' } }),
    prisma.refund.count({ where: { status: 'FAILED' } }),
    prisma.refund.count({ where: { status: 'MANUAL_DUE' } }),
    prisma.returnRequest.count({ where: { status: { in: ['REQUESTED', 'APPROVED'] } } }),
    prisma.notification.count({ where: { status: 'PENDING' } }),
    prisma.notification.count({ where: { status: 'FAILED' } }),
    prisma.notification.count({ where: { status: 'DEAD' } }),
    prisma.auditLog.findUnique({ where: { id: 'cron:last' } }),
    fxStatus(),
    prisma.auditLog.findMany({ where: { NOT: { id: 'cron:last' } }, orderBy: { createdAt: 'desc' }, take: 40 }),
    prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
  ]);
  const cronAgeMin = cron ? Math.round((Date.now() - cron.createdAt.getTime()) / 60000) : null;
  return ok({
    db: dbPing,
    checks: readiness(),
    queues: { pendingOrders, review, rto, failedRefunds, manualRefunds, returnsOpen, notifPending, notifFailed, notifDead },
    cron: { lastRunMinutesAgo: cronAgeMin, healthy: cronAgeMin !== null && cronAgeMin <= 30, result: cron?.meta ?? null },
    fx,
    audit: recent,
  });
}

const actionSchema = z.object({ action: z.enum(['retry-notifications', 'refresh-fx', 'run-maintenance']) });

export async function POST(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;
  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Unknown action');
  const { action } = parsed.data;
  try {
    let result: unknown;
    if (action === 'retry-notifications') {
      const r = await prisma.notification.updateMany({ where: { status: { in: ['FAILED', 'DEAD'] } }, data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date() } });
      result = { requeued: r.count, ...(await processOutbox({ limit: 25 })) };
    } else if (action === 'refresh-fx') {
      resetFxCache();
      result = (await refreshFxRates()) ?? { error: 'Live rates are unreachable right now; the last saved rates stay in use.' };
    } else {
      result = await runMaintenance();
    }
    await audit('admin', `system.${action}`, undefined, undefined, undefined, ipOf(req));
    return ok({ ok: true, result });
  } catch (e: any) {
    console.error('system action failed', action, e?.message || e);
    return fail('The action failed. Check the server logs.', 500);
  }
}
