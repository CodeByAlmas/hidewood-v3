import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Pure zero-DB unit & workflow suite for Phase D.2B.2 cron reliability.
 * Injects an in-memory mock onto globalThis.prisma BEFORE dynamically importing
 * @/lib/maintenance and @/app/api/cron/maintenance/route so zero PostgreSQL
 * connections ever occur.
 */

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

function resolveBash(): string {
  const winGitBash = 'C:\\Program Files\\Git\\usr\\bin\\bash.exe';
  if (fs.existsSync(winGitBash)) return winGitBash;
  return 'bash';
}

function extractWorkflowRunScript(): { yaml: string; script: string } {
  const wfPath = path.join(process.cwd(), '.github', 'workflows', 'maintenance-cron.yml');
  const yaml = fs.readFileSync(wfPath, 'utf8');
  const marker = '        run: |';
  const idx = yaml.indexOf(marker);
  assert.notEqual(idx, -1, 'Workflow must define multi-line run: | block');
  const lines = yaml.slice(idx + marker.length).replace(/^\r?\n/, '').split(/\r?\n/);
  const scriptLines: string[] = [];
  for (const line of lines) {
    if (line.trim() === '') {
      scriptLines.push('');
      continue;
    }
    if (!line.startsWith('          ')) break;
    scriptLines.push(line.slice(10));
  }
  return { yaml, script: scriptLines.join('\n') };
}

