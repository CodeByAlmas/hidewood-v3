import { config, ConfigError } from '../config';

/**
 * Delivery providers.
 *  E-mail : Resend (RESEND_API_KEY)                 - everything else logs to the console in development only
 *  SMS    : MSG91 (India, DLT template) or Twilio   - everything else logs to the console in development only
 * In production a missing provider is an ERROR (never a silent "success"), so a broken setup is visible at once.
 */
declare global {
  // eslint-disable-next-line no-var
  var __hwSent: { kind: 'email' | 'sms'; to: string; subject?: string; text: string; at: number }[] | undefined;
}

const isProd = () => process.env.NODE_ENV === 'production';

function record(kind: 'email' | 'sms', to: string, text: string, subject?: string) {
  const list = (globalThis.__hwSent ||= []);
  list.push({ kind, to, subject, text, at: Date.now() });
  if (list.length > 200) list.shift();
}

export const emailProviderName = () => (process.env.RESEND_API_KEY ? 'resend' : 'console');
export const smsProviderName = () => {
  if (process.env.SMS_PROVIDER === 'msg91' && process.env.MSG91_AUTH_KEY && process.env.MSG91_OTP_TEMPLATE_ID) return 'msg91';
  if (process.env.SMS_PROVIDER === 'twilio' && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) return 'twilio';
  return 'console';
};

async function timedFetch(url: string, init: RequestInit, ms = 10_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal, cache: 'no-store' });
  } finally {
    clearTimeout(t);
  }
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  idempotencyKey?: string;
}

export async function sendEmail(m: EmailMessage): Promise<{ id?: string }> {
  if (emailProviderName() === 'console') {
    if (isProd()) throw new ConfigError('E-mail provider is not configured (set RESEND_API_KEY)');
    console.log(`[email → ${m.to}] ${m.subject}\n${m.text}\n`);
    record('email', m.to, m.text, m.subject);
    return { id: 'console' };
  }
  const from = process.env.EMAIL_FROM || `${config.appName} <onboarding@resend.dev>`;
  const res = await timedFetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      ...(m.idempotencyKey ? { 'Idempotency-Key': m.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from,
      to: [m.to],
      subject: m.subject,
      text: m.text,
      html: m.html,
      ...(process.env.EMAIL_REPLY_TO || config.seller.email ? { reply_to: process.env.EMAIL_REPLY_TO || config.seller.email } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  const data = (await res.json().catch(() => ({}))) as { id?: string };
  return { id: data.id };
}

/** Sends the one-time code by SMS. `phone` is E.164 (+91...). */
export async function sendOtpSms(phone: string, code: string): Promise<void> {
  const provider = smsProviderName();
  if (provider === 'console') {
    if (isProd()) throw new ConfigError('SMS provider is not configured (set SMS_PROVIDER=msg91|twilio and its keys)');
    console.log(`[sms → ${phone}] Your ${config.appName} verification code is ${code}`);
    record('sms', phone, `Your ${config.appName} verification code is ${code}`);
    return;
  }

  if (provider === 'msg91') {
    // MSG91 Flow API: the DLT-approved template contains a variable (default ##OTP##) that we fill with our own code.
    const res = await timedFetch('https://control.msg91.com/api/v5/flow', {
      method: 'POST',
      headers: { authkey: process.env.MSG91_AUTH_KEY!, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        template_id: process.env.MSG91_OTP_TEMPLATE_ID,
        short_url: '0',
        recipients: [{ mobiles: phone.replace(/^\+/, ''), [process.env.MSG91_OTP_VAR || 'OTP']: code }],
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { type?: string; message?: string };
    if (!res.ok || data.type === 'error') throw new Error(`MSG91 ${res.status}: ${String(data.message || 'send failed').slice(0, 160)}`);
    return;
  }

  // Twilio
  const sid = process.env.TWILIO_ACCOUNT_SID!;
  const body = new URLSearchParams({ To: phone, Body: `Your ${config.appName} verification code is ${code}. It is valid for 10 minutes.` });
  if (process.env.TWILIO_MESSAGING_SERVICE_SID) body.set('MessagingServiceSid', process.env.TWILIO_MESSAGING_SERVICE_SID);
  else body.set('From', process.env.TWILIO_FROM || '');
  const res = await timedFetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });
  if (!res.ok) throw new Error(`Twilio ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}`);
}
