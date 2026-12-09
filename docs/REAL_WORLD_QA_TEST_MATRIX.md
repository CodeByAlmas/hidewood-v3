# Hidewood v3 — Real-World QA Test Matrix

**Test Window:** 2026-12-05  
**Target Under Test:** Hidewood v3 (`Next.js 16.4.6`, `React 19.2.8`, `Prisma 5.22`, `PostgreSQL / Neon`)  
**Environments Used:**
- **Isolated Local Build Server:** `http://localhost:3006` (`next start`, connected strictly to `TEST_DATABASE_CONFIRM=hidewood-test`, email/SMS external sending disabled).
- **Automated Integration Suite (`tests-run/`):** `NODE_ENV=test` against `hidewood-test`.
- **Main DB Read-Only Check (`.env`):** Verified empty (`0` products, `0` orders, `0` users) — untouched.
- **Note:** Private admin route path is redacted as `<CONCEALED_ADMIN_PATH>`.

---

## 1. Automated & Build Verification Summary (After Final Code Edit)

| Check ID | Scope | Command / Environment | Result | Status |
|---|---|---|---|---|
| **AUTO-01** | TypeScript compilation | `npx tsc --noEmit` | Exit `0`, zero type errors | **PASS** |
| **AUTO-02** | Production bundle & routes | `npm run build` | Exit `0`; `/admin` absent; `/hw-internal-panel/*` dynamic; `proxy.ts` active | **PASS** |
| **AUTO-03** | ESLint audit | `npm run lint` | Exit `1`: `274 problems` (`204 errors`, `70 warnings` — baseline hooks/any/img warnings) | **PARTIAL** |
| **AUTO-04** | Core checkout, pricing, concurrency, coupons | `core.test.ts` on `hidewood-test` | `50/50 passed` | **PASS** |
| **AUTO-05** | Customer OTP, sessions, addresses, DPDP profile | `auth.test.ts` on `hidewood-test` | `30/30 passed` | **PASS** |
| **AUTO-06** | Admin security, stock, coupons, customers, system | `admin.test.ts` on `hidewood-test` | `35/35 passed` | **PASS** |
| **AUTO-07** | Shiprocket, tracking, returns, refunds, invoices | `lifecycle.test.ts` on `hidewood-test` | `32/32 passed` | **PASS** |
| **AUTO-08** | Payment verify & gateway recovery | `payments.test.ts` on `hidewood-test` | `11/11 passed` | **PASS** |
| **AUTO-09** | Contact, corporate gifting, waitlist, scheduler queue | `extras.test.ts` on `hidewood-test` | `14/14 passed` | **PASS** |

---

## 2. Real-World QA Test Matrix (Browser & Live HTTP API)

