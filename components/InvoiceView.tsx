'use client';

import React from 'react';
import { Printer } from 'lucide-react';
import type { InvoiceData } from '@/lib/gst';

/**
 * GST tax invoice / export invoice / credit note, laid out for A4.
 * Used by the customer's "Invoice" page and by the admin. Self-contained: light theme, no site chrome assumptions.
 * Printing hides the site header / footer (see the <style> block) so only the sheet is printed.
 */

export interface InvoiceRecord {
  id: string;
  number: string;
  kind: InvoiceData['kind'];
  issuedAt: string;
  data: InvoiceData;
}

const TITLE: Record<InvoiceData['kind'], string> = {
  TAX_INVOICE: 'Tax Invoice',
  EXPORT_INVOICE: 'Export Invoice (zero-rated supply)',
  CREDIT_NOTE: 'Credit Note',
};

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ''));
  } else if (n > 0) {
    parts.push(ONES[n]);
  }
  return parts.join(' ');
}

/** Whole number to words: Indian grouping (lakh / crore) for INR, international (million) for everything else. */
export function numberToWords(n: number, indian: boolean): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  if (indian) {
    const crore = Math.floor(n / 10_000_000);
    n %= 10_000_000;
    const lakh = Math.floor(n / 100_000);
    n %= 100_000;
    const thousand = Math.floor(n / 1000);
    n %= 1000;
    if (crore) parts.push(`${below1000(crore)} Crore`);
    if (lakh) parts.push(`${below1000(lakh)} Lakh`);
    if (thousand) parts.push(`${below1000(thousand)} Thousand`);
    if (n) parts.push(below1000(n));
  } else {
    const billion = Math.floor(n / 1_000_000_000);
    n %= 1_000_000_000;
    const million = Math.floor(n / 1_000_000);
    n %= 1_000_000;
    const thousand = Math.floor(n / 1000);
    n %= 1000;
    if (billion) parts.push(`${below1000(billion)} Billion`);
    if (million) parts.push(`${below1000(million)} Million`);
    if (thousand) parts.push(`${below1000(thousand)} Thousand`);
    if (n) parts.push(below1000(n));
  }
  return parts.join(' ');
}

const MAJOR: Record<string, [string, string]> = {
  INR: ['Rupees', 'Paise'],
  USD: ['US Dollars', 'Cents'],
  EUR: ['Euros', 'Cents'],
  GBP: ['Pounds', 'Pence'],
  AED: ['UAE Dirhams', 'Fils'],
  AUD: ['Australian Dollars', 'Cents'],
  CAD: ['Canadian Dollars', 'Cents'],
  SGD: ['Singapore Dollars', 'Cents'],
};

export function amountInWords(minor: number, currency: string): string {
  const abs = Math.abs(Math.round(minor));
  const major = Math.floor(abs / 100);
  const cents = abs % 100;
  const [big, small] = MAJOR[currency] ?? [currency, 'Minor units'];
  let out = `${big} ${numberToWords(major, currency === 'INR')}`;
  if (cents) out += ` and ${numberToWords(cents, false)} ${small}`;
  return `${out} Only`;
}

function fmt(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}

const date = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
};

