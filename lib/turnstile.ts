/**
 * Cloudflare Turnstile (free CAPTCHA alternative) - stops bots from mass-requesting OTP e-mails / SMS.
 * Active only when TURNSTILE_SECRET_KEY is set; the browser widget needs NEXT_PUBLIC_TURNSTILE_SITE_KEY.
 */
const tsSecret = () => (process.env.TURNSTILE_SECRET_KEY || '').trim();
const tsSiteKey = () => (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '').trim();

export const turnstileEnabled = () => Boolean(tsSecret());
export const turnstileSiteKey = (): string | null => tsSiteKey() || null;
export const turnstileConfigured = () => Boolean(tsSecret() && tsSiteKey());

export function requestHost(headers: Headers): string {
  const raw = headers.get('x-forwarded-host') || headers.get('host') || '';
  return raw.split(',')[0].trim().toLowerCase().split(':')[0];
}

export interface TurnstileVerifyOpts {
  ip?: string;
  expectedHost?: string;
  expectedAction?: string;
}

export async function verifyTurnstile(token: unknown, ipOrOpts?: string | TurnstileVerifyOpts): Promise<boolean> {
  const opts: TurnstileVerifyOpts = typeof ipOrOpts === 'string' ? { ip: ipOrOpts } : ipOrOpts || {};
  const secret = tsSecret();
  const siteKey = tsSiteKey();

  // Fail closed in production if Turnstile is only half-configured (secret without site key or site key without secret).
  if (process.env.NODE_ENV === 'production' && Boolean(secret) !== Boolean(siteKey)) {
    console.error('Turnstile configuration incomplete: both TURNSTILE_SECRET_KEY and NEXT_PUBLIC_TURNSTILE_SITE_KEY are required');
    return false;
  }

  if (!secret) return true;
  if (typeof token !== 'string') return false;
  const cleanToken = token.trim();
  if (cleanToken.length < 10 || cleanToken.length > 2048 || /\s/.test(cleanToken)) return false;

  try {
    const body = new URLSearchParams({ secret, response: cleanToken });
    if (opts.ip && opts.ip !== 'unknown') body.set('remoteip', opts.ip);
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 5000);
    let res: Response;
    try {
      res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body,
        signal: ctl.signal,
        cache: 'no-store',
      });
    } finally {
      clearTimeout(t);
    }
    if (!res.ok) return false;
    const data = (await res.json().catch(() => null)) as { success?: boolean; hostname?: string; action?: string } | null;
    if (!data || data.success !== true) return false;

    const expectedHost = (opts.expectedHost || '').trim().toLowerCase();
    if (expectedHost && expectedHost !== 'localhost' && expectedHost !== '127.0.0.1') {
      if (typeof data.hostname !== 'string' || data.hostname.trim().toLowerCase() !== expectedHost) {
        return false;
      }
    }
    if (opts.expectedAction) {
      if (typeof data.action !== 'string' || data.action !== opts.expectedAction) {
        return false;
      }
    }
    return true;
  } catch (e) {
    console.error('Turnstile verification failed to run', e instanceof Error ? e.name : 'Error');
    return false; // fail closed: no CAPTCHA proof => no OTP
  }
}
