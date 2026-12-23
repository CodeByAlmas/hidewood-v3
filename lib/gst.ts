import { config } from './config';

/** GST state / UT codes (used for place of supply: same state => CGST+SGST, different state => IGST). */
export const INDIAN_STATES: { code: string; name: string }[] = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra & Nagar Haveli and Daman & Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman & Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
];

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z]/g, '');

const ALIASES: Record<string, string> = {
  orissa: 'Odisha',
  pondicherry: 'Puducherry',
  uttaranchal: 'Uttarakhand',
  nctofdelhi: 'Delhi',
  newdelhi: 'Delhi',
  damananddiu: 'Dadra & Nagar Haveli and Daman & Diu',
  dadraandnagarhaveli: 'Dadra & Nagar Haveli and Daman & Diu',
  andamanandnicobar: 'Andaman & Nicobar Islands',
  jammuandkashmir: 'Jammu & Kashmir',
};

/** Maps free text ("Orissa", "NCT of Delhi", "andaman & nicobar") to our canonical state name, or null. */
export function canonicalState(input: string): string | null {
  const n = norm(input || '');
  if (!n) return null;
  const hit = INDIAN_STATES.find((s) => norm(s.name) === n);
  if (hit) return hit.name;
  return ALIASES[n] ?? INDIAN_STATES.find((s) => norm(s.name).startsWith(n) && n.length >= 5)?.name ?? null;
}

export const stateCode = (name: string) => INDIAN_STATES.find((s) => s.name === canonicalState(name))?.code ?? null;

// ───────────────────────── tax maths (all in minor units) ─────────────────────────

/** Splits a GST-inclusive amount into taxable value + tax. */
export function splitInclusive(grossMinor: number, ratePct: number) {
  const taxable = Math.round((grossMinor * 100) / (100 + ratePct));
  return { taxableMinor: taxable, taxMinor: grossMinor - taxable };
}

export interface InvoiceLine {
  description: string;
  hsn: string;
  qty: number;
  unitMinor: number;
  grossMinor: number; // before discount, GST included
  discountMinor: number;
  taxableMinor: number;
  rate: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  totalMinor: number; // after discount, = taxable + taxes
}

export type Supply = 'INTRA' | 'INTER' | 'EXPORT';

export interface InvoiceData {
  kind: 'TAX_INVOICE' | 'EXPORT_INVOICE' | 'CREDIT_NOTE';
  number: string;
  issuedAt: string;
  originalInvoiceNumber?: string;
  originalInvoiceDate?: string;
  seller: { name: string; gstin: string; address: string; state: string; stateCode: string; pan: string; iec: string; lutArn: string; email: string; phone: string };
  buyer: { name: string; email: string; phone: string; address: string; city: string; state: string; stateCode: string | null; pincode: string; country: string };
  placeOfSupply: string;
  supply: Supply;
  currency: string;
  orderNumber: string;
  orderDate: string;
  paymentMethod: string;
  lines: InvoiceLine[];
  totals: { taxableMinor: number; cgstMinor: number; sgstMinor: number; igstMinor: number; discountMinor: number; totalMinor: number };
  notes: string[];
}

export interface InvoiceOrderInput {
  region: string;
  currency: string;
  orderLabel: string;
  createdAt: Date;
  paymentMethod: string;
  customerName: string | null;
  customerEmail: string;
  customerPhone: string | null;
  shippingAddr: any;
  shippingFee: number;
  codFee: number;
  discount: number;
  items: { name: string; size: string | null; quantity: number; price: number; hsnCode: string | null; gstRate: number | null }[];
}

const toMinor = (n: number) => Math.round(n * 100);

