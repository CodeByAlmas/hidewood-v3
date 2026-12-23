const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { loadEnvConfig } = require('@next/env');
const readline = require('node:readline');

const root = process.cwd();
const testDir = path.join(root, 'tests-run');

const allowed = [
  'core.test.ts',
  'auth.test.ts',
  'admin.test.ts',
  'lifecycle.test.ts',
  'payments.test.ts',
  'extras.test.ts',
  'globalStorefront.test.ts',
  'refundKey.test.ts',
  'testDbGuard.test.ts',
  'securityHardening.test.ts',
];

const EXPECTED_ENDPOINT_HASH = '8d0c4a51f434';
const EXPECTED_DB_NAME = 'neondb';
const FORBIDDEN_HASHES = new Set(['dff1c5f893f7', '7666b71d8662']);

function verifyRunnerTestDb(env) {
  if (env.TEST_DATABASE_CONFIRM !== 'hidewood-test') {
    throw new Error('Test database confirmation marker missing.');
  }
  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is missing from .env.test.');
  }
  const parsed = new URL(env.DATABASE_URL.trim().replace(/^['"]|['"]$/g, ''));
  const epBase = parsed.hostname.toLowerCase().split('.')[0].replace(/-pooler$/, '');
  const epHash = crypto.createHash('sha256').update(epBase).digest('hex').slice(0, 12);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (FORBIDDEN_HASHES.has(epHash) || epHash !== EXPECTED_ENDPOINT_HASH || dbName !== EXPECTED_DB_NAME) {
    throw new Error(`Refusing non-test database target (${epHash}/${dbName || 'unknown'}).`);
  }
}

async function main() {
  const target = process.argv[2];

  if (!target || !allowed.includes(target)) {
    console.error('Usage: node tests-run/run-test.cjs <test-file>');
    console.error('Allowed files:', allowed.join(', '));
    process.exitCode = 1;
    return;
  }

  process.env.NODE_ENV = 'test';
  loadEnvConfig(root, false);

  verifyRunnerTestDb(process.env);

  if (!process.env.APP_SECRET || !process.env.ADMIN_SESSION_SECRET) {
    throw new Error('Required test secrets are missing.');
  }

  const testFile = path.join(testDir, target);
  if (!fs.existsSync(testFile)) {
    throw new Error(`Test file not found: ${target}`);
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const answer = await new Promise(resolve => {
    rl.question(
      'Type RUN hidewood-test to execute against the test database: ',
      resolve
    );
  });
  rl.close();

  if (answer.trim() !== 'RUN hidewood-test') {
    console.log('Cancelled. No tests were executed.');
    return;
  }

  const tsx = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');

  if (!fs.existsSync(tsx)) {
    throw new Error('Local tsx CLI not found. Run npm ci first.');
  }

  console.log(`\nStarting ${target} with NODE_ENV=test...\n`);

  const result = spawnSync(
    process.execPath,
    [tsx, testFile],
    {
      cwd: root,
      env: { ...process.env, NODE_ENV: 'test' },
      stdio: 'inherit',
    }
  );

  if (result.error) throw result.error;

  process.exitCode = result.status ?? 1;
}

main().catch(error => {
  console.error('\nRunner stopped:', error.message);
  process.exitCode = 1;
});

