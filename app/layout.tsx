import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import RootShell from '@/components/RootShell';
import { config } from '@/lib/config';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
  display: 'swap',
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
  display: 'swap',
});

const metadataBaseUrl = /^https?:\/\//.test(config.siteUrlIn) ? config.siteUrlIn : 'https://hidewood.in';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#F8F8F6',
};

export const metadata: Metadata = {
  metadataBase: new URL(metadataBaseUrl),
  title: {
    default: 'HIDEWOOD | Genuine Full-Grain Leather Belts & Goods',
    template: '%s | HIDEWOOD',
  },
  description:
    '100% full-grain leather belts, solid brass buckles, wallets, and handcrafted leather accessories made in Kanpur, India.',
  formatDetection: { telephone: false },
  openGraph: {
    type: 'website',
    siteName: 'HIDEWOOD',
    title: 'HIDEWOOD | Genuine Full-Grain Leather Belts & Goods',
    description:
      '100% full-grain leather belts, solid brass buckles, wallets, and handcrafted leather accessories made in Kanpur, India.',
    url: '/',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased bg-[#090909] text-[#111111]`}
    >
      <body className="min-h-full m-0 p-0 overflow-x-hidden bg-[#F8F8F6] flex flex-col justify-between selection:bg-black selection:text-white">
        <RootShell>{children}</RootShell>
      </body>
    </html>
  );
}
