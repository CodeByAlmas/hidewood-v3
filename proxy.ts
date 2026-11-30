import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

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
      return new NextResponse(JSON.stringify({ error: 'Untrusted origin' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  const response = NextResponse.next();
  response.headers.set('Content-Security-Policy', CSP);
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self)');
  response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  if (pathname.startsWith('/api/') || pathname.startsWith('/admin') || pathname.startsWith('/order') || pathname.startsWith('/account') || pathname.startsWith('/login')) {
    response.headers.set('Cache-Control', 'no-store');
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
