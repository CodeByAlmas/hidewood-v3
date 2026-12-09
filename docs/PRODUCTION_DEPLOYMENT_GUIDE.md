# Hidewood v3 — Production Deployment Guide

**Last Updated:** 2026-12-05  
**Target Stack:** Vercel (Next.js 16.4.6), Neon PostgreSQL (`@prisma/client` 5.22), Razorpay, Stripe, Shiprocket, Resend, MSG91/Twilio, Cloudinary

---

## 1. Pre-Deployment Verification Checklist
Before promoting to production, confirm:
1. Codebase checks pass cleanly on the target commit:
   - `npx tsc --noEmit`
   - `npm run build`
   - Isolated regression suite against `hidewood-test` passes (`174/174`).
2. Take a Neon backup/restore point on Production DB, then sync schema cleanly (`npx prisma db push` so the new `Combo` table is created — **never** run `prisma db push --force-reset` or test seeds on production!).
3. Live catalogue products, curated Combos, variants, HSN codes (e.g., `4202` bags/wallets, `4203` belts), GST rates, weights (`weightGrams >= 1`), and Cloudinary product images are populated via the concealed Admin Panel.

---

## 2. Required Vercel Environment Variables
Configure these in **Vercel Project Settings -> Environment Variables (Production)** (never commit `.env` to Git; never reveal values in chat/tickets):

### Core & Domains
- `DATABASE_URL` — Neon pooled connection string (`sslmode=require`)
- `DIRECT_URL` — Neon direct (unpooled) connection string for migrations
- `APP_SECRET` — `>= 32` random bytes (never reuse test secrets)
- `CRON_SECRET` — `>= 16` random bytes for `/api/cron/maintenance`
- `INDIA_HOSTS` — `hidewood.in,www.hidewood.in` (comma-separated, lowercase hostnames)
- `SITE_URL_IN` — `https://hidewood.in`
- `SITE_URL_GLOBAL` — `https://hidewood.com`

### Concealed Admin Security
- `ADMIN_PASSWORD` — Strong passkey (`>= 12` characters)
- `ADMIN_SESSION_SECRET` — `>= 32` random bytes (distinct from `APP_SECRET`)
- `ADMIN_ROUTE_PATH` — Server-only single-segment private path (e.g. `/<16+ random lowercase alphanumeric/-/_ characters>`, must NOT start with `admin`, must NOT be prefixed with `NEXT_PUBLIC_`)

### Payments (Live Credentials Only on Production)
- `RAZORPAY_KEY_ID` (`rzp_live_...`)
- `RAZORPAY_KEY_SECRET`
- `RAZORPAY_WEBHOOK_SECRET`
- `STRIPE_SECRET_KEY` (`sk_live_...`) — **currently empty in `.env`; required before `.com` goes live**
- `STRIPE_WEBHOOK_SECRET` (`whsec_...`)

### Shipping (Shiprocket)
- `SHIPROCKET_EMAIL` & `SHIPROCKET_PASSWORD` — **verify working live API user credentials; current `.env` credentials returned HTTP 422 on auth check**
- `SHIPROCKET_PICKUP_LOCATION` — Exact Warehouse / Pickup nickname in Shiprocket
- `SHIPROCKET_PICKUP_PINCODE` — Origin 6-digit pincode
- `SHIPROCKET_WEBHOOK_TOKEN` — Dedicated secret token configured in Shiprocket tracking webhooks

