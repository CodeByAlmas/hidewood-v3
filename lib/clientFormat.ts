/** Display helpers for amounts that come from the server in MAJOR units (rupees / dollars), with the order's own currency. */

export function money(amount: number | null | undefined, currency: string): string {
  const n = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: Number.isInteger(n) && currency === 'INR' ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

/** Same, for MINOR units (paise / cents). */
export const moneyMinor = (minor: number | null | undefined, currency: string) => money((minor ?? 0) / 100, currency);

export function fmtDate(d: string | Date | null | undefined, withTime = false): string {
  if (!d) return '-';
  const date = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}),
  }).format(date);
}

/** "9876543210" / "+919876543210" -> "+91 98765 43210"; anything else is returned as typed. */
export function prettyPhone(p: string | null | undefined): string {
  if (!p) return '';
  const m = /^\+91(\d{5})(\d{5})$/.exec(p);
  return m ? `+91 ${m[1]} ${m[2]}` : p;
}

/** First name for greetings; falls back to the e-mail's local part. */
export function firstName(user: { name: string | null; email: string } | null | undefined): string {
  if (!user) return '';
  const n = (user.name || '').trim().split(/\s+/)[0];
  return n || user.email.split('@')[0];
}

/** Numeric sizes (wallets/belts) read as inches; letter or free-text sizes are shown as they are. */
export const sizeLabel = (size: string | null | undefined): string => {
  const s = (size || '').trim();
  return /^\d+(\.\d+)?$/.test(s) ? `${s}"` : s;
};

/** Mirrors the server (lib/validate.ts): "98765 43210", "+91-9876543210", "09876543210" => "+919876543210", else null. */
export function normalizeIndianPhone(input: string): string | null {
  const d = String(input || '').replace(/[\s()-]/g, '');
  const m = d.match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  return m ? `+91${m[1]}` : null;
}

/** Same spelling the server accepts for the `state` field (GST state names). */
export const IN_STATES = [
  'Andaman & Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh',
  'Dadra & Nagar Haveli and Daman & Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu & Kashmir',
  'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
  'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];

/** Dial code used to pre-select the phone prefix on the .com store. */
export const DIAL_BY_COUNTRY: Record<string, string> = {
  US: '+1', CA: '+1', GB: '+44', AE: '+971', AU: '+61', SG: '+65', DE: '+49', FR: '+33', IT: '+39', ES: '+34', NL: '+31',
  SE: '+46', NO: '+47', DK: '+45', IE: '+353', CH: '+41', NZ: '+64', JP: '+81', SA: '+966', QA: '+974', KW: '+965',
  BH: '+973', OM: '+968', MY: '+60', HK: '+852',
};
export const DIAL_CODES = Array.from(new Set(Object.values(DIAL_BY_COUNTRY)));

export const countryName = (code: string): string => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code;
  } catch {
    return code;
  }
};
