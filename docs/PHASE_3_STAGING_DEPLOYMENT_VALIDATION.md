# Hidewood v3 — Phase 3 Staging Deployment & Environment Validation

**Report Date:** 2026-12-09  
**Git Commit Tested:** `36ac49e` + Phase 1, Phase 2, and Phase 3 working tree changes on `main` (uncommitted)  
**Phase 3 Verdict:** **PARTIALLY COMPLETED — STAGING INFRASTRUCTURE BLOCKED** *(Hosted Vercel staging project/URL does not exist locally or in CLI; isolated staging-equivalent local production build validation against the verified `hidewood-test` Neon branch completed cleanly without touching production.)*

---

## 1. Environment Discovery Results

- **Hosted Staging Vercel Project:** **NOT FOUND (`BLOCKED`)** — `.vercel/` directory does not exist in the workspace (`Test-Path '.vercel'` = `False`); `vercel`, `gh`, and `neonctl` CLIs are not installed on the workstation.
- **Staging URL / Hosting Branch:** **NOT FOUND (`BLOCKED`)** — `git branch -a` shows only `main` (`origin -> https://github.com/CodeByAlmas/hidewood-v3.git`, latest commit `36ac49e`). No hosted staging preview/staging URL exists to deploy to without owner-approved infrastructure provisioning.
- **Production vs. Non-Production DB Isolation:** **VERIFIED (`PASS`)**
  - `.env` resolves to `ep-dry-leaf-b3ayoko9-pooler.c-4.ap-southeast-1.aws.neon.tech` (`TEST_DATABASE_CONFIRM` missing — **Production DB**, untouched).
  - `.env.test` resolves to `ep-snowy-surf-b36zvm5e-pooler.c-4.ap-southeast-1.aws.neon.tech` (`TEST_DATABASE_CONFIRM=hidewood-test` — **Isolated Neon test branch**).
- **Preview Secrets & External Triggers:** `.github/workflows/maintenance-cron.yml` previously fell back to `'https://hidewood.in/api/cron/maintenance'` when `HIDEWOOD_CRON_URL` was unset; hardened in Phase 3 so the workflow skips safely unless BOTH `CRON_SECRET` and `HIDEWOOD_CRON_URL` are explicitly configured.

---

## 2. Verified Target Details (Secrets Masked)

- **Verified Local Non-Production Runtime:** `node node_modules/next/dist/bin/next start --port 3006` executed against `.env.test` with explicit local safety overrides (`RESEND_API_KEY=''`, `EMAIL_FROM=''`, `SMS_PROVIDER='console'`, `MSG91_AUTH_KEY=''`, test-only `ADMIN_ROUTE_PATH`, test-only `ADMIN_PASSWORD`, `SITE_URL_IN='http://localhost:3006'`, `INDIA_HOSTS='localhost:3006,127.0.0.1:3006'`).
- **Verified Isolated DB Target:** `ep-snowy-surf-b36zvm5e-pooler.c-4.ap-southeast-1.aws.neon.tech`, DB `neondb`, marker `TEST_DATABASE_CONFIRM=hidewood-test`. Zero production tables, env vars, DNS records, or external webhooks were touched.

---

## 3. Deployment Status

| Target | Status | Details |
|---|---|---|
| Hosted Staging Vercel Deployment | **BLOCKED** | No `.vercel` project link, no Vercel/GitHub/Neon CLI authentication, and no owner-provisioned staging project or staging URL exist. |
| Production Vercel Deployment | **NOT EXECUTED** | Strictly prohibited by Phase 3 safety rules. |
| Local Production-Build Staging Simulation (`http://127.0.0.1:3006`) | **PASS** | Compiled (`next build`, exit `0`) and booted (`Ready in 883ms`), verified against `hidewood-test`. |

---

## 4. Database Validation Status (`hidewood-test`)

