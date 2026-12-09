# Hidewood v3 — Phase 5A Hosted Staging Deployment & QA Report

**Report Date:** 2026-12-09  
**Git Branch & Commit Tested:** `staging` @ `f049895` *(prior to Phase 5A documentation commit; `main` untouched at `36ac49e`)*  
**Vercel Staging Project:** `hidewood-v3-staging` (`prj_jAMusm9MgsHgjjGOqyvRbUDD2z5N`, Next.js preset, Node `26.x`, Region `iad1`)  
**Hosted Staging URL:** None *(deployment skipped pending isolated `hidewood-staging` DB + staging env credentials)*  
**Phase 5A Final Verdict:** **`BLOCKED`** *(Git `staging` branch pushed and Vercel `hidewood-v3-staging` project created & configured; hosted deployment and HTTPS QA are blocked by missing `hidewood-staging` Neon branch credentials and staging third-party env vars.)*

---

## 1. Executive Summary

Within the Phase 5A staging-only authorization:
1. Audited the workspace (`git status`, `git diff --stat`, `.gitignore`, tracked files) confirming zero `.env*` files or secrets are tracked (`components/InvoiceView.backup.tsx` and `prisma/schema.old-from-neon.prisma` were pre-existing in initial commit `36ac49e`).
2. Created the dedicated Git branch `staging`, committed all 90 reviewed Phases 1–4 files (`f049895`), and pushed `origin/staging` to `https://github.com/CodeByAlmas/hidewood-v3.git`. `main` remains strictly untouched at `36ac49e`.
3. Provisioned the dedicated Vercel staging project `hidewood-v3-staging` (`prj_jAMusm9MgsHgjjGOqyvRbUDD2z5N`) under `codebyalmas-projects` and updated its Framework Preset to `Next.js` (`vercel project update hidewood-v3-staging --framework nextjs`), leaving Git auto-connect disabled for now so `main` cannot deploy to staging and zero production domains/secrets are attached.
4. Halted prior to Neon branching, env var upload, hosted deployment, and hosted QA because `neonctl` / `NEON_API_KEY` is unavailable on the workstation (`NEON_API_KEY_SET=False`), `hidewood-test` contains `2,217` synthetic test products (prohibited for human staging QA without explicit owner approval), and staging third-party credentials (`DATABASE_URL`/`DIRECT_URL` for `hidewood-staging`, `STRIPE_*` test keys, `RESEND_API_KEY`, `MSG91_*`, staging `RAZORPAY_*`, Cloudinary staging keys, `ADMIN_ROUTE_PATH`, etc.) are not yet supplied.

---

## 2. Staging Infrastructure & Isolation Evidence

| Resource | Target / ID | Status | Isolation & Safety Evidence |
|---|---|---|---|
| **GitHub Staging Branch** | `CodeByAlmas/hidewood-v3` -> `staging` (`f049895`) | **PASS** | Pushed strictly to `origin/staging`; `main` remains at `36ac49e`. |
| **Vercel Staging Project** | `hidewood-v3-staging` (`prj_jAMusm9MgsHgjjGOqyvRbUDD2z5N`) | **PASS (Created & Framework Configured)** | Separate from `hidewood-v3` (`prj_aLAFBFFKd67bctFvyd8jZ7tdMFP4`); `Git Repository: Not connected`, `0` deployments, `0` env vars, no production domains. |
| **Neon Staging Branch (`hidewood-staging`)** | Not yet created | **BLOCKED** | `neonctl` CLI not installed/authenticated and `NEON_API_KEY` unset. Cannot branch Neon cleanly via CLI without owner auth/key. |
| **Neon Test Branch (`hidewood-test`)** | `ep-snowy-surf-b36zvm5e-pooler.c-4.ap-southeast-1.aws.neon.tech` | **PASS (Verified Isolated)** | `26` tables (`Combo` present), `75` indexes, `2,217` synthetic products. Reserved for automated test suite; not reused for hosted human staging QA without approval. |
| **Production Environment** | `hidewood-v3` Vercel + `.env` Neon (`ep-dry-leaf-b3ayoko9-pooler`) | **UNTOUCHED** | Zero modifications, zero pushes to `main`, zero schema pushes, zero real transactions. |

