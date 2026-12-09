'use client';

import React, { useCallback, useEffect, useState } from 'react';
import AdminShell, { ErrorBox, Spinner, adminApi, btnGhost, cardCls, errText } from '@/components/admin/AdminShell';
import { fmtDate } from '@/lib/clientFormat';

interface Inquiry {
  id: string;
  services: string[];
  name: string;
  email: string;
  notes: string | null;
  createdAt: string;
}
interface Reservation {
  id: string;
  patronName: string;
  email: string;
  phone: string;
  passKey: string;
  silhouette: string;
  createdAt: string;
}
interface Data {
  inquiries: Inquiry[];
  reservations: Reservation[];
  totals: { inquiries: number; reservations: number };
}

const kindOf = (i: Inquiry) => (i.services.includes('CORPORATE_GIFTING') ? 'Corporate gifting' : i.services.includes('CONTACT') ? 'Customer message' : 'Enquiry');
const topicOf = (i: Inquiry) => i.services.find((s) => s.startsWith('TOPIC_'))?.slice(6) || '';

/** A spreadsheet would run a cell that starts with = + - or @ as a formula, so those are defused. */
const csvCell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
};

export default function AdminInboxPage() {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'messages' | 'waitlist'>('messages');

  const load = useCallback(async () => {
    try {
      setD(await adminApi<Data>('/api/admin/inbox'));
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const downloadWaitlist = () => {
    if (!d) return;
    const rows = [['Name', 'Email', 'Phone', 'Interest', 'Pass key', 'Joined']].concat(
      d.reservations.map((r) => [r.patronName, r.email, r.phone, r.silhouette, r.passKey, new Date(r.createdAt).toISOString()])
    );
    const csv = rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hidewood-waitlist.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabCls = (on: boolean) =>
    `px-4 py-2 text-[11px] font-mono uppercase font-bold border ${on ? 'bg-white text-black border-white' : 'border-white/20 text-neutral-300 hover:border-white/50'}`;

  return (
    <AdminShell
      title="Inbox"
      actions={
        <button type="button" onClick={load} className={btnGhost}>
          Refresh
        </button>
      }
    >
      {error && <ErrorBox message={error} onRetry={load} />}
      {!d ? (
        !error && <Spinner />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            <button type="button" className={tabCls(tab === 'messages')} onClick={() => setTab('messages')}>
              Messages &amp; enquiries ({d.totals.inquiries})
            </button>
            <button type="button" className={tabCls(tab === 'waitlist')} onClick={() => setTab('waitlist')}>
              Drop waitlist ({d.totals.reservations})
            </button>
          </div>

          {tab === 'messages' ? (
            d.inquiries.length === 0 ? (
              <p className={`${cardCls} text-xs font-mono text-neutral-500`}>No messages yet.</p>
            ) : (
              <ul className="space-y-3">
                {d.inquiries.map((i) => (
                  <li key={i.id} className={cardCls}>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono mb-2">
                      <span className="px-2 py-0.5 bg-white/10 uppercase font-bold">{kindOf(i)}</span>
                      {topicOf(i) && <span className="text-neutral-400">{topicOf(i)}</span>}
                      <span className="text-neutral-500 ml-auto">{fmtDate(i.createdAt, true)}</span>
                    </div>
                    <p className="text-sm font-bold">{i.name}</p>
                    <a href={`mailto:${i.email}`} className="text-xs font-mono underline text-neutral-300 break-all">
                      {i.email}
                    </a>
                    {i.notes && <p className="mt-2 text-xs text-neutral-300 whitespace-pre-wrap break-words leading-relaxed">{i.notes}</p>}
                  </li>
                ))}
              </ul>
            )
          ) : (
            <section className={cardCls}>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-mono text-xs uppercase font-bold">People waiting for the next drop</h2>
                <button type="button" onClick={downloadWaitlist} className={btnGhost} disabled={d.reservations.length === 0}>
                  Download CSV
                </button>
              </div>
              {d.reservations.length === 0 ? (
                <p className="text-xs font-mono text-neutral-500">Nobody has joined yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[11px] font-mono">
                    <thead className="text-neutral-500 uppercase">
                      <tr>
                        <th className="py-2 pr-4">Name</th>
                        <th className="py-2 pr-4">E-mail</th>
                        <th className="py-2 pr-4">Phone</th>
                        <th className="py-2 pr-4">Interest</th>
                        <th className="py-2 pr-4">Pass key</th>
                        <th className="py-2">Joined</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {d.reservations.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 pr-4">{r.patronName}</td>
                          <td className="py-2 pr-4 break-all">{r.email}</td>
                          <td className="py-2 pr-4">{r.phone || '-'}</td>
                          <td className="py-2 pr-4">{r.silhouette}</td>
                          <td className="py-2 pr-4">{r.passKey}</td>
                          <td className="py-2 whitespace-nowrap">{fmtDate(r.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </AdminShell>
  );
}
