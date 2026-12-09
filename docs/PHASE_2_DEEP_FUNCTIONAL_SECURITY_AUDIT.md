# Hidewood v3 — Phase 2 Deep Functional & Security Audit

**Audit Date:** 2026-12-09  
**Branch:** `main` (uncommitted working changes layered cleanly on `36ac49e`)  
**Scope:** Full deep functional, financial-integrity, database, concurrency, security, browser QA, and performance audit across all 16 Phase 2 audit areas.

---

## 1. Audit Scope

Audited all code paths, API routes (`52` route handlers), server libraries (`lib/*`), Prisma schema & transaction boundaries (`prisma/schema.prisma`), middleware (`proxy.ts`), Next.js configuration (`next.config.ts`), cron scheduler (`app/api/cron/maintenance/route.ts`), notification outbox (`lib/notify/*`), payment gateways (`lib/gateways/razorpay.ts`, `lib/gateways/stripe.ts`), shipping (`lib/gateways/shiprocket.ts`, `lib/shipping.ts`), storefront pages, and concealed admin pages (`app/hw-internal-panel/*`).

---

## 2. Environment Used

- **Runtime:** Node.js `v26.13.0`, Next.js `16.4.6` (Turbopack), Prisma `5`, TypeScript
- **Local Server:** Production build (`next start --port 3006`) started strictly with `.env.test`, with `RESEND_API_KEY=''`, `EMAIL_FROM=''`, `SMS_PROVIDER='console'`, `MSG91_AUTH_KEY=''`, test-only `ADMIN_ROUTE_PATH`, test-only `ADMIN_PASSWORD`, `SITE_URL_IN='http://localhost:3006'`, and `INDIA_HOSTS='localhost:3006,127.0.0.1:3006'`.
- **Database Target:** Isolated Neon test branch (`hidewood-test`) only. Production `.env` was never modified, seeded, migrated, or queried for mutations.

---

## 3. Database Target Verification Method

Before running any database test or local server, environment files were checked via safe hostname/marker inspection without printing credentials or URLs:
- `.env` resolves to host `ep-dry-leaf-b3ayoko9-pooler.c-4.ap-southeast-1.aws.neon.tech` (`confirm: ''` — production target; strictly untouched).
- `.env.test` resolves to host `ep-snowy-surf-b36zvm5e-pooler.c-4.ap-southeast-1.aws.neon.tech` (`TEST_DATABASE_CONFIRM=hidewood-test`).
- Automated probes and `tests-run/` asserted `process.env.TEST_DATABASE_CONFIRM === 'hidewood-test'` before database access.

---

## 4. Test Cases Executed

1. **Automated Regression Suites (`tests-run/`):** `core.test.ts` (50 cases), `auth.test.ts` (30 cases), `admin.test.ts` (35 cases), `lifecycle.test.ts` (32 cases), `payments.test.ts` (11 cases), `extras.test.ts` (19 cases, including 3 new Phase 2 regression tests).
2. **Live Adversarial HTTP & Concurrency Probes (`scratch/phase2-probes.ts` against `http://127.0.0.1:3006`):**
   - Mixed `id` + `slug` cart line splitting (`maxQtyPerLine = 10` bypass attempt)
   - Malformed percent-encoded `hw_admin` cookie (`%E0%A4%A`) against `/api/admin/orders` and concealed admin subpath
   - Cross-user `COD_PHONE` OTP attempt-consumption probe
   - Concurrent last-unit COD `/api/checkout` race (`Promise.all`)
   - Case-insensitive `ProductStock.size` (`m` row vs `M` product size) checkout flow
   - Cross-order `markManualRefundPaid` (`refund-paid`) ownership check
   - Deterministic `refund:return:<id>` retry behavior after simulated `FAILED` status
   - Cross-origin CSRF (`Origin: https://evil.com`) rejection on `/api/account/profile`
   - Invalid Razorpay & Stripe webhook signatures, unauthenticated cron call, `/admin` & `/hw-internal-panel` concealment `404`s, security headers (`CSP`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `HSTS`)
3. **Browser & Responsive QA (`http://localhost:3006` via `browser` subagent):** Desktop (`1366x768`), Tablet (`768x1024`), and Mobile (`390x844`) across `/`, `/products`, `/products/[slug]`, `/cart`, `/login`, `/account`, `/contact`, `/privacy`, `/returns`, `/admin` (`404`), and concealed admin console (`/orders`, `/inventory`, `/coupons`, `/returns`, Combos tab).

