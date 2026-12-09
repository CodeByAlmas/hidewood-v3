# Hidewood v3 — Phase 1 Production Blockers Resolution Report

**Report Date:** 2026-12-09  
**Branch:** `main` (uncommitted working changes layered cleanly on `36ac49e`)  
**Scope:** Resolving all code-level production blockers, separating external/business/credential gates, and verifying stability & security across staging/test environments.

---

## 1. Issues Resolved in Phase 1

### A. Combos Persistence & Storefront Integration (Resolved)
- **Before:** The Admin Console Combos tab read/wrote browser `localStorage` (`hidewood_combos`), while the homepage `ComboSection` rendered 4 hardcoded `UPCOMING_COMBOS` linking to `/reservation`.
- **Resolution:**
  - Added `Combo` model in `prisma/schema.prisma` (`id`, `title`, `subTitle`, `originalPrice`, `comboPrice`, `priceUsd`, `image`, `fallbackImage`, `tag`, `includedItems`, `href`, `active`, `sortOrder`, `createdAt`, `updatedAt`) and synced cleanly to `hidewood-test` without destructive reset.
  - Created `lib/comboSchema.ts` with strict Zod validation (`comboInputSchema`, `comboUpdateSchema` validating paths/`https://`, positive prices, nullable optional USD pricing, array limits, `href` prefix).
  - Created `/api/combos` (`GET` public active combos; `GET ?all=1` + `POST` gated via `adminGate()` + `AuditLog`) and `/api/combos/[id]` (`PUT`/`DELETE` gated via `adminGate()` + `AuditLog`).
  - Updated `app/hw-internal-panel/page.tsx` to remove `localStorage` usage and implement full DB-backed Create, Edit, Active/Hidden toggle, and Delete operations against `/api/combos*`.
  - Updated `components/ComboSection.tsx` to fetch `/api/combos` dynamically, display region-accurate pricing (`INR` on `.in`, FX-formatted `priceUsd` on `.com`), and show an honest `"Limited-Run Atelier Gift Sets Launching Soon"` pre-order/corporate-gifting card when 0 published combos exist.

### B. Static Reviews & Unverified Order Count Removal (Resolved)
- **Before:** `components/TiltedTilesReviews.tsx` displayed 9 invented customer quotes/names, 5-star icons, `"REAL BUYER"`, and `"4.98 / 5.0 OVERALL CUSTOMER RATING • 1,420+ ORDERS DELIVERED"`. `app/hw-internal-panel/page.tsx` also contained legacy `INITIAL_REVIEWS` dummy records.
- **Resolution:** Replaced unverified buyer testimonials and `"1,420+ ORDERS DELIVERED"` in `components/TiltedTilesReviews.tsx` with 9 truthful **Atelier Material & Build Specification** tiles (`Zero Cardboard Core`, `Hand-Burnished Edges`, `Ages With Daily Wear`, `Non-Corrosive Buckles`, `Tax & Export Paperwork`, `Heavy-Gauge Stitching`, `Protected Payments & COD`, `Straightforward Returns`, `Inspected Before Dispatch`), preserving the exact 3D tilted scrolling layout and footer bar (`"100% FULL-GRAIN BOVINE HIDE • INSPECTED BEFORE EVERY DISPATCH"`, `"SEVEN-DAY UNUSED RETURN POLICY"`). Cleared dummy `INITIAL_REVIEWS` from `app/hw-internal-panel/page.tsx` and displayed a clear status notice in the admin Reviews tab.

### C. Admin Route Configuration & Missing-Config Fail-Closed Guard (Audited & Hardened)
- **Audit Findings:** `getAdminBasePath()` in `lib/adminRoute.ts`, `proxy.ts`, `app/hw-internal-panel/layout.tsx`, `app/robots.ts`, `app/sitemap.ts`, `app/layout.tsx`, and notification emails already isolate the private admin route server-side with zero `NEXT_PUBLIC_` exposure and force `/admin*` and `/hw-internal-panel*` to HTTP `404`.
- **Enhancement:** Updated `lib/adminRoute.ts` to emit a one-time safe server-side `console.error` diagnostic when `ADMIN_ROUTE_PATH` is missing or fails validation (without ever logging or revealing the configured route value), while still returning `null` (fail-closed `404`). Added automated validation assertions in `tests-run/extras.test.ts`.

