# Hidewood v3 — Known Issues & Production Launch Blockers

**Last Updated:** 2026-12-09 (Post Phase 5A Staging Setup & Blocker Assessment)  
**Scope:** Application Code, Configuration, External Integrations, Business Readiness, and Environment Hygiene

---

## 1. Release Blockers (`P0` / `P1` — Must Resolve Before Real Customers)

| ID | Category | Severity | Description | Required Action |
|---|---|---|---|---|
| **BLK-00** | Infrastructure / Staging | **P1 (Staging Infra Partially Provisioned / Blocked)** | **`staging` Git Branch & `hidewood-v3-staging` Vercel Project Created, DB & Creds Pending:** Dedicated `origin/staging` branch (`f049895`) and Vercel staging project `hidewood-v3-staging` (`prj_jAMusm9MgsHgjjGOqyvRbUDD2z5N`, Next.js preset) are provisioned, with `0` deployments and `0` env vars. Remaining staging blockers: no `neonctl`/`NEON_API_KEY` access to create clean Neon branch `hidewood-staging`, and staging test keys (`DATABASE_URL`/`DIRECT_URL`, Stripe `sk_test_*`/`whsec_*`, Resend test key, staging Razorpay/Cloudinary/Admin vars) are not yet configured. | Owner creates `hidewood-staging` Neon branch (`npx prisma db push`), populates staging-only env vars on `hidewood-v3-staging`, connects/deploys `staging` branch only, and approves hosted QA execution. |
| **BLK-01** | Data / Business | **P0 (Launch Blocker)** | **Main Production DB Catalogue Empty & `Combo` Table Pending Push:** `.env` production Neon DB has `products: 0, orders: 0, users: 0, coupons: 0, inquiries: 0, reservations: 0` and still needs additive `npx prisma db push` for the new `Combo` table. | Create Neon restore point, run `npx prisma db push`, and populate real SKUs, Combos, pricing, HSN/GST, weights, stock counts, and Cloudinary imagery via `<CONCEALED_ADMIN_PATH>`. |
| **BLK-02** | Integration / Config | **P0 (Global Store)** | **`.env` `STRIPE_SECRET_KEY` & `STRIPE_WEBHOOK_SECRET` are Empty (under real `@next/env` parsing):** `.com` global checkout (`createStripeSession`) and `/api/webhook/stripe` fail until live Stripe keys are configured (`RAZORPAY_KEY_ID` in `.env` is also still `rzp_test_*`). | Set live `STRIPE_SECRET_KEY` (`sk_live_...`), `STRIPE_WEBHOOK_SECRET` (`whsec_...`), and switch Razorpay to live keys when ready. |
| **BLK-03** | Integration / Config | **P0 (COD & Email)** | **`.env` `RESEND_API_KEY`, `MSG91_AUTH_KEY`, & `MSG91_OTP_TEMPLATE_ID` are Empty (under real `@next/env` parsing):** Inline `#` comments caused empty parsed values; transactional email and India COD SMS OTP fail closed in `NODE_ENV=production` without real provider keys. | Remove inline `#` template comments and set valid `RESEND_API_KEY` (`re_...`), `MSG91_AUTH_KEY`, and `MSG91_OTP_TEMPLATE_ID` (plus `DIRECT_URL` for migrations). |
| **BLK-04** | Integration / Config | **P1 (Shipping)** | **Shiprocket Live Auth Returned HTTP `422`:** Direct test against `https://apiv2.shiprocket.in/v1/external/auth/login` using current `.env` `SHIPROCKET_EMAIL`/`SHIPROCKET_PASSWORD` returned HTTP `422` (`hasToken: false`). Note: checkout & pincode APIs fail open cleanly (`serviceable: null`), and Manual Ship works as a fallback. | Re-verify or reset Shiprocket API User credentials in Shiprocket Dashboard -> Settings -> API User and update `SHIPROCKET_EMAIL` / `SHIPROCKET_PASSWORD` before relying on automated AWB booking. |
| **BLK-05** | Legal / Config | **P1 (Compliance)** | **Missing Mandatory Storefront Env Fields in `.env`:** `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`, `GRIEVANCE_OFFICER_NAME`, and `ADMIN_ALERT_EMAIL` evaluate to empty in `.env` (`GRIEVANCE_OFFICER_NAME` is legally required under India Consumer Protection (E-Commerce) Rules, 2020). | Fill all required fields cleanly without `#` comment placeholders in `.env` / Vercel Production env vars before opening store. |
| **BLK-06** | Infrastructure / Config | **P1 (Scheduler Secret)** | **External Cron Auth Pending Deployment Secret:** `vercel.json` is Hobby-compatible (`"0 3 * * *"`), and `.github/workflows/maintenance-cron.yml` (`*/10 * * * *`) was hardened in Phase 3 to require BOTH `CRON_SECRET` and `HIDEWOOD_CRON_URL` before firing (never hitting production accidentally). | Add `CRON_SECRET` (matching target Vercel env) and `HIDEWOOD_CRON_URL` to GitHub repository Secrets/Variables (or configure `cron-job.org` / Vercel Pro). |
| **BLK-07** | Config / Secrets | **P1 (Admin Auth)** | **`ADMIN_ROUTE_PATH` Not Yet Set in `.env`:** Server logs a safe error and fails closed (`404` on admin UI) when `ADMIN_ROUTE_PATH` is unset. | Set a private high-entropy single-segment `ADMIN_ROUTE_PATH` in Vercel Production env vars (`>= 8` chars, not starting with `admin`, never `NEXT_PUBLIC_`). |

