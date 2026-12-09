/**
 * Server-only configuration for the concealed admin route.
 * Never use a NEXT_PUBLIC_ variable here; the route path must stay strictly server-side.
 */

const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'account',
  'cart',
  'checkout',
  'contact',
  'corporate-gifting',
  'favorites',
  'grievance',
  'login',
  'order',
  'orders',
  'privacy',
  'products',
  'provenance',
  'reservation',
  'returns',
  'shipping-policy',
  'terms',
  'hw-internal-panel',
  '_next',
  'favicon.ico',
  'robots.txt',
  'sitemap.xml',
]);

export const INTERNAL_ADMIN_PREFIX = '/hw-internal-panel';

let loggedInvalidConfig = false;

function warnOnce(reason: string) {
  if (loggedInvalidConfig || process.env.NODE_ENV === 'test') return;
  loggedInvalidConfig = true;
  console.error(`[admin-route] ${reason} Admin UI routes are disabled (fail-closed 404).`);
}

/**
 * Returns the validated concealed admin base path or null when unconfigured or invalid.
 * Never logs or exposes the configured path value.
 */
export function getAdminBasePath(): string | null {
  const raw = (process.env.ADMIN_ROUTE_PATH || '').trim();
  if (!raw) {
    warnOnce('ADMIN_ROUTE_PATH is not configured.');
    return null;
  }
  const slug = raw.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{7,63}$/.test(slug) || RESERVED_SLUGS.has(slug) || slug.startsWith('admin')) {
    warnOnce('ADMIN_ROUTE_PATH failed format/reserved validation (must be 8-64 chars [a-z0-9_-], non-reserved, never start with "admin").');
    return null;
  }
  return `/${slug}`;
}