### D. Vercel Cron Hobby vs Pro Compatibility (Resolved Safely)
- **Audit Findings:** `HIDEWOOD_SETUP.md` and `lib/maintenance.ts` require `/api/cron/maintenance` to execute every **5–10 minutes** (36-minute stock hold cleanup, missed webhook reconciliation, outbox retries, tracking sync), whereas `vercel.json` had `"schedule": "*/10 * * * *"` which causes Vercel **Hobby** deployments to reject builds.
- **Resolution:**
  - Updated `vercel.json` to a Hobby-compatible daily safety-net schedule (`"0 3 * * *"`).
  - Preserved the intended 10-minute maintenance execution cadence by adding `.github/workflows/maintenance-cron.yml` (`*/10 * * * *` + `workflow_dispatch`), authenticating `GET /api/cron/maintenance` via `Authorization: Bearer ${{ secrets.CRON_SECRET }}` without exposing secrets, and skipping gracefully when `CRON_SECRET` is not yet configured in GitHub Secrets.
  - Updated `docs/PRODUCTION_DEPLOYMENT_GUIDE.md` with exact setup instructions for GitHub Actions, `cron-job.org`, and Vercel Pro options.

### E. ESLint Cleanup & Deferred Technical Debt Investigation
- **Baseline (Before Phase 1):** `274` problems (`204` errors, `70` warnings — `115` app errors / `60` app warnings; `89` test errors / `10` test warnings), all pre-existing from initial commit `36ac49e`.
- **Fixed Genuine App Issues (zero global disables or blanket suppressions):**
  - Fixed `react-hooks/refs` (`Turnstile.tsx`, `components/checkout/AddressSection.tsx`) by syncing latest-callback refs inside `useEffect`.
  - Fixed `react-hooks/static-components` (`app/hw-internal-panel/orders/[id]/page.tsx`) by extracting top-level `ConfirmAction`.
  - Fixed `react-hooks/purity` (`app/hw-internal-panel/coupons/page.tsx`) by keeping expiry check timestamp in state (`nowMs`).
  - Fixed `hooks/useCartHydrated.ts` using React 19's `useSyncExternalStore` and fixed synchronous `setState` effect in `components/Footer.tsx`.
  - Fixed `prefer-const` (`components/HeroSection.tsx`), `react-hooks/exhaustive-deps` (`components/AtelierFilm.tsx`, `app/cart/page.tsx`), `@typescript-eslint/no-unused-expressions` (`lib/notify/outbox.ts`), unused disable directive (`lib/notify/providers.ts`), `@next/next/no-location-assign-relative-destination` + placeholder URL (`app/favorites/page.tsx`), all 7 `react/jsx-no-comment-textnodes` errors, all 24 app `@typescript-eslint/no-unused-vars` warnings, and typed `catch (err: unknown)` across API routes & clients (`app/api/products*`, `app/api/categories/route.ts`, `app/api/upload/route.ts`, `lib/clientApi.ts`, `components/admin/AdminShell.tsx`).
- **Post-Fix ESLint Status:** Reduced total problems from **`274 -> 214`** (`173` errors, `41` warnings); app diagnostics reduced from **`115 errors / 60 warnings` -> `81 errors / 31 warnings`**. Zero new ESLint issues introduced.
- **Intentionally Deferred ESLint Items (documented with risk & fix):**
  1. **57 app `@typescript-eslint/no-explicit-any` + 87 test `no-explicit-any` + 5 `no-require-imports` (`tests-run/`):** Remaining occurrences sit in legacy admin monolith (`app/hw-internal-panel/page.tsx`, `app/cart/page.tsx`, `lib/gateways/shiprocket.ts`, `lib/orders.ts`, `lib/refunds.ts`, `tests-run/*`). *Risk:* Low runtime risk (`tsc --noEmit` passes cleanly); moderate maintainability friction. *Recommended Fix:* Gradually introduce narrow response interfaces alongside Phase 2 refactoring without destabilizing webhook/gateway parsers.
  2. **24 `react-hooks/set-state-in-effect` (`app/*`, `components/*`, `context/*`):** Data-fetching / route-reset effects triggering synchronous loading/reset flags (`setLoading(true)`, resetting UI state on pathname change). *Risk:* Low; verified zero infinite loops during browser QA. *Recommended Fix:* Migrate to Server Components / React Query / state-during-render derivation patterns incrementally.
  3. **31 `@next/next/no-img-element` warnings:** Standard `<img>` tags handle arbitrary Cloudinary & fallback URLs without forcing static domain lock-ins. *Risk:* Low; missed automatic AVIF/WebP sizing. *Recommended Fix:* Configure `images.remotePatterns` in `next.config.ts` (`res.cloudinary.com`) and migrate to `<Image>` progressively.