/** Spreads `total` over weights using the largest-remainder method so the parts always add up exactly. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (total <= 0 || sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const floor = raw.map(Math.floor);
  let left = total - floor.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac);
  for (const o of order) {
    if (left <= 0) break;
    floor[o.i] += 1;
    left -= 1;
  }
  return floor;
}

function taxLine(partial: { description: string; hsn: string; qty: number; unitMinor: number; grossMinor: number; discountMinor: number; rate: number }, supply: Supply): InvoiceLine {
  const net = partial.grossMinor - partial.discountMinor;
  if (supply === 'EXPORT') {
    return { ...partial, rate: 0, taxableMinor: net, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, totalMinor: net };
  }
  const { taxableMinor, taxMinor } = splitInclusive(net, partial.rate);
  const cgst = supply === 'INTRA' ? Math.floor(taxMinor / 2) : 0;
  const sgst = supply === 'INTRA' ? taxMinor - cgst : 0;
  const igst = supply === 'INTER' ? taxMinor : 0;
  return { ...partial, taxableMinor, cgstMinor: cgst, sgstMinor: sgst, igstMinor: igst, totalMinor: net };
}

export function sumTotals(lines: InvoiceLine[]) {
  return lines.reduce(
    (t, l) => ({
      taxableMinor: t.taxableMinor + l.taxableMinor,
      cgstMinor: t.cgstMinor + l.cgstMinor,
      sgstMinor: t.sgstMinor + l.sgstMinor,
      igstMinor: t.igstMinor + l.igstMinor,
      discountMinor: t.discountMinor + l.discountMinor,
      totalMinor: t.totalMinor + l.totalMinor,
    }),
    { taxableMinor: 0, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, discountMinor: 0, totalMinor: 0 }
  );
}

export function determineSupply(region: string, buyerStateCode: string | null): Supply {
  if (region !== 'IN') return 'EXPORT';
  const seller = config.seller.stateCode;
  return seller && buyerStateCode && seller === buyerStateCode ? 'INTRA' : 'INTER';
}

/** Builds the frozen invoice snapshot for an order. Domestic prices are GST-inclusive; exports are zero-rated. */
export function buildInvoiceData(o: InvoiceOrderInput, kind: 'TAX_INVOICE' | 'EXPORT_INVOICE', number: string, issuedAt: Date): InvoiceData {
  const a = o.shippingAddr || {};
  const buyerState = o.region === 'IN' ? canonicalState(String(a.state || '')) : String(a.state || '');
  const buyerStateCode = o.region === 'IN' && buyerState ? stateCode(buyerState) : null;
  const supply = determineSupply(o.region, buyerStateCode);

  const grosses = o.items.map((i) => toMinor(i.price) * i.quantity);
  const disc = allocate(toMinor(o.discount), grosses);
  const lines: InvoiceLine[] = o.items.map((i, idx) =>
    taxLine(
      {
        description: `${i.name}${i.size ? ` (${i.size})` : ''}`,
        hsn: i.hsnCode || '4202',
        qty: i.quantity,
        unitMinor: toMinor(i.price),
        grossMinor: grosses[idx],
        discountMinor: disc[idx],
        rate: i.gstRate ?? 18,
      },
      supply
    )
  );
  const service = toMinor(o.shippingFee) + toMinor(o.codFee);
  if (service > 0) {
    lines.push(
      taxLine(
        {
          description: o.codFee > 0 ? 'Shipping & Cash-on-Delivery handling' : 'Shipping & handling',
          hsn: '996812',
          qty: 1,
          unitMinor: service,
          grossMinor: service,
          discountMinor: 0,
          rate: config.shippingGstRate,
        },
        supply
      )
    );
  }

  const notes: string[] = [];
  if (supply === 'EXPORT') {
    notes.push(
      config.seller.lutArn
        ? `Supply meant for export under Letter of Undertaking (LUT ARN ${config.seller.lutArn}) without payment of IGST.`
        : 'Supply meant for export without payment of IGST (zero-rated supply).'
    );
    if (config.seller.iec) notes.push(`IEC: ${config.seller.iec}`);
  } else {
    notes.push('Prices are inclusive of GST. This is a computer generated invoice.');
  }
  if (o.paymentMethod === 'COD') notes.push('Payment mode: Cash on Delivery.');

  return {
    kind,
    number,
    issuedAt: issuedAt.toISOString(),
    seller: { ...config.seller, state: config.seller.state },
    buyer: {
      name: o.customerName || a.name || '',
      email: o.customerEmail,
      phone: o.customerPhone || a.phone || '',
      address: String(a.address || ''),
      city: String(a.city || ''),
      state: String(buyerState || a.state || ''),
      stateCode: buyerStateCode,
      pincode: String(a.pincode || ''),
      country: String(a.country || (o.region === 'IN' ? 'IN' : '')),
    },
    placeOfSupply: supply === 'EXPORT' ? `Outside India (${a.country || ''})` : `${buyerState || '—'}${buyerStateCode ? ` (${buyerStateCode})` : ''}`,
    supply,
    currency: o.currency,
    orderNumber: o.orderLabel,
    orderDate: o.createdAt.toISOString(),
    paymentMethod: o.paymentMethod,
    lines,
    totals: sumTotals(lines),
    notes,
  };
}

/** Credit note for a refund: scales the original invoice's lines to the refunded amount (keeps tax breakup consistent). */
export function buildCreditNoteData(original: InvoiceData, refundMinor: number, number: string, issuedAt: Date): InvoiceData {
  const weights = original.lines.map((l) => l.totalMinor);
  const parts = allocate(Math.min(refundMinor, original.totals.totalMinor), weights);
  const lines: InvoiceLine[] = original.lines.map((l, i) => {
    const net = parts[i];
    const base = { description: l.description, hsn: l.hsn, qty: l.qty, unitMinor: l.unitMinor, grossMinor: net, discountMinor: 0, rate: l.rate };
    return taxLine(base, original.supply);
  });
  return {
    ...original,
    kind: 'CREDIT_NOTE',
    number,
    issuedAt: issuedAt.toISOString(),
    originalInvoiceNumber: original.number,
    originalInvoiceDate: original.issuedAt,
    lines,
    totals: sumTotals(lines),
    notes: [
      `Credit note against invoice ${original.number} dated ${original.issuedAt.slice(0, 10)}.`,
      ...(refundMinor < original.totals.totalMinor
        ? ['Partial credit note: tax and line totals are allocated proportionally to the refunded amount.']
        : []),
      ...original.notes.filter((n) => n.startsWith('Supply meant')),
    ],
  };
}

/** Indian financial year label for a date, e.g. 2026-11-19 => "26-27", 2026-02-01 => "25-26". */
export function financialYear(d: Date): string {
  const ist = new Date(d.getTime() + 5.5 * 3600_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