| Test ID | Feature | Mode / Browser | Steps Summary | Expected Result | Actual Result | Route / API | Severity / Fix | Status |
|---|---|---|---|---|---|---|---|---|
| **QA-01** | Legacy `/admin` removal | Headless Browser + HTTP (`:3006`) | Request `/admin`, `/admin/orders`, `/hw-internal-panel` | 404 page; no admin UI rendered | HTTP `404` (`PIECE VOID.`), `Cache-Control: no-store` | `/admin`, `/hw-internal-panel` | Resolved in Phase 3 (`app/admin` deleted) | **PASS** |
| **QA-02** | Public exposure check | HTTP (`:3006`) | Inspect `/robots.txt`, `/sitemap.xml`, `GET /` HTML | Zero admin/internal paths leaked | Zero occurrences of `/admin`, internal prefix, or `<CONCEALED_ADMIN_PATH>` | `/robots.txt`, `/sitemap.xml`, `/` | Fixed `app/robots.ts`, `app/layout.tsx` | **PASS** |
| **QA-03** | Concealed route access guard (logged out) | Browser + HTTP (`:3006`) | Visit `<CONCEALED_ADMIN_PATH>` and `<CONCEALED_ADMIN_PATH>/orders` logged out | Root shows lock UI + `noindex`; `/orders` redirects `307` to login root | `<CONCEALED_ADMIN_PATH>` `200` (`ATELIER COMMAND`, `noindex, nofollow, noarchive`); `/orders` `307 -> <CONCEALED_ADMIN_PATH>` | `proxy.ts`, `app/hw-internal-panel/layout.tsx` | Implemented | **PASS** |
| **QA-04** | Brute-force & failed login audit | HTTP + Browser (`:3006`) | Submit wrong passkey attempts 1–6 via synthetic IP; check `AuditLog` | `401` on bad attempts, `429` at 6th, `AuditLog` rows saved | Returned `401 x5, 429`; DB recorded `admin.login.failed` & `admin.login.locked` | `POST /api/admin/login` | Fixed rate-limit & audit | **PASS** |
| **QA-05** | Admin API authorization & CSRF | HTTP (`:3006`) | Test missing/evil Origin, unauth across 14 admin/write routes, forged HMAC, expired HMAC, customer session | `403` CSRF on bad origin; `401` across all 14 unauth, forged, expired, customer cookies | All `403` CSRF and 14/14 `401` verified cleanly | `proxy.ts`, `lib/adminApi.ts`, `/api/admin/*`, `/api/products*`, `/api/upload`, `/api/categories` | Enforced `adminGate()` | **PASS** |
| **QA-06** | Admin login, cookies & logout redirect | Browser + HTTP (`:3006`) | Log in with valid test passkey, inspect cookie flags, click `Sign out` from nested route, reopen `/orders` | `HttpOnly`, `SameSite=Strict`, `Path=/`, `no-store`; sign out redirects to lock root and denies `/orders` | Verified all cookie attributes; UI Sign out redirected to `<CONCEALED_ADMIN_PATH>` with `/api/admin/verify` `401`; host screenshot `final_step_81.png` | `AdminShell.tsx`, `/api/admin/login`, `/api/admin/logout` | Added `router.replace` on `AdminShell` sign out | **PASS** |
| **QA-07** | Admin nested tabs & readiness check | Browser (`:3006`) | Open `orders`, order detail (`HW001194`), `coupons`, `customers`, `returns`, `inbox`, `system`, `inventory` | All tabs render cleanly; `inventory` handles large catalog | Initial `/inventory` froze on 822 rows (`P2`); fixed with `40`-item `Load More` + search -> reloaded `1124` items in `2.6s` | `app/hw-internal-panel/*` | Fixed pagination (`inventory/page.tsx`) | **PASS** |
| **QA-08** | Product CRUD & `priceUsd` clear | HTTP (`:3006`) | Create product with `priceUsd: 45`; send `PUT` with `priceUsd: null`; inspect public `/api/products` | `priceUsd` clears to `null`; public list strips `stockCount` | `priceUsd` became `null`; public JSON omitted `stockCount` | `POST /api/products`, `PUT /api/products/[id]`, `GET /api/products` | Fixed `optNullableMoney` in `lib/productSchema.ts` | **PASS** |
| **QA-09** | Homepage, assets & legal/SEO | Browser (`:3006`) | Load `/`, check `/HeirloomVault.png`, footer/nav, `/contact`, `/corporate-gifting`, `/reservation`, `/login`, `390x844` mobile | Preloader completes, zero broken assets, zero console errors, no mobile overflow | `/` rendered cleanly, `/HeirloomVault.png` `200`, zero console errors, `385px` mobile width | `app/page.tsx`, `TiltedTilesReviews.tsx`, `Navbar.tsx`, `Footer.tsx`, forms | Fixed asset typo, mojibake, JSON-LD, region copy | **PASS** |
| **QA-10** | Catalogue & product details | Browser (`:3006`) | Load `/products`, test `Load More`, sort `Price: Low to High`, `WALLETS` filter, mobile `390x844`; open `/products/[slug]` | Smooth catalog interaction, detail gallery/sizes/stock render | Initial `/products` froze on 822 rows (`P2`); fixed with 48-item `Load More` -> `6.6s` load, 48->96 expansion, price sort, category filter, zero mobile overflow | `app/products/page.tsx`, `app/products/[slug]/page.tsx` | Fixed progressive pagination (`products/page.tsx`) | **PASS** |
| **QA-11** | Cart persistence & server quote | Browser + HTTP (`:3006`) | Add item on product page, adjust qty `1 -> 2` in `/cart`, reload page; test `/api/checkout/quote` with tampered price & `USD` on `.in` | Cart persists across reload; quote ignores client price/currency and applies `QA10LIVE` | `/cart` subtotal/shipping/total persisted across reload (`₹2,450`); `/api/checkout/quote` enforced `INR`, `480000` minor, `48000` discount | `/cart`, `POST /api/checkout/quote` | Coupon UI gated behind login by design | **PASS** |
| **QA-12** | Checkout tampering & validation | HTTP (`:3006`) | Submit unauth, qty `0`, bad pincode `00000`, expired coupon `QAEXPLIVE`, fake product ID, unverified-phone COD | Rejected cleanly (`401`/`400`/`403`) | All tampering attempts rejected cleanly | `POST /api/checkout` | None | **PASS** |
| **QA-13** | COD order, IDOR & stock restoration | HTTP (`:3006`) | Place verified-phone COD order (`5 -> 3` stock), test idempotent retry, test Customer B IDOR read/cancel, test invalid admin `mark-delivered`, cancel order (`3 -> 5`), retry cancel | Idempotent retry matches order; IDOR blocked; invalid transition rejected `409`; stock restored `3 -> 5`; duplicate cancel rejected | Exact observed results verified in DB + API | `/api/checkout`, `/api/account/orders/*`, `/api/admin/orders/*` | None | **PASS** |
| **QA-14** | Razorpay webhook, GST invoice & replay | HTTP (`:3006`) | Test invalid verify (`400`), invalid webhook HMAC, signed `payment.captured` (`PAID`), replay duplicate event, admin `manual-ship` -> GST invoice `INV/26-27/000229`, over-amount refund, invoice IDOR | Webhook marks `PAID` once; replay returns `duplicate: true`; `manual-ship` issues gap-free invoice; over-refund blocked; Customer B invoice `404` | All assertions passed (`INV/26-27/000229`) | `/api/payment/razorpay/verify`, `/api/webhook/razorpay`, `/api/admin/orders/[id]`, `/api/account/invoices/[id]` | None | **PASS** |
| **QA-15** | Stripe webhook & pincode/Shiprocket | HTTP (`:3006`) + direct sandbox check | Test invalid Stripe webhook sig (`400`); test `GET /api/pincode/110001` & `000000`; test `.env` Shiprocket auth & Razorpay orders auth | Invalid sig `400`; `110001` lookup `200`, `000000` `400`; Shiprocket & Razorpay `.env` read-only health | Razorpay test API returned `200`; Postal pincode returned `Central Delhi`; **Shiprocket `.env` auth returned HTTP `422`** (`BLK-04`) | `/api/webhook/stripe`, `/api/pincode/[pin]` | Flagged `BLK-04` (`.env` Shiprocket creds) | **PARTIAL** |
| **QA-16** | Forms anti-spam & cron auth | HTTP (`:3006`) | Test invalid `/api/contact` (`400`), honeypot (`200` fake accept), unauth/bad `/api/cron/maintenance` (`401`), valid `CRON_SECRET` (`200`) | Honeypot silent accept; cron runs FX update (`frankfurter.dev`), order reconciliation, cleanup | `GET /api/cron/maintenance` returned `200` with 6 FX rates updated; `vercel.json` Hobby schedule flagged (`BLK-06`) | `/api/contact`, `/api/cron/maintenance`, `vercel.json` | Flagged `BLK-06` (`vercel.json`) | **PASS** |
| **QA-17** | Live payment charges, live refunds, real AWB booking, real email/SMS | Production `.env` | Real external side effects prohibited without explicit approval | Marked `BLOCKED_PENDING_APPROVAL` | Not executed by safety rule | Live Razorpay, Stripe, Shiprocket, Resend, MSG91 | Awaiting owner env setup & approval | **BLOCKED_PENDING_APPROVAL** |

