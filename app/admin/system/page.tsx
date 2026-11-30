'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import AdminShell, { ErrorBox, Spinner, adminApi, btnGhost, btnPrimary, cardCls, errText, useToast } from '@/components/admin/AdminShell';
import { fmtDate } from '@/lib/clientFormat';

interface Check {
  id: string;
  label: string;
  ok: boolean;
  required: boolean;
  hint: string;
}
interface Sys {
  db: boolean;
  checks: Check[];
  queues: Record<string, number>;
  cron: { lastRunMinutesAgo: number | null; healthy: boolean; result: unknown };
  fx: { currency: string; perUsd: number; source: string; ageHours: number }[];
  audit: { id: string; actor: string; action: string; entity: string | null; entityId: string | null; meta: unknown; ip: string | null; createdAt: string }[];
}

const QUEUE_LABEL: Record<string, string> = {
  pendingOrders: 'Orders waiting for payment',
  review: 'Payments to review',
  rto: 'Parcels returning (RTO)',
  failedRefunds: 'Failed refunds',
  manualRefunds: 'COD refunds to pay by hand',
  returnsOpen: 'Open return requests',
  notifPending: 'E-mails / SMS waiting',
  notifFailed: 'E-mails / SMS failed (retrying)',
  notifDead: 'E-mails / SMS given up',
};
// numbers that mean "somebody has to do something"
const ATTENTION = new Set(['review', 'rto', 'failedRefunds', 'manualRefunds', 'returnsOpen', 'notifFailed', 'notifDead']);

