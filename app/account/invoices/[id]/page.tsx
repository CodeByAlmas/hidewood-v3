'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AlertCircle, ArrowLeft, Loader2 } from 'lucide-react';
import { api, ApiError, loginUrl } from '@/lib/clientApi';
import InvoiceView, { type InvoiceRecord } from '@/components/InvoiceView';

export default function CustomerInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [invoice, setInvoice] = useState<InvoiceRecord | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api<{ invoice: InvoiceRecord }>(`/api/account/invoices/${encodeURIComponent(id)}`)
      .then((r) => alive && setInvoice(r.invoice))
      .catch((e: ApiError) => {
        if (!alive) return;
        if (e.status === 401) router.replace(loginUrl(`/account/invoices/${id}`));
        else setError(e.status === 404 ? 'We could not find this invoice.' : e.message);
      });
    return () => {
      alive = false;
    };
  }, [id, router]);

  return (
    <div className="max-w-[960px] mx-auto">
      <div className="mb-4 print:hidden">
        <Link href="/account/orders" className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase font-semibold text-neutral-600 hover:text-black">
          <ArrowLeft className="w-3.5 h-3.5" /> My orders
        </Link>
      </div>
      {error ? (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 text-red-700 text-xs font-mono flex gap-2 items-start">
          <AlertCircle className="w-4 h-4 shrink-0 mt-px" /> {error}
        </div>
      ) : !invoice ? (
        <p className="flex items-center gap-2 text-xs font-mono text-neutral-500 py-10">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading invoice...
        </p>
      ) : (
        <InvoiceView invoice={invoice} />
      )}
    </div>
  );
}
