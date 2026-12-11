import type { Metadata } from 'next';
import HomeClient from '@/components/HomeClient';

export const metadata: Metadata = {
  title: 'HIDEWOOD | Genuine Full-Grain Leather Belts & Goods',
  description:
    '100% full-grain leather belts, solid brass buckles, wallets, and handcrafted accessories made in Kanpur, India.',
  alternates: { canonical: '/' },
  openGraph: {
    title: 'HIDEWOOD | Genuine Full-Grain Leather Belts & Goods',
    description:
      '100% full-grain leather belts, solid brass buckles, wallets, and handcrafted accessories made in Kanpur, India.',
    url: '/',
    type: 'website',
  },
};

export default function HomePage() {
  return <HomeClient />;
}