---

## 5. Passed Tests (Post-Final-Edit)

- **`npx tsc --noEmit`**: Passed (`exit 0`, zero errors)
- **`npm run build`**: Passed (`exit 0`, zero errors)
- **`git diff --check`**: Passed (`exit 0`)
- **Automated Regression Suite (`tests-run/` on `hidewood-test`, `177/177 passed`)**:
  - `core.test.ts`: `50/50 passed`
  - `auth.test.ts`: `30/30 passed`
  - `admin.test.ts`: `35/35 passed`
  - `lifecycle.test.ts`: `32/32 passed`
  - `payments.test.ts`: `11/11 passed`
  - `extras.test.ts`: `19/19 passed`
- **Live Adversarial HTTP Probes (Post-Fix Re-run)**: `16/16 checks passed` (`SUMMARY FINDINGS COUNT: 0`).
- **Browser QA**: Desktop (`1366x768`) storefront, keyboard `Tab` focus traversal, `/products` category filter & drawer, PDP `Add to Bag`, `/cart` quantity/totals/reload persistence/empty state, `/login` validation, `/account` unauthenticated redirect, `/contact` required validation, `/privacy` & `/returns` pages, Mobile (`390x844`) zero horizontal overflow, Tablet (`768x1024`) fixed header fit & drawer open/close, `/admin` `404`, and concealed admin orders/inventory/coupons/returns/logout checks passed.

---

## 6. Failed Tests (Observed Before Remediation / Test Environment Queue)

1. **Initial Pre-Fix Adversarial Run (`task-1360`, 7 probes failed prior to remediation):**
   - `Failed return refund retry` -> returned HTTP `200` with `refundStatus=FAILED` (**Fixed**).
   - `Case-insensitive ProductStock checkout` -> returned HTTP `409 SOLD_OUT` (**Fixed**).
   - `Malformed hw_admin cookie on /api/admin/orders` -> HTTP `500` (**Fixed**).
   - `Malformed hw_admin cookie on concealed subpath` -> HTTP `500` (**Fixed**).
   - `Cross-user COD OTP isolation` -> unrelated user incremented challenge `attempts` (**Fixed**).
   - `markManualRefundPaid scoped to route orderId` -> finalized unrelated order's manual refund (`HTTP 200`) (**Fixed**).
   - `maxQtyPerLine id+slug split probe` -> allowed `12` units across `id` + `slug` lines (**Fixed**).
2. **Initial Pre-Fix Browser QA (`84e73670`, 2 layout failures prior to remediation):**
   - `Tablet 768x1024 Header Overflow` -> desktop nav failed to collapse at `768px`, clipping `Sign In` / `Bag` off-screen (**Fixed**).
   - `Admin 1366px Tab Bar Overlap` -> `+ Add Real Article` overlapped `Geo & Currencies` / `Atelier Logistics` tabs (**Fixed**).
3. **Pre-Cleanup Test Run (`task-1469`, `core.test.ts` `49/50`, 1 failure on `core.test.ts:353`):**
   - Cause: `46` accumulated historical synthetic `@test.dev` `PENDING ONLINE` orders remained in `hidewood-test` from prior test runs ahead of the newly created order in `expireStaleOrders(limit = 50)`. Cancelling those `46` stale synthetic test rows restored `core.test.ts` to `50/50 passed` without altering any test assertions (`ISS-07`).

---

## 7. Blocked Tests

- **`BLOCKED_PENDING_APPROVAL` (External Live Operations):**
  - Live Razorpay (`rzp_live_*`) & live Stripe (`sk_live_*`) real-money charges and refunds (`.env` `STRIPE_SECRET_KEY` is also empty).
  - Live Shiprocket order/AWB/pickup generation (`.env` Shiprocket auth previously returned `HTTP 422`; tested via mocks in `lifecycle.test.ts`).
  - Live external Resend emails and MSG91/Twilio SMS OTP sends (`RESEND_API_KEY`, `MSG91_AUTH_KEY` disabled in local test environment).
  - Production Vercel deployment, DNS wiring, and production Neon `npx prisma db push` (`Combo` table).
