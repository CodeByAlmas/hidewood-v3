# Hidewood v3 — Production Implementation Audit (Phase 1 Discovery)

**Audit Date:** 2026-12-05  
**Codebase:** `hidewood-v3` (Next.js 16.4.6, React 19.2.8, TypeScript 5, Prisma 5.22, PostgreSQL / Neon)  
**Scope:** Full repository audit across frontend routes, API routes, Prisma schema, auth/security, payment gateways, shipping, notifications, cron, and environment configuration.

---

## 1. Executive Summary

### What is Already Implemented
- **Dual-Store Architecture:** Single Next.js 16 App Router codebase serving India (`hidewood.in`, INR, Razorpay + COD, Shiprocket domestic) and Global (`hidewood.com`, USD + multi-currency FX via Frankfurter/DB cache, Stripe, manual international dispatch) determined strictly server-side from the `Host` header (`lib/region.ts`).
- **Server-Authoritative Pricing & Checkout:** `lib/pricing.ts` (`buildQuote`) and `lib/checkout.ts` (`placeOrder`) compute all prices, FX conversions, coupon discounts, shipping, COD fees, and totals in integer minor units inside serialised PostgreSQL transactions (`pg_advisory_xact_lock`, `SELECT ... FOR UPDATE`, atomic conditional stock updates).
- **Payments & Reconciliation:** Razorpay order creation, checkout signature verification, API payment fetch, and webhook handling (`payment.captured`, `order.paid`, `payment.failed`, `refund.*`); Stripe Checkout Session creation, webhook verification (`checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `refund.*`); automated duplicate/late-payment refunds, `PAYMENT_REVIEW` quarantine on mismatches, and `expireStaleOrders` reconciliation.
- **Customer Authentication & Privacy (DPDP-aligned):** Passwordless 6-digit email OTP (`lib/auth/otp.ts`, HMAC-hashed, max 5 attempts, 30s cooldown), SHA-256 hashed DB sessions (`lib/auth/session.ts`, HttpOnly/SameSite=Lax/`__Host-` in prod), saved address book, order history, cancellation, return requests, GST/Export invoice viewer, JSON data export (`/api/account/export`), and account erasure (`/api/account/delete`).
- **COD Safety & Verification:** India-only COD up to configurable limit (`COD_MAX_INR`), SMS OTP verification (`VerifiedPhone`), open-order & daily caps, automatic COD blocking after repeated RTO refusals.
- **Order Lifecycle, GST Invoices & Returns:** Shiprocket booking with distributed lock (`LOCK:<ts>`), AWB assignment, pickup/label generation, tracking webhook (`/api/webhook/courier`) + cron polling fallback (`syncTracking`), gap-free FY GST Tax Invoice / Export Invoice / Credit Note numbering (`InvoiceCounter`, `lib/gst.ts`, `lib/invoice.ts`), full/partial refunds, and multi-step return workflow (`REQUESTED -> APPROVED/REJECTED -> RECEIVED -> REFUNDED`).
- **Notification Outbox & Cron:** DB-backed email outbox (`Notification`, `lib/notify/outbox.ts`) with exponential backoff retries (up to 8 attempts), dedupe keys, Resend email provider, MSG91/Twilio SMS OTP providers, and `/api/cron/maintenance` protected by `CRON_SECRET`.
- **Security Headers & CSRF:** `proxy.ts` enforces CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, `Cache-Control: no-store` on sensitive paths, and `Origin`/`Sec-Fetch-Site` checks on mutations outside `/api/webhook/*`.

### What is Incomplete
1. **Main Database Catalogue is Empty:** Verified via read-only Prisma query against `.env` (`DATABASE_URL`): `products: 0`, `orders: 0`, `users: 0`, `coupons: 0`, `inquiries: 0`, `reservations: 0`. The storefront has no live products until populated.
2. **External Service Keys Missing / Failing in `.env`:**
   - `STRIPE_SECRET_KEY` is empty (international `.com` checkout and Stripe webhook will fail with 500/502).
   - `MSG91_AUTH_KEY` is empty (production COD SMS OTP cannot be sent).
   - `SUPPORT_PHONE`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`, and `GRIEVANCE_OFFICER_NAME` are empty.
   - `SHIPROCKET_EMAIL`/`SHIPROCKET_PASSWORD` in `.env` returned HTTP `422` on read-only login check against `apiv2.shiprocket.in`.
   - `ADMIN_ROUTE_PATH` and optional `TURNSTILE_*` keys are not set in `.env`.
3. **Admin Route Concealment (FIXED in Phase 3):** Old `/admin` directory deleted; replaced with server-configured `<ADMIN_ROUTE_PATH>` rewriting to internal `/hw-internal-panel` in `proxy.ts`, protected by SSR layout checks and `adminGate()`.
4. **Vercel Hobby Cron Incompatibility:** `vercel.json` specifies `"*/10 * * * *"`, which fails deployment on Vercel Hobby (Hobby restricts crons to once per day) as documented in `HIDEWOOD_SETUP.md`.
5. **Combos Admin Tab Disconnect:** `app/hw-internal-panel/page.tsx` reads/writes `combos` to `localStorage` (`hidewood_combos`) only, whereas `components/ComboSection.tsx` renders hardcoded `UPCOMING_COMBOS` linking to `/reservation`.
6. **Static Review Tiles:** `components/TiltedTilesReviews.tsx` contains 9 static review tiles and `"1,420+ ORDERS DELIVERED"` despite `HIDEWOOD_SETUP.md` stating fabricated reviews were removed. `data/products.ts` still holds legacy seed data (`HeirloomVault.png` typo fixed).

### Defects Discovered & Resolution Status
| Severity | Issue | Location | Resolution |
|---|---|---|---|
| **P1 (Security)** | Public `/admin` route discoverable; failed admin logins missing `AuditLog`. | `app/admin/*` -> `app/hw-internal-panel/*`, `app/api/admin/login/route.ts` | **FIXED** (`proxy.ts` + `lib/adminRoute.ts` + `AuditLog`) |
| **P2 (Security)** | `/api/products*`, `/api/categories` POST, and `/api/upload` lacked `adminGate()` rate limiting & `no-store`. | `app/api/products*`, `app/api/categories/route.ts`, `app/api/upload/route.ts` | **FIXED** (`adminGate` + Zod enforced) |
| **P2 (Correctness)** | `GET /api/categories` wrote to DB on reads; clearing `priceUsd` to `""` on product edit failed to unset `null`. | `app/api/categories/route.ts`, `lib/productSchema.ts`, `app/hw-internal-panel/page.tsx` | **FIXED** |
| **P2 (Performance)** | Unpaginated rendering on `/products` and `/inventory` timed out renderer on 822 test-DB items. | `app/products/page.tsx`, `app/hw-internal-panel/inventory/page.tsx` | **FIXED** (progressive `Load More` + capped JSON-LD) |
| **P2 (Broken Asset)** | `/HeirloomValut.png` (404) referenced instead of `/HeirloomVault.png`. | `components/TiltedTilesReviews.tsx:80`, `data/products.ts:81` | **FIXED** |
| **P2 (SEO/Metadata)** | Placeholder `hidewood.example.com`, `+91-9999999999`, and non-region-aware JSON-LD. | `app/provenance/page.tsx`, `app/corporate-gifting/page.tsx`, `app/page.tsx`, `components/LifestyleBanners.tsx` | **FIXED** |
| **P2 (UI/Copy)** | Hardcoded support email mismatch, hardcoded `34"` quick-add/cart quotes, and INR shipping text on `.com`. | `components/Footer.tsx`, `Navbar.tsx`, `ProductGrid.tsx`, `CartDrawer.tsx`, `PopularCollections.tsx`, `LifestyleBanners.tsx` | **FIXED** |
| **P3 (Encoding)** | UTF-8 mojibake in reservation, contact, and product detail copy. | `app/reservation/page.tsx`, `app/contact/page.tsx`, `app/products/[slug]/page.tsx` | **FIXED** |

---

## 2. Feature Inventory

### 2.1 Frontend Routes (`app/`)

| Route | Auth Required | APIs / DB Models Used | Status | Existing Test Coverage | Risks / Notes |
|---|---|---|---|---|---|
| `/` (`app/page.tsx`) | Public | `GET /api/products`, `POST /api/reservation` (`Product`, `Reservation`) | Implemented | None (UI) | Hardcoded `hidewood.in` JSON-LD; static `ComboSection` & `TiltedTilesReviews`. |
| `/products` (`app/products/page.tsx`) | Public | `GET /api/products`, `GET /api/categories` (`Product`, `CategoryTaxonomy`) | Implemented | API covered in `extras.test.ts` | Client-side filtering/sorting; relies on `/api/products` returning full list. |
| `/products/[slug]` (`app/products/[slug]/page.tsx`) | Public | `GET /api/products` | Implemented | Availability cap tested | Fetches full product list rather than single-product endpoint; watch bundle/payload size as catalogue grows. |
| `/cart` (`app/cart/page.tsx`) | Public to view; Login required to checkout | `POST /api/checkout/quote`, `POST /api/checkout`, `POST /api/payment/razorpay/verify`, `GET /api/pincode/[pin]`, `GET /api/account/addresses`, `POST /api/cod/otp/*` | Implemented | Checkout/quote covered in `core.test.ts` | Supports Razorpay popup, Stripe redirect, and COD SMS OTP. |
| `/favorites` (`app/favorites/page.tsx`) | Public | LocalStorage (`useFavoriteStore`) | Implemented | None | Displays INR price fallback on `.com` (`View price` text). |
| `/login` (`app/login/page.tsx`) | Public | `POST /api/auth/otp/request`, `POST /api/auth/otp/verify`, `GET /api/auth/me` | Implemented | Auth APIs covered in `auth.test.ts` | Safe `next` redirect check via `safeNextPath`. |
| `/account` (`app/account/page.tsx`, `layout.tsx`) | Customer Session | `GET /api/account/orders` | Implemented | APIs in `auth.test.ts` | Client guard redirects to `/login?next=...`. |
| `/account/orders` & `/account/orders/[id]` | Customer Session | `GET /api/account/orders`, `GET /api/account/orders/[id]`, `POST .../cancel`, `POST .../return` | Implemented | Lifecycle & IDOR in `lifecycle.test.ts` | Polls `PENDING` / `PAYMENT_REVIEW` orders automatically. |
| `/account/addresses` | Customer Session | `GET/POST /api/account/addresses`, `PATCH/DELETE /api/account/addresses/[id]`, `GET /api/pincode/[pin]` | Implemented | Covered in `auth.test.ts` | Region-separated (`IN` vs non-`IN`). |
| `/account/profile` | Customer Session | `GET/PATCH /api/account/profile`, `GET /api/account/export`, `POST /api/account/delete` | Implemented | Covered in `auth.test.ts` | DPDP export & erasure blocked while open orders exist. |
| `/account/invoices/[id]` | Customer Session | `GET /api/account/invoices/[id]` (`Invoice`) | Implemented | Ownership tested in `admin.test.ts` | Printable GST Tax / Export / Credit Note view. |
| `/order/success` (`app/order/success/page.tsx`) | Public (unguessable cuid) | `GET /api/orders/verify`, `GET /api/account/orders/[id]` | Implemented | `orders/verify` in `payments.test.ts` | Polls until webhook confirms; clears cart only on confirmed/`PAYMENT_REVIEW`. |
| `/order/failed` (`app/order/failed/page.tsx`) | Public | `GET /api/orders/verify` | Implemented | None (UI) | Checks server first in case payment actually succeeded before redirect. |
| `/orders` (`app/orders/page.tsx`) | Redirect | Redirects to `/account/orders` | Implemented | N/A | Clean redirect. |
| `/contact` (`app/contact/page.tsx`) | Public | `POST /api/contact` (`CustomInquiry`, `Notification`) | Implemented | API in `extras.test.ts` | Honeypot + server rate limit. |
| `/corporate-gifting` (`app/corporate-gifting/page.tsx`) | Public | `POST /api/corporate-inquiry` (`CustomInquiry`, `User`, `Notification`) | Implemented | API in `extras.test.ts` | Placeholder `+91-9999999999` in JSON-LD schema. |
| `/reservation` (`app/reservation/page.tsx`) | Public | `POST /api/reservation` (`Reservation`, `Notification`) | Implemented | API in `extras.test.ts` | Contains `â€¢` mojibake in spec strings. |
| `/provenance` (`app/provenance/page.tsx`) | Public | None | Implemented | None | JSON-LD `url` uses `https://hidewood.example.com/provenance`. |
| `/privacy`, `/terms`, `/returns`, `/shipping-policy`, `/grievance` | Public | Server-rendered using `lib/config.ts` | Implemented | None | Grievance Officer name & phone are currently blank in `.env`. |
| `/admin` (`app/admin/page.tsx`) | Admin Cookie | `/api/admin/verify`, `/api/admin/login`, `/api/admin/logout`, `/api/products`, `/api/categories`, `/api/upload`, `/api/admin/orders` | Implemented | APIs in `admin.test.ts` | **P1:** Publicly discoverable `/admin` route; combos tab uses `localStorage` only. |
| `/admin/orders`, `/admin/orders/[id]` | Admin Cookie | `/api/admin/orders`, `/api/admin/orders/[id]` | Implemented | Covered in `admin.test.ts` | Full order ops, Shiprocket booking, manual ship, cancel, refund, notes. |
| `/admin/returns` | Admin Cookie | `/api/admin/returns`, `/api/admin/returns/[id]` | Implemented | Covered in `lifecycle.test.ts` & `admin.test.ts` | Approve, reject, receive (restock option), refund. |
| `/admin/coupons` | Admin Cookie | `/api/admin/coupons`, `/api/admin/coupons/[id]` | Implemented | Covered in `admin.test.ts` | Prevents renaming/deleting redeemed coupons. |
| `/admin/inventory` | Admin Cookie | `/api/admin/stock`, `/api/admin/stock/[productId]` | Implemented | Concurrency tested in `admin.test.ts` | Atomic per-size, pool, or untracked modes. |
| `/admin/customers` | Admin Cookie | `/api/admin/customers`, `/api/admin/customers/[id]` | Implemented | Covered in `admin.test.ts` | View orders, toggle `codBlocked` and `isBlocked` (destroys sessions). |
| `/admin/inbox` | Admin Cookie | `/api/admin/inbox` | Implemented | Covered in `extras.test.ts` | Displays `CustomInquiry` and `Reservation` waitlist. |
| `/admin/system` | Admin Cookie | `/api/admin/system` | Implemented | Covered in `admin.test.ts` | Readiness checks, queues, cron heartbeat, FX status, audit log. |
| `/admin/invoice/[id]` | Admin Cookie | `/api/admin/invoices/[id]` | Implemented | Covered in `admin.test.ts` | Printable GST invoice/credit note. |
| `/robots.txt`, `/sitemap.xml`, `not-found.tsx`, `error.tsx`, `global-error.tsx` | Public | `Product` (`sitemap.ts`) | Implemented | None | `robots.ts` currently disallows `/admin` explicitly. |

### 2.2 API Routes (`app/api/`)

| API Route | Methods | Auth | DB Models | Integrations | Status & Risk Notes |
|---|---|---|---|---|---|
| `/api/health` | GET | Public | `SELECT 1` | Neon | Implemented; safe non-sensitive output. |
| `/api/region` | GET | Public | `FxRate` | Frankfurter FX | Implemented; `RegionInfo` source of truth for frontend. |
| `/api/products` | GET, POST | GET: Public (admin gets `stockCount`); POST: Admin | `Product`, `ProductStock`, `AuditLog` | None | Implemented; **Risk:** POST lacks `adminGate` rate limit & `no-store`. |
| `/api/products/[id]` | PUT, DELETE | Admin | `Product`, `AuditLog` | None | Implemented; **Risk:** lacks `adminGate` rate limit & `no-store`. |
| `/api/categories` | GET, POST | GET: Public; POST: Admin | `CategoryTaxonomy`, `Product` | None | **Risk:** GET mutates DB; POST lacks Zod & `adminGate`. |
| `/api/upload` | POST | Admin | None | Cloudinary | Implemented; 8MB base64 limit; lacks `adminGate` rate limit. |
| `/api/pincode/[pin]` | GET | Public (IN only) | `RateLimit` | PostalPincode, Shiprocket | Implemented; fail-open on courier outage. |
| `/api/auth/otp/request` | POST | Public (Turnstile + RateLimit) | `User`, `OtpChallenge`, `RateLimit` | Resend, Turnstile | Implemented; anti-enumeration safe. |
| `/api/auth/otp/verify` | POST | Public | `User`, `OtpChallenge`, `Order`, `Session`, `RateLimit` | None | Implemented; attaches guest orders, sets HttpOnly session cookie. |
| `/api/auth/me` | GET | Optional Session | `Session`, `User`, `VerifiedPhone` | None | Implemented. |
| `/api/auth/logout` | POST | Session Cookie | `Session` | None | Implemented; single or all-device logout. |
| `/api/cod/otp/request` | POST | Customer Session (IN only) | `VerifiedPhone`, `OtpChallenge`, `RateLimit` | MSG91 / Twilio, Turnstile | Implemented; **Config Gap:** MSG91 keys missing in `.env`. |
| `/api/cod/otp/verify` | POST | Customer Session | `OtpChallenge`, `VerifiedPhone`, `User`, `RateLimit` | None | Implemented; binds challenge to requesting `userId`. |
| `/api/checkout/quote` | POST | Public (Optional Session) | `Product`, `ProductStock`, `Coupon`, `CouponRedemption`, `FxRate`, `RateLimit` | Frankfurter FX | Implemented; server-authoritative pricing preview. |
| `/api/checkout` | POST | Customer Session | `Order`, `OrderItem`, `OrderEvent`, `Product`, `ProductStock`, `Coupon`, `CouponRedemption`, `Address`, `VerifiedPhone`, `RateLimit` | Razorpay, Stripe, Shiprocket | Implemented; idempotent + transactional stock/coupon holds. |
| `/api/orders/verify` | GET | Public (unguessable ID) | `Order`, `RateLimit` | None | Implemented; returns status/amount/currency/date only. |
| `/api/payment/razorpay/verify` | POST | Public (HMAC + Gateway Check) | `Order`, `OrderItem`, `OrderEvent`, `Refund`, `Notification`, `RateLimit` | Razorpay | Implemented; verifies HMAC + fetches payment from Razorpay API. |
| `/api/webhook/razorpay` | POST | Razorpay HMAC Signature | `WebhookEvent`, `Order`, `Refund`, `Invoice`, `Notification` | Razorpay | Implemented; replay-safe, returns 500 on transient DB error. |
| `/api/webhook/stripe` | POST | Stripe Webhook Signature | `WebhookEvent`, `Order`, `Refund`, `Invoice`, `Notification` | Stripe | Implemented; **Config Gap:** `STRIPE_SECRET_KEY` empty in `.env`. |
| `/api/webhook/courier` | POST | `x-api-key` Header (`SHIPROCKET_WEBHOOK_TOKEN`) | `WebhookEvent`, `Order`, `OrderEvent`, `User`, `Notification` | Shiprocket | Implemented; handles single or array payloads, updates COD strikes/restocks RTO. |
| `/api/cron/maintenance` | GET | `Authorization: Bearer CRON_SECRET` | `Order`, `Notification`, `FxRate`, `OtpChallenge`, `Session`, `RateLimit`, `WebhookEvent`, `AuditLog` | Razorpay, Stripe, Shiprocket, Resend, Frankfurter | Implemented; schedule in `vercel.json` (`*/10`) incompatible with Vercel Hobby. |
| `/api/account/orders` & `[id]` | GET | Customer Session | `Order`, `OrderItem`, `OrderEvent`, `Invoice`, `ReturnRequest`, `Refund` | None | Implemented; strict `userId` ownership scoping. |
| `/api/account/orders/[id]/cancel` | POST | Customer Session | `Order`, `ProductStock`, `Coupon`, `Refund`, `Notification`, `RateLimit` | Razorpay / Stripe (if paid) | Implemented; blocked once `CRAFTING` or beyond. |
| `/api/account/orders/[id]/return` | POST | Customer Session | `Order`, `OrderItem`, `Product`, `ReturnRequest`, `Notification`, `RateLimit` | None | Implemented; atomic `returnedQty` check. |
| `/api/account/invoices/[id]` | GET | Customer Session | `Invoice`, `Order` | None | Implemented; strict owner check. |
| `/api/account/addresses` & `[id]` | GET, POST, PATCH, DELETE | Customer Session | `Address` | None | Implemented; max 10 addresses, region-isolated. |
| `/api/account/profile` | GET, PATCH | Customer Session | `User` | None | Implemented. |
| `/api/account/export` | GET | Customer Session | `User`, `Address`, `Order` | None | Implemented; JSON attachment download. |
| `/api/account/delete` | POST | Customer Session | `User`, `Session`, `Address`, `VerifiedPhone`, `Account`, `Order` | None | Implemented; blocks if open orders exist, anonymizes profile. |
| `/api/contact` | POST | Public + Honeypot + RateLimit | `CustomInquiry`, `Notification`, `RateLimit` | Resend | Implemented; alerts admin + acks customer. |
| `/api/corporate-inquiry` | POST | Public + RateLimit | `CustomInquiry`, `User`, `Notification`, `RateLimit` | Resend | Implemented; alerts admin. |
| `/api/reservation` | POST | Public + RateLimit | `Reservation`, `Notification`, `RateLimit` | Resend | Implemented; server-generated passkey. |
| `/api/admin/login` | POST | Public (Passkey + RateLimit) | `RateLimit` | None | Implemented; `503` if unconfigured, 5/15m IP rate limit, HttpOnly/SameSite=Strict cookie; **Gap:** no AuditLog on failed/locked attempts. |
| `/api/admin/logout` | POST | Public | None | None | Implemented; clears cookie. |
| `/api/admin/verify` | GET | Admin Cookie | None | None | Implemented; 401 if invalid/expired. |
| `/api/admin/orders` & `[id]` | GET, POST | `adminGate` | `Order`, `OrderItem`, `OrderEvent`, `Refund`, `Invoice`, `AuditLog` | Shiprocket, Razorpay, Stripe, Resend | Implemented; full order lifecycle actions. |
| `/api/admin/returns` & `[id]` | GET, POST | `adminGate` | `ReturnRequest`, `Order`, `ProductStock`, `Refund`, `Invoice`, `AuditLog` | Razorpay, Stripe, Resend | Implemented. |
| `/api/admin/coupons` & `[id]` | GET, POST, PUT, DELETE | `adminGate` | `Coupon`, `CouponRedemption`, `AuditLog` | None | Implemented. |
| `/api/admin/stock` & `[productId]` | GET, PUT | `adminGate` | `Product`, `ProductStock`, `AuditLog` | None | Implemented; `SELECT ... FOR UPDATE` + atomic increment. |
| `/api/admin/customers` & `[id]` | GET, PATCH | `adminGate` | `User`, `Session`, `Order`, `AuditLog` | None | Implemented; `PATRON` only, kills sessions on block. |
| `/api/admin/inbox` | GET | `adminGate` | `CustomInquiry`, `Reservation` | None | Implemented. |
| `/api/admin/invoices/[id]` | GET | `adminGate` | `Invoice` | None | Implemented. |
| `/api/admin/system` | GET, POST | `adminGate` | `Order`, `Refund`, `ReturnRequest`, `Notification`, `FxRate`, `AuditLog` | Resend, Frankfurter | Implemented. |

---

## 3. Environment & Integration Readiness (Main `.env` vs `.env.test`)

*Values omitted per security policy.*

- **Database:** `.env` points to a remote Neon PostgreSQL database (`MAIN DB`: 0 products, 0 orders, 0 users). `.env.test` points to an isolated Neon test database (`TEST_DATABASE_CONFIRM=hidewood-test`, populated with test fixtures).
- **Configured in `.env`:** `DATABASE_URL`, `DIRECT_URL`, `APP_SECRET`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `CRON_SECRET`, `INDIA_HOSTS`, `SITE_URL_IN`, `SITE_URL_GLOBAL`, `RAZORPAY_KEY_ID` (`rzp_test_*`), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_SECRET`, `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD`, `SHIPROCKET_PICKUP_LOCATION`, `SHIPROCKET_PICKUP_PINCODE`, `SHIPROCKET_WEBHOOK_TOKEN`, `RESEND_API_KEY`, `EMAIL_FROM`, `CLOUDINARY_*`, `SELLER_LEGAL_NAME`, `SELLER_GSTIN`, `SELLER_STATE`, `SELLER_ADDRESS`, `SELLER_PAN`, `SELLER_IEC`, `SUPPORT_EMAIL`.
- **Missing / Empty in `.env`:**
  - `STRIPE_SECRET_KEY` (required for `.com` card checkout & Stripe webhooks)
  - `MSG91_AUTH_KEY`, `MSG91_OTP_TEMPLATE_ID` (required for India COD SMS OTP in production)
  - `SELLER_LUT_ARN` (recommended for zero-rated export invoices)
  - `SUPPORT_PHONE`, `SUPPORT_WHATSAPP`, `NEXT_PUBLIC_SUPPORT_WHATSAPP`
  - `GRIEVANCE_OFFICER_NAME` (legally required under Indian Consumer Protection E-Commerce Rules 2020)
  - `ADMIN_ALERT_EMAIL` (needed to receive operational alerts)
  - `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (optional CAPTCHA)

---

## 4. Safe Testing vs. Approval-Gated Actions

- **Safe to Test Locally / Against `.env.test`:**
  - TypeScript, ESLint, Next.js production build.
  - All 172 automated integration tests in `tests-run/` against `.env.test` (`TEST_DATABASE_CONFIRM=hidewood-test`).
  - Local dev/prod server connected to `.env.test` (or isolated test DB) for browser QA, admin route concealment, checkout pricing/tampering, COD OTP (console provider in dev/test), Razorpay/Stripe webhook signature & replay tests, refunds via mocks, Shiprocket read-only/mocked tests, DB integrity, security headers, and performance audits.
- **Requires Explicit Owner Approval (`BLOCKED_PENDING_APPROVAL`):**
  - Any live production payment charge or real refund on Razorpay/Stripe live keys.
  - Creating real Shiprocket shipments, AWBs, or pickup schedules on the live Shiprocket account.
  - Sending real customer emails via Resend or real SMS via MSG91/Twilio to real users.
  - Modifying production `.env`, seeding or mutating the production Neon database, upgrading Vercel plans, or deploying to production / connecting domains.
