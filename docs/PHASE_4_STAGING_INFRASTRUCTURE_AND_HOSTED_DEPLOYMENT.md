# Hidewood v3 — Phase 4 Staging Infrastructure Setup & Hosted Deployment

**Report Date:** 2026-12-09  
**Git Commit Tested:** `36ac49e` (plus uncommitted Phases 1–3 fixes/docs on `main`; no Phase 4 code edits required)  
**Target Stack:** Next.js `16.4.6`, React `19.2.8`, TypeScript, Prisma `5.22`, Neon PostgreSQL, Vercel  
**Phase 4 Verdict:** **`PARTIALLY COMPLETED — INFRASTRUCTURE BLOCKED`**

---

## 1. Executive Summary

Phase 4 audited real Vercel, GitHub, Neon, and environment readiness to transition Hidewood v3 into an isolated hosted staging deployment. Inspection via `vercel` CLI confirmed that a Vercel project named `hidewood-v3` (`prj_aLAFBFFKd67bctFvyd8jZ7tdMFP4`) exists under `codebyalmas-projects` linked to GitHub `CodeByAlmas/hidewood-v3` (`main`), **with zero deployments and zero environment variables configured**, and **no dedicated staging Vercel project, staging branch, or hosted staging URL exists**. Under Phase 4 approval boundaries, creating/modifying Vercel projects, creating cloud branches/secrets, or pushing uncommitted changes to `main` was intentionally halted pending owner approval and missing test/sandbox credentials. All safe local code, schema, security, cron, and automated regression checks were freshly re-executed and passed cleanly against the verified non-production Neon branch `hidewood-test`, leaving production completely untouched.

---

## 2. Final Verdict & Verification Boundary

- **Final Verdict:** **`PARTIALLY COMPLETED — INFRASTRUCTURE BLOCKED`**
- **Boundary Distinction:**
  - **Code Verified:** **PASS** (`tsc --noEmit` `0`, `prisma validate` `0`, `next build` `0`, `git diff --check` `0`).
  - **Local Validation (`http://127.0.0.1:3006` + `hidewood-test`):** **PASS** (`177/177` automated tests, `7/7` cron/outbox probe checks, `16/16` adversarial security probes).
  - **Hosted Staging Validation:** **BLOCKED / NOT TESTED** (no hosted Vercel staging deployment URL or isolated Vercel environment variables configured yet).
  - **Production Validation:** **NOT EXECUTED** (production DB, `.env`, DNS, and Vercel production remain strictly untouched).

---

## 3. Infrastructure Status

| Resource | Status | Verified Facts |
|---|---|---|
| Local Workspace Git | **PASS (Clean base + uncommitted Phases 1–3)** | Branch `main`, remote `origin = https://github.com/CodeByAlmas/hidewood-v3.git`, HEAD `36ac49e`. Phases 1–3 fixes sit uncommitted locally so `main` has not been pushed prematurely. |
| Vercel CLI Session | **PASS (Read-only verified)** | Logged in as `codebyalmas` (`codebyalmas-projects`, `currentTeam: team_6IBJYTQOsVSpg3FjPbxHML0L`) via `npx.cmd --yes vercel`. |
| Local `.vercel/` Link | **NOT CONFIGURED (`BLOCKED`)** | `Test-Path '.vercel'` is `False` (`.vercel` is gitignored cleanly in `.gitignore`). |
| `gh` & `neonctl` CLIs | **NOT INSTALLED (`BLOCKED`)** | Neither `gh` nor `neonctl` is installed on the workstation. |

---

## 4. Vercel Staging Status

