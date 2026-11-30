/** What the customer sees for each order / return / refund state (plain words, with a colour tone). */

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';

export const TONE_CLASS: Record<Tone, string> = {
  ok: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  warn: 'bg-amber-50 text-amber-800 border-amber-300',
  bad: 'bg-red-50 text-red-700 border-red-300',
  info: 'bg-sky-50 text-sky-800 border-sky-300',
  neutral: 'bg-neutral-100 text-neutral-700 border-neutral-300',
};

export const ORDER_STATUS: Record<string, { label: string; tone: Tone; hint: string }> = {
  PENDING: { label: 'Awaiting payment', tone: 'warn', hint: 'We are holding your items while the payment completes.' },
  PAID: { label: 'Confirmed', tone: 'ok', hint: 'Payment received. Your order is being prepared.' },
  COD_PLACED: { label: 'Confirmed - pay on delivery', tone: 'ok', hint: 'Keep the exact amount ready for the delivery partner.' },
  CRAFTING: { label: 'Being packed', tone: 'info', hint: 'Your order is packed and waiting for the courier.' },
  IN_TRANSIT: { label: 'Shipped', tone: 'info', hint: 'Your parcel is on its way.' },
  DELIVERED: { label: 'Delivered', tone: 'ok', hint: 'Delivered. We hope you love it.' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral', hint: 'This order was cancelled.' },
  REFUNDED: { label: 'Refunded', tone: 'neutral', hint: 'The full amount was refunded to you.' },
  PAYMENT_REVIEW: { label: 'Payment under review', tone: 'warn', hint: 'Your payment arrived but needs a quick manual check. We will e-mail you shortly - please do not pay again.' },
  RTO: { label: 'Returning to us', tone: 'bad', hint: 'The courier could not deliver this parcel and is returning it to us.' },
};

export const statusInfo = (s: string) => ORDER_STATUS[s] ?? { label: s, tone: 'neutral' as Tone, hint: '' };

export const RETURN_STATUS: Record<string, { label: string; tone: Tone }> = {
  REQUESTED: { label: 'Return requested', tone: 'warn' },
  APPROVED: { label: 'Return approved - send the item back', tone: 'info' },
  REJECTED: { label: 'Return declined', tone: 'bad' },
  RECEIVED: { label: 'Item received - refund is being prepared', tone: 'info' },
  REFUNDED: { label: 'Refunded', tone: 'ok' },
};

export const returnInfo = (s: string) => RETURN_STATUS[s] ?? { label: s, tone: 'neutral' as Tone };

export const REFUND_STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: 'Refund started', tone: 'info' },
  PROCESSED: { label: 'Refunded', tone: 'ok' },
  FAILED: { label: 'Refund being retried', tone: 'warn' },
  MANUAL_DUE: { label: 'Refund to your bank / UPI is being arranged', tone: 'info' },
};

export const refundInfo = (s: string) => REFUND_STATUS[s] ?? { label: s, tone: 'neutral' as Tone };
