import { sanitizeProviderError } from '../notify/providers';

/**
 * Shiprocket (India / domestic) adapter. Endpoints follow Shiprocket's public API:
 *   POST /auth/login · GET /courier/serviceability · POST /orders/create/adhoc · POST /courier/assign/awb
 *   POST /courier/generate/pickup · POST /courier/generate/label · POST /orders/cancel · GET /courier/track/awb/{awb}
 * International (.com) parcels are booked in the Shiprocket international panel and entered in the admin ("Manual shipment"),
 * because Shiprocket's cross-border API needs a separately activated account.
 */
const BASE = 'https://apiv2.shiprocket.in/v1/external';
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/;
const PIN_RE = /^[1-9][0-9]{5}$/;
const safeHttpUrl = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^https?:\/\/[^\s<>"']+$/i.test(s) ? s : null;
};

let cached: { token: string; expires: number } | null = null;
let inFlightToken: Promise<string> | null = null;

export function resetShiprocketTokenCache() {
  cached = null;
  inFlightToken = null;
}

function readCredentials(): { email: string; password: string } {
  const email = (process.env.SHIPROCKET_EMAIL || '').trim();
  const password = (process.env.SHIPROCKET_PASSWORD || '').trim();
  if (!email || !EMAIL_RE.test(email)) throw new Error('SHIPROCKET_EMAIL is missing or invalid');
  if (!password) throw new Error('SHIPROCKET_PASSWORD is not configured');
  return { email, password };
}

async function getToken(force = false): Promise<string> {
  if (force) cached = null;
  if (!force && cached && cached.expires > Date.now()) return cached.token;
  if (inFlightToken) return inFlightToken;

  inFlightToken = (async () => {
    const creds = readCredentials();
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15_000);
    try {
      const res = await fetch(`${BASE}/auth/login`, {
        method: 'POST',
        signal: ctl.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: creds.email, password: creds.password }),
        cache: 'no-store',
      });
      const rawText = await res.text().catch(() => '');
      let data: { token?: unknown; message?: unknown } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as { token?: unknown; message?: unknown }) : {};
      } catch {}
      const tok = typeof data.token === 'string' ? data.token.trim() : '';
      if (!res.ok || !tok) {
        const msg = sanitizeProviderError(String(data.message || rawText || 'authentication failed'))
          .split(creds.password).join('[redacted]')
          .split(creds.email).join('[redacted-email]');
        throw new Error(`Shiprocket login failed (${res.status}): ${msg}`);
      }
      cached = { token: tok, expires: Date.now() + 8 * 24 * 3600 * 1000 }; // tokens last 10 days
      return tok;
    } finally {
      clearTimeout(t);
      inFlightToken = null;
    }
  })();

  return inFlightToken;
}

async function sr<T>(path: string, init?: RequestInit, retried = false): Promise<T> {
  const token = await getToken(retried);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20_000);
  try {
    const res = await fetch(`${BASE}${path}`, {
      ...init,
      signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init?.headers || {}) },
      cache: 'no-store',
    });
    if (res.status === 401 && !retried) return sr<T>(path, init, true); // bounded single token refresh on 401
    const rawText = await res.text().catch(() => '');
    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {}
    if (!res.ok) {
      const msg = sanitizeProviderError(String(data?.message || rawText || 'request failed')).split(token).join('[redacted-token]');
      throw new Error(`Shiprocket ${res.status}: ${msg}`);
    }
    return data as T;
  } finally {
    clearTimeout(t);
  }
}

export const shiprocketConfigured = () => {
  const email = (process.env.SHIPROCKET_EMAIL || '').trim();
  const pass = (process.env.SHIPROCKET_PASSWORD || '').trim();
  const loc = (process.env.SHIPROCKET_PICKUP_LOCATION || '').trim();
  return Boolean(email && EMAIL_RE.test(email) && pass && loc);
};

export interface Serviceability {
  serviceable: boolean;
  cod: boolean;
  etd: string | null;
}

/** Deliverability / COD / estimated delivery for a PIN code. Returns null if Shiprocket is not configured or unreachable. */
export async function serviceability(deliveryPincode: string, cod: boolean, weightKg = 0.6): Promise<Serviceability | null> {
  const pickupPin = (process.env.SHIPROCKET_PICKUP_PINCODE || '').trim();
  if (!shiprocketConfigured() || !PIN_RE.test(pickupPin) || !PIN_RE.test((deliveryPincode || '').trim())) return null;
  try {
    const q = new URLSearchParams({
      pickup_postcode: pickupPin,
      delivery_postcode: deliveryPincode.trim(),
      weight: String(weightKg),
      cod: cod ? '1' : '0',
    });
    const r = await sr<any>(`/courier/serviceability/?${q.toString()}`);
    const list: any[] = r?.data?.available_courier_companies;
    if (!Array.isArray(list)) return null;
    const best = list.find((c) => c.etd) || list[0];
    return { serviceable: list.length > 0, cod: list.some((c) => Number(c.cod) === 1), etd: best?.etd ?? null };
  } catch {
    return null;
  }
}

