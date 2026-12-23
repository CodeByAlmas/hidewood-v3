import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadEnvConfig } from '@next/env';

export const EXPECTED_TEST_CONFIRM = 'hidewood-test';
export const EXPECTED_TEST_ENDPOINT_BASE = 'ep-snowy-surf-b36zvm5e';
export const EXPECTED_TEST_ENDPOINT_HASH = '8d0c4a51f434';
export const EXPECTED_TEST_DB_NAME = 'neondb';

const FORBIDDEN_ENDPOINT_HASHES = new Map<string, string>([
  ['dff1c5f893f7', 'production'],
  ['7666b71d8662', 'india-staging'],
]);

const FORBIDDEN_ENDPOINT_PREFIXES = ['ep-dry-leaf', 'ep-soft-credit', 'ep-misty-sound'];

export interface TestDbIdentity {
  epBase: string;
  epHash: string;
  isPooler: boolean;
  database: string;
}

export function inspectDbUrlIdentity(rawUrl: string | undefined): TestDbIdentity {
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error('Test DB guard aborted: DATABASE_URL is missing.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim().replace(/^['"]|['"]$/g, ''));
  } catch {
    throw new Error('Test DB guard aborted: database URL could not be parsed.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host) {
    throw new Error('Test DB guard aborted: database hostname is missing.');
  }
  const epFull = host.split('.')[0];
  const epBase = epFull.replace(/-pooler$/, '');
  const epHash = crypto.createHash('sha256').update(epBase).digest('hex').slice(0, 12);
  const database = parsed.pathname.replace(/^\//, '');
  return {
    epBase,
    epHash,
    isPooler: epFull.endsWith('-pooler'),
    database,
  };
}

/**
 * Fail-closed verification that the active environment targets ONLY the isolated `hidewood-test` database.
 * Never logs connection strings, usernames, passwords, or secrets.
 */
export function assertSafeTestDatabase(
  env: Record<string, string | undefined>,
  opts: { requireConfirmFlag?: boolean; argv?: string[] } = {}
): TestDbIdentity {
  if (env.NODE_ENV !== 'test') {
    throw new Error(`Test DB guard aborted: NODE_ENV must be 'test' (got '${env.NODE_ENV || 'unset'}').`);
  }
  if (env.TEST_DATABASE_CONFIRM !== EXPECTED_TEST_CONFIRM) {
    throw new Error('Test DB guard aborted: TEST_DATABASE_CONFIRM must equal "hidewood-test".');
  }
  if (opts.requireConfirmFlag) {
    const argv = opts.argv ?? process.argv;
    if (!argv.includes('--confirm-test-seed')) {
      throw new Error('Test seed aborted: explicit --confirm-test-seed CLI flag is required.');
    }
  }

  const pooled = inspectDbUrlIdentity(env.DATABASE_URL);
  const forbiddenLabel =
    FORBIDDEN_ENDPOINT_HASHES.get(pooled.epHash) ||
    (FORBIDDEN_ENDPOINT_PREFIXES.some((p) => pooled.epBase.startsWith(p)) ? 'non-test-environment' : null);
  if (forbiddenLabel) {
    throw new Error(`Test DB guard aborted: refusing forbidden ${forbiddenLabel} endpoint (${pooled.epHash}).`);
  }

  if (
    pooled.epBase !== EXPECTED_TEST_ENDPOINT_BASE ||
    pooled.epHash !== EXPECTED_TEST_ENDPOINT_HASH ||
    pooled.database !== EXPECTED_TEST_DB_NAME
  ) {
    throw new Error(
      `Test DB guard aborted: database target (${pooled.epHash}/${pooled.database || 'unknown'}) does not match verified isolated hidewood-test.`
    );
  }

  if (env.DIRECT_URL && env.DIRECT_URL.trim()) {
    const direct = inspectDbUrlIdentity(env.DIRECT_URL);
    if (
      direct.epBase !== EXPECTED_TEST_ENDPOINT_BASE ||
      direct.epHash !== EXPECTED_TEST_ENDPOINT_HASH ||
      direct.database !== EXPECTED_TEST_DB_NAME
    ) {
      throw new Error(
        `Test DB guard aborted: DIRECT_URL (${direct.epHash}/${direct.database || 'unknown'}) does not match verified isolated hidewood-test.`
      );
    }
  }

  return pooled;
}

/**
 * Loads `.env.test` cleanly before `@prisma/client` can auto-load `.env`,
 * then verifies the resolved test database target.
 */
export function loadAndVerifyTestEnv(
  root = process.cwd(),
  opts: { requireConfirmFlag?: boolean; argv?: string[] } = {}
): TestDbIdentity {
  const testEnvPath = path.join(root, '.env.test');
  if (!fs.existsSync(testEnvPath)) {
    throw new Error('Test DB guard aborted: missing .env.test file.');
  }

  (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
  loadEnvConfig(root, false);

  return assertSafeTestDatabase(process.env, opts);
}

export async function verifyConnectedTestDb(prisma: { $queryRaw: <T = unknown>(q: TemplateStringsArray) => Promise<T> }): Promise<void> {
  const rows = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
  const db = rows?.[0]?.db;
  if (db !== EXPECTED_TEST_DB_NAME) {
    throw new Error(`Test DB guard aborted: live SQL database mismatch (${String(db || 'unknown')}).`);
  }
}