---

## 2. Exact Files Changed

- **Schema:** `prisma/schema.prisma` (added `Combo` model — existing Phase 3 files remain intact in workspace)
- **New Backend / Config / Workflow Files:** `lib/comboSchema.ts`, `app/api/combos/route.ts`, `app/api/combos/[id]/route.ts`, `.github/workflows/maintenance-cron.yml`
- **Modified Backend / Routing / Infra:** `lib/adminRoute.ts`, `vercel.json`, `lib/notify/outbox.ts`, `lib/notify/providers.ts`, `lib/shipping.ts`, `lib/clientApi.ts`, `app/api/account/addresses/route.ts`, `app/api/account/addresses/[id]/route.ts`, `app/api/categories/route.ts`, `app/api/products/route.ts`, `app/api/products/[id]/route.ts`, `app/api/upload/route.ts`
- **Modified Frontend / Admin UI / Hooks:** `components/ComboSection.tsx`, `components/TiltedTilesReviews.tsx`, `app/hw-internal-panel/page.tsx`, `app/hw-internal-panel/coupons/page.tsx`, `app/hw-internal-panel/invoice/[id]/page.tsx`, `app/hw-internal-panel/orders/[id]/page.tsx`, `components/admin/AdminShell.tsx`, `components/AtelierFilm.tsx`, `components/CorporateGiftingSection.tsx`, `components/Footer.tsx`, `components/HeroSection.tsx`, `components/Navbar.tsx`, `components/Preloader.tsx`, `components/Turnstile.tsx`, `components/checkout/AddressSection.tsx`, `app/cart/page.tsx`, `app/favorites/page.tsx`, `app/page.tsx`, `app/products/page.tsx`, `app/products/[slug]/page.tsx`, `hooks/useCartHydrated.ts`
- **Automated Tests:** `tests-run/extras.test.ts`
- **Docs Updated:** `docs/PHASE_1_PRODUCTION_BLOCKERS_REPORT.md`, `docs/PRODUCTION_READINESS_MASTER_CHECKLIST.md`, `docs/KNOWN_ISSUES_AND_BLOCKERS.md`, `docs/PRODUCTION_DEPLOYMENT_GUIDE.md`

---

## 3. Database / Schema Changes
- Added `model Combo` in `prisma/schema.prisma` with index `@@index([active, sortOrder])`.
- Synced non-destructively to `hidewood-test` (`npx prisma db push --accept-data-loss=false`).
- **Production DB untouched.** Before live Vercel deployment, run `npx prisma db push` against production Neon (with a Neon restore point/branch taken first).

---

## 4. Tests & Verification Results (Post-Final-Edit)
- **`npx tsc --noEmit`**: Passed (`exit 0`, zero errors).
- **`npm run build`**: Passed (`exit 0`, Next.js 16.4.6 Turbopack; `/api/combos`, `/api/combos/[id]`, `/hw-internal-panel/*`, and `ƒ Proxy` active; zero `/admin` routes).
- **Automated Regression Suite (`tests-run/` on `hidewood-test`, `174/174` passed):**
  - `core.test.ts`: `50/50 passed` (note: cleared `46` accumulated historical stale `PENDING ONLINE` test rows in `hidewood-test` prior to final pass so `expireStaleOrders(limit = 50)` covered the test order in one tick)
  - `auth.test.ts`: `30/30 passed`
  - `admin.test.ts`: `35/35 passed`
  - `lifecycle.test.ts`: `32/32 passed`
  - `payments.test.ts`: `11/11 passed`
  - `extras.test.ts`: `16/16 passed` (includes new Combo DB CRUD/auth/validation and `getAdminBasePath()` fail-closed tests)
