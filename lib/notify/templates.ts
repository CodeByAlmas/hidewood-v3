import { config, siteUrl, type Region } from '../config';
import { esc, money, orderLabel, fmtDate } from '../format';

export interface MailOrder {
  id: string;
  orderNumber: number;
  region: string;
  currency: string;
  subtotal: number;
  discount: number;
  shippingFee: number;
  codFee: number;
  totalAmount: number;
  paymentMethod: string;
  customerName: string | null;
  customerEmail: string;
  shippingAddr: any;
  createdAt: Date;
  awb?: string | null;
  courier?: string | null;
  trackingUrl?: string | null;
  items: { name: string; size: string | null; quantity: number; price: number }[];
}

export interface Mail {
  subject: string;
  text: string;
  html: string;
}

const BRAND = config.appName;
const safeHttpUrl = (raw: string | null | undefined): string | null => {
  const s = String(raw || '').trim();
  return /^https?:\/\/[^\s<>"']+$/i.test(s) ? s : null;
};
const orderUrl = (o: MailOrder) => `${siteUrl((o.region === 'IN' ? 'IN' : 'GLOBAL') as Region)}/account/orders/${o.id}`;

function layout(preheader: string, title: string, inner: string, cta?: { label: string; href: string }) {
  const safeHref = cta ? safeHttpUrl(cta.href) : null;
  return `<!doctype html><html><body style="margin:0;background:#f4efe8;font-family:Helvetica,Arial,sans-serif;color:#2b1d14">
<span style="display:none;opacity:0;height:0;overflow:hidden">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4efe8;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #e6dccf">
<tr><td style="padding:28px 32px 8px;font-family:Georgia,serif;font-size:22px;letter-spacing:3px;text-transform:uppercase">${esc(BRAND)}</td></tr>
<tr><td style="padding:8px 32px 0;font-family:Georgia,serif;font-size:24px;line-height:1.3">${esc(title)}</td></tr>
<tr><td style="padding:16px 32px 8px;font-size:15px;line-height:1.6">${inner}</td></tr>
${safeHref && cta ? `<tr><td style="padding:12px 32px 24px"><a href="${esc(safeHref)}" style="display:inline-block;background:#2b1d14;color:#ffffff;text-decoration:none;padding:13px 26px;font-size:13px;letter-spacing:2px;text-transform:uppercase">${esc(cta.label)}</a></td></tr>` : ''}
<tr><td style="padding:20px 32px 28px;border-top:1px solid #efe6da;font-size:12px;color:#7a6a5c;line-height:1.6">
Need help? ${config.seller.email ? `Write to <a href="mailto:${esc(config.seller.email)}" style="color:#7a6a5c">${esc(config.seller.email)}</a>.` : 'Reply to this e-mail.'}<br>${esc(config.seller.name)}</td></tr>
</table></td></tr></table></body></html>`;
}

function itemsTable(o: MailOrder) {
  const rows = o.items
    .map(
      (i) => `<tr><td style="padding:8px 0;border-bottom:1px solid #f0e8dd">${esc(i.name)}${i.size ? ` <span style="color:#7a6a5c">· ${esc(i.size)}</span>` : ''} <span style="color:#7a6a5c">× ${i.quantity}</span></td><td align="right" style="padding:8px 0;border-bottom:1px solid #f0e8dd;white-space:nowrap">${esc(money(i.price * i.quantity, o.currency))}</td></tr>`
    )
    .join('');
  const line = (label: string, v: number, strong = false) =>
    `<tr><td style="padding:4px 0;${strong ? 'font-weight:bold;border-top:2px solid #2b1d14;padding-top:10px' : 'color:#7a6a5c'}">${label}</td><td align="right" style="padding:4px 0;${strong ? 'font-weight:bold;border-top:2px solid #2b1d14;padding-top:10px' : ''}">${esc(money(v, o.currency))}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">${rows}
${line('Subtotal', o.subtotal)}${o.discount > 0 ? line('Discount', -o.discount) : ''}${line('Shipping', o.shippingFee)}${o.codFee > 0 ? line('Cash on Delivery fee', o.codFee) : ''}${line(o.paymentMethod === 'COD' ? 'To pay on delivery' : 'Total paid', o.totalAmount, true)}</table>`;
}

function addressBlock(o: MailOrder) {
  const a = o.shippingAddr || {};
  const parts = [a.name, a.address, [a.city, a.state].filter(Boolean).join(', '), [a.pincode, a.country].filter(Boolean).join(' ')].filter(Boolean);
  return parts.map((p) => esc(p)).join('<br>');
}

const textItems = (o: MailOrder) =>
  o.items.map((i) => `  - ${i.name}${i.size ? ` (${i.size})` : ''} x ${i.quantity}  ${money(i.price * i.quantity, o.currency)}`).join('\n');

export function otpEmail(code: string): Mail {
  return {
    subject: `${code} is your ${BRAND} login code`,
    text: `Your ${BRAND} login code is ${code}.\nIt is valid for 10 minutes. If you did not ask for it, you can ignore this e-mail - nobody can log in without the code.`,
    html: layout(
      `Your login code is ${code}`,
      'Your login code',
      `<p style="margin:0 0 16px">Use this code to sign in to ${esc(BRAND)}:</p>
       <p style="margin:0 0 16px;font-family:Georgia,serif;font-size:34px;letter-spacing:10px">${esc(code)}</p>
       <p style="margin:0;color:#7a6a5c;font-size:13px">It is valid for 10 minutes and works only once. If you did not request it, simply ignore this e-mail - nobody can sign in without the code. Never share it with anyone.</p>`
    ),
  };
}

export function orderPlacedEmail(o: MailOrder): Mail {
  const cod = o.paymentMethod === 'COD';
  const title = cod ? 'Your order is confirmed' : 'Thank you - payment received';
  return {
    subject: `${BRAND} order ${orderLabel(o.orderNumber)} confirmed`,
    text: `${title}\n\nOrder ${orderLabel(o.orderNumber)} placed on ${fmtDate(o.createdAt)}\n\n${textItems(o)}\n\n${cod ? 'To pay on delivery' : 'Total paid'}: ${money(o.totalAmount, o.currency)}\n\nWe will e-mail you the tracking details as soon as it ships.\nView your order: ${orderUrl(o)}`,
    html: layout(
      `Order ${orderLabel(o.orderNumber)} confirmed`,
      title,
      `<p style="margin:0 0 16px">Hi ${esc(o.customerName || 'there')}, we have received your order <b>${orderLabel(o.orderNumber)}</b>${cod ? ' (Cash on Delivery)' : ''}. We will e-mail you the tracking details as soon as it ships.</p>
       ${itemsTable(o)}
       <p style="margin:20px 0 4px;color:#7a6a5c;font-size:12px;letter-spacing:1px;text-transform:uppercase">Delivering to</p><p style="margin:0">${addressBlock(o)}</p>`,
      { label: 'View order', href: orderUrl(o) }
    ),
  };
}

export function orderShippedEmail(o: MailOrder): Mail {
  const track = safeHttpUrl(o.trackingUrl) || orderUrl(o);
  return {
    subject: `Your ${BRAND} order ${orderLabel(o.orderNumber)} has shipped`,
    text: `Good news - your order ${orderLabel(o.orderNumber)} is on its way.\n${o.courier ? `Courier: ${o.courier}\n` : ''}${o.awb ? `Tracking number: ${o.awb}\n` : ''}Track it: ${track}\nOrder details & invoice: ${orderUrl(o)}`,
    html: layout(
      `Order ${orderLabel(o.orderNumber)} has shipped`,
      'Your order is on its way',
      `<p style="margin:0 0 16px">Order <b>${orderLabel(o.orderNumber)}</b> has been handed to our courier partner.</p>
       <table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;margin-bottom:16px">
       ${o.courier ? `<tr><td style="padding:2px 16px 2px 0;color:#7a6a5c">Courier</td><td>${esc(o.courier)}</td></tr>` : ''}
       ${o.awb ? `<tr><td style="padding:2px 16px 2px 0;color:#7a6a5c">Tracking no.</td><td>${esc(o.awb)}</td></tr>` : ''}</table>
       <p style="margin:0 0 4px;color:#7a6a5c;font-size:12px;letter-spacing:1px;text-transform:uppercase">Delivering to</p><p style="margin:0 0 16px">${addressBlock(o)}</p>
       <p style="margin:0;font-size:13px;color:#7a6a5c">Your tax invoice is available in your account under the order.</p>`,
      { label: 'Track your order', href: track }
    ),
  };
}

export function orderDeliveredEmail(o: MailOrder): Mail {
  return {
    subject: `Delivered: ${BRAND} order ${orderLabel(o.orderNumber)}`,
    text: `Your order ${orderLabel(o.orderNumber)} has been delivered. We hope you love it.\nIf anything is not right you can start a return within ${config.returnWindowDays} days: ${orderUrl(o)}`,
    html: layout(
      `Order ${orderLabel(o.orderNumber)} delivered`,
      'Delivered - we hope you love it',
      `<p style="margin:0 0 12px">Your order <b>${orderLabel(o.orderNumber)}</b> has been delivered.</p>
       <p style="margin:0;color:#7a6a5c;font-size:13px">If something is not right, you can request a return within ${config.returnWindowDays} days of delivery from your account.</p>`,
      { label: 'View order', href: orderUrl(o) }
    ),
  };
}

export function orderCancelledEmail(o: MailOrder, refundNote: string): Mail {
  return {
    subject: `${BRAND} order ${orderLabel(o.orderNumber)} cancelled`,
    text: `Your order ${orderLabel(o.orderNumber)} has been cancelled.\n${refundNote}\nView: ${orderUrl(o)}`,
    html: layout(
      `Order ${orderLabel(o.orderNumber)} cancelled`,
      'Your order has been cancelled',
      `<p style="margin:0 0 12px">Order <b>${orderLabel(o.orderNumber)}</b> has been cancelled.</p><p style="margin:0">${esc(refundNote)}</p>`,
      { label: 'View order', href: orderUrl(o) }
    ),
  };
}

export function refundEmail(o: MailOrder, amount: number, processed: boolean): Mail {
  const amt = money(amount, o.currency);
  const msg = processed
    ? `We have refunded ${amt} for order ${orderLabel(o.orderNumber)}. It usually reaches your account within 5-7 working days, depending on your bank.`
    : `We have started a refund of ${amt} for order ${orderLabel(o.orderNumber)}. You will get another e-mail when it is processed.`;
  return {
    subject: `${processed ? 'Refund processed' : 'Refund started'}: ${BRAND} order ${orderLabel(o.orderNumber)}`,
    text: `${msg}\n${orderUrl(o)}`,
    html: layout(`Refund of ${amt}`, processed ? 'Your refund is processed' : 'Your refund has started', `<p style="margin:0">${esc(msg)}</p>`, {
      label: 'View order',
      href: orderUrl(o),
    }),
  };
}

export function returnEmail(o: MailOrder, status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'RECEIVED', note?: string | null): Mail {
  const copy: Record<string, [string, string]> = {
    REQUESTED: ['Return request received', 'We have received your return request and will review it within 1-2 working days.'],
    APPROVED: ['Your return is approved', 'Your return has been approved. Our courier partner will contact you to collect the parcel. Please keep the item unused, in its original packaging with tags.'],
    REJECTED: ['Your return could not be approved', 'We are sorry - we could not approve this return request.'],
    RECEIVED: ['We received your return', 'We received the returned item. Your refund is being processed.'],
  };
  const [title, body] = copy[status];
  const extra = note ? `\n\nNote from our team: ${note}` : '';
  return {
    subject: `${title} - order ${orderLabel(o.orderNumber)}`,
    text: `${body}${extra}\n${orderUrl(o)}`,
    html: layout(title, title, `<p style="margin:0 0 12px">${esc(body)}</p>${note ? `<p style="margin:0;color:#7a6a5c">Note from our team: ${esc(note)}</p>` : ''}`, {
      label: 'View order',
      href: orderUrl(o),
    }),
  };
}

export function lateRefundEmail(o: MailOrder): Mail {
  return {
    subject: `Payment refunded - ${BRAND} order ${orderLabel(o.orderNumber)}`,
    text: `Your payment reached us after the checkout session had expired and the item had sold out, so we have refunded it in full. You were not charged. Sorry for the trouble.`,
    html: layout('Payment refunded', 'Your payment is being refunded', `<p style="margin:0">Your payment reached us after the checkout session had expired and the item had sold out in the meantime, so we have refunded it in full. Sorry for the trouble - the money returns to your account in 5-7 working days.</p>`),
  };
}

export function adminAlertEmail(subject: string, lines: string[], link?: string): Mail {
  return {
    subject: `[${BRAND}] ${subject}`,
    text: `${lines.join('\n')}${link ? `\n${link}` : ''}`,
    html: layout(subject, subject, lines.map((l) => `<p style="margin:0 0 8px">${esc(l)}</p>`).join(''), link ? { label: 'Open', href: link } : undefined),
  };
}


export function reservationEmail(passKey: string): Mail {
  return {
    subject: `You are on the ${BRAND} early-access list`,
    text: `Thank you for joining the ${BRAND} early-access list.\nYour pass key: ${passKey}\nKeep it safe - we will write to you before the next drop opens.`,
    html: layout(
      `Your early-access pass key is ${passKey}`,
      'You are on the list',
      `<p style="margin:0 0 16px">Thank you for joining the ${esc(BRAND)} early-access list. This is your pass key:</p>
       <p style="margin:0 0 16px;font-family:Georgia,serif;font-size:26px;letter-spacing:4px">${esc(passKey)}</p>
       <p style="margin:0;color:#7a6a5c;font-size:13px">Keep it safe. We will write to you before the next drop opens.</p>`
    ),
  };
}

export function contactAckEmail(name: string): Mail {
  const first = (name || '').split(/\s+/)[0] || 'there';
  return {
    subject: `We received your message - ${BRAND}`,
    text: `Hi ${first},\n\nThank you for writing to ${BRAND}. We have your message and will reply within 1-2 working days.\n\nIf it is about an existing order, include the order number in your reply.`,
    html: layout(
      'We received your message',
      'We received your message',
      `<p style="margin:0 0 12px">Hi ${esc(first)},</p>
       <p style="margin:0 0 12px">Thank you for writing to ${esc(BRAND)}. We have your message and will reply within 1-2 working days.</p>
       <p style="margin:0;color:#7a6a5c;font-size:13px">If it is about an existing order, please include the order number when you reply.</p>`
    ),
  };
}