### Email, SMS & Bot Protection
- `RESEND_API_KEY` (`re_...`)
- `EMAIL_FROM` — Verified Resend sender identity (e.g. `Hidewood <orders@hidewood.in>`)
- `SMS_PROVIDER` (`msg91` or `twilio`)
- `MSG91_AUTH_KEY` & `MSG91_OTP_TEMPLATE_ID` (with `var1` DLT template) — **currently `MSG91_AUTH_KEY` is empty in `.env`; required for India COD OTP**
- `TURNSTILE_SECRET_KEY` & `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (recommended for OTP/login bot protection)

### Legal, Tax & Cloudinary Media
- `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- `SELLER_LEGAL_NAME`, `SELLER_GSTIN`, `SELLER_STATE`, `SELLER_ADDRESS`, `SELLER_PAN`, `SELLER_IEC`, `SELLER_LUT_ARN`
- `SUPPORT_EMAIL`, `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `NEXT_PUBLIC_SUPPORT_EMAIL`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`
- `GRIEVANCE_OFFICER_NAME` — **currently empty in `.env`; legally required under India Consumer Protection (E-Commerce) Rules, 2020**
- `ADMIN_ALERT_EMAIL`

---

## 3. Cron / Background Maintenance Compatibility (Vercel Hobby vs Pro)
`vercel.json` configures a Hobby-compatible daily safety net:
```json
{
  "crons": [
    { "path": "/api/cron/maintenance", "schedule": "0 3 * * *" }
  ]
}
```
And `.github/workflows/maintenance-cron.yml` triggers the endpoint **every 10 minutes** (`*/10 * * * *`), preserving the intended maintenance cadence on **both Vercel Hobby and Pro**:
- **Vercel Hobby Setup (Recommended External Scheduler):**
  1. Add repository Secret `CRON_SECRET` in GitHub Settings -> Secrets and variables -> Actions (exact same value as Vercel's `CRON_SECRET`; never commit it).
  2. Add repository Variable `HIDEWOOD_CRON_URL` (e.g., `https://hidewood.in/api/cron/maintenance`).
  3. The workflow sends `GET` with `Authorization: Bearer <CRON_SECRET>`. Alternatively, configure cron-job.org every 5–10 minutes with the exact same URL and `Authorization` header.
- **Vercel Pro / Enterprise Option:** You may set `vercel.json` schedule back to `"*/10 * * * *"` directly if desired.
- **Why 10 minutes matters:** `/api/cron/maintenance` drains the notification email outbox (`Notification`), reconciles missed payment webhooks (`PENDING` orders older than 36 min hold), restores uncollected stock, polls Shiprocket tracking updates, and refreshes daily FX rates.

---

## 4. External Webhook Configuration
1. **Razorpay Dashboard -> Webhooks:**
   - URL: `https://hidewood.in/api/webhook/razorpay`
   - Secret: matches `RAZORPAY_WEBHOOK_SECRET`
   - Events: `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, `refund.failed`
2. **Stripe Dashboard -> Developers -> Webhooks:**
   - URL: `https://hidewood.com/api/webhook/stripe`
   - Secret: matches `STRIPE_WEBHOOK_SECRET`
   - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `charge.refunded`, `charge.refund.updated`
3. **Shiprocket -> Settings -> API -> Webhooks:**
   - URL: `https://hidewood.in/api/webhook/courier`
   - Token / Header: `x-api-key: <SHIPROCKET_WEBHOOK_TOKEN>`

---

## 5. Domain Routing & Post-Deploy Smoke Verification
1. Attach both `hidewood.in` (`www.hidewood.in`) and `hidewood.com` (`www.hidewood.com`) to the same Vercel project; configure `www -> apex` (or vice versa) consistent with `INDIA_HOSTS` and `SITE_URL_*`.
2. Smoke checks immediately after deploy (read-only / safe):
   - `GET https://hidewood.in/api/health` -> `{"ok":true,"db":true}`
   - `GET https://hidewood.in/admin` -> `404`
   - `GET https://hidewood.in/robots.txt` & `/sitemap.xml` -> valid output, no admin path exposed
   - Log into `https://hidewood.in/<CONCEALED_ADMIN_PATH>/system` -> verify **all 21 checks** (Required + Recommended) pass green (`Site URLs (https)`, `E-mail sending`, `SMS sending`, `Stripe key`, `Shiprocket`, `Private admin path`, etc.) and verify cron heartbeat updates.
