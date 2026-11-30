import React from 'react';
import Link from 'next/link';
import { config } from '@/lib/config';

/** Bump this date whenever the wording of any policy page changes. */
export const LEGAL_UPDATED = '23 November 2026';

export const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;
export const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

const LINKS: [string, string][] = [
  ['/terms', 'Terms & Conditions'],
  ['/privacy', 'Privacy Policy'],
  ['/shipping-policy', 'Shipping'],
  ['/returns', 'Returns & Refunds'],
  ['/grievance', 'Grievance Officer'],
  ['/contact', 'Contact'],
];

export default function LegalPage({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-[#F8F8F6] text-[#111111] pt-28 sm:pt-32 pb-24 px-4 sm:px-8">
      <article className="max-w-3xl mx-auto">
        <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-neutral-500 mb-3">{config.appName} &middot; Legal</p>
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-2">{title}</h1>
        <p className="font-mono text-[11px] text-neutral-500 mb-8">Last updated: {LEGAL_UPDATED}</p>
        {intro && <p className="text-sm sm:text-base text-neutral-700 leading-relaxed mb-10">{intro}</p>}
        <div className="space-y-10">{children}</div>
        <nav aria-label="Other policies" className="mt-14 pt-6 border-t border-black/10 flex flex-wrap gap-x-5 gap-y-2 font-mono text-[11px] uppercase">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} className="text-neutral-600 hover:text-black underline underline-offset-4">
              {label}
            </Link>
          ))}
        </nav>
      </article>
    </main>
  );
}

export function Section({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) {
  return (
    <section id={id}>
      <h2 className="text-lg sm:text-xl font-semibold tracking-tight mb-3">{title}</h2>
      <div className="space-y-3 text-sm text-neutral-700 leading-relaxed">{children}</div>
    </section>
  );
}

export function List({ children }: { children: React.ReactNode }) {
  return <ul className="list-disc pl-5 space-y-1.5">{children}</ul>;
}

/** Who sells on this site. Only the details that are configured are shown. */
export function SellerBlock() {
  const s = config.seller;
  const rows = ([
    ['Seller', s.name],
    ['Registered address', s.address],
    ['GSTIN', s.gstin],
    ['E-mail', s.email],
    ['Phone', s.phone],
  ] as [string, string][]).filter(([, v]) => v);
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-[170px_1fr] gap-x-4 gap-y-1.5 p-4 bg-white border border-black/10 text-sm">
      {rows.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className="font-mono text-[11px] uppercase text-neutral-500 pt-0.5">{k}</dt>
          <dd className="break-words">{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

export function GrievanceBlock() {
  const g = config.grievance;
  const rows = ([
    ['Name', g.name],
    ['Designation', g.name ? g.designation : ''],
    ['E-mail', g.email],
    ['Phone', g.phone],
  ] as [string, string][]).filter(([, v]) => v);
  if (rows.length === 0) return null;
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-[170px_1fr] gap-x-4 gap-y-1.5 p-4 bg-white border border-black/10 text-sm">
      {rows.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className="font-mono text-[11px] uppercase text-neutral-500 pt-0.5">{k}</dt>
          <dd className="break-words">{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}
