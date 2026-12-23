import assert from 'node:assert/strict';

/**
 * Pure zero-DB unit & mocked-outbox suite for Phase D.2B.3 Resend email hardening.
 * Injects an in-memory Notification store onto globalThis.prisma BEFORE importing
 * @/lib/notify/* so zero PostgreSQL connections or live Resend API calls ever occur.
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
  console.log('\n=== Phase D.2B.3 Resend Email Reliability Hardening Tests ===');

  const rows: NotifRow[] = [];
  let seq = 1;

  const mockPrisma = {
    notification: {
      create: async ({ data }: { data: Partial<NotifRow> }) => {
        if (data.dedupeKey && rows.some((r) => r.dedupeKey === data.dedupeKey)) {
          const err = new Error('Unique constraint failed on dedupeKey') as Error & { code?: string };
          err.code = 'P2002';
          throw err;
        }
        const row: NotifRow = {
          id: `notif_${seq++}`,
          channel: data.channel || 'EMAIL',
          to: data.to || '',
          template: data.template || 'test',
          subject: data.subject ?? null,
          body: data.body || '',
          html: data.html ?? null,
          status: data.status || 'PENDING',
          attempts: data.attempts ?? 0,
          nextAttemptAt: data.nextAttemptAt ?? new Date(),
          sentAt: null,
          lastError: null,
          providerId: null,
          dedupeKey: data.dedupeKey ?? null,
          createdAt: new Date(),
        };
        rows.push(row);
        return { id: row.id };
      },
      findMany: async ({ where, take }: { where?: { status?: { in?: string[] }; nextAttemptAt?: { lte?: Date }; id?: { in?: string[] } }; take?: number }) => {
        const statuses = where?.status?.in;
        const lte = where?.nextAttemptAt?.lte;
        const ids = where?.id?.in;
        return rows
          .filter((r) => {
            if (statuses && !statuses.includes(r.status)) return false;
            if (lte && r.nextAttemptAt.getTime() > lte.getTime()) return false;
            if (ids && !ids.includes(r.id)) return false;
            return true;
          })
          .slice(0, take ?? 20)
          .map((r) => ({ ...r }));
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; status?: { in?: string[] }; nextAttemptAt?: { lte?: Date } };
        data: { nextAttemptAt?: Date; attempts?: { increment?: number } };
      }) => {
        const r = rows.find((x) => x.id === where.id);
        if (!r) return { count: 0 };
        if (where.status?.in && !where.status.in.includes(r.status)) return { count: 0 };
        if (where.nextAttemptAt?.lte && r.nextAttemptAt.getTime() > where.nextAttemptAt.lte.getTime()) return { count: 0 };
        if (data.nextAttemptAt) r.nextAttemptAt = data.nextAttemptAt;
        if (data.attempts?.increment) r.attempts += data.attempts.increment;
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<NotifRow> }) => {
        const r = rows.find((x) => x.id === where.id);
        if (!r) throw new Error('Not found');
        Object.assign(r, data);
        return r;
      },
      deleteMany: async () => ({ count: 0 }),
    },
  };

  (globalThis as unknown as { prisma: unknown }).prisma = mockPrisma;
  (globalThis as unknown as { __hwSent: unknown[] }).__hwSent = [];

  const env = process.env as Record<string, string | undefined>;
  const origFetch = globalThis.fetch;

  const { ConfigError } = await import('@/lib/config');
  const { sendEmail, emailProviderName, emailSenderConfigured, resolveEmailFrom } = await import('@/lib/notify/providers');
  const { enqueue, processOutbox } = await import('@/lib/notify/outbox');
  const T = await import('@/lib/notify/templates');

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

  let fetchCalls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  let fetchResponder: () => Promise<Response> | Response = () =>
    new Response(JSON.stringify({ id: 're_msg_mock_1' }), { status: 200, headers: { 'content-type': 'application/json' } });

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.startsWith('https://api.resend.com/emails')) {
      throw new Error(`Blocked unexpected network request: ${url}`);
    }
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) headers[k] = v;
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    fetchCalls.push({ url, headers, body });
    return fetchResponder();
  };

  try {
    await test('Missing RESEND_API_KEY fails closed in production and preserves dev/test console behavior', async () => {
      fetchCalls = [];
      await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: '', EMAIL_FROM: 'Hidewood <orders@hidewood.in>' }, async () => {
        assert.equal(emailProviderName(), 'console');
        await assert.rejects(() => sendEmail({ to: 'buyer@example.com', subject: 'Hello', text: 'Body' }), /RESEND_API_KEY/);
        assert.equal(fetchCalls.length, 0);
      });

      await withEnv({ NODE_ENV: 'test', RESEND_API_KEY: undefined, EMAIL_FROM: undefined }, async () => {
        (globalThis as unknown as { __hwSent: unknown[] }).__hwSent = [];
        const res = await sendEmail({ to: 'buyer@example.com', subject: 'Dev OTP', text: '123456' });
        assert.equal(res.id, 'console');
        assert.equal((globalThis as unknown as { __hwSent: unknown[] }).__hwSent.length, 1);
        assert.equal(fetchCalls.length, 0);
      });
    });

    await test('Missing EMAIL_FROM in production fails closed with ConfigError and zero Resend calls', async () => {
      fetchCalls = [];
      await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: 're_test_mock_secret_123', EMAIL_FROM: undefined }, async () => {
        assert.equal(emailSenderConfigured(), false);
        assert.throws(() => resolveEmailFrom(), /EMAIL_FROM/);
        await assert.rejects(
          () => sendEmail({ to: 'buyer@example.com', subject: 'Hello', text: 'Body' }),
          (err: unknown) => err instanceof ConfigError && /EMAIL_FROM/.test(err.message)
        );
        assert.equal(fetchCalls.length, 0);
      });
    });

    await test('Invalid sender configs (onboarding@resend.dev, malformed, CRLF, multi-sender) fail closed in production', async () => {
      fetchCalls = [];
      const badSenders = [
        'onboarding@resend.dev',
        'Hidewood <onboarding@resend.dev>',
        'alerts@custom.resend.dev',
        'not-an-email',
        'Hidewood <orders@hidewood.in>\r\nBcc: evil@attacker.com',
        'a@hidewood.in, b@hidewood.in',
      ];
      for (const bad of badSenders) {
        await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: 're_test_mock_secret_123', EMAIL_FROM: bad }, async () => {
          assert.equal(emailSenderConfigured(), false, `Expected false for ${bad}`);
          await assert.rejects(
            () => sendEmail({ to: 'buyer@example.com', subject: 'Hello', text: 'Body' }),
            (err: unknown) => err instanceof ConfigError
          );
        });
      }
      assert.equal(fetchCalls.length, 0);

      // Legitimate test/dev fallback remains intact when EMAIL_FROM is omitted outside production
      await withEnv({ NODE_ENV: 'test', RESEND_API_KEY: 're_test_mock_secret_123', EMAIL_FROM: undefined }, async () => {
        assert.match(resolveEmailFrom(), /onboarding@resend\.dev/);
      });
    });

    await test('Valid production EMAIL_FROM sends through mocked Resend with sanitized Authorization and Idempotency-Key', async () => {
      fetchCalls = [];
      await withEnv(
        { NODE_ENV: 'production', RESEND_API_KEY: 're_test_mock_secret_123', EMAIL_FROM: 'Hidewood <orders@hidewood.in>', EMAIL_REPLY_TO: 'support@hidewood.in' },
        async () => {
          assert.equal(emailSenderConfigured(), true);
          const out = await sendEmail({
            to: 'buyer@example.com',
            subject: 'Order\r\nConfirmed',
            text: 'Thank you',
            idempotencyKey: 'notif_123',
          });
          assert.equal(out.id, 're_msg_mock_1');
          assert.equal(fetchCalls.length, 1);
          assert.equal(fetchCalls[0].headers['Idempotency-Key'], 'notif_123');
          assert.equal(fetchCalls[0].body.from, 'Hidewood <orders@hidewood.in>');
          assert.equal(fetchCalls[0].body.subject, 'Order Confirmed');
          assert.equal(fetchCalls[0].body.reply_to, 'support@hidewood.in');
        }
      );
    });

    await test('Duplicate notification suppression via dedupeKey skips second enqueue cleanly', async () => {
      rows.length = 0;
      fetchCalls = [];
      await withEnv({ NODE_ENV: 'test', RESEND_API_KEY: undefined }, async () => {
        const id1 = await enqueue({ to: 'buyer@example.com', template: 'order_placed', subject: 'S', text: 'T', dedupeKey: 'order-placed:ord_1' });
        const id2 = await enqueue({ to: 'buyer@example.com', template: 'order_placed', subject: 'S', text: 'T', dedupeKey: 'order-placed:ord_1' });
        assert.ok(id1);
        assert.equal(id2, null);
        assert.equal(rows.length, 1);
        await new Promise((r) => setTimeout(r, 40));
      });
    });

    await test('Retry backoff and DEAD state transition after 8 failed attempts without leaking secrets in lastError', async () => {
      rows.length = 0;
      fetchCalls = [];
      const leakedSecret = 're_live_should_never_appear_in_db_or_logs';
      const customerEmail = 'sensitive.customer@example.com';

      fetchResponder = () =>
        new Response(`Upstream error for ${customerEmail} with Bearer ${leakedSecret} and ${leakedSecret}`, { status: 502 });

      await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: leakedSecret, EMAIL_FROM: 'Hidewood <orders@hidewood.in>' }, async () => {
        const rowId = await enqueue({ to: customerEmail, template: 'order_placed', subject: 'S', text: 'T', dedupeKey: 'retry-dead:1' });
        assert.ok(rowId);
        // Wait briefly for runAfter first attempt
        await new Promise((r) => setTimeout(r, 40));
        const row = rows.find((r) => r.id === rowId)!;
        assert.equal(row.attempts, 1);
        assert.equal(row.status, 'FAILED');
        assert.equal(row.lastError?.includes(leakedSecret), false, 'API key must be redacted from lastError');
        assert.equal(row.lastError?.includes(customerEmail), false, 'Raw email must be masked in lastError');

        // Advance remaining 7 retry attempts to hit MAX (8) -> DEAD
        for (let attempt = 2; attempt <= 8; attempt++) {
          row.nextAttemptAt = new Date(Date.now() - 1000);
          const beforeTs = Date.now();
          const res = await processOutbox({ ids: [row.id] });
          if (attempt < 8) {
            assert.equal(res.failed, 1);
            assert.equal(row.status, 'FAILED');
            const minExpectedBackoff = Math.min(6 * 3600_000, 2 * 60_000 * 2 ** Math.max(0, attempt - 1));
            assert.equal(row.nextAttemptAt.getTime() >= beforeTs + minExpectedBackoff - 2000, true);
          } else {
            assert.equal(res.dead, 1);
            assert.equal(row.status, 'DEAD');
            assert.equal(row.attempts, 8);
          }
        }
      });
    });

    await test('Concurrent processOutbox calls respect atomic lease lock and send at most once', async () => {
      rows.length = 0;
      fetchCalls = [];
      let inFlight = 0;
      fetchResponder = async () => {
        inFlight++;
        await new Promise((r) => setTimeout(r, 40));
        inFlight--;
        return new Response(JSON.stringify({ id: 're_concurrent_ok' }), { status: 200, headers: { 'content-type': 'application/json' } });
      };

      await withEnv({ NODE_ENV: 'production', RESEND_API_KEY: 're_test_mock_secret_123', EMAIL_FROM: 'Hidewood <orders@hidewood.in>' }, async () => {
        // Insert PENDING row directly so runAfter doesn't pre-consume it before concurrent Promise.all
        rows.push({
          id: 'notif_conc_1',
          channel: 'EMAIL',
          to: 'buyer@example.com',
          template: 'order_placed',
          subject: 'Concurrent Test',
          body: 'Body',
          html: null,
          status: 'PENDING',
          attempts: 0,
          nextAttemptAt: new Date(Date.now() - 1000),
          sentAt: null,
          lastError: null,
          providerId: null,
          dedupeKey: 'conc:1',
          createdAt: new Date(),
        });

        const [r1, r2, r3] = await Promise.all([processOutbox({ limit: 10 }), processOutbox({ limit: 10 }), processOutbox({ limit: 10 })]);
        assert.equal(r1.sent + r2.sent + r3.sent, 1);
        assert.equal(fetchCalls.length, 1);
        assert.equal(inFlight, 0);
        assert.equal(rows[0].status, 'SENT');
        assert.equal(rows[0].providerId, 're_concurrent_ok');
      });
    });

    await test('Missing or erased recipient is skipped safely without creating DEAD outbox rows or logging raw PII', async () => {
      rows.length = 0;
      const warns: string[] = [];
      const origWarn = console.warn;
      console.warn = (...args: unknown[]) => {
        warns.push(args.map(String).join(' '));
      };
      try {
        assert.equal(await enqueue({ to: '', template: 'order_placed', subject: 'S', text: 'T' }), null);
        assert.equal(await enqueue({ to: 'bad-email', template: 'order_placed', subject: 'S', text: 'T' }), null);
        assert.equal(await enqueue({ to: 'erased-u123@erased.invalid', template: 'refund', subject: 'S', text: 'T' }), null);
        assert.equal(rows.length, 0);
        assert.equal(warns.some((w) => w.includes('erased-u123@erased.invalid')), false, 'Raw email must be masked in warning logs');
      } finally {
        console.warn = origWarn;
      }
      await assert.rejects(() => sendEmail({ to: 'erased-u123@erased.invalid', subject: 'S', text: 'T' }), /Recipient/);
    });

    await test('Templates escape HTML payloads and neutralize unsafe non-HTTP(S) CTA URLs', () => {
      const xss = '<script>alert(1)</script>"\'&';
      const shipped = T.orderShippedEmail({
        id: 'ord_1',
        orderNumber: 42,
        region: 'IN',
        currency: 'INR',
        subtotal: 1000,
        discount: 0,
        shippingFee: 0,
        codFee: 0,
        totalAmount: 1000,
        paymentMethod: 'ONLINE',
        customerName: xss,
        customerEmail: 'buyer@example.com',
        shippingAddr: { name: xss, address: xss, city: 'Mumbai', state: 'Maharashtra', pincode: '400001', country: 'IN' },
        createdAt: new Date(),
        awb: xss,
        courier: xss,
        trackingUrl: 'javascript:alert(1)',
        items: [{ name: xss, size: '32', quantity: 1, price: 1000 }],
      });
      assert.equal(shipped.html.includes('<script>'), false);
      assert.equal(shipped.html.includes('javascript:alert(1)'), false);
      assert.equal(shipped.html.includes('https://') || shipped.html.includes('http://'), true);

      const alert = T.adminAlertEmail('Alert <b>1</b>', ['Line <img src=x>'], 'javascript:alert(2)');
      assert.equal(alert.html.includes('<img'), false);
      assert.equal(alert.html.includes('javascript:'), false);
      assert.equal(alert.html.includes('<a href='), false);
    });
  } finally {
    globalThis.fetch = origFetch;
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
