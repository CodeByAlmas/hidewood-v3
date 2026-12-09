# Hidewood v3 — Production Readiness Master Checklist

**Last Updated:** 2026-12-09 (Post Phase 5A Staging Setup & Blocker Assessment)  
**Verdict Summary:** Application code, transaction integrity, and local validation on isolated `hidewood-test` pass (`177/177` tests). In Phase 5A, Git branch `origin/staging` (`f049895`) and dedicated Vercel project `hidewood-v3-staging` (`prj_jAMusm9MgsHgjjGOqyvRbUDD2z5N`, Next.js preset) were provisioned cleanly without touching `main` or production `hidewood-v3`. **Phase 5A Hosted QA remains `BLOCKED`** pending clean Neon `hidewood-staging` DB creation (`neonctl`/`NEON_API_KEY` missing) and staging env credentials; **LIVE PUBLIC LAUNCH (Phase 5B) REMAINS BLOCKED** by production schema push, live credentials, catalogue population, and deployment gates.

---

## 1. Separated Release Gates

| Release Gate | Status | Notes |
|---|---|---|
| **1. Code Readiness** | **PASS (Verified in Phase 4)** | `prisma validate` (`0`), `tsc --noEmit` (`0`), `next build` (`0`), `git diff --check` (`0`), `177/177` automated tests (`50+30+35+32+11+19`), `16/16` adversarial security probes, and `7/7` cron/outbox probe checks passed cleanly in Phase 4. *(Changes sit uncommitted locally pending owner review before pushing.)* |
| **2. Staging Infrastructure** | **PARTIALLY PROVISIONED (`BLOCKED` on Neon & Creds)** | Git `origin/staging` (`f049895`) pushed and Vercel `hidewood-v3-staging` (`prj_jAMusm9MgsHgjjGOqyvRbUDD2z5N`, `nextjs` preset) created cleanly (`0` deploys, `0` env vars, no prod domains). Blocked by missing Neon `hidewood-staging` DB URL (`neonctl`/`NEON_API_KEY` unavailable) and staging env credentials. |
| **3. Configuration Readiness** | **BLOCKED (Vercel Empty / `.env` Incomplete)** | Vercel `hidewood-v3` has `0` env vars. Under real `@next/env` parsing, `.env` is missing/empty for `ADMIN_ROUTE_PATH`, `DIRECT_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID`, `GRIEVANCE_OFFICER_NAME`, `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`, `ADMIN_ALERT_EMAIL`. |
| **4. Integration Readiness** | **BLOCKED (External Credentials / Live Pending)** | Razorpay `.env` key is `rzp_test_*`; **Shiprocket `.env` auth failed (`HTTP 422`)**; Stripe/Resend/MSG91 keys empty in `.env`; live gateway charges/refunds/AWBs/messages remain `BLOCKED_PENDING_APPROVAL`. |
| **5. Business Readiness** | **BLOCKED (Empty Production Catalog)** | Main Neon DB currently has `0` products, `0` orders, `0` users, `0` coupons. Real leather SKUs, photography, stock counts, and CA/legal verification of HSN/GST/LUT & policy pages must be completed before opening to buyers. |
| **6. Deployment Readiness** | **PENDING** | Provision/approve isolated Vercel staging project + staging env vars + `staging` branch (Phase 5A), then production deploy + Neon backup + `npx prisma db push` (`Combo` table), domain DNS (`hidewood.in`, `hidewood.com`), live webhooks, and GitHub Actions `CRON_SECRET` + `HIDEWOOD_CRON_URL` (Phase 5B). |
| **7. Client Handover Readiness** | **PASS (Docs Delivered)** | Handover, implementation audit, security hardening, QA matrix, deployment, rollback, blockers, and Phase 1–4 reports written under `docs/` without exposing secrets or `<CONCEALED_ADMIN_PATH>`. |

---

## 2. Detailed Pre-Launch Gate Checklist

