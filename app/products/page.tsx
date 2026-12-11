import type { Metadata } from 'next';
import ProductsClient from '@/components/ProductsClient';

export const metadata: Metadata = {
  title: 'All Leather Products',
  description:
    'Explore handcrafted full-grain leather belts, slim wallets, travel duffels, and leather accessories made in Kanpur.',
  alternates: { canonical: '/products' },
  openGraph: {
    title: 'All Leather Products | HIDEWOOD',
    description:
      'Explore handcrafted full-grain leather belts, slim wallets, travel duffels, and leather accessories made in Kanpur.',
    url: '/products',
    type: 'website',
  },
};

export default function ShopAllPage() {
  return <ProductsClient />;
}