export default function AdminSystemPage() {
  const toast = useToast();
  const [s, setS] = useState<Sys | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState('');
  const lock = useRef(false);

  const load = useCallback(async () => {
    try {
      setS(await adminApi<Sys>('/api/admin/system'));
      setError('');
    } catch (e) {
      setError(errText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: 'retry-notifications' | 'refresh-fx' | 'run-maintenance', label: string) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(action);
    setResult('');
    try {
      const r = await adminApi<{ result: unknown }>('/api/admin/system', { body: { action } });
      setResult(JSON.stringify(r.result, null, 2));
      toast.show(`${label}: done.`);
      await load();
    } catch (e) {
      toast.show(errText(e), false);
    } finally {
      lock.current = false;
      setBusy('');
    }
  };

  const failing = s?.checks.filter((c) => !c.ok && c.required) ?? [];
  const optional = s?.checks.filter((c) => !c.ok && !c.required) ?? [];
  const good = s?.checks.filter((c) => c.ok) ?? [];

  return (
    <AdminShell
      title="System health"
      actions={
        <button type="button" onClick={load} className={btnGhost}>
          Refresh
        </button>
      }
    >
      {toast.node}
      {error && <ErrorBox message={error} onRetry={load} />}
      {!s ? (
        !error && <Spinner />
      ) : (
        <div className="space-y-6">
          <section className={`${cardCls} grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs font-mono`}>
            <div>
              <span className="block text-[10px] uppercase text-neutral-500 mb-1">Database</span>
              <span className={`flex items-center gap-1.5 font-bold ${s.db ? 'text-emerald-400' : 'text-red-400'}`}>
                {s.db ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />} {s.db ? 'Connected' : 'Not reachable'}
              </span>
            </div>
            <div>
              <span className="block text-[10px] uppercase text-neutral-500 mb-1">Background job (cron)</span>
              <span className={`flex items-center gap-1.5 font-bold ${s.cron.healthy ? 'text-emerald-400' : 'text-red-400'}`}>
                {s.cron.healthy ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                {s.cron.lastRunMinutesAgo === null ? 'Never ran' : `Ran ${s.cron.lastRunMinutesAgo} min ago`}
              </span>
              {!s.cron.healthy && <span className="block text-[10px] text-neutral-500 mt-1">It should run every 5-10 minutes. Without it, unpaid orders are not released and lost payments are not recovered.</span>}
            </div>
            <div>
              <span className="block text-[10px] uppercase text-neutral-500 mb-1">Exchange rates</span>
              {s.fx.length === 0 ? (
                <span className="text-amber-300">No saved rates yet</span>
              ) : (
                <span className="text-neutral-300">
                  {s.fx.length} currencies, oldest {Math.max(...s.fx.map((f) => f.ageHours))} h old
                </span>
              )}
            </div>
          </section>

          <section className={cardCls}>
            <h2 className="font-mono text-xs uppercase font-bold mb-3">Work queue</h2>
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
              {Object.entries(s.queues).map(([k, n]) => (
                <div key={k} className={`p-3 border ${ATTENTION.has(k) && n > 0 ? 'border-red-800 bg-red-950/40' : 'border-white/10'}`}>
                  <dt className="text-[10px] text-neutral-400 uppercase">{QUEUE_LABEL[k] || k}</dt>
                  <dd className="text-xl font-black mt-1">{n}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className={cardCls}>
            <h2 className="font-mono text-xs uppercase font-bold mb-3">Go-live checklist</h2>
            {failing.length === 0 && optional.length === 0 ? (
              <p className="text-xs font-mono text-emerald-400">Everything required is configured.</p>
            ) : null}
            <ul className="space-y-2 text-xs font-mono">
              {failing.map((c) => (
                <li key={c.id} className="p-3 border border-red-800 bg-red-950/40">
                  <span className="flex items-center gap-1.5 font-bold text-red-300">
                    <XCircle className="w-4 h-4" /> {c.label} - required
                  </span>
                  <span className="block text-neutral-300 mt-1">{c.hint}</span>
                </li>
              ))}
              {optional.map((c) => (
                <li key={c.id} className="p-3 border border-amber-800 bg-amber-950/30">
                  <span className="font-bold text-amber-300">{c.label} - recommended</span>
                  <span className="block text-neutral-300 mt-1">{c.hint}</span>
                </li>
              ))}
              {good.map((c) => (
                <li key={c.id} className="flex items-center gap-1.5 text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" /> {c.label}
                </li>
              ))}
            </ul>
          </section>

          <section className={cardCls}>
            <h2 className="font-mono text-xs uppercase font-bold mb-3">Maintenance</h2>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!!busy} onClick={() => run('run-maintenance', 'Maintenance')} className={btnPrimary}>
                {busy === 'run-maintenance' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Run background job now
              </button>
              <button type="button" disabled={!!busy} onClick={() => run('retry-notifications', 'Retry messages')} className={btnGhost}>
                {busy === 'retry-notifications' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Retry failed e-mails / SMS
              </button>
              <button type="button" disabled={!!busy} onClick={() => run('refresh-fx', 'Refresh rates')} className={btnGhost}>
                {busy === 'refresh-fx' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Refresh exchange rates
              </button>
            </div>
            {result && <pre className="mt-3 p-3 bg-black/40 border border-white/10 text-[11px] font-mono text-neutral-300 overflow-x-auto max-h-64">{result}</pre>}
          </section>

          <section className={cardCls}>
            <h2 className="font-mono text-xs uppercase font-bold mb-3">Recent admin &amp; system activity</h2>
            {s.audit.length === 0 ? (
              <p className="text-xs font-mono text-neutral-500">Nothing logged yet.</p>
            ) : (
              <ul className="divide-y divide-white/10 text-[11px] font-mono">
                {s.audit.map((a) => (
                  <li key={a.id} className="py-2 flex flex-wrap gap-x-4 gap-y-1">
                    <span className="text-neutral-500 w-40 shrink-0">{fmtDate(a.createdAt, true)}</span>
                    <span className="font-bold">{a.action}</span>
                    <span className="text-neutral-400">{a.actor}{a.ip ? ` - ${a.ip}` : ''}</span>
                    {a.meta ? <span className="text-neutral-500 break-all">{JSON.stringify(a.meta).slice(0, 160)}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </AdminShell>
  );
}
