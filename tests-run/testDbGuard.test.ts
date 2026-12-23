import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  assertSafeTestDatabase,
  EXPECTED_TEST_ENDPOINT_BASE,
  loadAndVerifyTestEnv,
} from './testDbGuard';

const results: { name: string; ok: boolean }[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log('  ✓ ' + name);
  } catch (e: unknown) {
    results.push({ name, ok: false });
    console.error('  ✗ ' + name + '\n' + (e instanceof Error ? e.stack || e.message : String(e)));
  }
}

const VALID_TEST_URL = `postgresql://user:pass@${EXPECTED_TEST_ENDPOINT_BASE}-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`;
const PROD_LIKE_URL = 'postgresql://user:pass@ep-dry-leaf-b3ayoko9-pooler.ap-southeast-1.aws.neon.tech/neondb';
const STAGING_LIKE_URL = 'postgresql://user:pass@ep-soft-credit-b3lo72uz-pooler.ap-southeast-1.aws.neon.tech/neondb';
const GLOBAL_QA_LIKE_URL = 'postgresql://user:pass@ep-misty-sound-b3myaii9-pooler.ap-southeast-1.aws.neon.tech/neondb';
const UNKNOWN_URL = 'postgresql://user:pass@ep-random-other-123456.neon.tech/neondb';

async function main() {
  console.log('\nSEC-08 Test Database & Seed Safety Guard');

  await test('1. Missing TEST_DATABASE_CONFIRM aborts', () => {
    assert.throws(
      () => assertSafeTestDatabase({ NODE_ENV: 'test', DATABASE_URL: VALID_TEST_URL }),
      /TEST_DATABASE_CONFIRM/
    );
  });

  await test('2. Incorrect TEST_DATABASE_CONFIRM aborts', () => {
    assert.throws(
      () => assertSafeTestDatabase({ NODE_ENV: 'test', TEST_DATABASE_CONFIRM: 'production', DATABASE_URL: VALID_TEST_URL }),
      /TEST_DATABASE_CONFIRM/
    );
  });

  await test('3. Unknown database target aborts even with confirmation', () => {
    assert.throws(
      () => assertSafeTestDatabase({ NODE_ENV: 'test', TEST_DATABASE_CONFIRM: 'hidewood-test', DATABASE_URL: UNKNOWN_URL }),
      /does not match verified isolated hidewood-test/
    );
  });

  await test('4. Production, India staging, and GLOBAL QA database targets abort even with confirmation', () => {
    assert.throws(
      () => assertSafeTestDatabase({ NODE_ENV: 'test', TEST_DATABASE_CONFIRM: 'hidewood-test', DATABASE_URL: PROD_LIKE_URL }),
      /refusing forbidden/
    );
    assert.throws(
      () => assertSafeTestDatabase({ NODE_ENV: 'test', TEST_DATABASE_CONFIRM: 'hidewood-test', DATABASE_URL: STAGING_LIKE_URL }),
      /refusing forbidden/
    );
    assert.throws(
      () => assertSafeTestDatabase({ NODE_ENV: 'test', TEST_DATABASE_CONFIRM: 'hidewood-test', DATABASE_URL: GLOBAL_QA_LIKE_URL }),
      /refusing forbidden/
    );
  });

  await test('5. Non-test NODE_ENV or missing --confirm-test-seed CLI flag aborts', () => {
    assert.throws(
      () => assertSafeTestDatabase({ NODE_ENV: 'production', TEST_DATABASE_CONFIRM: 'hidewood-test', DATABASE_URL: VALID_TEST_URL }),
      /NODE_ENV must be 'test'/
    );
    assert.throws(
      () => assertSafeTestDatabase({ NODE_ENV: 'test', TEST_DATABASE_CONFIRM: 'hidewood-test', DATABASE_URL: VALID_TEST_URL }, { requireConfirmFlag: true, argv: ['node', 'seed.ts'] }),
      /--confirm-test-seed/
    );
  });

  await test('6. Valid isolated test database and confirmation permits guard', () => {
    const id = assertSafeTestDatabase(
      { NODE_ENV: 'test', TEST_DATABASE_CONFIRM: 'hidewood-test', DATABASE_URL: VALID_TEST_URL },
      { requireConfirmFlag: true, argv: ['node', 'seed.ts', '--confirm-test-seed'] }
    );
    assert.equal(id.epBase, EXPECTED_TEST_ENDPOINT_BASE);
    assert.equal(id.database, 'neondb');
  });

  await test('7. Real seed.ts aborts without --confirm-test-seed flag (without touching any DB)', () => {
    const tsx = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const seedPath = path.join(process.cwd(), 'tests-run', 'seed.ts');
    const res = spawnSync(process.execPath, [tsx, seedPath], {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'test' },
      encoding: 'utf8',
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr + res.stdout, /--confirm-test-seed/);
  });

  await test('8. Real seed.ts executes safely against verified hidewood-test and cleans up its 2 e2e slugs', async () => {
    const id = loadAndVerifyTestEnv();
    assert.equal(id.epBase, EXPECTED_TEST_ENDPOINT_BASE);

    const tsx = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const seedPath = path.join(process.cwd(), 'tests-run', 'seed.ts');
    const res = spawnSync(process.execPath, [tsx, seedPath, '--confirm-test-seed'], {
      cwd: process.cwd(),
      env: { ...process.env, NODE_ENV: 'test' },
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `seed.ts failed: ${res.stderr}`);
    assert.match(res.stdout, /seeded \(8d0c4a51f434\/neondb\): e2e-belt e2e-wallet/);

    const { prisma } = await import('@/lib/prisma');
    const created = await prisma.product.findMany({
      where: { slug: { in: ['e2e-belt', 'e2e-wallet'] } },
      select: { slug: true },
    });
    assert.equal(created.length, 2);
    await prisma.product.deleteMany({ where: { slug: { in: ['e2e-belt', 'e2e-wallet'] } } });
    await prisma.$disconnect();
  });

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