Read-only inspection (`vercel project ls`, `vercel ls hidewood-v3`, `vercel project inspect hidewood-v3`, `vercel env ls -p hidewood-v3`, `vercel domains ls`):
- **Existing Project Found:** `codebyalmas-projects/hidewood-v3` (`ID: prj_aLAFBFFKd67bctFvyd8jZ7tdMFP4`, Node.js `26.x`, Next.js preset, Build Command `npm run build` or `next build`, Region `iad1`, Git Repo `CodeByAlmas/hidewood-v3`, Production Branch `main`).
- **Deployments:** **`0` deployments** (`No deployments found`).
- **Environment Variables on Vercel:** **`0` variables** (`No Environment Variables found` across Production, Preview, and Development). Preview deployments do **not** currently inherit production secrets because none exist on Vercel yet.
- **Domains:** Only unrelated `ssileather.com` in account; neither `hidewood.in` nor `hidewood.com` is attached.
- **Staging Gap (`BLOCKED`):** No separate `hidewood-v3-staging` project and no `staging` Git branch exist. Creating a dedicated Vercel staging project (or Preview environment on a `staging` branch with strict `Preview`-scoped non-production env vars) and uploading environment variables requires explicit owner approval under Phase 4 Section 2.

---

## 5. Neon Staging Database Status

- **Verified Isolated Branch (`PASS`):** `.env.test` (`TEST_DATABASE_CONFIRM=hidewood-test`) points to `ep-snowy-surf-b36zvm5e-pooler.c-4.ap-southeast-1.aws.neon.tech` (`db: neondb`), physically separate from `.env` production host `ep-dry-leaf-b3ayoko9-pooler.c-4.ap-southeast-1.aws.neon.tech`.
- **Schema & Connectivity Check (`PASS`):**
  - `npx prisma validate` passed cleanly.
  - `hidewood-test` contains all **26** Prisma tables (`Combo` confirmed present) and **75** indexes.
  - Current row counts in `hidewood-test`: `combos: 0`, `products: 2217`, `orders: 2066`, `users: 2936` *(accumulated synthetic records from automated test runs)*.
- **Staging Recommendation:** `hidewood-test` is schema-compatible and safe for automated tests. For **human hosted staging QA** with realistic product listings and clean order history, either spin up a clean Neon branch (`hidewood-staging` + `npx prisma db push`) **or** keep `hidewood-test` solely for CI tests and remove synthetic `Test Wallet` records if reusing it for staging.

---

## 6. Environment Variable Audit (Vercel vs `.env` vs `.env.test`)

| Variable / Group | Vercel (`hidewood-v3`) | `.env` (`@next/env`) | `.env.test` | Staging Readiness |
|---|---|---|---|---|
| `DATABASE_URL` | `MISSING` | `SET` (Prod Neon) | `SET` (`hidewood-test`) | **BLOCKED on Vercel** (needs staging DB URL) |
| `DIRECT_URL` | `MISSING` | `EMPTY` | `MISSING` *(runner sets)* | **BLOCKED** (`# comment` left `.env` empty) |
| `APP_SECRET`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `CRON_SECRET` | `MISSING` | `SET` | `SET` | **BLOCKED on Vercel** (generate staging-only values) |
| `ADMIN_ROUTE_PATH` | `MISSING` | `MISSING` | `MISSING` | **BLOCKED** (fails closed `404` when unset) |
| `INDIA_HOSTS`, `SITE_URL_IN`, `SITE_URL_GLOBAL`, `DEV_REGION` | `MISSING` | `SET` (`.in`/`.com`) | `SET` | **BLOCKED on Vercel** (set staging URL & `DEV_REGION=IN`) |
| `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_*`, `SUPABASE_SERVICE_ROLE_KEY` | `N/A` | `MISSING` | `MISSING` | **NOT REQUIRED** (`0` references in code) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | `MISSING` | `SET` (`rzp_test_*`) | `SET` (dummy) | **BLOCKED on Vercel** (needs test keys + staging webhook) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `MISSING` | `EMPTY` | `SET` (dummy) | **BLOCKED** (needs Stripe test `sk_test_*` + `whsec_*`) |
| `SHIPROCKET_*` (`EMAIL`, `PASSWORD`, `PICKUP_*`, `WEBHOOK_TOKEN`) | `MISSING` | `SET` (`HTTP 422` auth) | `SET` (dummy) | **BLOCKED** (no sandbox; use mocks until owner rotates) |
| `RESEND_API_KEY`, `EMAIL_FROM` | `MISSING` | `EMPTY` / `SET` | `MISSING` | **BLOCKED** (needs test/sandbox Resend key + sender) |
| `SMS_PROVIDER`, `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID` | `MISSING` | `msg91` / `EMPTY` / `EMPTY` | `MISSING` | **BLOCKED** (no live SMS without owner approval/DLT) |
| `NEXT_PUBLIC_CLOUDINARY_*`, `CLOUDINARY_*` | `MISSING` | `SET` | `MISSING` | **BLOCKED on Vercel** |
| `SELLER_*`, `SUPPORT_*`, `GRIEVANCE_OFFICER_NAME`, `ADMIN_ALERT_EMAIL` | `MISSING` | Partial (`PHONE`, `WHATSAPP`, `GRIEVANCE_OFFICER_NAME`, `ADMIN_ALERT_EMAIL`, `LUT_ARN` `EMPTY`) | Partial | **BLOCKED** (fill staging/test seller & grievance values) |
| `HIDEWOOD_CRON_URL` (GitHub Var) & `CRON_SECRET` (GitHub Secret) | `N/A` | `N/A` | `N/A` | **BLOCKED** (cannot verify without `gh` / repo access) |

