import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { adminCookieName, verifyAdminCookieSession } from '@/lib/adminAuth';
import { getAdminBasePath } from '@/lib/adminRoute';
import { AdminBaseProvider } from '@/components/admin/AdminBaseContext';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'HIDEWOOD // Atelier Master Control & Command',
  description: 'Confidential Kanpur Atelier Administrative Terminal',
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const adminBase = getAdminBasePath();
  if (!adminBase) notFound();

  const hdrs = await headers();
  const subpath = hdrs.get('x-hw-admin-subpath') || '';
  const jar = await cookies();
  const authed = await verifyAdminCookieSession(jar.get(adminCookieName())?.value);

  // Direct access to any nested admin route while logged out redirects cleanly to the concealed login root (no loop).
  if (subpath !== '' && !authed) {
    redirect(adminBase);
  }

  return (
    <AdminBaseProvider basePath={adminBase}>
      <div className="hw-admin-root fixed inset-0 z-[999999] bg-[#070707] text-white overflow-y-auto">
        {children}
      </div>
    </AdminBaseProvider>
  );
}