---

## 2. Resolved Phase 1 & Phase 2 Code Issues

| ID | Phase | Previous Issue | Resolution |
|---|---|---|---|
| **ISS-02** | Phase 1 | `TiltedTilesReviews.tsx` displayed 9 fabricated buyer quotes & `"1,420+ ORDERS DELIVERED"` | **RESOLVED:** Replaced with 9 truthful Atelier Material & Build Specifications cards; removed fake claims & dummy state. |
| **ISS-03** | Phase 1 | Combos Admin tab saved to browser `localStorage` only, disconnected from static `ComboSection.tsx` | **RESOLVED:** Added Prisma `Combo` model, Zod validation, `/api/combos*` CRUD, and live DB-backed Admin & Storefront integration. |
| **P2-01** | Phase 2 | `refundReturn` retry on a `FAILED` refund returned HTTP `200` without calling the gateway (`lib/refunds.ts`) | **RESOLVED:** `createRefund` now transitions `FAILED` retries back to `PENDING`/`MANUAL_DUE` with a fresh gateway idempotency key and executes the retry. |
| **P2-02** | Phase 2 | `reserveStock`/`releaseStock` matched `ProductStock.size` case-sensitively vs `loadAvailability` (`lib/stock.ts`) | **RESOLVED:** Updated `reserveStock` and `releaseStock` to match `ProductStock.size` case-insensitively and update by primary key atomically. |
| **P2-03** | Phase 2 | Malformed percent-encoded `hw_admin` cookie caused uncaught `URIError` `500` in `proxy.ts` & `/api/admin/*` | **RESOLVED:** `lib/adminAuth.ts` now uses `try/catch`-guarded `readCookie` from `lib/security.ts` (clean `401` / redirect). |
| **P2-04** | Phase 2 | `markManualRefundPaid` did not verify `refund.orderId === routeOrderId` | **RESOLVED:** Added `expectedOrderId` guard in `lib/adminOps.ts` and passed route `id` from `/api/admin/orders/[id]`. |
| **P2-05** | Phase 2 | `COD_PHONE` OTP challenges were not isolated per `userId`, letting another user burn attempts | **RESOLVED:** Scoped `issueOtp` and `verifyOtp` (`lib/auth/otp.ts`) by `userId` for `COD_PHONE`. |
| **P2-06** | Phase 2 | Mixing `product.id` and `product.slug` in cart items bypassed `maxQtyPerLine` (`10`) in `buildQuote` | **RESOLVED:** Merged lines by resolved `product.id` + `size` + `color` before enforcing per-line & per-order quantity caps. |
| **P2-07 / P2-09** | Phase 2 | Tablet `768x1024` header overflow/clipping (`Navbar.tsx`) and Admin `1366px` tab button overlap | **RESOLVED:** Moved desktop nav breakpoint from `md` (`768px`) to `lg` (`1024px`) and added `flex-wrap` to the Admin tab bar. |