---

## 3. Staging Environment Variable Checklist (Missing vs Required)

All variables below must be added strictly to **Vercel `hidewood-v3-staging`** (never copied from live/production secrets):

| Variable | Needed Value Type | Current Staging Status |
|---|---|---|
| `DATABASE_URL`, `DIRECT_URL` | Clean Neon `hidewood-staging` pooled & direct URLs | **BLOCKED** (create `hidewood-staging` branch first) |
| `APP_SECRET`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `CRON_SECRET` | Fresh random staging-only secrets (`>= 32`/`12`/`16` chars) | **PENDING** (generate cleanly once DB is ready) |
| `ADMIN_ROUTE_PATH` | Private staging-only path (`>= 8` chars, not `admin*`, server-only) | **PENDING** (fails closed `404` if missing) |
| `DEV_REGION`, `SITE_URL_IN`, `SITE_URL_GLOBAL` | `IN` + assigned `https://hidewood-v3-staging.vercel.app` (or custom staging host) | **PENDING** (known after deploy URL issuance) |
| `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_*`, `SUPABASE_SERVICE_ROLE_KEY` | — | **NOT REQUIRED** (`0` references in app code) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Razorpay **Test Mode** (`rzp_test_*`) + staging webhook secret | **BLOCKED** (needs staging test keys/secret) |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Stripe **Test Mode** (`sk_test_*`, `whsec_*`) | **BLOCKED** (missing in `.env`; dummy in `.env.test`) |
| `RESEND_API_KEY`, `EMAIL_FROM` | Test/sandbox Resend key + verified test sender (`orders@...`) | **BLOCKED** (`RESEND_API_KEY` empty in `.env`) |
| `SMS_PROVIDER`, `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID` | Sandbox/test SMS config or explicit skip/mock | **BLOCKED** (no real SMS allowed without approval) |
| `NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Staging/sandbox Cloudinary media credentials | **BLOCKED** (missing in `.env.test`; `.env` has workspace values) |
| `SHIPROCKET_*` | Mocked / disabled in staging (no official sandbox; `.env` returned `HTTP 422`) | **NOT APPLICABLE (Mocked / Safe Fallback)** |
| `SELLER_*`, `SUPPORT_EMAIL`, `SUPPORT_PHONE`, `GRIEVANCE_OFFICER_NAME`, `ADMIN_ALERT_EMAIL` | Synthetic/staging seller & test-inbox alert details | **PENDING** |

---

## 4. Tests & Validation Status

### A. Previously Verified Phase 4 Baseline (Unchanged Code Commit `f049895`)
- `prisma validate`: **PASS**
- `tsc --noEmit`: **PASS** (`exit 0`)
- `next build`: **PASS** (`exit 0`)
- `git diff --check`: **PASS** (`exit 0`)
- ESLint (`eslint .`): `214` pre-existing/deferred issues (`173` errors, `41` warnings; not lint-clean)
- Automated regression suite (`tests-run/` on `hidewood-test`): **PASS (`177/177`)** (`core` `50/50`, `auth` `30/30`, `admin` `35/35`, `lifecycle` `32/32`, `payments` `11/11`, `extras` `19/19`)
- Local Cron & Outbox Probe (`http://127.0.0.1:3006`): **PASS (`7/7`)**
- Local Adversarial Security Probes (`http://127.0.0.1:3006`): **PASS (`16/16`)**

### B. Hosted Staging QA, Payments, Cron & Performance (`hidewood-v3-staging`)
- **Hosted Browser QA (`1366×768`, `768×1024`, `390×844`):** **NOT TESTED (`BLOCKED` — no hosted deployment URL)**
- **Hosted Razorpay & Stripe Webhook Tests:** **NOT TESTED (`BLOCKED` — missing staging deploy URL & Stripe/Razorpay staging test credentials)**
- **Hosted `/api/cron/maintenance` Execution:** **NOT TESTED (`BLOCKED` — no hosted staging URL / GitHub Actions staging variables)**
- **Hosted Performance Measurements:** **NOT TESTED (`BLOCKED`)**

