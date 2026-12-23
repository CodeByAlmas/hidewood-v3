import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifyAdminToken } from '@/lib/adminAuth';
import { getAdminBasePath, INTERNAL_ADMIN_PREFIX } from '@/lib/adminRoute';

const isDev = process.env.NODE_ENV !== 'production';

// Razorpay Checkout needs its script + iframe; Cloudflare Turnstile (bot check on login) needs its script + iframe.
// Stripe is a full-page redirect so it needs nothing here.
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://checkout.razorpay.com https://challenges.cloudflare.com`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com" +
    (isDev ? ' ws:' : ''),
  'frame-src https://api.razorpay.com https://checkout.razorpay.com https://challenges.cloudflare.com',
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function applySecurityHeaders(response: NextResponse, noStore: boolean, noIndex = false) {
  response.headers.set('Content-Security-Policy', CSP);
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self)');
  response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  if (noStore) response.headers.set('Cache-Control', 'no-store');
  if (noIndex) response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return response;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method;

  // Anti-CSRF on browser mutations. Payment providers call /api/webhook/* server-to-server (no Origin) and are
  // authenticated by their signature instead.
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method) && !pathname.startsWith('/api/webhook/')) {
    const origin = request.headers.get('origin');
    const host = request.headers.get('host');
    let allowed = false;
    if (origin) {
      try {
        allowed = new URL(origin).host === host; // exact match, not "includes"
      } catch {
        allowed = false;
      }
    } else {
      const site = request.headers.get('sec-fetch-site');
      allowed = site === 'same-origin' || site === 'none';
    }
    if (!allowed) {
      return applySecurityHeaders(
        new NextResponse(JSON.stringify({ error: 'Untrusted origin' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
        true
      );
    }
  }

  // Always block old /admin and direct hits to the internal console folder with 404.
  if (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === INTERNAL_ADMIN_PREFIX ||
    pathname.startsWith(`${INTERNAL_ADMIN_PREFIX}/`)
  ) {
    const url = request.nextUrl.clone();
    url.pathname = '/__hw_not_found__';
    return applySecurityHeaders(NextResponse.rewrite(url), true, true);
  }

  // Concealed admin path routing (server-only ADMIN_ROUTE_PATH).
  const adminBase = getAdminBasePath();
  if (adminBase && (pathname === adminBase || pathname.startsWith(`${adminBase}/`))) {
    const subpath = pathname.slice(adminBase.length);

    // Protect nested admin routes directly at the proxy boundary: logged-out visitors bounce to the concealed login root.
    if (subpath !== '' && !verifyAdminToken(request)) {
      return applySecurityHeaders(NextResponse.redirect(new URL(adminBase, request.url)), true, true);
    }

    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-hw-admin-subpath', subpath);

    const url = request.nextUrl.clone();
    url.pathname = `${INTERNAL_ADMIN_PREFIX}${subpath}`;
    return applySecurityHeaders(
      NextResponse.rewrite(url, { request: { headers: requestHeaders } }),
      true,
      true
    );
  }

  const response = NextResponse.next();
  const sensitive =
    pathname.startsWith('/api/') ||
    pathname.startsWith('/order') ||
    pathname.startsWith('/account') ||
    pathname.startsWith('/login');
  return applySecurityHeaders(response, sensitive);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
