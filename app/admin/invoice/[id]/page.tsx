'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import AdminShell, { ErrorBox, Spinner, adminApi, errText } from '@/components/admin/AdminShell';
import InvoiceView, { type InvoiceRecord } from '@/components/InvoiceView';

export default function AdminInvoicePage() {
  const { id } = useParams<{ id: string }>();
  const [invoice, setInvoice] = useState<InvoiceRecord | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    adminApi<{ invoice: InvoiceRecord }>(`/api/admin/invoices/${encodeURIComponent(id)}`)
      .then((r) => alive && setInvoice(r.invoice))
      .catch((e) => alive && setError(errText(e)));
    return () => {
      alive = false;
    };
  }, [id]);

  return (
    <AdminShell
      title="Invoice"
      actions={
        <button type="button" onClick={() => history.back()} className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase text-neutral-400 hover:text-white cursor-pointer">
          <ArrowLeft className="w-3.5 h-3.5" /> Back
        </button>
      }
    >
      {/* the admin screen is a dark full-screen overlay: print the invoice on plain white paper */}
      <style>{`
        @media print {
          .hw-admin-root { position: static !important; inset: auto !important; overflow: visible !important; background: #fff !important; color: #000 !important; }
          .hw-admin-nav { display: none !important; }
          main { padding: 0 !important; max-width: none !important; }
          h1 { display: none !important; }
        }
      `}</style>
      {error ? (
        <ErrorBox message={error} />
      ) : !invoice ? (
        <Spinner text="Loading invoice..." />
      ) : (
        <div className="bg-[#F8F8F6] text-[#111111] p-3 sm:p-6">
          <InvoiceView invoice={invoice} />
        </div>
      )}
    </AdminShell>
  );
}
