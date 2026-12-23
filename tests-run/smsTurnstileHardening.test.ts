import assert from 'node:assert/strict';

/**
 * Zero-DB isolated security & reliability test suite for Phase D.2B.4
 * (MSG91/SMS provider, OTP locking/replay/expiry/attempt limits, Turnstile).
 * Injects an in-memory mock onto globalThis.prisma BEFORE importing routes/libs.
 */

type OtpRow = {
  id: string;
  purpose: string;
  channel: string;
  target: string;
  userId: string | null;
  codeHash: string;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  createdAt: Date;
};

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err: unknown) {
    failed++;
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    console.error(`  FAIL  ${name}\n      ${msg}`);
  }
}

async function main() {
  console.log('\n=== Phase D.2B.4 MSG91 + Turnstile Security & Reliability Tests ===');

  const otpRows: OtpRow[] = [];
  const rlCounts = new Map<string, number>();
  const lockCalls: string[] = [];
  let seq = 1;
  let forceSessionUser: {
    id: string;
    email: string;
    name: string | null;
    phone: string | null;
    codBlocked: boolean;
    codFailures: number;
    marketingOptIn: boolean;
    isBlocked: boolean;
    deletedAt: Date | null;
    createdAt: Date;
  } | null = null;

  const makeTx = () => ({
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      void strings;
      lockCalls.push(String(values[0] || 'lock'));
      return 1;
    },
    otpChallenge: {
      findFirst: async ({ where }: { where: { target: string; purpose: string; userId?: string } }) => {
        const list = otpRows
          .filter(
            (r) =>
              r.target === where.target &&
              r.purpose === where.purpose &&
              (where.userId === undefined || r.userId === where.userId)
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return list[0] ? { ...list[0] } : null;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { target?: string; purpose?: string; userId?: string | null; consumedAt?: null };
        data: { consumedAt?: Date };
      }) => {
        let count = 0;
        for (const r of otpRows) {
          if (where.target && r.target !== where.target) continue;
          if (where.purpose && r.purpose !== where.purpose) continue;
          if (where.userId !== undefined && r.userId !== where.userId) continue;
          if (where.consumedAt === null && r.consumedAt !== null) continue;
          if (data.consumedAt) r.consumedAt = data.consumedAt;
          count++;
        }
        return { count };
      },
      create: async ({ data }: { data: Partial<OtpRow> }) => {
        // Yield briefly inside lock so concurrent callers contend deterministically
        await new Promise((r) => setTimeout(r, 15));
        const row: OtpRow = {
          id: data.id || `otp_${seq++}`,
          purpose: data.purpose || 'LOGIN',
          channel: data.channel || 'EMAIL',
          target: data.target || '',
          userId: data.userId ?? null,
          codeHash: data.codeHash || '',
          attempts: 0,
          maxAttempts: data.maxAttempts ?? 5,
          expiresAt: data.expiresAt || new Date(Date.now() + 600_000),
          consumedAt: null,
          createdAt: new Date(),
        };
        otpRows.push(row);
        return row;
      },
    },
  });

  const lockWaiters = new Map<string, Promise<void>>();
  const mockPrisma = {
    $transaction: async <T>(fn: (tx: ReturnType<typeof makeTx>) => Promise<T>) => {
      // Queue transaction promises sequentially on a single in-memory critical section (matching pg_advisory_xact_lock semantics)
      const key = 'tx';
      const prev = lockWaiters.get(key) || Promise.resolve();
      let done!: () => void;
      const cur = new Promise<void>((r) => {
        done = r;
      });
      lockWaiters.set(key, prev.then(() => cur));
      await prev;
      try {
        return await fn(makeTx());
      } finally {
        done();
      }
    },
    $queryRaw: async (_strings: TemplateStringsArray, keyVal: unknown) => {
      const key = String(keyVal);
      const next = (rlCounts.get(key) || 0) + 1;
      rlCounts.set(key, next);
      return [{ count: next }];
    },
    otpChallenge: {
      findFirst: async ({
        where,
      }: {
        where: { target: string; purpose: string; consumedAt?: null; userId?: string };
      }) => {
        const list = otpRows
          .filter(
            (r) =>
              r.target === where.target &&
              r.purpose === where.purpose &&
              (where.consumedAt === undefined || r.consumedAt === where.consumedAt) &&
              (where.userId === undefined || r.userId === where.userId)
          )
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        return list[0] ? { ...list[0] } : null;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; consumedAt?: null; attempts?: { lt?: number } };
        data: { attempts?: { increment?: number }; consumedAt?: Date };
      }) => {
        const r = otpRows.find((x) => x.id === where.id);
        if (!r) return { count: 0 };
        if (where.consumedAt === null && r.consumedAt !== null) return { count: 0 };
        if (where.attempts?.lt !== undefined && !(r.attempts < where.attempts.lt)) return { count: 0 };
        if (data.attempts?.increment) r.attempts += data.attempts.increment;
        if (data.consumedAt) r.consumedAt = data.consumedAt;
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<OtpRow> }) => {
        const r = otpRows.find((x) => x.id === where.id);
        if (r) Object.assign(r, data);
        return r;
      },
    },
    user: {
      findUnique: async () => null,
    },
    session: {
      findUnique: async () =>
        forceSessionUser
          ? { id: 'sess_1', expires: new Date(Date.now() + 86400_000), lastSeenAt: new Date(), user: forceSessionUser }
          : null,
      update: async () => ({}),
    },
    verifiedPhone: {
      findUnique: async () => null,
    },
  };

  (globalThis as unknown as { prisma: unknown }).prisma = mockPrisma;
  (globalThis as unknown as { __hwSent: unknown[] }).__hwSent = [];

  const env = process.env as Record<string, string | undefined>;
  const origFetch = globalThis.fetch;

  const { ConfigError } = await import('@/lib/config');
  const { SESSION_COOKIE } = await import('@/lib/auth/session');
  const { sendOtpSms, smsProviderName, resolveMsg91Config } = await import('@/lib/notify/providers');
  const { issueOtp, verifyOtp } = await import('@/lib/auth/otp');
  const { verifyTurnstile, turnstileConfigured, turnstileSiteKey } = await import('@/lib/turnstile');
  const { POST: otpReqPOST } = await import('@/app/api/auth/otp/request/route');
  const { POST: codOtpReqPOST } = await import('@/app/api/cod/otp/request/route');
  const { GET: meGET } = await import('@/app/api/auth/me/route');

  const withEnv = async (patch: Record<string, string | undefined>, fn: () => Promise<void> | void) => {
    const prev: Record<string, string | undefined> = {};
    for (const k of Object.keys(patch)) {
      prev[k] = env[k];
      if (patch[k] === undefined) delete env[k];
      else env[k] = patch[k];
    }
    try {
      await fn();
    } finally {
      for (const k of Object.keys(patch)) {
        if (prev[k] === undefined) delete env[k];
        else env[k] = prev[k];
      }
    }
  };

  let fetchCalls: Array<{ url: string; headers: Record<string, string>; bodyText: string }> = [];
  let msg91Handler: (body: Record<string, unknown>) => Promise<Response> | Response = () =>
    new Response(JSON.stringify({ type: 'success', request_id: 'req_mock_1' }), { status: 200 });
  let turnstileHandler: (params: URLSearchParams) => Promise<Response> | Response = () =>
    new Response(JSON.stringify({ success: true, hostname: 'hidewood.in', action: 'login_otp' }), { status: 200 });

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) headers[k] = v;
    }
    const bodyText = init?.body ? String(init.body) : '';
    fetchCalls.push({ url, headers, bodyText });

    if (url === 'https://control.msg91.com/api/v5/flow') {
      return msg91Handler(JSON.parse(bodyText) as Record<string, unknown>);
    }
    if (url === 'https://challenges.cloudflare.com/turnstile/v0/siteverify') {
      return turnstileHandler(new URLSearchParams(bodyText));
    }
    throw new Error(`Blocked unexpected outbound request: ${url}`);
  };

  try {
    // ---------------------------------------------------------
    // 1. MSG91 / SMS PROVIDER HARDENING TESTS
    // ---------------------------------------------------------

    await test('MSG91 missing API key or template ID fails closed (no silent console fallback even outside production)', async () => {
      fetchCalls = [];
      for (const envCase of [
        { NODE_ENV: 'production', SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: undefined, MSG91_OTP_TEMPLATE_ID: 'tmpl_1' },
        { NODE_ENV: 'test', SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: '   ', MSG91_OTP_TEMPLATE_ID: 'tmpl_1' },
        { NODE_ENV: 'production', SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'auth_123', MSG91_OTP_TEMPLATE_ID: undefined },
        { NODE_ENV: 'test', SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'auth_123', MSG91_OTP_TEMPLATE_ID: '   ' },
        { NODE_ENV: 'test', SMS_PROVIDER: 'unknown-sms', MSG91_AUTH_KEY: 'auth_123', MSG91_OTP_TEMPLATE_ID: 'tmpl_1' },
        { NODE_ENV: 'production', SMS_PROVIDER: undefined, MSG91_AUTH_KEY: undefined, MSG91_OTP_TEMPLATE_ID: undefined },
      ]) {
        await withEnv(envCase, async () => {
          assert.equal(smsProviderName(), 'console');
          await assert.rejects(
            () => sendOtpSms('+919876543210', '123456'),
            (err: unknown) => err instanceof ConfigError
          );
        });
      }
      assert.equal(fetchCalls.length, 0);
    });

    await test('MSG91 rejects invalid MSG91_OTP_VAR and maps valid custom DLT variable accurately', async () => {
      fetchCalls = [];
      await withEnv(
        { NODE_ENV: 'production', SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'key_secret_99', MSG91_OTP_TEMPLATE_ID: 'dlt_tmpl_1', MSG91_OTP_VAR: 'bad var!' },
        async () => {
          assert.throws(() => resolveMsg91Config(), ConfigError);
          await assert.rejects(() => sendOtpSms('+919876543210', '482913'), ConfigError);
          assert.equal(fetchCalls.length, 0);
        }
      );

      await withEnv(
        { NODE_ENV: 'production', SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'key_secret_99', MSG91_OTP_TEMPLATE_ID: 'dlt_tmpl_1', MSG91_OTP_VAR: 'var1' },
        async () => {
          assert.equal(smsProviderName(), 'msg91');
          await sendOtpSms('98765 43210', '482913');
          assert.equal(fetchCalls.length, 1);
          assert.equal(fetchCalls[0].headers.authkey, 'key_secret_99');
          const sent = JSON.parse(fetchCalls[0].bodyText) as { template_id: string; recipients: Array<Record<string, string>> };
          assert.equal(sent.template_id, 'dlt_tmpl_1');
          assert.deepEqual(sent.recipients, [{ mobiles: '919876543210', var1: '482913' }]);
        }
      );
    });

    await test('MSG91 enforces Indian +91 mobile validation and 6-digit OTP format', async () => {
      fetchCalls = [];
      await withEnv(
        { NODE_ENV: 'production', SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'key_1', MSG91_OTP_TEMPLATE_ID: 'tmpl_1', MSG91_OTP_VAR: undefined },
        async () => {
          await assert.rejects(() => sendOtpSms('+14155551234', '123456'), /Indian \+91/);
          await assert.rejects(() => sendOtpSms('+911234567890', '123456'), /Indian \+91/);
          await assert.rejects(() => sendOtpSms('+919876543210', '12345'), /OTP format/);
          assert.equal(fetchCalls.length, 0);
        }
      );
    });

    await test('MSG91 timeout, non-2xx error, and secret/phone/OTP error redaction', async () => {
      fetchCalls = [];
      const authSecret = 'msg91_secret_token_do_not_leak';
      const otpCode = '739104';
      const phone = '+919876543210';

      await withEnv(
        { NODE_ENV: 'production', SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: authSecret, MSG91_OTP_TEMPLATE_ID: 'tmpl_1' },
        async () => {
          msg91Handler = () =>
            new Response(
              JSON.stringify({ type: 'error', message: `Failed authkey=${authSecret} sending ${otpCode} to ${phone}` }),
              { status: 400 }
            );
          await assert.rejects(
            () => sendOtpSms(phone, otpCode),
            (err: unknown) => {
              assert.ok(err instanceof Error);
              assert.equal(err.message.includes(authSecret), false, 'Auth key must be redacted');
              assert.equal(err.message.includes(otpCode), false, 'OTP must be redacted');
              assert.equal(err.message.includes('9876543210'), false, 'Raw phone must be masked');
              assert.match(err.message, /MSG91 400:/);
              return true;
            }
          );

          msg91Handler = () => {
            throw new DOMException('The operation was aborted due to timeout', 'AbortError');
          };
          await assert.rejects(() => sendOtpSms(phone, otpCode), /aborted|timeout/i);
        }
      );
      msg91Handler = () => new Response(JSON.stringify({ type: 'success' }), { status: 200 });
    });

    await test('OTP attempt limit, expiry, cross-account replay block, and concurrent resend serialization', async () => {
      otpRows.length = 0;
      await withEnv({ NODE_ENV: 'production', APP_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef' }, async () => {
        // Concurrent resend serialization: only 1 of 3 parallel requests succeeds
        const [r1, r2, r3] = await Promise.all([
          issueOtp({ purpose: 'COD_PHONE', channel: 'SMS', target: '+919876543210', userId: 'u_1' }),
          issueOtp({ purpose: 'COD_PHONE', channel: 'SMS', target: '+919876543210', userId: 'u_1' }),
          issueOtp({ purpose: 'COD_PHONE', channel: 'SMS', target: '+919876543210', userId: 'u_1' }),
        ]);
        const okIssued = [r1, r2, r3].filter((x): x is { ok: true; code: string; id: string } => x.ok);
        const throttled = [r1, r2, r3].filter((x): x is { ok: false; retryAfterSec: number } => !x.ok);
        assert.equal(okIssued.length, 1);
        assert.equal(throttled.length, 2);
        assert.equal(lockCalls.length >= 3, true);

        const issued = okIssued[0];
        // Cross-account replay must fail
        const crossUser = await verifyOtp({ purpose: 'COD_PHONE', target: '+919876543210', code: issued.code, userId: 'u_attacker' });
        assert.equal(crossUser.ok, false);

        // 5 wrong attempts exhaust MAX_ATTEMPTS -> TOO_MANY even with right code afterward
        for (let i = 0; i < 5; i++) {
          const wrong = await verifyOtp({ purpose: 'COD_PHONE', target: '+919876543210', code: '000000', userId: 'u_1' });
          assert.equal(wrong.ok, false);
        }
        const lockedOut = await verifyOtp({ purpose: 'COD_PHONE', target: '+919876543210', code: issued.code, userId: 'u_1' });
        assert.equal(lockedOut.ok, false);
        if (!lockedOut.ok) assert.equal(lockedOut.reason, 'TOO_MANY');

        // Expired challenge check
        otpRows[0].consumedAt = null;
        otpRows[0].attempts = 0;
        otpRows[0].expiresAt = new Date(Date.now() - 1000);
        const expired = await verifyOtp({ purpose: 'COD_PHONE', target: '+919876543210', code: issued.code, userId: 'u_1' });
        assert.equal(expired.ok, false);
        if (!expired.ok) assert.equal(expired.reason, 'EXPIRED');

        // Valid single-use consumption + replay rejection
        otpRows[0].expiresAt = new Date(Date.now() + 600_000);
        const good = await verifyOtp({ purpose: 'COD_PHONE', target: '+919876543210', code: issued.code, userId: 'u_1' });
        assert.equal(good.ok, true);
        const replay = await verifyOtp({ purpose: 'COD_PHONE', target: '+919876543210', code: issued.code, userId: 'u_1' });
        assert.equal(replay.ok, false);
      });
    });

    // ---------------------------------------------------------
    // 2. TURNSTILE HARDENING TESTS
    // ---------------------------------------------------------

    await test('Turnstile validates partial config in production and reports parity in /api/auth/me', async () => {
      fetchCalls = [];
      const errors: string[] = [];
      const origErr = console.error;
      console.error = (...a: unknown[]) => errors.push(a.map(String).join(' '));
      try {
        await withEnv({ NODE_ENV: 'production', TURNSTILE_SECRET_KEY: 'ts_secret_123456', NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined }, async () => {
          assert.equal(turnstileConfigured(), false);
          assert.equal(turnstileSiteKey(), null);
          const meRes = await meGET(new Request('https://hidewood.in/api/auth/me'));
          const meBody = (await meRes.json()) as { captchaSiteKey: string | null };
          assert.equal(meBody.captchaSiteKey, null);
          // Must fail closed even if a token string is sent while half-configured in prod
          assert.equal(await verifyTurnstile('0123456789abcdef', { ip: '1.2.3.4', expectedHost: 'hidewood.in' }), false);
          assert.equal(fetchCalls.length, 0);
          assert.equal(errors.some((e) => e.includes('ts_secret_123456')), false, 'Secret must not leak in logs');
        });
      } finally {
        console.error = origErr;
      }
    });

    await test('Turnstile rejects missing/malformed/invalid/expired tokens, wrong host, wrong action, non-2xx, and timeout without logging tokens', async () => {
      fetchCalls = [];
      const secret = 'ts_secret_very_private_987';
      const siteKey = '0x4AAAAAA_sitekey';
      const rawToken = 'tok_raw_secret_value_0123456789';
      const logs: string[] = [];
      const origErr = console.error;
      console.error = (...a: unknown[]) => logs.push(a.map(String).join(' '));

      try {
        await withEnv({ NODE_ENV: 'production', TURNSTILE_SECRET_KEY: secret, NEXT_PUBLIC_TURNSTILE_SITE_KEY: siteKey }, async () => {
          // Malformed/missing client tokens fail locally with 0 siteverify calls
          for (const badTok of [undefined, null, '', 'short', 'tok with spaces 123', 12345]) {
            assert.equal(await verifyTurnstile(badTok, { ip: '1.2.3.4' }), false);
          }
          assert.equal(fetchCalls.length, 0);

          // Rejected / expired by Cloudflare
          turnstileHandler = () => new Response(JSON.stringify({ success: false, 'error-codes': ['timeout-or-duplicate'] }), { status: 200 });
          assert.equal(await verifyTurnstile(rawToken, { ip: '1.2.3.4', expectedHost: 'hidewood.in', expectedAction: 'login_otp' }), false);

          // Invalid hostname mismatch
          turnstileHandler = () => new Response(JSON.stringify({ success: true, hostname: 'attacker.example', action: 'login_otp' }), { status: 200 });
          assert.equal(await verifyTurnstile(rawToken, { ip: '1.2.3.4', expectedHost: 'hidewood.in', expectedAction: 'login_otp' }), false);

          // Invalid action mismatch (cross-flow token replay)
          turnstileHandler = () => new Response(JSON.stringify({ success: true, hostname: 'hidewood.in', action: 'login_otp' }), { status: 200 });
          assert.equal(await verifyTurnstile(rawToken, { ip: '1.2.3.4', expectedHost: 'hidewood.in', expectedAction: 'cod_otp' }), false);

          // Non-2xx siteverify failure
          turnstileHandler = () => new Response(JSON.stringify({ success: true }), { status: 502 });
          assert.equal(await verifyTurnstile(rawToken, { ip: '1.2.3.4', expectedHost: 'hidewood.in', expectedAction: 'login_otp' }), false);

          // Timeout / network failure
          turnstileHandler = () => {
            throw new Error(`network failure ${rawToken}`);
          };
          assert.equal(await verifyTurnstile(rawToken, { ip: '1.2.3.4', expectedHost: 'hidewood.in', expectedAction: 'login_otp' }), false);

          // Valid matching response passes
          turnstileHandler = () => new Response(JSON.stringify({ success: true, hostname: 'hidewood.in', action: 'login_otp' }), { status: 200 });
          assert.equal(await verifyTurnstile(rawToken, { ip: '1.2.3.4', expectedHost: 'hidewood.in', expectedAction: 'login_otp' }), true);

          assert.equal(logs.some((l) => l.includes(secret) || l.includes(rawToken)), false, 'Turnstile secret and raw token must never appear in logs');
        });
      } finally {
        console.error = origErr;
      }
    });

    await test('OTP and COD OTP endpoints enforce Turnstile action/hostname and fail closed with 400 { captcha: true }', async () => {
      otpRows.length = 0;
      rlCounts.clear();
      fetchCalls = [];

      const secret = 'ts_secret_route_test';
      const siteKey = '0x4AAAAAA_route_sitekey';

      await withEnv(
        {
          NODE_ENV: 'production',
          TURNSTILE_SECRET_KEY: secret,
          NEXT_PUBLIC_TURNSTILE_SITE_KEY: siteKey,
          APP_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
          SMS_PROVIDER: 'msg91',
          MSG91_AUTH_KEY: 'msg91_key_1',
          MSG91_OTP_TEMPLATE_ID: 'tmpl_1',
          INDIA_HOSTS: 'hidewood.in',
        },
        async () => {
          // 1. Login OTP rejects missing token
          const rNoTok = await otpReqPOST(
            new Request('https://hidewood.in/api/auth/otp/request', {
              method: 'POST',
              headers: { host: 'hidewood.in', 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
              body: JSON.stringify({ email: 'buyer@example.com' }),
            })
          );
          assert.equal(rNoTok.status, 400);
          assert.equal((await rNoTok.json()).captcha, true);

          // 2. Login OTP rejects cross-flow cod_otp token
          turnstileHandler = () => new Response(JSON.stringify({ success: true, hostname: 'hidewood.in', action: 'cod_otp' }), { status: 200 });
          const rWrongAct = await otpReqPOST(
            new Request('https://hidewood.in/api/auth/otp/request', {
              method: 'POST',
              headers: { host: 'hidewood.in', 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
              body: JSON.stringify({ email: 'buyer@example.com', turnstileToken: 'valid_len_token_abc' }),
            })
          );
          assert.equal(rWrongAct.status, 400);
          assert.equal((await rWrongAct.json()).captcha, true);

          // 3. COD OTP enforces cod_otp action & MSG91 delivery when valid
          forceSessionUser = {
            id: 'u_cod_1',
            email: 'buyer@example.com',
            name: 'Buyer',
            phone: null,
            codBlocked: false,
            codFailures: 0,
            marketingOptIn: false,
            isBlocked: false,
            deletedAt: null,
            createdAt: new Date(),
          };
          turnstileHandler = () => new Response(JSON.stringify({ success: true, hostname: 'hidewood.in', action: 'login_otp' }), { status: 200 });
          const rCodWrongAct = await codOtpReqPOST(
            new Request('https://hidewood.in/api/cod/otp/request', {
              method: 'POST',
              headers: {
                host: 'hidewood.in',
                cookie: `${SESSION_COOKIE}=dummy_tok_0123456789abcdef012345`,
                'content-type': 'application/json',
                'x-forwarded-for': '203.0.113.12',
              },
              body: JSON.stringify({ phone: '9876543210', turnstileToken: 'valid_len_token_abc' }),
            })
          );
          assert.equal(rCodWrongAct.status, 400);
          assert.equal((await rCodWrongAct.json()).captcha, true);

          turnstileHandler = () => new Response(JSON.stringify({ success: true, hostname: 'hidewood.in', action: 'cod_otp' }), { status: 200 });
          msg91Handler = () => new Response(JSON.stringify({ type: 'success' }), { status: 200 });
          const rCodOk = await codOtpReqPOST(
            new Request('https://hidewood.in/api/cod/otp/request', {
              method: 'POST',
              headers: {
                host: 'hidewood.in',
                cookie: `${SESSION_COOKIE}=dummy_tok_0123456789abcdef012345`,
                'content-type': 'application/json',
                'x-forwarded-for': '203.0.113.13',
              },
              body: JSON.stringify({ phone: '9876543210', turnstileToken: 'valid_len_token_cod' }),
            })
          );
          assert.equal(rCodOk.status, 200);
          assert.equal(fetchCalls.some((c) => c.url === 'https://control.msg91.com/api/v5/flow'), true);
        }
      );
    });
  } finally {
    globalThis.fetch = origFetch;
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  assert.equal(passed + failed, 8, `Expected all 8 tests to execute, got ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

let mainDone = false;
process.on('beforeExit', () => {
  if (!mainDone) {
    console.error('Test runner drained before main() completed');
    process.exit(1);
  }
});

main()
  .then(() => {
    mainDone = true;
  })
  .catch((err) => {
    mainDone = true;
    console.error(err);
    process.exit(1);
  });
