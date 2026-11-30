'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutDashboard, Loader2, LogOut, MapPin, Package, User as UserIcon } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { loginUrl } from '@/lib/clientApi';
import { firstName } from '@/lib/clientFormat';

const NAV = [
  { href: '/account', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/account/orders', label: 'Orders', icon: Package, exact: false },
  { href: '/account/addresses', label: 'Addresses', icon: MapPin, exact: false },
  { href: '/account/profile', label: 'Profile', icon: UserIcon, exact: false },
];

/** Everything under /account needs a signed-in customer. The server APIs enforce it too; this only decides what to show. */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  const { user, ready, logout } = useAuth();
  const pathname = usePathname() || '/account';
  const router = useRouter();

  useEffect(() => {
    if (ready && !user) router.replace(loginUrl(pathname));
  }, [ready, user, pathname, router]);

  if (!ready || !user) {
    return (
      <main className="min-h-screen bg-[#F8F8F6] pt-32 flex items-start justify-center font-mono text-xs uppercase text-neutral-500">
        <span className="flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> {ready ? 'Redirecting to sign in...' : 'Loading your account...'}
        </span>
      </main>
    );
  }

  // the invoice page is a full-width printable sheet: no side navigation
  if (pathname.startsWith('/account/invoices/')) {
    return <main className="min-h-screen bg-[#F8F8F6] text-[#111111] antialiased pt-24 sm:pt-32 pb-20 px-4 print:pt-0 print:pb-0 print:px-0">{children}</main>;
  }

  return (
    <main className="min-h-screen bg-[#F8F8F6] text-[#111111] antialiased pt-24 sm:pt-32 pb-20 px-4 sm:px-8">
      <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-[220px_1fr] gap-6 md:gap-10 items-start">
        <aside className="md:sticky md:top-28">
          <div className="mb-4 font-mono">
            <span className="block text-[10px] uppercase text-neutral-500">My account</span>
            <span className="block text-sm font-bold truncate">{firstName(user)}</span>
            <span className="block text-[11px] text-neutral-500 truncate">{user.email}</span>
          </div>
          <nav className="flex md:flex-col gap-1 overflow-x-auto pb-1 md:pb-0" aria-label="Account">
            {NAV.map((n) => {
              const active = n.exact ? pathname === n.href : pathname === n.href || pathname.startsWith(`${n.href}/`);
              const Icon = n.icon;
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-2 px-3 py-2.5 text-xs font-mono uppercase font-bold whitespace-nowrap border ${active ? 'bg-black text-white border-black' : 'bg-white border-black/10 hover:border-black text-black'}`}
                >
                  <Icon className="w-3.5 h-3.5" /> {n.label}
                </Link>
              );
            })}
            <button
              type="button"
              onClick={async () => {
                await logout();
                router.replace('/');
              }}
              className="flex items-center gap-2 px-3 py-2.5 text-xs font-mono uppercase font-bold whitespace-nowrap border border-black/10 bg-white hover:border-black text-neutral-600 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign out
            </button>
          </nav>
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </main>
  );
}
