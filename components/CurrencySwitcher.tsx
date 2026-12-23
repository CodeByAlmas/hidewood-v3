'use client';

import { useRegion } from '@/context/RegionContext';

/** Only visible on the .com store, where the customer chooses what currency to see (default USD). */
export default function CurrencySwitcher({ className = '' }: { className?: string }) {
  const { info, currency, setCurrency } = useRegion();
  if (!info || info.region === 'IN' || info.currencies.length < 2) return null;
  return (
    <label className={`inline-flex items-center ${className}`}>
      <span className="sr-only">Currency</span>
      <select
        value={currency}
        onChange={(e) => setCurrency(e.target.value)}
        className="bg-transparent border border-current/30 text-[11px] font-mono uppercase py-1 px-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current focus-visible:ring-offset-1"
      >
        {info.currencies.map((c) => (
          <option key={c} value={c} className="text-black">
            {c}
          </option>
        ))}
      </select>
    </label>
  );
}