---

## 3. Host-Verified Browser Evidence Artifacts
Per browser verification rules, the host confirmed the following origin visits and end-of-run screenshots in `.system_generated` evidence:
- `visited_origins`: `http://127.0.0.1:3005`, `http://localhost:3006`
- `final_step_30.png`: `C:/Users/hp/.gemini/antigravity/brain/20412773-83d1-4ae8-8a46-bff42df2acbd/browser_evidence/6610a83e-a069-47de-9fec-04aac0b6cc73/final_step_30.png`
- `final_step_50.png`: `C:/Users/hp/.gemini/antigravity/brain/20412773-83d1-4ae8-8a46-bff42df2acbd/browser_evidence/6610a83e-a069-47de-9fec-04aac0b6cc73/final_step_50.png`
- `final_step_61.png`: `C:/Users/hp/.gemini/antigravity/brain/20412773-83d1-4ae8-8a46-bff42df2acbd/browser_evidence/e7741520-2366-420c-a1d7-bf2d1964ee23/final_step_61.png`
- `final_step_81.png`: `C:/Users/hp/.gemini/antigravity/brain/20412773-83d1-4ae8-8a46-bff42df2acbd/browser_evidence/e7741520-2366-420c-a1d7-bf2d1964ee23/final_step_81.png`