- **Browser Subagent Timeout on Post-Fix Admin Re-Check (`OP_TIMEOUT`):**
  - In browser step `149`, visual verification confirmed the fixed tab-bar wrapping on `Products & Inventory`, but rendering `1,862` accumulated synthetic test products inline (`~3,724` `<img>` nodes + thousands of row action buttons) caused Chromium renderer `OP_TIMEOUT` before automated `boundingBox()` extraction or clicking `Lock` (`ISS-01`).

---

## 8. Findings With Severity

| ID | Severity | Area | Summary | Status |
|---|---|---|---|---|
| **P2-01** | **P1** | Refunds & Returns | Retrying `refundReturn()` after a gateway failure (`FAILED` `Refund` row with deterministic `idempotencyKey = refund:return:<id>`) hit `if (existing) return { existing }` in `lib/refunds.ts`, returning `{ ok: true }` while keeping `status = FAILED` and never retrying the gateway. | **Fixed** |
| **P2-02** | **P1** | Inventory & Stock | `loadAvailability()` matched `ProductStock.size` case-insensitively, whereas `reserveStock()` and `releaseStock()` in `lib/stock.ts` used exact string equality — causing `SOLD_OUT` (`409`) checkout failures whenever size casing differed. | **Fixed** |
| **P2-03** | **P2** | Admin Auth / Proxy | Uncaught `decodeURIComponent()` in `lib/adminAuth.ts` caused malformed `hw_admin` cookies (`%E0%A4%A`) to throw `URIError` (`HTTP 500`) in `proxy.ts` and `/api/admin/*`. | **Fixed** |
| **P2-04** | **P2** | Admin Authorization / Audit | `markManualRefundPaid()` in `lib/adminOps.ts` did not assert `refund.orderId === routeOrderId`, allowing cross-order refund finalization with mismatched `AuditLog` target IDs. | **Fixed** |
| **P2-05** | **P2** | OTP Isolation | `issueOtp` and `verifyOtp` for `COD_PHONE` did not scope active challenges by `userId`, letting another authenticated account consume retry attempts or invalidate a user's pending phone challenge. | **Fixed** |
| **P2-06** | **P2** | Checkout Limits | `buildQuote()` merged duplicate lines by `productKey` before resolving `id`/`slug`, letting a client pass `product.id` + `product.slug` for the same size to exceed `maxQtyPerLine` (`10`). | **Fixed** |
| **P2-07** | **P2** | Responsive UI | `Navbar.tsx` broke to desktop navigation at `md` (`768px`), clipping right-side header items (`Sign In`, `Bag`) on `768x1024` tablets. | **Fixed** |
| **P2-08** | **P2** | Scalability / Perf | `/api/products`, homepage `ProductGrid`, `/api/admin/stock`, and the Admin Products tab load/render all rows unpaginated (`1,862` synthetic products took `~1.8s–5.5s` on `/api/products`, `~7s` on `/api/admin/stock`, and pegged Chromium renderer on the Admin Products tab). | **Open (Documented — `ISS-01`)** |
| **P2-09** | **P3** | Admin UI | At `1366px`, `+ Add Real Article` / `+ Create New Combo` buttons overlapped right-side tabs in `app/hw-internal-panel/page.tsx`. | **Fixed** |
| **P2-10** | **P3** | Mobile Drawer UI | On `/products` at `768x1024`, product wishlist heart buttons bled through the `z-30` navigation drawer (`Navbar.tsx`). | **Open (Low-risk UI)** |
| **P2-11** | **P3** | Catalog Search UX | `/products` supports category/stock/price/sort filters, but has no free-text search `<input>`. | **Open (Feature gap)** |
| **P2-12** | **P3** | ESLint & Repo Hygiene | `214` pre-existing/deferred ESLint items (`173` errors, `41` warnings — `no-explicit-any`, `set-state-in-effect`, `no-img-element`, plus test `no-require-imports`/`unused-vars`) and unused legacy files (`components/InvoiceView.backup.tsx`, `eslint-report.txt`, `prisma/schema.old-from-neon.prisma`). | **Open (Deferred)** |

---

## 9. Reproduction Steps for Verified Issues (Pre-Fix)

