/**
 * Cloudflare Turnstile (free CAPTCHA alternative) - stops bots from mass-requesting OTP e-mails / SMS.
 * Active only when TURNSTILE_SECRET_KEY is set; the browser widget needs NEXT_PUBLIC_TURNSTILE_SITE_KEY.
 */
export const turnstileEnabled = () => Boolean(process.env.TURNSTILE_SECRET_KEY);

export async function verifyTurnstile(token: unknown, ip?: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (typeof token !== 'string' || token.length < 10 || token.length > 2048) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== 'unknown') body.set('remoteip', ip);
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 5000);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
      signal: ctl.signal,
      cache: 'no-store',
    });
    clearTimeout(t);
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch (e) {
    console.error('Turnstile verification failed to run', (e as Error)?.message);
    return false; // fail closed: no CAPTCHA proof => no OTP
  }
}
