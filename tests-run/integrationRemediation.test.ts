import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';

/**
 * Pure zero-DB isolated test suite for Phase D.2B.8A (INT-01, INT-02, INT-03).
 * Uses in-memory Prisma mocks and mocked fetch; makes zero database or network calls.
 */

type NotifRow = {
  id: string;
  channel: string;
  to: string;
  template: string;
  subject: string | null;
  body: string;
  html: string | null;
  status: string;
  attempts: number;
  nextAttemptAt: Date;
  sentAt: Date | null;
  lastError: string | null;
  providerId: string | null;
  dedupeKey: string | null;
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
  console.log('\n=== Phase D.2B.8A Targeted Integration Remediation Tests (INT-01/02/03) ===');

  const notifRows: NotifRow[] = [];
  let activeMaintLock: Date | null = null;
  let orderQueryCount = 0;
  let cleanupCount = 0;
  let fxCheckCount = 0;

  const mockPrisma = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join(' ');
      if (sql.includes('INSERT INTO "RateLimit"') && sql.includes('RETURNING "resetAt"')) {
        if (!activeMaintLock) {
          activeMaintLock = new Date(Date.now() + 110_000);
          return [{ resetAt: activeMaintLock }];
        }
        return [];
      }
      if (sql.includes('SELECT count')) {
        return [{ count: 1 }];
      }
      return [{ ok: 1 }];
    },
    $executeRaw: async () => {
      activeMaintLock = null;
      return 1;
    },
    rateLimit: {
      findUnique: async () => null,
      upsert: async () => ({ key: 'rl', count: 1, resetAt: new Date(Date.now() + 60_000) }),
      deleteMany: async () => {
        cleanupCount++;
        return { count: 0 };
      },
    },
    notification: {
      findMany: async ({
        where,
        take,
      }: {
        where: { status?: { in: string[] }; nextAttemptAt?: { lte: Date }; id?: { in: string[] } };
        take?: number;
      }) => {
        const list = notifRows
          .filter((r) => {
            if (where.status?.in && !where.status.in.includes(r.status)) return false;
            if (where.nextAttemptAt?.lte && r.nextAttemptAt > where.nextAttemptAt.lte) return false;
            if (where.id?.in && !where.id.in.includes(r.id)) return false;
            return true;
          })
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        return (typeof take === 'number' ? list.slice(0, take) : list).map((r) => ({ ...r }));
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; status?: { in: string[] }; nextAttemptAt?: { lte: Date } };
        data: { nextAttemptAt?: Date; attempts?: { increment?: number } };
      }) => {
        const r = notifRows.find((x) => x.id === where.id);
        if (!r) return { count: 0 };
        if (where.status?.in && !where.status.in.includes(r.status)) return { count: 0 };
        if (where.nextAttemptAt?.lte && r.nextAttemptAt > where.nextAttemptAt.lte) return { count: 0 };
        if (data.nextAttemptAt) r.nextAttemptAt = data.nextAttemptAt;
        if (data.attempts?.increment) r.attempts += data.attempts.increment;
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<NotifRow> }) => {
        const r = notifRows.find((x) => x.id === where.id);
        if (!r) throw new Error('Notif not found');
        Object.assign(r, data);
        return { ...r };
      },
      count: async () => notifRows.length,
      deleteMany: async () => {
        cleanupCount++;
        return { count: 0 };
      },
    },
    order: {
      findMany: async () => {
        orderQueryCount++;
        return [];
      },
      count: async () => 0,
    },
    refund: { count: async () => 0 },
    returnRequest: { count: async () => 0 },
    fxRate: {
      findFirst: async () => {
        fxCheckCount++;
        return { fetchedAt: new Date() };
      },
      findMany: async () => [],
    },
    otpChallenge: {
      deleteMany: async () => {
        cleanupCount++;
        return { count: 0 };
      },
    },
    session: {
      deleteMany: async () => {
        cleanupCount++;
        return { count: 0 };
      },
    },
    webhookEvent: {
      deleteMany: async () => {
        cleanupCount++;
        return { count: 0 };
      },
    },
    auditLog: {
      findUnique: async () => ({ id: 'cron:last', createdAt: new Date(), meta: { ok: true } }),
      findMany: async () => [],
      upsert: async () => ({ id: 'cron:last' }),
    },
  };

  (globalThis as unknown as { prisma: unknown }).prisma = mockPrisma;
  (globalThis as unknown as { __hwSent: unknown[] }).__hwSent = [];

  const env = process.env as Record<string, string | undefined>;
  const origFetch = globalThis.fetch;
  const origEnvSnapshot = {
    NODE_ENV: env.NODE_ENV,
    APP_SECRET: env.APP_SECRET,
    ADMIN_PASSWORD: env.ADMIN_PASSWORD,
    ADMIN_SESSION_SECRET: env.ADMIN_SESSION_SECRET,
    CRON_SECRET: env.CRON_SECRET,
    RESEND_API_KEY: env.RESEND_API_KEY,
    EMAIL_FROM: env.EMAIL_FROM,
    SMS_PROVIDER: env.SMS_PROVIDER,
    MSG91_AUTH_KEY: env.MSG91_AUTH_KEY,
    MSG91_OTP_TEMPLATE_ID: env.MSG91_OTP_TEMPLATE_ID,
    MSG91_OTP_VAR: env.MSG91_OTP_VAR,
    TWILIO_ACCOUNT_SID: env.TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN: env.TWILIO_AUTH_TOKEN,
    TWILIO_MESSAGING_SERVICE_SID: env.TWILIO_MESSAGING_SERVICE_SID,
    TWILIO_FROM: env.TWILIO_FROM,
    NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: env.CLOUDINARY_API_SECRET,
  };

  env.ADMIN_PASSWORD = 'super-secure-admin-pass-1234';
  env.ADMIN_SESSION_SECRET = 'test-admin-session-secret-more-than-32-chars-0001';
  env.APP_SECRET = 'test-app-secret-with-more-than-thirty-two-bytes-0001';

  let fetchCalls: Array<{ url: string; idempotencyKey?: string; body: Record<string, unknown> }> = [];
  let emailResponder: (idx: number) => Promise<Response> | Response = (idx) =>
    new Response(JSON.stringify({ id: `re_mock_${idx}` }), { status: 200, headers: { 'content-type': 'application/json' } });

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== 'https://api.resend.com/emails') {
      throw new Error(`Unexpected outbound fetch in isolated suite: ${url}`);
    }
    const headers = new Headers(init?.headers || {});
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const idx = fetchCalls.length + 1;
    fetchCalls.push({ url, idempotencyKey: headers.get('Idempotency-Key') || undefined, body });
    return emailResponder(idx);
  };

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

  const { createAdminSession, adminCookieName } = await import('@/lib/adminAuth');
  const { processOutbox } = await import('@/lib/notify/outbox');
  const { runMaintenance } = await import('@/lib/maintenance');
  const { GET: cronGET } = await import('@/app/api/cron/maintenance/route');
  const { GET: systemGET } = await import('@/app/api/admin/system/route');
  const { ConfigError } = await import('@/lib/config');
  const { inspectSmsConfig, sendOtpSms } = await import('@/lib/notify/providers');
  const { inspectCloudinaryConfig } = await import('@/lib/cloudinary');

  const seedNotifications = (count: number) => {
    notifRows.length = 0;
    const base = Date.now() - 60_000;
    for (let i = 1; i <= count; i++) {
      notifRows.push({
        id: `notif_budget_${i}`,
        channel: 'EMAIL',
        to: `buyer${i}@example.com`,
        template: 'order_placed',
        subject: `Order #${i}`,
        body: `Body ${i}`,
        html: null,
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: new Date(base + i * 1000),
        sentAt: null,
        lastError: null,
        providerId: null,
        dedupeKey: `budget:${i}`,
        createdAt: new Date(base + i * 1000),
      });
    }
  };

  const callSystem = async () => {
    const sess = createAdminSession();
    assert.ok(sess, 'Expected admin session');
    const req = new NextRequest('https://hidewood.in/api/admin/system', {
      method: 'GET',
      headers: { cookie: `${adminCookieName()}=${sess.value}` },
    });
    const res = await systemGET(req);
    assert.equal(res.status, 200);
    return (await res.json()) as {
      checks: Array<{ id: string; label: string; ok: boolean; required: boolean; hint: string }>;
    };
  };

  try {
    // ---------------------------------------------------------
    // INT-01 TESTS (5 required scenarios)
    // ---------------------------------------------------------

    await test('INT-01 (1/5): normal outbox processing within budget sends all queued emails cleanly', async () => {
      seedNotifications(3);
      fetchCalls = [];
      emailResponder = (idx) =>
        new Response(JSON.stringify({ id: `re_ok_${idx}` }), { status: 200, headers: { 'content-type': 'application/json' } });

      await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: 're_test_mock_1', EMAIL_FROM: 'Hidewood <orders@hidewood.in>' }, async () => {
        const res = await processOutbox({ limit: 10, budgetMs: 5000, paceMs: 5 });
        assert.deepEqual(res, { sent: 3, failed: 0, dead: 0 });
        assert.equal(fetchCalls.length, 3);
        assert.equal(notifRows.every((r) => r.status === 'SENT' && r.attempts === 1), true);
      });
    });

    await test('INT-01 (2/5): budget exhaustion stops claiming remaining notifications and lets maintenance run remaining steps', async () => {
      seedNotifications(5);
      fetchCalls = [];
      activeMaintLock = null;
      orderQueryCount = 0;
      fxCheckCount = 0;
      cleanupCount = 0;

      emailResponder = async (idx) => {
        await new Promise((r) => setTimeout(r, 30));
        return new Response(JSON.stringify({ id: `re_slow_${idx}` }), { status: 200, headers: { 'content-type': 'application/json' } });
      };

      await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: 're_test_mock_1', EMAIL_FROM: 'Hidewood <orders@hidewood.in>' }, async () => {
        const res = await processOutbox({ limit: 40, budgetMs: 55, paceMs: 15 }) as {
          sent: number;
          failed: number;
          dead: number;
          stoppedByBudget?: boolean;
          remaining?: number;
        };
        assert.equal(res.sent >= 1 && res.sent < 5, true, `Expected partial batch inside 55ms, got ${res.sent}`);
        assert.equal(res.stoppedByBudget, true);
        assert.equal(res.remaining, 5 - res.sent);
        assert.equal(fetchCalls.length, res.sent);

        // Also confirm runMaintenance completes tracking/fx/cleanup & releases lock cleanly
        const maint = await runMaintenance() as Record<string, unknown>;
        assert.ok(maint.orders);
        assert.ok(maint.emails);
        assert.ok(maint.tracking);
        assert.equal(maint.cleanup, 'done');
        assert.equal(orderQueryCount >= 1, true);
        assert.equal(fxCheckCount, 1);
        assert.equal(cleanupCount, 5);
        assert.equal(activeMaintLock, null);
      });
    });

    await test('INT-01 (3/5): provider timeout near budget boundary finishes in-flight cleanly and halts further claims', async () => {
      seedNotifications(4);
      fetchCalls = [];
      let callNum = 0;
      emailResponder = async () => {
        callNum++;
        if (callNum === 1) {
          return new Response(JSON.stringify({ id: 're_first_ok' }), { status: 200 });
        }
        // Simulate a slow timeout near boundary on 2nd notification; must finish safely without uncaught interruption
        await new Promise((r) => setTimeout(r, 70));
        const abortErr = new Error('The operation was aborted due to timeout');
        abortErr.name = 'AbortError';
        throw abortErr;
      };

      await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: 're_test_mock_1', EMAIL_FROM: 'Hidewood <orders@hidewood.in>' }, async () => {
        const res = await processOutbox({ limit: 40, budgetMs: 50, paceMs: 5 }) as {
          sent: number;
          failed: number;
          dead: number;
          stoppedByBudget?: boolean;
          remaining?: number;
        };
        assert.equal(res.sent, 1);
        assert.equal(res.failed, 1);
        assert.equal(res.stoppedByBudget, true);
        assert.equal(res.remaining, 2);
        assert.equal(notifRows[0].status, 'SENT');
        assert.equal(notifRows[1].status, 'FAILED');
        assert.equal(notifRows[1].attempts, 1);
        assert.match(notifRows[1].lastError || '', /aborted|timeout/i);
        // 3rd and 4th never attempted
        assert.equal(fetchCalls.length, 2);
      });
    });

    await test('INT-01 (4/5): unprocessed notifications remain PENDING with 0 attempts and untouched timestamps', async () => {
      seedNotifications(4);
      const origTimestamps = notifRows.map((r) => r.nextAttemptAt.getTime());
      fetchCalls = [];
      emailResponder = async (idx) => {
        await new Promise((r) => setTimeout(r, 40));
        return new Response(JSON.stringify({ id: `re_keep_${idx}` }), { status: 200 });
      };

      await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: 're_test_mock_1', EMAIL_FROM: 'Hidewood <orders@hidewood.in>' }, async () => {
        const res = await processOutbox({ limit: 40, budgetMs: 45, paceMs: 25 }) as { sent: number; stoppedByBudget?: boolean };
        assert.equal(res.stoppedByBudget, true);
        assert.equal(res.sent < 4, true);

        for (let i = res.sent; i < notifRows.length; i++) {
          assert.equal(notifRows[i].status, 'PENDING');
          assert.equal(notifRows[i].attempts, 0);
          assert.equal(notifRows[i].lastError, null);
          assert.equal(notifRows[i].providerId, null);
          assert.equal(notifRows[i].nextAttemptAt.getTime(), origTimestamps[i]);
        }
      });
    });

    await test('INT-01 (5/5): follow-up run sends remaining notifications with zero duplicates and zero lost items', async () => {
      seedNotifications(4);
      fetchCalls = [];
      emailResponder = async (idx) => {
        await new Promise((r) => setTimeout(r, 25));
        return new Response(JSON.stringify({ id: `re_seq_${idx}` }), { status: 200 });
      };

      await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: 're_test_mock_1', EMAIL_FROM: 'Hidewood <orders@hidewood.in>' }, async () => {
        const run1 = await processOutbox({ limit: 40, budgetMs: 30, paceMs: 20 });
        assert.equal(run1.sent >= 1 && run1.sent < 4, true);

        const run2 = await processOutbox({ limit: 40, budgetMs: 5000, paceMs: 5 });
        assert.equal(run1.sent + run2.sent, 4);
        assert.equal(fetchCalls.length, 4);

        const keys = fetchCalls.map((c) => c.idempotencyKey);
        assert.equal(new Set(keys).size, 4, 'Every notification must be sent strictly once across budget-split runs');
        assert.equal(notifRows.every((r) => r.status === 'SENT'), true);
      });
    });

    // ---------------------------------------------------------
    // INT-02 TESTS (CRON_SECRET parity — 5 exact scenarios)
    // ---------------------------------------------------------

    await test('INT-02: admin diagnostic matches /api/cron/maintenance across missing, whitespace-only, trimmed valid, short, and valid CRON_SECRET', async () => {
      const cases: Array<{ name: string; secret: string | undefined; expectOk: boolean; bearer?: string }> = [
        { name: 'missing', secret: undefined, expectOk: false },
        { name: 'whitespace-only', secret: '                  ', expectOk: false },
        { name: 'short-after-trim', secret: '   short_15_chr   ', expectOk: false },
        { name: 'valid-with-surrounding-whitespace', secret: '  cron-valid-secret-012345  ', expectOk: true, bearer: 'cron-valid-secret-012345' },
        { name: 'valid', secret: 'cron-valid-secret-012345', expectOk: true, bearer: 'cron-valid-secret-012345' },
      ];

      for (const tc of cases) {
        await withEnv({ CRON_SECRET: tc.secret }, async () => {
          const sys = await callSystem();
          const cronCheck = sys.checks.find((c) => c.id === 'cron');
          assert.ok(cronCheck, 'Expected cron check in /api/admin/system');
          assert.equal(cronCheck.ok, tc.expectOk, `Mismatch on ${tc.name}`);
          assert.equal(JSON.stringify(sys).includes('cron-valid-secret'), false, 'CRON_SECRET must never appear in system JSON');

          const cronRes = await cronGET(
            new Request('https://hidewood.in/api/cron/maintenance', {
              headers: tc.bearer ? { authorization: `Bearer ${tc.bearer}` } : {},
            })
          );
          assert.equal(cronRes.status, tc.expectOk ? 200 : 503, `Cron HTTP mismatch on ${tc.name}`);
        });
      }
    });

    // ---------------------------------------------------------
    // INT-03 TESTS (SMS & Cloudinary diagnostic accuracy)
    // ---------------------------------------------------------

    await test('INT-03 (SMS): admin diagnostics accurately separates unconfigured console vs incomplete/malformed provider vs valid MSG91/Twilio', async () => {
      // Missing SMS_PROVIDER
      await withEnv(
        { NODE_ENV: 'production', SMS_PROVIDER: undefined, MSG91_AUTH_KEY: undefined, MSG91_OTP_TEMPLATE_ID: undefined },
        async () => {
          const sys = await callSystem();
          const sms = sys.checks.find((c) => c.id === 'sms')!;
          assert.equal(sms.ok, false);
          assert.match(sms.label, /console/i);
          await assert.rejects(() => sendOtpSms('+919876543210', '123456'), ConfigError);
        }
      );

      // Partial / misconfigured MSG91 must NEVER label as "console"
      for (const partial of [
        { SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: undefined, MSG91_OTP_TEMPLATE_ID: 'tmpl_1', MSG91_OTP_VAR: undefined },
        { SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'msg_key_secret_123', MSG91_OTP_TEMPLATE_ID: undefined, MSG91_OTP_VAR: undefined },
        { SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'msg_key_secret_123', MSG91_OTP_TEMPLATE_ID: 'tmpl_1', MSG91_OTP_VAR: 'bad var!' },
      ]) {
        await withEnv({ NODE_ENV: 'production', ...partial }, async () => {
          const diag = inspectSmsConfig();
          assert.equal(diag.ok, false);
          assert.equal(diag.provider, 'msg91');
          assert.match(diag.label, /msg91 - misconfigured/i);
          assert.equal(/console/i.test(diag.label), false, 'Misconfigured msg91 must never claim console');

          const sys = await callSystem();
          const sms = sys.checks.find((c) => c.id === 'sms')!;
          assert.equal(sms.ok, false);
          assert.match(sms.label, /msg91 - misconfigured/i);
          assert.equal(JSON.stringify(sys).includes('msg_key_secret_123'), false);
          await assert.rejects(() => sendOtpSms('+919876543210', '123456'), ConfigError);
        });
      }

      // Unsupported SMS_PROVIDER
      await withEnv({ NODE_ENV: 'production', SMS_PROVIDER: 'unknown_vendor' }, async () => {
        const sys = await callSystem();
        const sms = sys.checks.find((c) => c.id === 'sms')!;
        assert.equal(sms.ok, false);
        assert.match(sms.label, /unsupported provider/i);
      });

      // Partial vs Valid Twilio
      await withEnv(
        {
          NODE_ENV: 'production',
          SMS_PROVIDER: 'twilio',
          TWILIO_ACCOUNT_SID: 'AC00000000000000000000000000000000',
          TWILIO_AUTH_TOKEN: undefined,
          TWILIO_MESSAGING_SERVICE_SID: undefined,
          TWILIO_FROM: undefined,
        },
        async () => {
          const sys = await callSystem();
          const sms = sys.checks.find((c) => c.id === 'sms')!;
          assert.equal(sms.ok, false);
          assert.match(sms.label, /twilio - misconfigured/i);
        }
      );

      // Valid MSG91
      await withEnv(
        {
          NODE_ENV: 'production',
          SMS_PROVIDER: 'msg91',
          MSG91_AUTH_KEY: 'msg91_live_secret_xyz',
          MSG91_OTP_TEMPLATE_ID: 'dlt_tmpl_99',
          MSG91_OTP_VAR: 'OTP',
        },
        async () => {
          const sys = await callSystem();
          const sms = sys.checks.find((c) => c.id === 'sms')!;
          assert.equal(sms.ok, true);
          assert.equal(sms.label, 'SMS sending (msg91)');
          assert.equal(JSON.stringify(sys).includes('msg91_live_secret_xyz'), false);
        }
      );
    });

    await test('INT-03 (Cloudinary): admin diagnostics enforces inspectCloudinaryConfig parity on missing, partial, malformed, and valid creds', async () => {
      const badCases = [
        // Missing
        { NODE_ENV: 'production', NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: undefined, CLOUDINARY_API_KEY: undefined, CLOUDINARY_API_SECRET: undefined },
        // Partial in non-prod and prod
        { NODE_ENV: 'test', NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: 'hidewood_cloud', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: undefined },
        { NODE_ENV: 'production', NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: 'hidewood_cloud', CLOUDINARY_API_KEY: undefined, CLOUDINARY_API_SECRET: 's' },
        // Malformed / whitespace-only
        { NODE_ENV: 'test', NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: 'bad/cloud name', CLOUDINARY_API_KEY: 'key_secret_9', CLOUDINARY_API_SECRET: 'sec_secret_9' },
        { NODE_ENV: 'test', NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: '   ', CLOUDINARY_API_KEY: '   ', CLOUDINARY_API_SECRET: '   ' },
        { NODE_ENV: 'production', NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: ' hidewood_cloud ', CLOUDINARY_API_KEY: 'key_secret_9', CLOUDINARY_API_SECRET: 'sec_secret_9' },
      ];

      for (const bc of badCases) {
        await withEnv(bc, async () => {
          const diag = inspectCloudinaryConfig();
          assert.equal(diag.ok && diag.configured, false);
          const sys = await callSystem();
          const cld = sys.checks.find((c) => c.id === 'cloudinary')!;
          assert.equal(cld.ok, false);
          assert.equal(JSON.stringify(sys).includes('sec_secret_9'), false);
          assert.equal(JSON.stringify(sys).includes('key_secret_9'), false);
        });
      }

      // Valid trimmed configuration passes parity check and never leaks secrets
      await withEnv(
        {
          NODE_ENV: 'production',
          NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: 'hidewood_cloud',
          CLOUDINARY_API_KEY: 'cldnry_key_abc',
          CLOUDINARY_API_SECRET: 'cldnry_secret_xyz',
        },
        async () => {
          const sys = await callSystem();
          const cld = sys.checks.find((c) => c.id === 'cloudinary')!;
          assert.equal(cld.ok, true);
          assert.equal(JSON.stringify(sys).includes('cldnry_key_abc'), false);
          assert.equal(JSON.stringify(sys).includes('cldnry_secret_xyz'), false);
        }
      );
    });
  } finally {
    globalThis.fetch = origFetch;
    for (const [k, v] of Object.entries(origEnvSnapshot)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  assert.equal(passed + failed, 8, `Expected 8 tests, got ${passed + failed}`);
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
