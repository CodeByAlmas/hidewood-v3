import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/security';
import { firstTimeEvent, forgetEvent } from '@/lib/orders';
import { applyTrackingUpdate } from '@/lib/shipping';

export const dynamic = 'force-dynamic';

/**
 * Shiprocket tracking webhook (Shiprocket → Settings → API → Webhooks).
 * The URL is deliberately /api/webhook/courier: Shiprocket refuses webhook URLs that contain "shiprocket", "sr", "kartrocket" or "kr".
 * Authenticity: Shiprocket sends the token you configured in the `x-api-key` header; we compare it in constant time.
 */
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
  const token = process.env.SHIPROCKET_WEBHOOK_TOKEN;
  if (!token) return NextResponse.json({ error: 'Not configured' }, { status: 503 });
  if (!safeEqual(req.headers.get('x-api-key') || '', token)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const list: any[] = Array.isArray(body) ? body : body ? [body] : [];
  if (list.length === 0 || list.length > 50) return NextResponse.json({ error: 'Bad payload' }, { status: 400 });

  for (const p of list) {
    const awb = String(p.awb || p.awb_code || '').slice(0, 60);
    const status = String(p.current_status || p.shipment_status || '').slice(0, 100);
    if (!status || (!awb && !p.order_id)) continue;
    const at = parseTime(p.current_timestamp) || parseTime(p.scans?.[0]?.date);
    const id = `sr:${awb || p.order_id}:${status}:${p.current_timestamp || ''}`;
    try {
      if (!(await firstTimeEvent(id, 'shiprocket', status))) continue;
      await applyTrackingUpdate({ awb: awb || null, orderRef: p.order_id ? String(p.order_id) : null, status, at });
    } catch (e) {
      console.error('tracking webhook error', e);
      await forgetEvent(id);
      return NextResponse.json({ error: 'Temporary failure' }, { status: 500 });
    }
  }
  return NextResponse.json({ received: true });
}