- **Schema Parity (`npx prisma validate`):** **PASS** (`prisma/schema.prisma` valid).
- **Isolated `hidewood-test` Schema Check:** **PASS** — Confirmed all **26** models/tables (`Account`, `Address`, `AuditLog`, `CategoryTaxonomy`, `Combo`, `Coupon`, `CouponRedemption`, `CustomInquiry`, `FxRate`, `Invoice`, `InvoiceCounter`, `Notification`, `Order`, `OrderEvent`, `OrderItem`, `OtpChallenge`, `Product`, `ProductStock`, `RateLimit`, `Refund`, `Reservation`, `ReturnRequest`, `Session`, `User`, `VerifiedPhone`, `WebhookEvent`) and **75** indexes are active. `Combo` table is present and verified.
- **Note on Production Neon DB Schema:** **BLOCKED_PENDING_APPROVAL** — Production Neon DB has not yet had `npx prisma db push` run for `Combo`.

---

## 5. Environment Variable Readiness (Parsed With `@next/env`, Values Never Exposed)

> **Critical Discovery:** Inspecting `.env` with Next.js's real loader (`@next/env`) revealed that inline `# ...` comments copied from `.env.example` are stripped at runtime, leaving several variables **actually empty** in `.env` despite non-empty raw lines on disk.

| Category | Variable | `.env` (Real `@next/env`) | `.env.test` | Applicability / Notes |
|---|---|---|---|---|
| **Core** | `DATABASE_URL` | `SET` (prod Neon host) | `SET` (`hidewood-test` host) | Valid PostgreSQL URLs; isolated. |
| **Core** | `DIRECT_URL` | `EMPTY` | `MISSING` *(injected in runner)* | Required for `prisma db push` against non-pooled URL. |
| **Core** | `NEXT_PUBLIC_SUPABASE_*`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SITE_URL` | `MISSING` | `MISSING` | **Not used** (`0` references in codebase; uses Prisma + Cloudinary + `SITE_URL_IN`/`SITE_URL_GLOBAL`). |
| **Admin & Auth** | `APP_SECRET`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `CRON_SECRET` | `SET` (`len >= 21`) | `SET` (`len >= 21`) | Valid lengths. Rotate test/staging secrets separately from prod. |
| **Admin Route** | `ADMIN_ROUTE_PATH` | `MISSING` | `MISSING` *(injected in server/tests)* | App fails closed (`404`) when missing. Must be configured on Vercel. |
| **Domains** | `INDIA_HOSTS`, `SITE_URL_IN`, `SITE_URL_GLOBAL` | `SET` (`hidewood.in` / `hidewood.com`) | `SET` | Staging will need staging hostnames / `DEV_REGION`. |
| **Payments** | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | `SET` (`rzp_test_*`, `len=24/64`) | `SET` (`rzp_test_*`) | `.env` currently uses Razorpay **Test Mode** (`rzp_test_*`). |
| **Payments** | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `EMPTY` / `EMPTY` | `SET` (`sk_test_*`) | `.com` Stripe checkout blocked on `.env` until configured. |
| **Shipping** | `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD`, `SHIPROCKET_PICKUP_LOCATION`, `SHIPROCKET_PICKUP_PINCODE`, `SHIPROCKET_WEBHOOK_TOKEN` | `SET` | `SET` | Note: prior `.env` Shiprocket auth returned `HTTP 422`; no separate Shiprocket sandbox exists (`mocked` in tests). |
| **Notifications** | `RESEND_API_KEY`, `EMAIL_FROM` | `EMPTY` / `SET` | `MISSING` *(console/mock)* | Email sends fail closed in prod when `RESEND_API_KEY` is empty. |
| **Notifications** | `SMS_PROVIDER`, `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID` | `msg91` / `EMPTY` / `EMPTY` | `MISSING` *(console/mock)* | India COD OTP SMS blocked in prod without key & DLT template ID. |
| **Media & Legal** | `CLOUDINARY_*`, `SELLER_*` (`PAN`/`GSTIN`/`IEC`), `SUPPORT_EMAIL` | `SET` | Mixed | `SELLER_LUT_ARN`, `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`, `GRIEVANCE_OFFICER_NAME`, `ADMIN_ALERT_EMAIL` are `EMPTY` in `.env`. |
| **Bot Check** | `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | `MISSING` | `MISSING` | Optional recommended bot check on OTP/forms. |