- **P2-01:** Deliver an online order -> `REQUESTED` -> `APPROVE` -> `receiveReturn` -> fail Razorpay refund (`FAILED` row with `idempotencyKey = refund:return:<id>`) -> call `POST /api/admin/returns/<id>` `{ action: 'refund' }` -> previously returned HTTP `200` while DB `Refund.status` stayed `FAILED`.
- **P2-02:** Create product with `sizes: ['M']` and `ProductStock { size: 'm', quantity: 2 }` -> `POST /api/checkout` with `size: 'M'` -> previously failed with `409 SOLD_OUT`.
- **P2-03:** Send `GET /api/admin/orders` or `GET <ADMIN_ROUTE_PATH>/orders` with header `Cookie: hw_admin=%E0%A4%A` -> previously returned `500` (`URIError`).
- **P2-04:** Call `POST /api/admin/orders/<ORDER_A>` with `{ action: 'refund-paid', refundId: <ORDER_B_MANUAL_REFUND_ID> }` -> previously returned `200` and marked Order B's refund paid under Order A's audit log.
- **P2-05:** User A calls `/api/cod/otp/request` for `+919876511111`; User B calls `/api/cod/otp/verify` with wrong code `000000` -> previously incremented `attempts` on User A's active challenge.
- **P2-06:** Call `buildQuote()` with `[{ productKey: id, size: '34', quantity: 6 }, { productKey: slug, size: '34', quantity: 6 }]` -> previously allowed `12` units past `maxQtyPerLine = 10`.
- **P2-07:** Open `/`, `/products`, or `/cart` at `768x1024` -> header `Sign In` / `Bag` buttons extended to `x=786..880`, clipped past `768px`.

---

## 10. Fixes Implemented

1. **`lib/refunds.ts`**: When `tx.refund.findUnique({ where: { idempotencyKey: key } })` matches a row with `status === 'FAILED'`, atomically transition `FAILED -> PENDING` (or `MANUAL_DUE` for COD) via `updateMany({ where: { id, status: 'FAILED' } })`, clear prior `failureReason`/`gatewayRefundId`, emit a `Refund retried` timeline event, and pass a fresh gateway attempt key (`${key}:retry:...`). Non-failed (`PENDING`, `MANUAL_DUE`, `PROCESSED`) duplicates still return idempotently.
2. **`lib/stock.ts`**: Replaced exact `size: l.size` queries in `reserveStock()` and `releaseStock()` with case-insensitive `ProductStock` matching against rows fetched for `productId`, updating by matched `row.id` with atomic `quantity: { gte: l.quantity }`.
3. **`lib/adminAuth.ts`**: Removed duplicate unguarded `readCookie` (`decodeURIComponent` without `try/catch`) and imported `readCookie` from `./security` (`try/catch` guarded, returns `null` on malformed cookies).
4. **`lib/adminOps.ts` & `app/api/admin/orders/[id]/route.ts`**: Added `expectedOrderId?: string` verification in `markManualRefundPaid()` (`r.orderId !== expectedOrderId` fails cleanly) and passed route `id`.
5. **`lib/auth/otp.ts` & `app/api/cod/otp/verify/route.ts`**: Scoped `COD_PHONE` challenge invalidation, cooldown lookups, and `verifyOtp()` challenge lookups by `userId`.
6. **`lib/pricing.ts`**: Resolved `products` from `prisma` first and merged cart lines by canonical `${p.id}|${size}|${color}` BEFORE checking `config.maxQtyPerLine` and `config.maxUnitsPerOrder`.
7. **`components/Navbar.tsx`**: Changed desktop navigation, hamburger button, and mobile drawer breakpoints from `md` (`768px`) to `lg` (`1024px`).
8. **`app/hw-internal-panel/page.tsx`**: Added `flex-wrap gap-3` on the admin section tab bar and `flex-wrap` on the tab group container.

---

## 11. Regression Tests Added

Added 3 targeted regression tests in `tests-run/extras.test.ts` (`Phase 2 security & edge-case regressions`):
- `buildQuote` merges `id` + `slug` lines before `maxQtyPerLine` check (`400` on `6 + 6`) and `reserveStock`/`releaseStock` handle `M` vs `m` `ProductStock` rows atomically.
- `verifyAdminToken` returns `false` on malformed `%E0%A4%A` cookie without throwing, and `markManualRefundPaid` rejects cross-order `refundId` while succeeding for the owning order.
- `COD_PHONE` OTP is isolated per `userId`, and `refundReturn()` retries the gateway call when a prior deterministic `Refund` row is `FAILED`, completing as `PROCESSED` and moving the return to `REFUNDED`.

