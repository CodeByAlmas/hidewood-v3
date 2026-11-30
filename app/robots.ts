import { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { siteUrl } from '@/lib/config';
import { getRegion } from '@/lib/region';

export const dynamic = 'force-dynamic';

/** One codebase, two domains: each domain advertises its own sitemap. Private areas are kept out of search engines. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const h = await headers();
  const base = siteUrl(getRegion(new Headers({ host: h.get('host') || '' })));
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/api/', '/cart', '/order/', '/orders', '/account', '/login'],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