---

## 6. Browser QA Results by Viewport (`http://localhost:3006`)

*(Host-verified via `BROWSER_HOST_FACTS`: `visited_origins: http://localhost:3006`, `blocked_origins: none`)*

- **Desktop (`1366 × 768`) — PASS:**
  - Storefront `/`, keyboard `Tab` focus traversal, `/products` category filter & drawer, PDP `/products/...`, `/cart` quantities/totals/reload persistence/empty state, `/login` validation, `/account` redirect, `/contact` required field check, `/privacy` & `/returns`: `0` console/page errors, `0` horizontal overflow.
  - Concealed Admin Console: `/admin` returns `404`; logged-out nested routes redirect to login; after Phase 3 pagination (`Showing 40 of 2064 live database articles`), `Products & Inventory` loaded cleanly with **zero renderer timeout**, `0px` overlap verified by exact `boundingBox()` (`Geo & Currencies` right `175.17px`, `Atelier Logistics` left `183.17px`, `+ Add Real Article` top `386px` vs tab bottom `374px`), `Combos & Gift Sets` clean, `Lock` sign-out -> `/orders` returned `401` and redirected to login.
- **Tablet (`768 × 1024`) — PASS:**
  - Verified `/`, `/products`, and `/cart`: `htmlW = 763 <= 768`, `hamburgerVisible: true`, all header buttons (`Saved`, `Sign In`, `Bag`, hamburger) fit cleanly (`right <= 731px`).
  - Verified `/products` mobile/tablet drawer layering after `Navbar.tsx` fix (`z-[45]` / `z-[42]`): `0` wishlist heart bleed-through (`step_177_shot_1_phase3_tablet_products_drawer_768.png`).
- **Mobile (`390 × 844`) — PASS:**
  - Verified `/`, `/products`, `/cart`, `/login`, and Admin `/orders`: `385px <= 390px` width, zero horizontal overflow, clean 2-column catalog and stacked admin cards.
- **Hosted Staging URL Browser QA — NOT TESTED (`BLOCKED`):** Hosted staging URL does not exist.

---

## 7. API, Cron & Integration QA Results

- **Cron & Outbox Endpoint (`/api/cron/maintenance`, `task-1552` against `http://127.0.0.1:3006` + `hidewood-test`) — PASS:**
  - Unauthenticated & wrong Bearer requests -> `HTTP 401`.
  - Valid `Bearer ${CRON_SECRET}` -> `HTTP 200`: expired synthetic order transitioned `PENDING -> CANCELLED` (`PAYMENT_EXPIRED`) with stock restored (`4 -> 5`); synthetic notification cleanly recorded `FAILED` (`attempts=1`, future `nextAttemptAt` backoff) when `RESEND_API_KEY` was disabled in production mode; Frankfurter FX rates refreshed (`AUD`, `CAD`, `EUR`, `GBP`, `SGD`, `AED`); `AuditLog` `cron:last` updated; immediate re-run respected backoff & idempotency (`attempts` remained `1`).
- **Adversarial HTTP & Concurrency Probes (`task-1552`) — PASS (`16/16`):**
  - Mixed `id`+`slug` line split blocked (`maxQtyPerLine`), malformed `hw_admin=%E0%A4%A` cookie returned `401` / `307`, cross-user `COD_PHONE` OTP isolated, concurrent COD last-unit checkout yielded `1 x 200` + `1 x 409` (`qtyLeft=0`), case-insensitive `ProductStock` (`M` vs `m`) checkout succeeded (`200`), cross-order `markManualRefundPaid` rejected (`409`), failed return-refund retry succeeded, CSRF mismatch -> `403`, invalid Razorpay/Stripe webhooks -> `400`, `/admin` & `/hw-internal-panel` -> `404`, security headers verified.