---

## 12. Security Findings

- **CSRF & Headers (`proxy.ts`)**: State-changing routes (`POST`/`PUT`/`DELETE`/`PATCH`, except signed `/api/webhook/*`) enforce strict `Origin` host match or `Sec-Fetch-Site: same-origin|none`, returning `403 Untrusted origin` on cross-site requests. Responses set `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Strict-Transport-Security`, and `Cache-Control: no-store` on API/auth/account/order/admin routes, plus `X-Robots-Tag: noindex, nofollow, noarchive` on admin paths. Zero `.map` source maps found under `.next/static/`.
- **Admin Concealment & Auth**: `/admin` and `/hw-internal-panel` rewrite to `404`; concealed path is server-only (`ADMIN_ROUTE_PATH`, zero `NEXT_PUBLIC_` exposure), redirects unauthenticated subpath visits to root login, enforces HMAC-SHA256 `HttpOnly` + `SameSite=strict` cookies (`Secure` in prod), IP + global login rate limits, and `adminGate()` on every admin API.
- **Customer Auth & Privacy**: Sessions use random 256-bit tokens stored as SHA-256 hashes in Postgres (`__Host-hw_session` in prod), enforce `401` on expired/forged/blocked/deleted accounts, isolate orders/invoices/addresses (`404` IDOR-safe queries), omit secrets/password hashes/exact `stockCount` from public APIs, and support DPDP-style JSON export (`/api/account/export`) and account erasure (`/api/account/delete`).
- **Webhooks & Cron**: Razorpay & Stripe webhooks verify HMAC/Stripe signatures over raw bodies, record `WebhookEvent` IDs (`firstTimeEvent`) for replay protection, forget events on transient `500`s so gateways retry, and isolate discrepancies in `PAYMENT_REVIEW`. `GET /api/cron/maintenance` enforces timing-safe `Bearer ${CRON_SECRET}` (`401`/`503`).

---

## 13. Functional Findings & Order State-Transition Matrix

Verified state-machine integrity across `lib/checkout.ts`, `lib/orders.ts`, `lib/shipping.ts`, `lib/returns.ts`, and `lib/refunds.ts`:

| Current Status | Allowed Transitions & Triggers | Rejected / Guarded Transitions |
|---|---|---|
| `PENDING` | -> `PAID` (`markOrderPaid` matching amount/currency/gateway)<br>-> `PAYMENT_REVIEW` (`markOrderPaid` amount/currency/gateway mismatch)<br>-> `CANCELLED` (`cancelUnpaid` on cron expiry / gateway failure; `cancelOrder` by customer/admin -> stock & coupon released) | Cannot ship (`409`), mark delivered (`409`), mark RTO (`409`), refund without `paymentId`, or request return (`400`) |
| `PAYMENT_REVIEW` | -> `PAID` (`acceptReviewedPayment` by admin, re-reserves stock if released)<br>-> `CANCELLED` (`cancelOrder` by admin -> `refundNeeded` preserved for manual review) | Customer cannot cancel or request return; auto-ship blocked (`409`) |
| `COD_PLACED` | -> `CRAFTING` (`shipOrder` claim lock or `applyTrackingUpdate`)<br>-> `IN_TRANSIT` (`manualShip` / tracking `PICKED_UP`/`IN_TRANSIT`)<br>-> `CANCELLED` (customer/admin -> stock & coupon released; zero gateway refund) | Cannot refund (`MANUAL_DUE` blocked until `DELIVERED` or `RTO` cash collected); cannot request return (`400`) |
| `PAID` | -> `CRAFTING` (`shipOrder`)<br>-> `IN_TRANSIT` (`manualShip` / tracking)<br>-> `CANCELLED` -> `REFUNDED` (customer/admin cancel -> stock & coupon released + full refund)<br>-> `REFUNDED` (full `createRefund`) | Duplicate `markOrderPaid` with same `paymentId` returns `ALREADY_PAID`; second `paymentId` triggers `refundStrayPayment` (`stray:` isolated refund) |
| `CRAFTING` | -> `IN_TRANSIT` (`manualShip` / tracking)<br>-> `DELIVERED` / `RTO` (tracking / admin mark)<br>-> `CANCELLED` -> `REFUNDED` (**Admin only**; cancels Shiprocket shipment if booked + refunds) | **Customer cancel rejected (`409`)** once packing starts |
| `IN_TRANSIT` | -> `DELIVERED` (`applyTrackingUpdate` / admin mark; sets `deliveredAt` & COD `paidAt`)<br>-> `RTO` (`applyTrackingUpdate` / admin mark; increments COD `codFailures`, sets `codBlocked` at threshold) | Customer and Admin `cancel` rejected (`409`) |
| `DELIVERED` | -> `ReturnRequest` (`REQUESTED -> APPROVED/REJECTED -> RECEIVED -> REFUNDED`) within `returnWindowDays` if `product.returnable`<br>-> `REFUNDED` (full `createRefund` + credit note) | Customer/Admin `cancel` rejected (`409`); duplicate/over-quantity returns blocked atomically by `returnedQty + qty <= quantity` SQL check |
| `RTO` | -> `RTO_DELIVERED` tracking event (`releaseOrderResources` restocks items idempotently)<br>-> Manual/Admin refund | Customer cancel/return rejected; COD failures retained |
| `CANCELLED` | -> `PAID` (ONLY when `cancelReason === 'PAYMENT_EXPIRED'` and `!paidAt`; re-reserves stock & reclaims coupon, or auto-refunds as `LATE_REFUNDED` if out of stock)<br>-> `REFUNDED` (if refunded after `PAYMENT_REVIEW` cancel) | Customer-cancelled order (`CUSTOMER_REQUEST`) never revives on late webhook (`DUPLICATE_REFUNDED`); duplicate cancellation rejected (`409`) |
| `REFUNDED` | Terminal financial state | Over-refund rejected (`409`); duplicate `finalizeRefund` is a no-op |