/** Boolean wrapper used by checkout: true / false, or null when we cannot tell (never blocks a sale on a Shiprocket outage). */
export async function checkServiceability(deliveryPincode: string, cod: boolean, weightKg = 0.6) {
  const s = await serviceability(deliveryPincode, cod, weightKg);
  if (!s) return null;
  return cod ? s.cod : s.serviceable;
}

export interface ShipOrder {
  label: string; // our human order number, e.g. HW000123 (unique on Shiprocket)
  createdAt: Date;
  customerName: string | null;
  customerEmail: string;
  customerPhone: string | null;
  shippingAddr: any;
  subtotal: number;
  discount: number;
  shippingFee: number;
  codFee: number;
  paymentMethod: 'ONLINE' | 'COD';
  weightKg: number;
  items: { name: string; sku: string; quantity: number; price: number; hsn: string | null }[];
}

export async function createDomesticOrder(o: ShipOrder) {
  const pickupLocation = (process.env.SHIPROCKET_PICKUP_LOCATION || '').trim();
  if (!pickupLocation) throw new Error('SHIPROCKET_PICKUP_LOCATION is not configured');
  const a = o.shippingAddr || {};
  const [first, ...rest] = String(o.customerName || a.name || 'Customer').split(' ');
  const date = new Date(o.createdAt.getTime() + 5.5 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
  return sr<{ order_id: number; shipment_id: number; status: string; message?: string }>('/orders/create/adhoc', {
    method: 'POST',
    body: JSON.stringify({
      order_id: o.label,
      order_date: date,
      pickup_location: pickupLocation,
      billing_customer_name: first,
      billing_last_name: rest.join(' ') || '.',
      billing_address: a.address,
      billing_city: a.city,
      billing_pincode: a.pincode,
      billing_state: a.state,
      billing_country: 'India',
      billing_email: o.customerEmail,
      billing_phone: String(o.customerPhone || a.phone || '').replace(/^\+91/, ''),
      shipping_is_billing: true,
      order_items: o.items.map((i) => ({ name: i.name, sku: i.sku, units: i.quantity, selling_price: i.price, ...(i.hsn ? { hsn: i.hsn } : {}) })),
      payment_method: o.paymentMethod === 'COD' ? 'COD' : 'Prepaid',
      // Shiprocket collects (sub_total + shipping + transaction - discount) in cash for COD, so we send the parts, not the total
      sub_total: o.subtotal,
      total_discount: o.discount,
      shipping_charges: o.shippingFee,
      transaction_charges: o.codFee,
      length: Number(process.env.SHIPROCKET_PKG_LENGTH_CM || 30),
      breadth: Number(process.env.SHIPROCKET_PKG_BREADTH_CM || 20),
      height: Number(process.env.SHIPROCKET_PKG_HEIGHT_CM || 5),
      weight: Math.max(0.1, Number(o.weightKg.toFixed(2))),
    }),
  });
}

export async function assignAwb(shipmentId: string | number) {
  const r = await sr<any>('/courier/assign/awb', { method: 'POST', body: JSON.stringify({ shipment_id: Number(shipmentId) }) });
  const d = r?.response?.data;
  const awb = typeof d?.awb_code === 'string' || typeof d?.awb_code === 'number' ? String(d.awb_code).trim() : '';
  if (r?.awb_assign_status === 0 || !awb) {
    throw new Error(`Shiprocket could not assign a courier: ${sanitizeProviderError(String(d?.awb_assignment_error || r?.message || 'no courier available'))}`);
  }
  return { awb, courier: typeof d?.courier_name === 'string' ? d.courier_name.trim() : '', courierId: d?.courier_company_id as number | undefined };
}

export const schedulePickup = (shipmentId: string | number) =>
  sr<any>('/courier/generate/pickup', { method: 'POST', body: JSON.stringify({ shipment_id: [Number(shipmentId)] }) });

export async function generateLabel(shipmentId: string | number): Promise<string | null> {
  const r = await sr<any>('/courier/generate/label', { method: 'POST', body: JSON.stringify({ shipment_id: [Number(shipmentId)] }) });
  return safeHttpUrl(r?.label_url);
}

export const cancelShiprocketOrder = (srOrderId: string | number) =>
  sr<any>('/orders/cancel', { method: 'POST', body: JSON.stringify({ ids: [Number(srOrderId)] }) });

export async function trackAwb(awb: string) {
  const r = await sr<any>(`/courier/track/awb/${encodeURIComponent(awb)}`);
  const t = r?.tracking_data;
  const status: string | undefined = t?.shipment_track?.[0]?.current_status || t?.shipment_track_activities?.[0]?.['sr-status-label'];
  return { status: typeof status === 'string' && status.trim() ? status.trim() : null, etd: (t?.etd as string) || null, trackUrl: safeHttpUrl(t?.track_url) };
}
