import { config, ConfigError } from '../config';
import { maskEmail, maskPhone } from '../security';
import { normalizeIndianPhone } from '../validate';

/**
 * Delivery providers.
 *  E-mail : Resend (RESEND_API_KEY)                 - everything else logs to the console in development only
 *  SMS    : MSG91 (India, DLT template) or Twilio   - everything else logs to the console in development only
 * In production a missing provider is an ERROR (never a silent "success"), so a broken setup is visible at once.
 */
declare global {
  var __hwSent: { kind: 'email' | 'sms'; to: string; subject?: string; text: string; at: number }[] | undefined;
}

const isProd = () => process.env.NODE_ENV === 'production';
const EMAIL_ADDR_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]{2,}$/;

function record(kind: 'email' | 'sms', to: string, text: string, subject?: string) {
  const list = (globalThis.__hwSent ||= []);
  list.push({ kind, to, subject, text, at: Date.now() });
  if (list.length > 200) list.shift();
}

export function isValidEmailAddress(raw: string): boolean {
  const s = (raw || '').trim();
  return s.length > 3 && s.length <= 254 && !/[\r\n]/.test(s) && EMAIL_ADDR_RE.test(s);
}

/** Parses `"Name <user@domain>"` or `"user@domain"` safely, rejecting header-injection characters. */
export function parseSenderAddress(raw: string): { formatted: string; address: string } | null {
  const s = (raw || '').trim();
  if (!s || /[\r\n,]/.test(s)) return null;
  const angled = /^([^<>]*?)\s*<([^<>]+)>$/.exec(s);
  if (angled) {
    const name = angled[1].replace(/\s+/g, ' ').trim();
    const addr = angled[2].trim();
    if (!isValidEmailAddress(addr)) return null;
    return { formatted: name ? `${name} <${addr}>` : addr, address: addr };
  }
  if (!isValidEmailAddress(s)) return null;
  return { formatted: s, address: s };
}

const isSandboxResendAddress = (address: string) => {
  const domain = address.toLowerCase().split('@')[1] || '';
  return domain === 'resend.dev' || domain.endsWith('.resend.dev');
};

/** Resolves and validates the Resend sender; rejects missing or resend.dev sandbox senders in production. */
export function resolveEmailFrom(): string {
  const raw = (process.env.EMAIL_FROM || '').trim();
  if (!raw) {
    if (isProd()) {
      throw new ConfigError('E-mail sender is not configured (set EMAIL_FROM to a verified sender address)');
    }
    return `${config.appName} <onboarding@resend.dev>`;
  }
  const parsed = parseSenderAddress(raw);
  if (!parsed) {
    throw new ConfigError('EMAIL_FROM is invalid (expected "Name <sender@domain>" or "sender@domain")');
  }
  if (isProd() && isSandboxResendAddress(parsed.address)) {
    throw new ConfigError('EMAIL_FROM cannot use resend.dev in production (configure your own verified sending domain)');
  }
  return parsed.formatted;
}

export function emailSenderConfigured(): boolean {
  const raw = (process.env.EMAIL_FROM || '').trim();
  if (!raw) return false;
  const parsed = parseSenderAddress(raw);
  if (!parsed) return false;
  if (isProd() && isSandboxResendAddress(parsed.address)) return false;
  return true;
}

export function sanitizeProviderError(raw: string, extras: { otp?: string } = {}): string {
  let out = String(raw || '')
    .replace(/\bre_[A-Za-z0-9_]+\b/g, '[redacted-key]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/(?:authkey|api[_-]?key|token|secret)\s*[:=]\s*[^\s,;]+/gi, '[redacted-cred]')
    .replace(/\bAC[a-f0-9]{32}\b/gi, '[redacted-sid]')
    .replace(/(?:\+?91)?[6-9]\d{9}\b/g, (ph) => maskPhone(ph))
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (em) => maskEmail(em));
  if (extras.otp && extras.otp.length >= 4) {
    out = out.split(extras.otp).join('[redacted-otp]');
  }
  return out.slice(0, 200);
}

const MSG91_VAR_RE = /^[A-Za-z0-9_]{1,32}$/;
const E164_RE = /^\+[1-9]\d{6,14}$/;

export function resolveMsg91Config(): { authKey: string; templateId: string; otpVar: string } {
  const authKey = (process.env.MSG91_AUTH_KEY || '').trim();
  const templateId = (process.env.MSG91_OTP_TEMPLATE_ID || '').trim();
  const rawVar = process.env.MSG91_OTP_VAR === undefined ? 'OTP' : process.env.MSG91_OTP_VAR.trim();
  if (!authKey) throw new ConfigError('MSG91_AUTH_KEY is not configured');
  if (!templateId) throw new ConfigError('MSG91_OTP_TEMPLATE_ID is not configured');
  if (!MSG91_VAR_RE.test(rawVar)) throw new ConfigError('MSG91_OTP_VAR must be 1-32 alphanumeric or underscore characters');
  return { authKey, templateId, otpVar: rawVar };
}

export function resolveTwilioConfig(): { sid: string; token: string; serviceSid: string; from: string } {
  const sid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const token = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const serviceSid = (process.env.TWILIO_MESSAGING_SERVICE_SID || '').trim();
  const from = (process.env.TWILIO_FROM || '').trim();
  if (!sid || !token) throw new ConfigError('Twilio credentials (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN) are not configured');
  if (!serviceSid && !from) throw new ConfigError('Twilio sender (TWILIO_MESSAGING_SERVICE_SID or TWILIO_FROM) is not configured');
  return { sid, token, serviceSid, from };
}