---

## 14. Browser QA Results

| Area | Viewport(s) | Outcome | Notes |
|---|---|---|---|
| Homepage `/` | `1366x768`, `768x1024`, `390x844` | **PASS** | `0` console/page errors; visible images loaded (`complete && naturalWidth > 0`); keyboard `Tab` focus visible across nav; `768x1024` header overflow fixed (`Navbar.tsx` `md` -> `lg`) and verified across `/`, `/products`, `/cart`. |
| Catalogue & PDP | `1366x768`, `390x844` | **PASS** | Category filtering (`BELTS`), sort/price/stock drawer, PDP gallery, size selection, `Add to Bag` -> Cart drawer verified (`0` errors). P3: no free-text search bar on `/products`; `z-index` overlap between product heart icons and open tablet nav drawer noted (`P2-10`). |
| Cart & Checkout UX | `1366x768`, `768x1024`, `390x844` | **PASS** | Qty `+/-`, subtotal/shipping/total, reload persistence, empty-cart state verified. Coupon UI intentionally appears post-login (`ISS-05`). |
| Auth & Forms & Legal | `1366x768`, `390x844` | **PASS** | `/account` redirects to `/login?next=%2Faccount`; invalid email validation works; `/contact` HTML5 validation blocks empty submit; `/privacy` & `/returns` clean. |
| Concealed Admin Console | `1366x768`, `390x844` | **PASS (with scale note)** | `/admin` returns `404`; logged-out nested paths redirect to login; Orders/Inventory/Coupons/Returns/Combos/Lock logout worked; tab-bar overlap fixed visually on `Products & Inventory`. Renderer hit `OP_TIMEOUT` after initial render when `1,862` synthetic products rendered inline (`ISS-01`). |

---

## 15. Performance Smoke-Test Results

Measured against `http://127.0.0.1:3006` (`next start`, `hidewood-test` containing ~`1,862` test products and `1,728` test orders):
- `GET /`: HTTP `200` in `28ms` (SSR shell; client `ProductGrid` fetches `/api/products`)
- `GET /api/region`: HTTP `200` in `16ms`
- `GET /api/combos`: HTTP `200` in `210ms`
- `GET /api/health`: HTTP `200` in `201ms` (`111ms–323ms`)
- `GET /api/products`: HTTP `200` in `1807ms` (post-warm; `5488ms` cold on 1,862-product test DB due to unpaginated response)
- `GET /api/admin/stock`: HTTP `200` (~`7s` in browser on 1,862 products due to unpaginated `stock` include)
- **Assessment:** Fast for low-to-medium boutique catalogs (`<= 200` SKUs), while large catalogs (`> 250` SKUs) should add API pagination to `/api/products`, `/api/admin/stock`, and the Admin Products tab (`ISS-01`).