---

## 7. Integration Validation

- **Razorpay:** Local test-mode verification, signature checking, and mismatch `PAYMENT_REVIEW` isolation verified via mocked gateway in `tests-run/` (`PASS`); hosted staging checkout/webhook **NOT TESTED (`BLOCKED`)** pending Vercel staging deploy.
- **Stripe:** Local checkout/refund/webhook verification verified via mocked Stripe SDK in `tests-run/` (`PASS`); `.env` lacks `sk_test_*` / `whsec_*`; hosted staging **NOT TESTED (`BLOCKED`)**.
- **Shiprocket:** No separate Shiprocket sandbox environment exists (`.env` credentials previously failed `HTTP 422`). Mocked shipment creation, tracking webhook, RTO failures, and manual-ship fallback **PASS** in `lifecycle.test.ts`; live API untouched (`BLOCKED_PENDING_APPROVAL`).
- **Email (Resend) & SMS (MSG91):** Local `console`/mock outbox delivery & bounded backoff retries **PASS** in `NODE_ENV=production` local cron probe (`task-1661`) and `tests-run/`; live external sending skipped (`BLOCKED_PENDING_APPROVAL`).
- **Cron:** Local `/api/cron/maintenance` probe (`task-1661`) confirmed `401` without auth or with wrong Bearer token, `200` with valid Bearer, expired `PENDING` order cancellation + stock restoration (`5`), outbox retry backoff (`FAILED`, `attempts=1`), `AuditLog` `cron:last` update, and idempotency on re-run (`PASS`).

---

## 8. GitHub Workflow Status

- **Repo & Branch:** `CodeByAlmas/hidewood-v3`, `main` (`36ac49e` + local Phase 1–3 edits not yet committed/pushed so production branch stays safe). No `staging` branch exists yet.
- **Workflow File (`.github/workflows/maintenance-cron.yml`):** Audited cleanly — triggers every `10` minutes (`*/10 * * * *`) + `workflow_dispatch`, checks `CRON_SECRET` and `HIDEWOOD_CRON_URL` are both non-empty (zero fallback to `https://hidewood.in`), preventing accidental production execution.
- **Missing GitHub Config:** Cannot verify GitHub Actions Secrets/Variables (`gh` not installed); requires staging-targeted `CRON_SECRET` & `HIDEWOOD_CRON_URL` or staging workflow separation before enabling automated runs.

---

## 9. Deployment Details

- **Hosted Staging Deployment:** **BLOCKED** (no Vercel staging deployment performed; `vercel ls hidewood-v3` = `No deployments found`).
- **Local Production Build Deployment Verification (`next start --port 3006`):** **PASS** (`next build` succeeded cleanly in Phase 4, booted cleanly against `hidewood-test`, stopped after verification).

---

## 10. Hosted Browser QA Results

- **Hosted Staging URL (`1366×768`, `768×1024`, `390×844`):** **NOT TESTED (`BLOCKED` — no hosted staging deployment URL exists)**.
- *(Note: Local production-build Browser QA across `1366×768`, `768×1024`, and `390×844` was completed and passed cleanly in Phase 3 on the exact same codebase before server restart.)*