- **Live Sandbox / Hosted Integration Checks — BLOCKED / MOCKED:** Live Shiprocket sandbox does not exist (`.env` returned `422`, tested with mocks in `lifecycle.test.ts`); real Razorpay/Stripe charges, refunds, live SMS, and Resend sends skipped (`BLOCKED_PENDING_APPROVAL`).

---

## 8. Performance Measurements (`http://127.0.0.1:3006`, `hidewood-test` w/ `2,064` Synthetic Products)

- `GET /`: `HTTP 200` in `23ms`
- `GET /api/region`: `HTTP 200` in `19ms`
- `GET /api/combos`: `HTTP 200` in `229ms`
- `GET /api/health`: `HTTP 200` in `223ms`
- `GET /api/products`: `HTTP 200` in `1787ms` *(unpaginated query across ~2,064 test products)*
- **Large Catalog Pagination Recommendation:** Adding progressive `40`-row rendering in `app/hw-internal-panel/page.tsx` resolved the browser `OP_TIMEOUT` completely (`250` nodes vs thousands). If live SKU count ever scales past `~250` active items, add optional server-side `page`/`limit` pagination to `GET /api/products` and `GET /api/admin/stock`.

---

## 9. Security Findings

- Confirmed security headers (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, `Cache-Control: no-store` on sensitive routes), strict CSRF origin checks (`403`), fail-closed `ADMIN_ROUTE_PATH`, malformed cookie protection, user-scoped `COD_PHONE` OTPs, SHA-256 session hashing, zero `.map` files under `.next/static/`, and hardened `.github/workflows/maintenance-cron.yml` against accidental production fallback execution.

---

## 10. Regression Test Results (Post-Final-Edit)

- `.\node_modules\.bin\tsc.cmd --noEmit`: **PASS** (`exit 0`)
- `node node_modules/next/dist/bin/next build`: **PASS** (`exit 0`)
- `git diff --check`: **PASS** (`exit 0`)
- `node node_modules/eslint/bin/eslint.js`: **FAIL (Pre-existing/Deferred Debt Only)** — `214` items (`173` errors, `41` warnings; exact breakdown: `144` `no-explicit-any`, `24` `set-state-in-effect`, `31` `no-img-element`, `5` test `no-require-imports`, `10` test `unused-vars`; zero new lint issues introduced).
- Full `tests-run/` Automated Suite on `hidewood-test`: **PASS (`177/177`)**:
  - `core.test.ts`: `50/50 passed`
  - `auth.test.ts`: `30/30 passed`
  - `admin.test.ts`: `35/35 passed`
  - `lifecycle.test.ts`: `32/32 passed`
  - `payments.test.ts`: `11/11 passed`
  - `extras.test.ts`: `19/19 passed`

---

## 11. Issues Discovered in Phase 3

