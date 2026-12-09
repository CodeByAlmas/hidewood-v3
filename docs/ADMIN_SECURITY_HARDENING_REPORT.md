# Hidewood v3 — Admin Security Hardening Report (Phase 3)

**Audit & Hardening Date:** 2026-12-05  
**Target Environment:** Next.js 16.4.6 (`proxy.ts` + App Router), Node.js Runtime, PostgreSQL / Neon  
**Notice:** Per production security requirements, the actual configured private admin path value is redacted from this report and referred to symbolically as `<CONCEALED_ADMIN_PATH>`.

---

## 1. Objectives & Threat Model
Previously, the administrative console was publicly discoverable at `/admin`, referenced explicitly in `app/robots.ts`, `app/layout.tsx`, and outgoing admin notification emails (`lib/notify/events.ts`, `app/api/contact/route.ts`, `app/api/corporate-inquiry/route.ts`). Several catalog/upload routes also verified `verifyAdminToken` directly without `adminGate()` rate limiting or `Cache-Control: no-store`.

The hardening objective enforces defense-in-depth:
1. Eliminate the public `/admin` route completely (`HTTP 404`).
2. Route administrative console traffic through a server-only configurable single-segment path (`ADMIN_ROUTE_PATH`).
3. Ensure the concealed path is **never** exposed in client bundles (`NEXT_PUBLIC_*`), navigation, footers, `sitemap.xml`, `robots.txt`, or public HTML.
4. Treat route concealment strictly as obscurity; enforce independent server-side cryptographic authentication, CSRF protection, rate limiting, and audit logging on every admin UI route and API endpoint.

---

## 2. Architecture Implemented

### 2.1 Server-Side Concealed Routing (`lib/adminRoute.ts` + `proxy.ts`)
- **`lib/adminRoute.ts`**:
  - Defines `INTERNAL_ADMIN_PREFIX = '/hw-internal-panel'` (the internal Next.js App Router directory replacing `app/admin`).
  - `getAdminBasePath()` reads strictly from server-side `process.env.ADMIN_ROUTE_PATH` (normalizes leading slash, trims trailing slashes).
  - Enforces strict validation: must match `/^[a-z0-9][a-z0-9_-]{7,63}$/` (minimum 8 chars), must NOT start with `admin`, and must NOT collide with any reserved public storefront segment (`api`, `products`, `cart`, `login`, `account`, `orders`, `order`, `favorites`, `contact`, `corporate-gifting`, `reservation`, `provenance`, `privacy`, `terms`, `returns`, `shipping-policy`, `grievance`, `_next`, `hw-internal-panel`).
  - If `ADMIN_ROUTE_PATH` is missing or invalid, `getAdminBasePath()` returns `null` (fail-closed).
- **`proxy.ts` (Next.js 16 Node Runtime Proxy)**:
  - Unconditionally blocks direct access to `/admin`, `/admin/*`, `/hw-internal-panel`, and `/hw-internal-panel/*` by rewriting to `/__hw_not_found__` with `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow, noarchive` (**HTTP 404**).
  - When `pathname` matches `<CONCEALED_ADMIN_PATH>` or `<CONCEALED_ADMIN_PATH>/*`:
    - Nested subpaths (`subpath !== ''`) require a valid signed `hw_admin` cookie right at the proxy boundary; logged-out requests receive a clean `307` redirect to `<CONCEALED_ADMIN_PATH>` (zero redirect loop).
    - Valid requests rewrite internally to `/hw-internal-panel<subpath>` with forwarded request header `x-hw-admin-subpath` and strict security headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Strict-Transport-Security`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow, noarchive`).
- **SSR Layout Defense (`app/hw-internal-panel/layout.tsx`)**:
  - `export const dynamic = 'force-dynamic'` with `robots: { index: false, follow: false, nocache: true }`.
  - Server component independently re-validates `getAdminBasePath()` (`notFound()` if unconfigured) and `verifyAdminCookieValue()` for nested subpaths (`redirect(adminBase)` if unauthenticated).
  - Wraps admin subtree in `<AdminBaseProvider basePath={adminBase}>` so client components only receive the base path *after* server validation on the concealed route itself (never in `GET /` public HTML).

### 2.2 Public Surface Scrubbing
- Deleted `app/admin/` completely from the route tree (`npm run build` route manifest confirms zero `/admin` routes).
- Removed `/admin` from `app/robots.ts` `disallow` rules so crawlers are never tipped off to admin routing.
- Verified `app/sitemap.ts` outputs only public catalogue/content URLs.
- Replaced `/admin` pathname check in `app/layout.tsx` (`GlobalLinkInterceptor`) with `.hw-admin-root` DOM selector check.
- Updated `lib/notify/events.ts`, `app/api/contact/route.ts`, and `app/api/corporate-inquiry/route.ts` so owner alert emails build links dynamically via `getAdminBasePath()` (`null` omits the link if unconfigured).

### 2.3 Authentication, Session Security, Rate Limiting & Audit Logging
- **Credential & Secret Validation (`lib/adminAuth.ts`)**:
  - Requires `ADMIN_PASSWORD` (>= 12 chars) and `ADMIN_SESSION_SECRET` (>= 32 chars); fails closed (`503`) if misconfigured.
  - Constant-time hash comparison (`safeEqual` using SHA-256 + `crypto.timingSafeEqual`).
  - Session tokens signed with HMAC-SHA256 (`<expMs>.<nonce>.<base64urlSig>`), 8-hour expiry (`SESSION_HOURS = 8`).