---

## 11. Security Validation

- **Local Production-Build Security Probes (`task-1661` against `http://127.0.0.1:3006`):** **PASS (`16/16`)**:
  - `id` + `slug` cart split blocked (`maxQtyPerLine = 10`)
  - Malformed `%E0%A4%A` `hw_admin` cookie safely rejected (`401` API / `307` redirect, no `500`)
  - Cross-user `COD_PHONE` OTP attempts isolated (`attempts=0` on victim challenge)
  - Concurrent last-unit checkout race (`1 x 200`, `1 x 409`, stock left `0`)
  - Case-insensitive `ProductStock` (`M` vs `m`) checkout succeeded (`200`)
  - Cross-order `markManualRefundPaid` rejected (`409`)
  - Failed return refund retry succeeded (`MANUAL_DUE`)
  - Cross-origin CSRF rejected (`403`), invalid Razorpay/Stripe webhooks rejected (`400`), unauthenticated cron rejected (`401`), `/admin` & `/hw-internal-panel` returned `404`, and `CSP`, `X-Frame-Options: DENY`, `Strict-Transport-Security` headers verified.
- **Hosted HTTPS Cookie & Vercel Log Leak Verification:** **NOT TESTED (`BLOCKED` pending hosted staging deployment)**.

---

## 12. Performance Results (`http://127.0.0.1:3006`, `hidewood-test` w/ ~2,217 Synthetic Products)

- `GET /`: `HTTP 200` in `25ms`
- `GET /api/region`: `HTTP 200` in `17ms`
- `GET /api/health`: `HTTP 200` in `240ms`
- `GET /api/combos`: `HTTP 200` in `252ms`
- `GET /api/products`: `HTTP 200` in `2450ms` *(unpaginated response across ~2,217 cumulative test products; Admin UI uses `40`-row progressive rendering to prevent renderer timeout)*.
- **Hosted Vercel Serverless / Edge Latency:** **NOT TESTED (`BLOCKED`)**.

---

## 13. Test Results (Re-Run in Phase 4)

- `.\node_modules\.bin\prisma.cmd validate`: **PASS** (`valid`)
- `.\node_modules\.bin\tsc.cmd --noEmit`: **PASS** (`exit 0`)
- `node node_modules/next/dist/bin/next build`: **PASS** (`exit 0`)
- `git diff --check`: **PASS** (`exit 0`)
- `node node_modules/eslint/bin/eslint.js`: **FAIL (Pre-existing/Deferred Debt Only)** — `214` items (`173` errors, `41` warnings: `144` `no-explicit-any`, `24` `set-state-in-effect`, `31` `no-img-element`, `5` test `no-require-imports`, `10` test `unused-vars`; `0` new lint regressions).
- **Automated Test Suite (`hidewood-test`, `177/177` passed after clearing `59` stale `@test.dev` `PENDING` orders):**
  - `core.test.ts`: `50/50 passed`
  - `auth.test.ts`: `30/30 passed`
  - `admin.test.ts`: `35/35 passed`
  - `lifecycle.test.ts`: `32/32 passed`
  - `payments.test.ts`: `11/11 passed`
  - `extras.test.ts`: `19/19 passed`
- **Local Cron & Outbox Probe (`task-1661`):** **PASS (`7/7` checks)**
- **Local Adversarial Security Probes (`task-1661`):** **PASS (`16/16` checks)**

---

## 14. Issues Discovered in Phase 4

1. **Vercel `hidewood-v3` Project Unconfigured (`BLOCKED`):** Project `hidewood-v3` (`prj_aLAFBFFKd67bctFvyd8jZ7tdMFP4`) exists on Vercel (`Production Branch: main`), but has `0` deployments and `0` environment variables; no dedicated `hidewood-v3-staging` project or `staging` branch exists yet.
2. **Accumulated Synthetic Test Data in `hidewood-test` (Operational Finding):** `hidewood-test` now holds `2,217` synthetic `Test Wallet` products and `2,066` test orders (including periodic `PENDING` rows cleaned prior to `core.test.ts`). Using a dedicated clean Neon staging branch (`hidewood-staging`) for hosted human staging QA is cleaner than sharing `hidewood-test` with `tests-run/`.
3. **Uncommitted Code on `main`:** Phases 1–3 fixes/docs are only local; deploying them requires creating/reviewing a staging commit/branch before pushing.