function runWorkflowScript(
  script: string,
  envOverrides: Record<string, string | undefined>,
  mockHttpStatus = '200'
) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-cron-wf-'));
  const curlCallsFile = path.join(tmpDir, 'curl_calls.txt');
  const fakeCurlSh = path.join(tmpDir, 'curl');

  // POSIX shell mock curl placed first on PATH; records URL + stdin (-K -) config without hitting network
  fs.writeFileSync(
    fakeCurlSh,
    `#!/usr/bin/env bash
set -euo pipefail
stdin_cfg="$(cat || true)"
out_file=""
write_fmt=""
target_url=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o) out_file="$2"; shift 2 ;;
    -w) write_fmt="$2"; shift 2 ;;
    -K|--max-time) shift 2 ;;
    -sS) shift ;;
    *) target_url="$1"; shift ;;
  esac
done
if [ -n "$out_file" ]; then
  printf '{"ok":true}' > "$out_file"
fi
printf 'URL=%s|CFG=%s\\n' "$target_url" "$(printf '%s' "$stdin_cfg" | tr '\\n' ';')" >> "${curlCallsFile.replace(/\\/g, '/')}"
if [ "$write_fmt" = "%{http_code}" ]; then
  printf '%s' "${mockHttpStatus}"
fi
`,
    { mode: 0o755 }
  );

  const bashExe = resolveBash();
  const toPosixPath = (p: string) => {
    const m = /^([A-Za-z]):(.*)$/.exec(p);
    return m ? `/${m[1].toLowerCase()}${m[2].replace(/\\/g, '/')}` : p.replace(/\\/g, '/');
  };

  try {
    const scriptPath = path.join(tmpDir, 'run.sh');
    fs.writeFileSync(scriptPath, script, 'utf8');
    const res = spawnSync(bashExe, [toPosixPath(scriptPath)], {
      env: {
        NODE_ENV: process.env.NODE_ENV || 'test',
        PATH: `${toPosixPath(tmpDir)}:/usr/bin:/bin`,
        HOME: process.env.HOME || os.homedir(),
        TMPDIR: toPosixPath(tmpDir),
        ...Object.fromEntries(Object.entries(envOverrides).filter(([, v]) => v !== undefined)),
      } as NodeJS.ProcessEnv,
      encoding: 'utf8',
    });
    const curlCalls = fs.existsSync(curlCallsFile)
      ? fs.readFileSync(curlCallsFile, 'utf8').trim().split(/\r?\n/).filter(Boolean)
      : [];
    return { status: res.status, stdout: res.stdout || '', stderr: res.stderr || '', curlCalls };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  console.log('\n=== Phase D.2B.2 Cron Reliability Isolated Tests ===');

  const { yaml, script } = extractWorkflowRunScript();

  await test('Workflow preserves 10-minute schedule and removes silent exit 0 bypass', () => {
    assert.equal(yaml.includes("cron: '*/10 * * * *'"), true);
    assert.equal(yaml.includes('exit 0'), false, 'Workflow must never silently exit 0 on missing config');
  });

  await test('Workflow fails explicitly on missing CRON_SECRET, short secret, whitespace, or missing HIDEWOOD_CRON_URL', () => {
    const validUrl = 'https://hidewood-v3-staging-git-staging-codebyalmas-projects.vercel.app/api/cron/maintenance';

    const missingSecret = runWorkflowScript(script, { CRON_SECRET: '', CRON_URL: validUrl });
    assert.notEqual(missingSecret.status, 0);
    assert.match(missingSecret.stdout, /CRON_SECRET/);
    assert.equal(missingSecret.curlCalls.length, 0);

    const shortSecret = runWorkflowScript(script, { CRON_SECRET: 'too-short-15chr', CRON_URL: validUrl });
    assert.notEqual(shortSecret.status, 0);
    assert.equal(shortSecret.stdout.includes('too-short-15chr'), false, 'Must never leak secret');
    assert.equal(shortSecret.curlCalls.length, 0);

    const spaceSecret = runWorkflowScript(script, { CRON_SECRET: 'secret with space 1234', CRON_URL: validUrl });
    assert.notEqual(spaceSecret.status, 0);
    assert.equal(spaceSecret.stdout.includes('secret with space 1234'), false);
    assert.equal(spaceSecret.curlCalls.length, 0);

    const missingUrl = runWorkflowScript(script, { CRON_SECRET: 'valid-cron-secret-123456', CRON_URL: '' });
    assert.notEqual(missingUrl.status, 0);
    assert.match(missingUrl.stdout, /HIDEWOOD_CRON_URL/);
    assert.equal(missingUrl.curlCalls.length, 0);
  });

  await test('Workflow rejects invalid URL format, wrong path, unapproved host, and wrong environment target', () => {
    const secret = 'valid-cron-secret-abcdef123456';
    const badUrls = [
      'http://hidewood.in/api/cron/maintenance',
      'https://hidewood.in/api/health',
      'https://hidewood.in/api/cron/maintenance/',
      'https://hidewood.in/api/cron/maintenance?dryRun=1',
      'https://evil.example/api/cron/maintenance',
      'https://unapproved-preview.vercel.app/api/cron/maintenance',
    ];
    for (const bad of badUrls) {
      const r = runWorkflowScript(script, { CRON_SECRET: secret, CRON_URL: bad });
      assert.notEqual(r.status, 0, `Expected failure for invalid URL: ${bad}`);
      assert.equal(r.curlCalls.length, 0, `Expected 0 curl calls for invalid URL: ${bad}`);
      assert.equal(r.stdout.includes(secret) || r.stderr.includes(secret), false);
    }

    const wrongEnv1 = runWorkflowScript(script, {
      CRON_SECRET: secret,
      CRON_URL: 'https://hidewood.in/api/cron/maintenance',
      CRON_ENV: 'staging',
    });
    assert.notEqual(wrongEnv1.status, 0);
    assert.equal(wrongEnv1.curlCalls.length, 0);

    const wrongEnv2 = runWorkflowScript(script, {
      CRON_SECRET: secret,
      CRON_URL: 'https://hidewood-v3-staging-git-staging-codebyalmas-projects.vercel.app/api/cron/maintenance',
      CRON_ENV: 'production',
    });
    assert.notEqual(wrongEnv2.status, 0);
    assert.equal(wrongEnv2.curlCalls.length, 0);
  });

  await test('Workflow succeeds on valid staging URL + valid CRON_SECRET without leaking secret, and fails on non-200 HTTP', () => {
    const secret = 'valid-cron-secret-abcdef123456';
    const stagingUrl = 'https://hidewood-v3-staging-git-staging-codebyalmas-projects.vercel.app/api/cron/maintenance';

    const okRun = runWorkflowScript(script, { CRON_SECRET: secret, CRON_URL: stagingUrl, CRON_ENV: 'staging' }, '200');
    assert.equal(okRun.status, 0, okRun.stderr || okRun.stdout);
    assert.equal(okRun.curlCalls.length, 1);
    assert.equal(okRun.curlCalls[0].includes(`URL=${stagingUrl}`), true);
    assert.equal(okRun.curlCalls[0].includes(`Authorization: Bearer ${secret}`), true);
    assert.equal(okRun.stdout.includes(secret) || okRun.stderr.includes(secret), false, 'Secret must never be printed');

    const errRun = runWorkflowScript(script, { CRON_SECRET: secret, CRON_URL: stagingUrl, CRON_ENV: 'staging' }, '503');
    assert.notEqual(errRun.status, 0);
    assert.equal(errRun.stdout.includes('http_status=503'), true);
    assert.equal(errRun.stdout.includes(secret) || errRun.stderr.includes(secret), false);
  });

  // In-memory mock Prisma injected BEFORE importing @/lib/maintenance or @/app/api/cron/maintenance/route
  let activeLock: Date | null = null;
  let queryCalls = 0;
  let auditUpsertCalls = 0;
  let failOrders = false;
  let failFx = false;
  let orderQueryCount = 0;
  let cleanupCount = 0;

  const mockPrisma = {
    $queryRaw: async () => {
      queryCalls++;
      if (!activeLock) {
        activeLock = new Date(Date.now() + 110_000);
        return [{ resetAt: activeLock }];
      }
      return [];
    },
    $executeRaw: async () => {
      activeLock = null;
      return 1;
    },
    order: {
      findMany: async (args?: { where?: { status?: unknown } }) => {
        orderQueryCount++;
        const isPendingExpiryQuery = args?.where?.status === 'PENDING';
        if (failOrders && isPendingExpiryQuery) throw new Error('Simulated orders query failure');
        // Delay slightly so concurrent Promise.all sees activeLock held
        await new Promise((r) => setTimeout(r, 40));
        return [];
      },
    },
    notification: {
      findMany: async () => [],
      deleteMany: async () => { cleanupCount++; return { count: 0 }; },
    },
    fxRate: {
      findFirst: async () => {
        if (failFx) throw new Error('Simulated FX failure');
        return { fetchedAt: new Date() };
      },
    },
    otpChallenge: { deleteMany: async () => { cleanupCount++; return { count: 0 }; } },
    session: { deleteMany: async () => { cleanupCount++; return { count: 0 }; } },
    rateLimit: { deleteMany: async () => { cleanupCount++; return { count: 0 }; } },
    webhookEvent: { deleteMany: async () => { cleanupCount++; return { count: 0 }; } },
    auditLog: {
      upsert: async () => {
        auditUpsertCalls++;
        return { id: 'cron:last' };
      },
    },
  };

  (globalThis as unknown as { prisma: unknown }).prisma = mockPrisma;
  const { runMaintenance } = await import('@/lib/maintenance');
  const { GET: cronGET } = await import('@/app/api/cron/maintenance/route');

  await test('Cron endpoint rejects missing, whitespace, or short CRON_SECRET with 503 and runs 0 maintenance', async () => {
    const orig = process.env.CRON_SECRET;
    try {
      for (const badSecret of [undefined, '', '   ', '                ', 'short-15-chars!']) {
        if (badSecret === undefined) delete process.env.CRON_SECRET;
        else process.env.CRON_SECRET = badSecret;
        const qBefore = queryCalls;
        const res = await cronGET(new Request('http://localhost/api/cron/maintenance', {
          headers: badSecret ? { authorization: `Bearer ${badSecret}` } : {},
        }));
        assert.equal(res.status, 503);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(queryCalls, qBefore, 'Must never acquire maintenance lock when CRON_SECRET is invalid');
      }
    } finally {
      if (orig === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = orig;
    }
  });

  await test('Cron endpoint rejects missing or wrong Authorization Bearer token with 401 and runs 0 maintenance', async () => {
    const orig = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'cron-test-secret-0123456789abcdef';
    try {
      for (const authHdr of [null, '', 'Bearer wrong', 'Basic YWRtaW46cGFzcw==', 'bearer cron-test-secret-0123456789abcdef', 'cron-test-secret-0123456789abcdef']) {
        const qBefore = queryCalls;
        const res = await cronGET(new Request('http://localhost/api/cron/maintenance', {
          headers: authHdr === null ? {} : { authorization: authHdr },
        }));
        assert.equal(res.status, 401);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(queryCalls, qBefore);
      }
    } finally {
      if (orig === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = orig;
    }
  });

  await test('Existing lease-lock prevents overlapping runMaintenance executions and releases cleanly', async () => {
    activeLock = null;
    failOrders = false;
    failFx = false;
    const [r1, r2] = await Promise.all([runMaintenance(), runMaintenance()]);
    const arr = [r1, r2] as Array<Record<string, unknown>>;
    assert.equal(arr.filter((r) => r.skipped === true).length, 1);
    assert.equal(arr.filter((r) => 'orders' in r && r.cleanup === 'done').length, 1);
    assert.equal(activeLock, null, 'Lease lock must be released in finally');
  });

  await test('Existing maintenance fault isolation completes healthy steps when other steps fail and releases lease', async () => {
    activeLock = null;
    failOrders = true;
    failFx = true;
    cleanupCount = 0;
    const res = await runMaintenance() as Record<string, unknown>;
    assert.deepEqual(res.orders, { error: 'Simulated orders query failure' });
    assert.deepEqual(res.fx, { error: 'Simulated FX failure' });
    assert.deepEqual(res.emails, { sent: 0, failed: 0, dead: 0 });
    assert.deepEqual(res.tracking, { checked: 0, updated: 0 });
    assert.equal(res.cleanup, 'done');
    assert.equal(cleanupCount, 5);
    assert.equal(activeLock, null, 'Lease lock must be released even after step errors');
    failOrders = false;
    failFx = false;
  });

  await test('Authorized GET /api/cron/maintenance executes maintenance and updates cron:last AuditLog', async () => {
    const orig = process.env.CRON_SECRET;
    process.env.CRON_SECRET = 'cron-test-secret-0123456789abcdef';
    auditUpsertCalls = 0;
    orderQueryCount = 0;
    try {
      const res = await cronGET(new Request('http://localhost/api/cron/maintenance', {
        headers: { authorization: 'Bearer cron-test-secret-0123456789abcdef' },
      }));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = await res.json() as { ok: boolean; result: Record<string, unknown> };
      assert.equal(body.ok, true);
      assert.equal(orderQueryCount >= 1, true);
      assert.equal(auditUpsertCalls, 1);
    } finally {
      if (orig === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = orig;
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