| **P2-10** | Phase 3 | `/products` wishlist heart buttons (`z-30`) bled above the open `z-30` tablet/mobile nav drawer | **RESOLVED:** Elevated header/drawer stacking in `components/Navbar.tsx` (`z-[45]` / `z-[42]`), verified cleanly at `768x1024`. |
| **P3-CRON** | Phase 3 | `.github/workflows/maintenance-cron.yml` fell back to production URL when `HIDEWOOD_CRON_URL` was unset | **RESOLVED:** Required both `CRON_SECRET` and `HIDEWOOD_CRON_URL` before dispatching maintenance requests. |

---

## 3. Non-Blocking Known Issues & Technical Debt (`P2` / `P3`)

| ID | Severity | Description | Location | Status |
|---|---|---|---|---|
| **ISS-01** | **P2 (Scalability)** | `/api/products`, homepage `ProductGrid.tsx`, and `/api/admin/stock` return/render full unpaginated arrays (`2,064` synthetic test rows took `1.79s` on `/api/products`). Admin Products tab (`app/hw-internal-panel/page.tsx`) was mitigated in Phase 3 with `40`-row progressive rendering (`Show 40 More`), eliminating browser `OP_TIMEOUT`. | `app/api/products/route.ts`, `app/api/admin/stock/route.ts`, `components/ProductGrid.tsx`, `app/hw-internal-panel/page.tsx` | Partially Mitigated |
| **ISS-04** | **P2 (ESLint Debt)** | `npm run lint` stands at **`214` (`173` errors, `41` warnings)**: `144` `no-explicit-any` (`57` app + `87` tests), `24` `react-hooks/set-state-in-effect` loaders, `31` `@next/next/no-img-element` warnings, `5` test `no-require-imports`, and `10` test `unused-vars`. Zero new lint issues introduced in Phases 1–2. | `app/`, `components/`, `lib/`, `tests-run/` | Documented |
| **ISS-05** | **P3 (Coupon Gate UX)** | On `/cart`, coupon input is displayed only after customer authentication (intentional since coupon `perUserLimit` requires user identity). | `app/cart/page.tsx` | Working as Designed |
| **ISS-06 / P2-12** | **P3 (Repo Hygiene)** | Legacy/unused artifacts present in workspace (`components/InvoiceView.backup.tsx`, `eslint-report.txt`, `prisma/schema.old-from-neon.prisma`), and `hidewood-test` holds `2,217` synthetic test products & `2,066` test orders (prefer a clean `hidewood-staging` Neon branch for human staging QA). | Root, `components/`, `prisma/` | Documented |
| **ISS-07** | **P3 (Scheduler Queue)** | `expireStaleOrders(limit = 50)` in `lib/orders.ts` processes batches of 50; confirmed when `46` accumulated synthetic `@test.dev` `PENDING` orders in `hidewood-test` delayed expiration of a newer order across a single pass until historical test rows were cleaned. | `lib/orders.ts:227-262` | Verified / Documented |
| **P2-11** | **P3 (Search UX)** | `/products` provides category, sort, stock, and price-range controls, but lacks a free-text search `<input>`. | `app/products/page.tsx` | Open (Enhancement) |

---

## 4. External Live Actions Marked `BLOCKED_PENDING_APPROVAL`

1. Running `npx prisma db push` against Production Neon DB.
2. Real money charges on live Razorpay (`rzp_live_*`) or live Stripe (`sk_live_*`).
3. Live gateway refunds to real customer cards/UPI.
4. Live Shiprocket shipment booking (`shipOrder`), real courier AWB generation, or courier pickup scheduling (`.env` Shiprocket auth also returned HTTP `422` during read-only check).
5. Sending real Resend customer emails or real MSG91 SMS messages to external recipients.
6. Modifying Vercel production environment variables, GitHub Actions repository secrets, upgrading Vercel plan, or deploying to production.