export default function InvoiceView({ invoice, showPrint = true }: { invoice: InvoiceRecord; showPrint?: boolean }) {
  const d = invoice.data;
  const cur = d.currency;
  const isCredit = d.kind === 'CREDIT_NOTE';
  const showCgst = d.supply === 'INTRA';
  const showIgst = d.supply === 'INTER';
  const taxCols = d.supply === 'EXPORT' ? 0 : showCgst ? 2 : 1;
  const buyerLines = [d.buyer.address, [d.buyer.city, d.buyer.state, d.buyer.pincode].filter(Boolean).join(', '), d.buyer.country].filter(Boolean);

  return (
    <div className="hw-invoice-root">
      <style>{`
        @media print {
          header, footer, .hw-no-print { display: none !important; }
          body, html { background: #fff !important; }
          .hw-invoice-sheet { box-shadow: none !important; border: none !important; margin: 0 !important; max-width: none !important; padding: 0 !important; }
          @page { size: A4; margin: 12mm; }
        }
      `}</style>

      {showPrint && (
        <div className="hw-no-print max-w-[900px] mx-auto mb-4 flex justify-end print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 bg-black text-white px-4 py-2.5 text-xs font-mono font-bold uppercase tracking-wider hover:bg-neutral-800 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Print / Save as PDF
          </button>
        </div>
      )}

      <div className="hw-invoice-sheet max-w-[900px] mx-auto bg-white text-black border border-black/20 shadow-sm p-6 sm:p-10 text-[12px] leading-relaxed font-sans">
        {/* Heading */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-6 pb-5 border-b-2 border-black">
          <div className="min-w-0">
            {/* Hidewood Brand Identity */}
            <div className="flex items-center gap-3 mb-4">
              <img
                src="/hidewood-H-monogram.svg"
                alt="Hidewood monogram"
                width={48}
                height={58}
                className="w-12 h-[58px] object-contain"
              />
              <div className="text-[27px] font-bold tracking-[0.16em] leading-none">
                HIDEWOOD
              </div>
            </div>

            {/* Registered Seller Details */}
            <div className="text-base font-bold uppercase">
              {d.seller.name}
            </div>

            {d.seller.address && (
              <div className="mt-1 whitespace-pre-line text-neutral-700">
                {d.seller.address}
              </div>
            )}

            <div className="mt-1 text-neutral-700 space-y-0.5">
              {d.seller.gstin && (
                <div>
                  GSTIN: <span className="font-mono font-semibold">{d.seller.gstin}</span>
                </div>
              )}
              {d.seller.pan && (
                <div>
                  PAN: <span className="font-mono">{d.seller.pan}</span>
                </div>
              )}
              {d.seller.email && (
                <div>
                  {d.seller.email}
                  {d.seller.phone ? ` | ${d.seller.phone}` : ''}
                </div>
              )}
            </div>
          </div>

          <div className="sm:text-right shrink-0">
            <div className="text-lg font-black uppercase tracking-wide">
              {TITLE[d.kind]}
            </div>
            <table className="mt-2 text-[12px] sm:ml-auto">
              <tbody>
                <tr>
                  <td className="pr-3 text-neutral-500">
                    {isCredit ? 'Credit note no.' : 'Invoice no.'}
                  </td>
                  <td className="font-mono font-bold">{invoice.number}</td>
                </tr>
                <tr>
                  <td className="pr-3 text-neutral-500">Date</td>
                  <td className="font-mono">{date(invoice.issuedAt)}</td>
                </tr>
                <tr>
                  <td className="pr-3 text-neutral-500">Order no.</td>
                  <td className="font-mono">{d.orderNumber}</td>
                </tr>
                <tr>
                  <td className="pr-3 text-neutral-500">Order date</td>
                  <td className="font-mono">{date(d.orderDate)}</td>
                </tr>
                <tr>
                  <td className="pr-3 text-neutral-500">Payment</td>
                  <td className="font-mono">
                    {d.paymentMethod === 'COD' ? 'Cash on Delivery' : 'Paid online'}
                  </td>
                </tr>
                {isCredit && d.originalInvoiceNumber && (
                  <tr>
                    <td className="pr-3 text-neutral-500">Against invoice</td>
                    <td className="font-mono">
                      {d.originalInvoiceNumber}
                      {d.originalInvoiceDate
                        ? ` (${date(d.originalInvoiceDate)})`
                        : ''}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>


        {/* Parties */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 py-5 border-b border-black/20">
          <div>
            <div className="text-[10px] font-mono uppercase text-neutral-500 mb-1">Billed &amp; shipped to</div>
            <div className="font-bold">{d.buyer.name}</div>
            {buyerLines.map((l, i) => <div key={i} className="text-neutral-700">{l}</div>)}
            {d.buyer.phone && <div className="text-neutral-700">{d.buyer.phone}</div>}
            {d.buyer.email && <div className="text-neutral-700 break-all">{d.buyer.email}</div>}
          </div>
          <div>
            <div className="text-[10px] font-mono uppercase text-neutral-500 mb-1">Place of supply</div>
            <div className="font-bold">{d.placeOfSupply}</div>
            <div className="text-neutral-700">
              {d.supply === 'INTRA' && 'Intra-state supply: CGST + SGST'}
              {d.supply === 'INTER' && 'Inter-state supply: IGST'}
              {d.supply === 'EXPORT' && 'Export outside India'}
            </div>
          </div>
        </div>

        {/* Lines */}
        <div className="overflow-x-auto">
          <table className="w-full mt-5 border-collapse text-[11px]">
            <thead>
              <tr className="bg-neutral-100 text-left">
                <th className="border border-black/20 px-2 py-1.5 w-8">#</th>
                <th className="border border-black/20 px-2 py-1.5">Description</th>
                <th className="border border-black/20 px-2 py-1.5">HSN</th>
                <th className="border border-black/20 px-2 py-1.5 text-right">Qty</th>
                <th className="border border-black/20 px-2 py-1.5 text-right">Rate</th>
                <th className="border border-black/20 px-2 py-1.5 text-right">Discount</th>
                <th className="border border-black/20 px-2 py-1.5 text-right">Taxable value</th>
                {showCgst && <th className="border border-black/20 px-2 py-1.5 text-right">CGST</th>}
                {showCgst && <th className="border border-black/20 px-2 py-1.5 text-right">SGST</th>}
                {showIgst && <th className="border border-black/20 px-2 py-1.5 text-right">IGST</th>}
                <th className="border border-black/20 px-2 py-1.5 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l, i) => (
                <tr key={i} className="align-top">
                  <td className="border border-black/20 px-2 py-1.5">{i + 1}</td>
                  <td className="border border-black/20 px-2 py-1.5">{l.description}</td>
                  <td className="border border-black/20 px-2 py-1.5 font-mono">{l.hsn}</td>
                  <td className="border border-black/20 px-2 py-1.5 text-right font-mono">{l.qty}</td>
                  <td className="border border-black/20 px-2 py-1.5 text-right font-mono">{fmt(l.unitMinor, cur)}{isCredit && l.totalMinor < l.qty * l.unitMinor ? <div className="text-[9px] text-neutral-500">orig.</div> : null}</td>
                  <td className="border border-black/20 px-2 py-1.5 text-right font-mono">{l.discountMinor ? fmt(l.discountMinor, cur) : '-'}</td>
                  <td className="border border-black/20 px-2 py-1.5 text-right font-mono">{fmt(l.taxableMinor, cur)}</td>
                  {showCgst && <td className="border border-black/20 px-2 py-1.5 text-right font-mono">{fmt(l.cgstMinor, cur)}<div className="text-[9px] text-neutral-500">{l.rate / 2}%</div></td>}
                  {showCgst && <td className="border border-black/20 px-2 py-1.5 text-right font-mono">{fmt(l.sgstMinor, cur)}<div className="text-[9px] text-neutral-500">{l.rate / 2}%</div></td>}
                  {showIgst && <td className="border border-black/20 px-2 py-1.5 text-right font-mono">{fmt(l.igstMinor, cur)}<div className="text-[9px] text-neutral-500">{l.rate}%</div></td>}
                  <td className="border border-black/20 px-2 py-1.5 text-right font-mono font-semibold">{fmt(l.totalMinor, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Totals */}
        <div className="flex flex-col sm:flex-row sm:justify-between gap-6 mt-5">
          <div className="sm:max-w-[55%]">
            <div className="text-[10px] font-mono uppercase text-neutral-500 mb-1">Amount in words</div>
            <div className="font-semibold">{amountInWords(d.totals.totalMinor, cur)}</div>
          </div>
          <table className="text-[12px] sm:min-w-[260px]">
            <tbody>
              <tr><td className="py-0.5 pr-6 text-neutral-600">Taxable value</td><td className="py-0.5 text-right font-mono">{fmt(d.totals.taxableMinor, cur)}</td></tr>
              {taxCols > 0 && showCgst && <tr><td className="py-0.5 pr-6 text-neutral-600">CGST</td><td className="py-0.5 text-right font-mono">{fmt(d.totals.cgstMinor, cur)}</td></tr>}
              {taxCols > 0 && showCgst && <tr><td className="py-0.5 pr-6 text-neutral-600">SGST</td><td className="py-0.5 text-right font-mono">{fmt(d.totals.sgstMinor, cur)}</td></tr>}
              {taxCols > 0 && showIgst && <tr><td className="py-0.5 pr-6 text-neutral-600">IGST</td><td className="py-0.5 text-right font-mono">{fmt(d.totals.igstMinor, cur)}</td></tr>}
              {d.totals.discountMinor > 0 && <tr><td className="py-0.5 pr-6 text-neutral-600">Discount applied (included above)</td><td className="py-0.5 text-right font-mono">{fmt(d.totals.discountMinor, cur)}</td></tr>}
              <tr className="border-t-2 border-black"><td className="pt-1.5 pr-6 font-black uppercase">{isCredit ? 'Credit total' : 'Invoice total'}</td><td className="pt-1.5 text-right font-mono font-black text-[14px]">{fmt(d.totals.totalMinor, cur)}</td></tr>
            </tbody>
          </table>
        </div>

        {/* Notes */}
        {d.notes.length > 0 && (
          <div className="mt-6 pt-4 border-t border-black/20 text-[11px] text-neutral-700 space-y-1">
            {d.notes.map((n, i) => <p key={i}>{n}</p>)}
          </div>
        )}
        <div className="mt-6 pt-3 border-t border-black/10 text-[10px] text-neutral-500 flex flex-col sm:flex-row sm:justify-between gap-1">
          <span>This is a computer generated document and does not need a signature.</span>
          <span>{d.seller.name}{d.seller.gstin ? ` | GSTIN ${d.seller.gstin}` : ''}</span>
        </div>
      </div>
    </div>
  );
}