### C. Code-Level Diagnosis of Phase 4 `/api/products` Latency (~2450ms w/ 2,217 Synthetic Products)
Inspected [app/api/products/route.ts](file:///c:/Users/hp/Desktop/Hidewood-test/hidewood-v3/app/api/products/route.ts), [lib/stock.ts](file:///c:/Users/hp/Desktop/Hidewood-test/hidewood-v3/lib/stock.ts), and [prisma/schema.prisma](file:///c:/Users/hp/Desktop/Hidewood-test/hidewood-v3/prisma/schema.prisma):
1. `GET /api/products` runs an unbounded `prisma.product.findMany({ orderBy: { createdAt: 'desc' } })`, transferring all `2,217` full product rows (including `description`, `spec`, `images[]`, and `colors` JSON) while `Product` has only `@@index([category])` (no `@@index([createdAt])`).
2. `loadAvailability(prisma, products)` executes `db.productStock.findMany({ where: { productId: { in: ids } } })` with a 2,217-element `IN (...)` list and then performs an **`O(N × M)`** nested `.filter()` (`for (const p of products) rows.filter(r => r.productId === p.id)`).
3. **Recommendation:** Keep a clean boutique catalog in `hidewood-staging` (`< 150` SKUs, where latency stays `< 300ms`), and if the store scales beyond ~250 SKUs, group `ProductStock` rows in `loadAvailability()` via a `Map<string, ...>` (`O(N + M)`), add `@@index([createdAt])` on `Product`, and paginate `GET /api/products`.

---

## 5. Issues Discovered & Fixes Implemented in Phase 5A

- **Issues Discovered:**
  1. `hidewood-v3-staging` initially defaulted to `Framework Preset: Other`.
  2. No `neonctl` auth or `NEON_API_KEY` exists locally to provision `hidewood-staging` cleanly without manual owner action.
  3. Staging third-party credentials (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `RESEND_API_KEY`, `MSG91_*`, staging `RAZORPAY_*`) are unavailable locally or empty in `.env`.
- **Actions / Fixes Completed:**
  - Created & pushed `origin/staging` (`f049895`) without modifying `main`.
  - Created Vercel staging project `hidewood-v3-staging` (`prj_jAMusm9MgsHgjjGOqyvRbUDD2z5N`) and set `--framework nextjs`.

---

## 6. Exact Owner Actions Required to Unblock Phase 5A Completion

1. **Create Clean Neon Branch `hidewood-staging`:**
   - In Neon Console (or by setting `NEON_API_KEY` / running `neonctl auth`), create a schema-only branch named `hidewood-staging` from your baseline (or empty DB + `npx prisma db push` strictly against `hidewood-staging`, never production).
   - Provide/configure `hidewood-staging` `DATABASE_URL` and `DIRECT_URL` in Vercel `hidewood-v3-staging` environment variables.
2. **Provide / Set Staging-Only Credentials on `hidewood-v3-staging`:**
   - Razorpay **test mode** (`rzp_test_*`, secret, staging webhook secret), Stripe **test mode** (`sk_test_*`, `whsec_*`), Resend test/sandbox API key + verified sender, Cloudinary credentials, fresh staging `APP_SECRET`/`ADMIN_PASSWORD`/`ADMIN_SESSION_SECRET`/`ADMIN_ROUTE_PATH`/`CRON_SECRET`, `DEV_REGION=IN`, synthetic seller/grievance values, and `SITE_URL_IN` / `SITE_URL_GLOBAL` once staging URL is assigned.
3. **Connect Git `staging` Branch (Optional Recommended) & Seed Synthetic Catalog:**
   - Connect `hidewood-v3-staging` to `CodeByAlmas/hidewood-v3` with Production Branch set to **`staging`** (never `main`) — OR run `vercel link --project hidewood-v3-staging` + `vercel deploy --prod` (targeting ONLY `hidewood-v3-staging`, never `hidewood-v3`).
   - Add 3–5 realistic synthetic leather belts/wallets + 1–2 Combos via `<ADMIN_ROUTE_PATH>`.
4. **Re-run Phase 5A Hosted QA:** Once the above are ready, instruct me to execute Steps 5–9 against `https://hidewood-v3-staging.vercel.app` (hosted desktop/tablet/mobile Playwright QA, test payment/webhook probes, and staging cron/outbox verification).