- **Cookie Security (`app/api/admin/login/route.ts`, `logout/route.ts`)**:
  - Cookie `hw_admin`: `HttpOnly: true`, `Secure: NODE_ENV === 'production'`, `SameSite: 'strict'`, `Path: '/'`, `Max-Age: 28800`.
  - Responses include `Cache-Control: no-store`.
- **Brute-Force Protection (`app/api/admin/login/route.ts`)**:
  - Global rate limit (`admin-login:global`, 100 attempts / 15 min) + per-IP rate limit (`admin-login:ip:<ip>`, 5 attempts / 15 min) backed by PostgreSQL (`RateLimit`). Returns HTTP `429` when exceeded.
  - Generic error messages (`Invalid passkey.`) preventing secret/oracle leaks.
- **Audit Trail (`AuditLog` table)**:
  - Logs `admin.login.failed`, `admin.login.locked`, `admin.login.success`, `admin.logout`, product/coupon/stock/order/customer/return mutations with actor & client IP.
- **Admin API Enforcement (`lib/adminApi.ts`, `/api/products*`, `/api/categories`, `/api/upload`, `/api/admin/*`)**:
  - Standardized `adminGate(req)` on all `/api/admin/*` routes, plus `POST /api/products`, `PUT/DELETE /api/products/[id]`, `POST /api/categories`, and `POST /api/upload`: verifies cookie signature & expiry, enforces `600 req/min` per IP (`429`), and appends `Cache-Control: no-store`.
  - Added `/api/admin/system` required readiness check (`id: 'admin-route'`).
- **Logout Hygiene (`components/admin/AdminShell.tsx`)**:
  - Signing out clears cookie via `POST /api/admin/logout` and navigates back to `<CONCEALED_ADMIN_PATH>`.

---

## 3. Verification Evidence (Live Server & Automated Suite)

| Verification Case | Expected | Observed Result | Status |
|---|---|---|---|
| `GET /admin` & `/admin/orders` | HTTP 404, no admin UI | HTTP 404 (`PIECE VOID.`), `Cache-Control: no-store` | **PASS** |
| `GET /hw-internal-panel` & `/orders` | HTTP 404, never directly reachable | HTTP 404 (`PIECE VOID.`) | **PASS** |
| `GET /robots.txt`, `GET /sitemap.xml`, `GET /` HTML | No `/admin`, internal prefix, or concealed path leaked | Zero leaks verified | **PASS** |
| `GET <CONCEALED_ADMIN_PATH>` (logged out) | Lock screen only, `noindex`, `no-store` | HTTP 200 (`ATELIER COMMAND`), `X-Robots-Tag: noindex, nofollow, noarchive` | **PASS** |
| `GET <CONCEALED_ADMIN_PATH>/orders` (logged out) | 307 redirect to concealed root (no loop) | `307` -> `<CONCEALED_ADMIN_PATH>` | **PASS** |
| Missing/cross-origin `POST /api/products` | CSRF `403 Untrusted origin` | HTTP `403` | **PASS** |
| Unauthenticated same-origin admin APIs (14 endpoints) | HTTP `401` | 14/14 returned HTTP `401` | **PASS** |
| Forged signature, expired HMAC token, customer `hw_sess` cookie on admin APIs | HTTP `401` | All returned HTTP `401` | **PASS** |
| Wrong passkey attempts 1–5 & 6th attempt | `401` then `429` + `AuditLog` entries | `401, 401, 401, 401, 401, 429`; `admin.login.failed` & `admin.login.locked` recorded | **PASS** |
| Valid passkey login (`POST /api/admin/login`) | HTTP `200`, `HttpOnly`, `SameSite=Strict`, `Path=/`, `no-store` | Verified all cookie attributes and `admin.login.success` in `AuditLog` | **PASS** |
| Authenticated nested SSR (`<CONCEALED_ADMIN_PATH>/orders`, `coupons`, `customers`, `returns`, `inbox`, `system`) | HTTP `200`, full operational render | Verified in HTTP + headless browser on production build | **PASS** |
| Logout (`POST /api/admin/logout` & UI Sign out) + reopen `/orders` | Cookie cleared (`Max-Age=0`), reopen denied | Redirected back to lock screen; `/api/admin/verify` returns `401` | **PASS** |
| `tests-run/admin.test.ts` + full 172-test suite | Pass after final admin changes | 172/172 automated tests passed (`admin.test.ts` 35/35) | **PASS** |

---

## 4. Residual Risks & Operational Recommendations
1. **Owner Env Hygiene:** Never prefix the admin path variable with `NEXT_PUBLIC_`, never share `<CONCEALED_ADMIN_PATH>` in client bug trackers or git commits, and rotate both `ADMIN_ROUTE_PATH` and `ADMIN_PASSWORD` on employee offboarding or suspected exposure.
2. **Optional Additional Layer:** If static office IPs or Cloudflare Access / Vercel Firewall are used later, an IP/Zero-Trust rule can be added at the CDN edge on `<CONCEALED_ADMIN_PATH>` without modifying application code.