export const emailProviderName = () => ((process.env.RESEND_API_KEY || '').trim() ? 'resend' : 'console');
export const smsProviderName = () => {
  const selected = (process.env.SMS_PROVIDER || '').trim().toLowerCase();
  if (selected === 'msg91') {
    try {
      resolveMsg91Config();
      return 'msg91';
    } catch {
      return 'console';
    }
  }
  if (selected === 'twilio') {
    try {
      resolveTwilioConfig();
      return 'twilio';
    } catch {
      return 'console';
    }
  }
  return 'console';
};

export function inspectSmsConfig(): {
  ok: boolean;
  provider: 'msg91' | 'twilio' | 'console' | 'invalid';
  label: string;
} {
  const selected = (process.env.SMS_PROVIDER || '').trim().toLowerCase();
  if (!selected) {
    return { ok: false, provider: 'console', label: 'SMS sending (console - not configured)' };
  }
  if (selected === 'msg91') {
    try {
      resolveMsg91Config();
      return { ok: true, provider: 'msg91', label: 'SMS sending (msg91)' };
    } catch {
      return { ok: false, provider: 'msg91', label: 'SMS sending (msg91 - misconfigured)' };
    }
  }
  if (selected === 'twilio') {
    try {
      resolveTwilioConfig();
      return { ok: true, provider: 'twilio', label: 'SMS sending (twilio)' };
    } catch {
      return { ok: false, provider: 'twilio', label: 'SMS sending (twilio - misconfigured)' };
    }
  }
  return { ok: false, provider: 'invalid', label: 'SMS sending (unsupported provider)' };
}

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
  const to = (m.to || '').trim();
  if (!isValidEmailAddress(to) || to.toLowerCase().endsWith('@erased.invalid')) {
    throw new Error('Recipient e-mail address is missing or invalid');
  }
  const subject = (m.subject || '(no subject)').replace(/[\r\n]+/g, ' ').trim() || '(no subject)';

  if (emailProviderName() === 'console') {
    if (isProd()) throw new ConfigError('E-mail provider is not configured (set RESEND_API_KEY)');
    console.log(`[email → ${to}] ${subject}\n${m.text}\n`);
    record('email', to, m.text, subject);
    return { id: 'console' };
  }

  const from = resolveEmailFrom();
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const rawReplyTo = (process.env.EMAIL_REPLY_TO || config.seller.email || '').trim();
  const parsedReplyTo = rawReplyTo ? parseSenderAddress(rawReplyTo) : null;

  const res = await timedFetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(m.idempotencyKey ? { 'Idempotency-Key': m.idempotencyKey } : {}),
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text: m.text,
      html: m.html,
      ...(parsedReplyTo ? { reply_to: parsedReplyTo.formatted } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${sanitizeProviderError(await res.text().catch(() => ''))}`);
  const data = (await res.json().catch(() => ({}))) as { id?: string };
  return { id: data.id };
}

/** Sends the one-time code by SMS. `phone` is normalized (+91... for India/MSG91). */
export async function sendOtpSms(phone: string, code: string): Promise<void> {
  const cleanCode = String(code || '').trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error('Invalid OTP format');
  }

  const selected = (process.env.SMS_PROVIDER || '').trim().toLowerCase();
  if (!selected) {
    if (isProd()) throw new ConfigError('SMS provider is not configured (set SMS_PROVIDER=msg91|twilio and its keys)');
    const cleanPhone = String(phone || '').trim();
    if (!E164_RE.test(cleanPhone)) throw new Error('Invalid phone number');
    console.log(`[sms → ${cleanPhone}] Your ${config.appName} verification code is ${cleanCode}`);
    record('sms', cleanPhone, `Your ${config.appName} verification code is ${cleanCode}`);
    return;
  }

  if (selected === 'msg91') {
    const { authKey, templateId, otpVar } = resolveMsg91Config();
    const indian = normalizeIndianPhone(phone);
    if (!indian) throw new Error('MSG91 SMS requires a valid Indian +91 mobile number');
    // MSG91 Flow API: the DLT-approved template contains a variable (e.g. ##OTP##) filled by otpVar.
    const res = await timedFetch('https://control.msg91.com/api/v5/flow', {
      method: 'POST',
      headers: { authkey: authKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        template_id: templateId,
        short_url: '0',
        recipients: [{ mobiles: indian.replace(/^\+/, ''), [otpVar]: cleanCode }],
      }),
    });
    const rawText = await res.text().catch(() => '');
    let data: { type?: string; message?: string } = {};
    try {
      data = rawText ? (JSON.parse(rawText) as { type?: string; message?: string }) : {};
    } catch {}
    if (!res.ok || data.type === 'error') {
      throw new Error(`MSG91 ${res.status}: ${sanitizeProviderError(String(data.message || rawText || 'send failed'), { otp: cleanCode })}`);
    }
    return;
  }

  if (selected === 'twilio') {
    const { sid, token, serviceSid, from } = resolveTwilioConfig();
    const cleanPhone = normalizeIndianPhone(phone) || String(phone || '').trim();
    if (!E164_RE.test(cleanPhone)) throw new Error('Invalid phone number');
    const body = new URLSearchParams({ To: cleanPhone, Body: `Your ${config.appName} verification code is ${cleanCode}. It is valid for 10 minutes.` });
    if (serviceSid) body.set('MessagingServiceSid', serviceSid);
    else body.set('From', from);
    const res = await timedFetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`Twilio ${res.status}: ${sanitizeProviderError(await res.text().catch(() => ''), { otp: cleanCode })}`);
    }
    return;
  }

  throw new ConfigError('SMS_PROVIDER is invalid (expected msg91 or twilio)');
}
