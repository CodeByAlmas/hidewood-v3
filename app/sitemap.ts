import { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { siteUrl } from '@/lib/config';
import { getRegion } from '@/lib/region';

export const dynamic = 'force-dynamic';

type Freq = NonNullable<MetadataRoute.Sitemap[number]['changeFrequency']>;

/** Built per domain from the real product list (never a hard-coded one), so new products appear and removed ones disappear. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const h = await headers();
  const region = getRegion(new Headers({ host: h.get('host') || '' }));
  const base = siteUrl(region);
  const now = new Date();

  const pages: [string, Freq, number][] = [
    ['', 'daily', 1.0],
    ['/products', 'daily', 0.9],
    ['/provenance', 'monthly', 0.8],
    ['/reservation', 'weekly', 0.7],
    ['/contact', 'monthly', 0.7],
    ['/corporate-gifting', 'monthly', 0.6],
    ['/shipping-policy', 'monthly', 0.5],
    ['/returns', 'monthly', 0.5],
    ['/terms', 'yearly', 0.4],
    ['/privacy', 'yearly', 0.4],
    ['/grievance', 'yearly', 0.3],
  ];
  const staticRoutes: MetadataRoute.Sitemap = pages.map(([path, changeFrequency, priority]) => ({
    url: `${base}${path}`,
    lastModified: now,
    changeFrequency,
    priority,
  }));

  let productRoutes: MetadataRoute.Sitemap = [];
  try {
    // the international store only lists products that actually have a USD price
    const products = await prisma.product.findMany({
      where: region === 'GLOBAL' ? { priceUsd: { not: null } } : {},
      select: { slug: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
    });
    productRoutes = products.map((p) => ({
      url: `${base}/products/${p.slug}`,
      lastModified: p.updatedAt,
      changeFrequency: 'weekly',
      priority: 0.85,
    }));
  } catch (e) {
    console.error('sitemap: product lookup failed, listing static pages only', e);
  }

  return [...staticRoutes, ...productRoutes];
}
