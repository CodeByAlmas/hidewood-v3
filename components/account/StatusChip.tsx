import { TONE_CLASS, statusInfo, type Tone } from '@/lib/orderStatus';

export function Chip({ label, tone }: { label: string; tone: Tone }) {
  return <span className={`inline-block border px-2 py-0.5 text-[10px] font-mono uppercase font-bold tracking-wide ${TONE_CLASS[tone]}`}>{label}</span>;
}

export default function StatusChip({ status }: { status: string }) {
  const s = statusInfo(status);
  return <Chip label={s.label} tone={s.tone} />;
}
