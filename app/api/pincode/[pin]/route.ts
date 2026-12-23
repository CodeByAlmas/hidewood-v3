import { NextResponse } from 'next/server';
import { getRegion } from '@/lib/region';
import { rateLimit, clientIp } from '@/lib/rateLimit';
import { canonicalState } from '@/lib/gst';
import { serviceability } from '@/lib/gateways/shiprocket';
import { config } from '@/lib/config';

export const dynamic = 'force-dynamic';

const cache = new Map<string, { at: number; city: string; state: string }>();

async function lookup(pin: string): Promise<{ city: string; state: string } | null> {
  const hit = cache.get(pin);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    const res = await fetch(`https://api.postalpincode.in/pincode/${pin}`, { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(t);
    const data = (await res.json()) as any[];
    const po = data?.[0]?.PostOffice?.[0];
    if (data?.[0]?.Status !== 'Success' || !po) return null;
    const state = canonicalState(String(po.State || '')) || '';
    const v = { at: Date.now(), city: String(po.District || po.Block || ''), state };
    if (cache.size > 2000) cache.clear();
    cache.set(pin, v);
    return v;
  } catch {
    return null;
  }
}

/** PIN code -> city / state (auto-fill) + whether we deliver there and whether Cash on Delivery works. Never blocks checkout if a lookup fails. */
export async function GET(req: Request, { params }: { params: Promise<{ pin: string }> }) {
  if (getRegion(req.headers) !== 'IN') return NextResponse.json({ error: 'Not available' }, { status: 404 });
  if (!(await rateLimit(`pin:${clientIp(req.headers)}`, 60, 60_000))) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  const { pin } = await params;
  if (!/^[1-9][0-9]{5}$/.test(pin)) return NextResponse.json({ error: 'Enter a valid 6 digit PIN code.' }, { status: 400 });

  const [place, svc] = await Promise.all([lookup(pin), serviceability(pin, false)]);
  return NextResponse.json({
    pin,
    city: place?.city ?? null,
    state: place?.state ?? null,
    serviceable: svc ? svc.serviceable : null,
    codAvailable: config.codEnabled ? (svc ? svc.cod : null) : false,
    etd: svc?.etd ?? null,
  });
}