---

## 15. Issues Fixed in Phase 4

- Zero source code edits were needed in Phase 4 (all Phases 1–3 fixes remain intact and freshly re-verified).
- Cleaned `59` accumulated synthetic `@test.dev` `PENDING` orders in `hidewood-test` prior to running the 177-test regression suite.

---

## 16. Remaining Blockers

- **Staging Infrastructure Blockers:**
  1. Owner decision & approval to create a dedicated `hidewood-v3-staging` Vercel project (or `staging` branch Preview deployment with Preview-only env vars).
  2. Staging environment variable configuration on Vercel (isolated secrets, `ADMIN_ROUTE_PATH`, staging `DATABASE_URL`/`DIRECT_URL`, test Razorpay/Stripe/Resend/Cloudinary keys, `DEV_REGION=IN`, `SITE_URL_*`).
  3. Committing and pushing reviewed Phases 1–3 workspace changes to the designated `staging` branch.
- **Production Blockers (Unchanged):** `BLK-01`..`BLK-07` (`Combo` `prisma db push` on prod Neon, empty prod catalog, live `STRIPE_*` / `RESEND_API_KEY` / `MSG91_*` / `DIRECT_URL` / `ADMIN_ROUTE_PATH` / statutory legal fields, Shiprocket `422` credential fix, GitHub Actions `CRON_SECRET` + `HIDEWOOD_CRON_URL`, and post-deploy smoke test).

---

## 17. Exact Owner Actions Required

1. **Review & Commit Workspace Changes:** Review `git diff`, then commit Phases 1–4 changes onto a new `staging` branch (keeping `main` safe until staging passes).
2. **Approve & Provision Vercel Staging Project:** Approve creating `hidewood-v3-staging` (linked to `staging` branch, or enabling Preview Deployments on `hidewood-v3` with Preview-only env vars — never Production vars).
3. **Provision Clean Neon Staging Branch (Recommended):** Branch Neon from the production schema (not `hidewood-test`'s 2,217 synthetic rows) as `hidewood-staging` and run `npx prisma db push` against `hidewood-staging` only.
4. **Configure Staging Env Vars on Vercel Staging:** Provide/enter staging `DATABASE_URL`, `DIRECT_URL`, fresh staging `APP_SECRET`/`ADMIN_PASSWORD`/`ADMIN_SESSION_SECRET`/`ADMIN_ROUTE_PATH`/`CRON_SECRET`, `DEV_REGION=IN`, Razorpay test keys, Stripe `sk_test_*`/`whsec_*`, Resend test/verified domain key, Cloudinary keys, and dummy/test business fields.
5. **Deploy Staging & Run Hosted Phase 4 Browser QA:** Trigger staging deploy, capture the `https://...vercel.app` URL, verify HTTPS cookies, Razorpay/Stripe test checkout + test webhooks, cron invocation, and responsive QA across `1366×768`, `768×1024`, and `390×844`.

---

## 18. Recommended Phase 5

Once you review/commit to a `staging` branch and approve creating/populating the isolated Vercel staging project + Neon staging branch:
- **Phase 5A (Complete Hosted Staging QA):** Push `staging` branch -> populate Vercel Staging env vars -> deploy staging -> run live HTTPS Playwright/Browser QA across `1366×768`, `768×1024`, `390×844`, Razorpay/Stripe test-mode webhook delivery, and `/api/cron/maintenance` staging execution.
- **Phase 5B (Production Promotion Gate):** Only after Hosted Staging signs off cleanly, take a Neon production backup, push `Combo` schema, configure production Vercel env vars + `hidewood.in`/`hidewood.com` DNS + live webhooks + Shiprocket fixed credentials, populate real leather products, and execute one owner-approved controlled low-value smoke order.
