import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/security';
import { sanitizeProviderError } from '@/lib/notify/providers';
import { firstTimeEvent, forgetEvent } from '@/lib/orders';
import { applyTrackingUpdate } from '@/lib/shipping';

export const dynamic = 'force-dynamic';

/**
 * Shiprocket tracking webhook (Shiprocket → Settings → API → Webhooks).
 * The URL is deliberately /api/webhook/courier: Shiprocket refuses webhook URLs that contain "shiprocket", "sr", "kartrocket" or "kr".
 * Authenticity: Shiprocket sends the token you configured in the `x-api-key` header; we compare it in constant time.
 */
function cleanStr(v: unknown, max: number): string {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v).replace(/[\r\n]+/g, ' ').trim().slice(0, max);
}

function parseTime(v: unknown): Date | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const s = v.trim();
  let m = s.match(/^(\d{2})[ -/](\d{2})[ -/](\d{4}) (\d{2}):(\d{2}):(\d{2})$/); // 23 05 2023 11:43:52
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]) - 5.5 * 3600_000);
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/); // 2023-05-23 11:43:52 (India time)
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - 5.5 * 3600_000);
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

export async function POST(req: Request) {
  const token = (process.env.SHIPROCKET_WEBHOOK_TOKEN || '').trim();
  if (!token) return NextResponse.json({ error: 'Not configured' }, { status: 503 });
  const provided = (req.headers.get('x-api-key') || '').trim();
  if (!provided || !safeEqual(provided, token)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const list: unknown[] = Array.isArray(body) ? body : body && typeof body === 'object' ? [body] : [];
  if (list.length === 0 || list.length > 50 || list.some((x) => !x || typeof x !== 'object' || Array.isArray(x))) {
    return NextResponse.json({ error: 'Bad payload' }, { status: 400 });
  }

  for (const item of list) {
    const p = item as Record<string, unknown>;
    const awb = cleanStr(p.awb ?? p.awb_code, 60);
    const orderRef = cleanStr(p.order_id, 60);
    const status = cleanStr(p.current_status ?? p.shipment_status, 100);
    if (!status || (!awb && !orderRef)) continue;
    const scans = Array.isArray(p.scans) ? (p.scans as Array<Record<string, unknown>>) : [];
    const tsRaw = cleanStr(p.current_timestamp ?? scans[0]?.date, 64);
    const at = parseTime(p.current_timestamp) || parseTime(scans[0]?.date);
    const id = `sr:${awb || orderRef}:${status}:${tsRaw}`;
    try {
      if (!(await firstTimeEvent(id, 'shiprocket', status))) continue;
      await applyTrackingUpdate({ awb: awb || null, orderRef: orderRef || null, status, at });
    } catch (e) {
      console.error('tracking webhook error', sanitizeProviderError(String((e as Error)?.message || e)));
      await forgetEvent(id);
      return NextResponse.json({ error: 'Temporary failure' }, { status: 500 });
    }
  }
  return NextResponse.json({ received: true });
}