- **Live Server & Browser QA (`http://localhost:3006`, isolated `hidewood-test` DB):**
  - Verified `/`: `Atelier Standards` renders 9 truthful craft/service cards with zero fabricated buyer quotes or `"1,420+"` claim; Combos section displays empty state without hardcoded prices when 0 DB combos exist.
  - Verified Admin -> Storefront DB persistence: Created `QA Heritage Gift Set` (`₹6,499` / `$85`) -> survived reload & surfaced live on `/` -> edited to `₹5,999` -> survived Admin Sign out (`Lock`) -> deleted cleanly & reverted `/` cleanly.
  - Verified `/products` (`Load More`), PDP `Add to Bag` -> `/cart` totals, mobile `390x844` layout, `/admin` HTTP `404`, zero console errors.

---

## 5. Remaining Blockers & Categorized Release Audit

### Category 1: Issues Fixable Through Code
- **None at P0/P1.** Low-priority deferred items: remaining ESLint `no-explicit-any` / `set-state-in-effect` / `no-img-element` warnings, homepage `ProductGrid.tsx` slice if catalog ever scales into hundreds of live SKUs, and `expireStaleOrders(limit = 50)` batch size in multi-run backlogs.

### Category 2: Business / Client Information Required
- **Main DB Product Catalog (`BLK-01`, Critical / P0):** Production Neon DB has `0` products. Populate real SKUs, variants, stock counts, HSN codes, GST rates, `weightGrams`, `priceUsd`, and product images via the private admin console after staging deploy.
- **Compliance & Contact Details (`BLK-05`, P1):** `GRIEVANCE_OFFICER_NAME` (required under India Consumer Protection E-Commerce Rules, 2020), `SUPPORT_PHONE`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`. Legal review of policy pages + CA sign-off on GST/HSN/LUT rates.

### Category 3: Account Credentials Required (Env Vars — Values Never Exposed)
- `ADMIN_ROUTE_PATH` (`>= 8` char private single-segment path, never starting with `admin`, never `NEXT_PUBLIC_`)
- `STRIPE_SECRET_KEY` (`sk_live_...` / `sk_test_...` for `.com` — currently empty in `.env`)
- `MSG91_AUTH_KEY` (required with `SMS_PROVIDER` + `MSG91_OTP_TEMPLATE_ID` for India COD OTP)
- `SHIPROCKET_EMAIL` & `SHIPROCKET_PASSWORD` (current `.env` credentials returned `HTTP 422` on read-only login check against `apiv2.shiprocket.in`)
- Optional recommended: `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
- Live payment switchover (when ready): live `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, live `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
- External Cron Secret in GitHub Actions (if using Hobby plan): repository secret `CRON_SECRET` matching Vercel's `CRON_SECRET` (and repository variable `HIDEWOOD_CRON_URL`)

### Category 4: Actions Requiring Explicit Owner Approval (`BLOCKED_PENDING_APPROVAL`)
- Running `npx prisma db push` on Production Neon DB (after taking a Neon backup/branch)
- Performing Vercel production deployment, setting Vercel Production env vars, and attaching domains (`hidewood.in`, `hidewood.com`)
- Live Razorpay / Stripe real-money checkout charge & refund tests
- Live Shiprocket order/AWB/pickup creation
- Sending live Resend emails or MSG91 SMS to external users

### Category 5: Validatable Only After Staging/Production Deployment
- End-to-end HTTPS cookie delivery (`Secure`, `__Host-hw_session`, `hw_admin`) over `https://hidewood.in` and `https://hidewood.com`
- Real Razorpay & Stripe webhook deliveries from external gateway servers to live URLs
- Real Shiprocket pickup + courier serviceability + tracking webhook (`/api/webhook/courier`)
- Scheduled cron execution (`/api/cron/maintenance`) heartbeat visible inside `<CONCEALED_ADMIN_PATH>/system`
- Turnstile widget verification on live domains & Resend SPF/DKIM deliverability

---

## 6. Readiness Verdict
- **Is the website safe for staging?** **YES.** All Phase 1 code-level blockers (DB-backed Combos CRUD, truthful Atelier Standards tiles removing unverified reviews/counts, server-side concealed admin path logging & protections, Hobby-compatible cron + external 10-min workflow, and critical ESLint correctness fixes) are built, type-checked, browser-tested, and pass all `174/174` automated tests on `hidewood-test`.
- **Is production launch still blocked?** **YES.** Production launch remains **BLOCKED** until you complete the manual configuration, credential, database schema push (`Combo` table), catalog population, domain/webhook wiring, and post-deploy smoke validations listed above.