1. **P1 (Config Discovery):** `.env` inline `#` comments caused `DIRECT_URL`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, and `MSG91_OTP_TEMPLATE_ID` to evaluate to **EMPTY** under real `@next/env` parsing (in addition to previously known empty `STRIPE_SECRET_KEY`, `MSG91_AUTH_KEY`, `GRIEVANCE_OFFICER_NAME`, `SUPPORT_PHONE`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`).
2. **P2 (Infra Gap):** No hosted Vercel staging project, staging URL, or staging branch exists yet.
3. **P2 (Cron Safety):** `.github/workflows/maintenance-cron.yml` defaulted `CRON_URL` to `'https://hidewood.in/api/cron/maintenance'` when `HIDEWOOD_CRON_URL` was unset (**Fixed**).
4. **P2 (Admin Perf / Browser QA):** Inline rendering of all `1,862–2,064` test products in `app/hw-internal-panel/page.tsx` caused Chromium `OP_TIMEOUT` (**Fixed** with `40`-row progressive rendering).
5. **P3 (Drawer Z-Index):** On `/products` at `768x1024`, wishlist heart buttons bled above the `z-30` mobile drawer (**Fixed** in `Navbar.tsx`).

---

## 12. Fixes Implemented in Phase 3

- [.github/workflows/maintenance-cron.yml](file:///c:/Users/hp/Desktop/Hidewood-test/hidewood-v3/.github/workflows/maintenance-cron.yml): Removed hardcoded production URL fallback so cron skips safely unless both `CRON_SECRET` and `HIDEWOOD_CRON_URL` are explicitly configured.
- [components/Navbar.tsx](file:///c:/Users/hp/Desktop/Hidewood-test/hidewood-v3/components/Navbar.tsx): Elevated header to `z-[45]` and drawer to `z-[42]` so `/products` card actions (`z-30`) never bleed through while `CartDrawer` (`z-50`) stays on top.
- [app/hw-internal-panel/page.tsx](file:///c:/Users/hp/Desktop/Hidewood-test/hidewood-v3/app/hw-internal-panel/page.tsx): Added progressive `40`-article rendering (`visibleProductCount` + `Show 40 More`) in the Admin Products tab.

---

## 13. Tests Added or Modified

- Created `scratch/phase3-cron-probe.ts` (outside workspace) to validate live HTTP `/api/cron/maintenance` auth, expired-order cancellation + stock restoration, notification outbox failure backoff, FX refresh, `AuditLog` heartbeat, and idempotency against `http://127.0.0.1:3006` + `hidewood-test`.
- No assertions weakened in `tests-run/*`; all `177/177` suite cases re-executed and passed post-final-edit.

---

## 14. Remaining Staging Blockers

1. Provision a dedicated staging Vercel project/environment (or preview branch with isolated preview/staging env vars — never inheriting production secrets/DB).
2. Point staging `DATABASE_URL` / `DIRECT_URL` strictly to a dedicated Neon staging branch (e.g. `hidewood-staging` / `hidewood-test`) and set staging `DEV_REGION`, `INDIA_HOSTS` / staging hostname, `ADMIN_ROUTE_PATH`, `ADMIN_PASSWORD`, `APP_SECRET`, `ADMIN_SESSION_SECRET`, and `CRON_SECRET`.
3. Configure staging sandbox gateway keys (`rzp_test_*`, `sk_test_*`) and separate test webhook endpoints if live webhook testing on HTTPS is desired.

---

## 15. Remaining Production Blockers

- `BLK-01` (Empty Production DB + `Combo` `prisma db push`), `BLK-02` (Empty `STRIPE_SECRET_KEY` & `STRIPE_WEBHOOK_SECRET`), `BLK-03` (Empty `MSG91_AUTH_KEY` & `MSG91_OTP_TEMPLATE_ID`), `BLK-04` (Shiprocket `.env` `HTTP 422`), `BLK-05` (Empty `GRIEVANCE_OFFICER_NAME`, `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`, `ADMIN_ALERT_EMAIL`), `BLK-06` (`CRON_SECRET` / `HIDEWOOD_CRON_URL`), `BLK-07` (`ADMIN_ROUTE_PATH`), `BLK-08` (Empty `RESEND_API_KEY` & `DIRECT_URL` in `.env`).

---

## 16. Exact Owner Actions Needed Next

1. **Create & Approve Staging Environment (Optional Recommended Before Prod):** Link a Vercel Staging/Preview environment to a dedicated non-production Neon branch, deploy `main` (after committing reviewed workspace changes), and verify HTTPS staging flows.
2. **Clean `.env` Inline `#` Comments & Fill Missing Secrets/Details:** Populate `DIRECT_URL`, `ADMIN_ROUTE_PATH`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID`, `GRIEVANCE_OFFICER_NAME`, `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`, `ADMIN_ALERT_EMAIL`, `SELLER_LUT_ARN` (if applicable), and working `SHIPROCKET_*` API user credentials.
3. **Authorize Production DB Sync & Go-Live Smoke Check:** Approve Neon restore point -> `npx prisma db push`, populate live catalog/images via `<CONCEALED_ADMIN_PATH>`, attach domains (`hidewood.in`, `hidewood.com`), wire live webhooks & GitHub Actions cron vars/secrets, and execute one owner-approved controlled end-to-end smoke order.