### Code, Functional & Security Hardening (Completed)
- [x] Old public `/admin` directory deleted; `/admin` and `/hw-internal-panel` return HTTP `404` (`Cache-Control: no-store`).
- [x] Server-only `ADMIN_ROUTE_PATH` (`lib/adminRoute.ts`, `proxy.ts`, `app/hw-internal-panel/layout.tsx`) active, fails closed on missing config, zero `NEXT_PUBLIC_` exposure.
- [x] Admin APIs protected via `adminGate()`, HMAC timing-safe auth, `HttpOnly`/`SameSite=strict` cookies, malformed cookie `URIError` guard, brute-force `429` rate limit, and `AuditLog`.
- [x] Server-authoritative cart/checkout pricing (`buildQuote` with `id`+`slug` dedupe), atomic conditional stock reserve/release (case-insensitive size lookup), coupon atomic `usedCount` & `perUserLimit` lock, and transaction rollbacks verified.
- [x] Return & refund lifecycle hardened: `createRefund` retries `FAILED` return refunds safely, `markManualRefundPaid` verifies owning `orderId`, duplicate webhooks & stray payments isolated cleanly.
- [x] `COD_PHONE` OTP challenges scoped per `userId`; customer sessions hashed (`SHA-256`) with IDOR-safe account/order/invoice/address queries; CSRF origin enforcement & security headers (`CSP`, `XFO`, `HSTS`, `nosniff`, `Referrer-Policy`) active.
- [x] Combos migrated to PostgreSQL (`Combo` model); unverified static reviews/order counts removed; Hobby-compatible cron + `.github/workflows/maintenance-cron.yml` configured.
- [x] Desktop (`1366x768`), Tablet (`768x1024`), and Mobile (`390x844`) layouts browser-verified cleanly after Phase 3 `40`-row Admin Products pagination & `Navbar.tsx` drawer z-index fix; `tsc --noEmit` (`0`), `next build` (`0`), `git diff --check` (`0`), and `177/177` tests passing post-final-edit.
- [x] Cron `/api/cron/maintenance` + notification outbox backoff + expired-order cancellation verified locally, and `.github/workflows/maintenance-cron.yml` guarded against accidental production fallback when `HIDEWOOD_CRON_URL` is unset.

### Staging Setup & Hosted QA Tasks (Owner Action Required — Phase 5A)
- [x] Committed Phases 1–4 fixes & docs to dedicated Git branch `staging` (`f049895`) and pushed `origin/staging` (`main` untouched).
- [x] Provisioned dedicated Vercel staging project `hidewood-v3-staging` (`prj_jAMusm9MgsHgjjGOqyvRbUDD2z5N`, Next.js preset).
- [ ] Create clean Neon branch `hidewood-staging` (`neonctl` / Neon Console) and run `npx prisma db push` strictly against `hidewood-staging`.
- [ ] Configure staging-only env vars on `hidewood-v3-staging` (`DATABASE_URL`, `DIRECT_URL`, staging secrets/`ADMIN_ROUTE_PATH`, `DEV_REGION=IN`, Razorpay/Stripe test keys, Resend sandbox/test key, Cloudinary keys), deploy `staging`, and run hosted HTTPS QA across `1366x768`, `768x1024`, and `390x844`.

### Configuration, Schema & Integrations (Owner Action Required — Phase 5B Production)
- [ ] Take a Neon backup/branch on Production DB, then run `npx prisma db push` to create the new `Combo` table safely.
- [ ] Set `ADMIN_ROUTE_PATH`, `STRIPE_SECRET_KEY`, `MSG91_AUTH_KEY`, `GRIEVANCE_OFFICER_NAME`, `SUPPORT_PHONE`, `NEXT_PUBLIC_SUPPORT_WHATSAPP` in Vercel Production Env Vars.
- [ ] Rotate/fix Shiprocket API User credentials (`SHIPROCKET_EMAIL` / `SHIPROCKET_PASSWORD`, currently returning `HTTP 422`) and verify pickup location & pincode.
- [ ] Switch Razorpay (`rzp_live_*`) & Stripe (`sk_live_*`) to live credentials only when ready to take real payments, and register live webhook URLs + secrets.
- [ ] Configure Resend verified sending domain (`EMAIL_FROM`) and confirm `ADMIN_ALERT_EMAIL` delivery.
- [ ] Set GitHub Actions repository secret `CRON_SECRET` (and variable `HIDEWOOD_CRON_URL`) if deploying on Vercel Hobby (or restore `*/10 * * * *` if upgrading to Vercel Pro).

### Business & Storefront Launch Tasks (Owner Action Required)
- [ ] Populate production Neon database via `<CONCEALED_ADMIN_PATH>` with real Hidewood belts/leather goods, curated Combos, HSN codes, GST rates, weights, stock counts, and Cloudinary photos.
- [ ] Run safe read-only post-deploy check on `<CONCEALED_ADMIN_PATH>/system` confirming all 21 required & recommended checks pass green over HTTPS.
- [ ] Perform 1 owner-approved controlled low-value live end-to-end smoke order (checkout -> webhook -> Shiprocket AWB -> invoice -> refund/cancel) before public announcement.