---

## 16. Remaining Risks

- **Unpaginated Catalog / Admin Products DOM (`P2`):** Documented as `ISS-01`; acceptable for initial boutique launch (`10–150` SKUs), becomes a performance risk if catalog exceeds `~250` active SKUs.
- **Test Queue Backlog Behavior (`P3`):** `expireStaleOrders(limit = 50)` processes `50` stale rows per pass (`ISS-07`). Under normal 10-minute external cron cadence, backlogs drain across consecutive passes.
- **Remaining Technical Debt (`P3`):** `214` deferred ESLint items (`no-explicit-any` / `set-state-in-effect` / `no-img-element`), `Navbar` tablet drawer z-index bleed on `/products`, no free-text search box on `/products`, and legacy backup/report files (`InvoiceView.backup.tsx`, `eslint-report.txt`, `prisma/schema.old-from-neon.prisma`).

---

## 17. Manual Verification Requirements (Post-Deploy / Staging)

1. Interactive online checkout & webhook end-to-end smoke test (Razorpay `.in` + Stripe `.com`) on live HTTPS domain.
2. Live COD SMS OTP delivery verification (`MSG91` or `Twilio`) + live Resend transactional e-mail DKIM/SPF deliverability.
3. Live Shiprocket token refresh, pincode serviceability, and single controlled shipment/AWB check after credential rotation (`HTTP 422` resolution).
4. Post-deploy verification of `<CONCEALED_ADMIN_PATH>/system` (`21` checks) and external `*/10 * * * *` cron heartbeat (`cron:last`).

---

## 18. Production-Only Blockers

All `7` previously documented external/config/business blockers (`BLK-01` through `BLK-07`) remain **outside code scope** and block live launch:
- `BLK-01`: Empty Production Neon DB + pending `npx prisma db push` for `Combo` table
- `BLK-02`: Empty `STRIPE_SECRET_KEY` (and live webhook setup) in `.env` / Vercel
- `BLK-03`: Empty `MSG91_AUTH_KEY` / SMS DLT configuration in `.env` / Vercel
- `BLK-04`: Shiprocket live `.env` auth failure (`HTTP 422`)
- `BLK-05`: Missing `GRIEVANCE_OFFICER_NAME`, `SUPPORT_PHONE`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`
- `BLK-06`: GitHub Actions `CRON_SECRET` / `HIDEWOOD_CRON_URL` secret setup
- `BLK-07`: Production `ADMIN_ROUTE_PATH` configuration

---

## 19. Exact Commands Executed

- Masked DB verification: `node` inspection of `.env` and `.env.test` (`TEST_DATABASE_CONFIRM=hidewood-test`)
- TypeScript & Build: `.\node_modules\.bin\tsc.cmd --noEmit`, `node node_modules/next/dist/bin/next build`
- Adversarial HTTP & Race Probes: `npx tsx scratch/phase2-probes.ts` (before & after fixes against `next start --port 3006`)
- Diff Hygiene: `git diff --check`
- ESLint Audit: `node node_modules/eslint/bin/eslint.js --format json . -o ...\eslint-p2.json`
- Full Regression Suite (`hidewood-test` after final edits): sequential `node_modules\.bin\tsx.cmd` runs of `tests-run/core.test.ts`, `tests-run/auth.test.ts`, `tests-run/admin.test.ts`, `tests-run/lifecycle.test.ts`, `tests-run/payments.test.ts`, `tests-run/extras.test.ts`

---

## 20. Final Readiness Assessment

- **Code & Application Security Readiness:** **READY FOR STAGING.** Zero open P0 or P1 code defects remain after Phase 2 remediation (`177/177` automated tests, `tsc --noEmit`, `next build`, and `16/16` live adversarial HTTP probes pass cleanly).
- **Production Launch Readiness:** **BLOCKED** by external credentials, Shiprocket `422` auth failure, empty production catalog/schema push (`Combo`), missing statutory contact/grievance env fields, deployment/DNS/webhook wiring, and post-deploy owner-approved live smoke verification.
