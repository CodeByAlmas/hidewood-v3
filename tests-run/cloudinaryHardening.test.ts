import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';

/**
 * Pure zero-DB isolated security & reliability test suite for Phase D.2B.6
 * (Cloudinary config/auth, Vercel body limits, magic-byte & dimension validation,
 *  error redaction, failure/orphan preservation, and URL transformation safety).
 * Injects an in-memory Prisma store onto globalThis.prisma BEFORE importing routes.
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

function makeTinyPng(width = 1, height = 1): string {
  // Valid PNG signature + 25-byte IHDR + empty IDAT + IEND
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.from([0x00, 0x00, 0x00, 0x0d]);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type RGB
  const ihdrCrc = Buffer.alloc(4);
  const iend = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  return 'data:image/png;base64,' + Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, ihdrCrc, iend]).toString('base64');
}

function makeTinyJpeg(width = 1, height = 1): string {
  // SOI + APP0 (minimal) + SOF0 (width/height) + EOI
  const buf = Buffer.from([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, // APP0
    0xff, 0xc0, 0x00, 0x0b, 0x08, // SOF0 header + precision
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00, // 1 component
    0xff, 0xd9, // EOI
  ]);
  return 'data:image/jpeg;base64,' + buf.toString('base64');
}

function makeTinyWebp(width = 1, height = 1): string {
  // RIFF + size + WEBPVP8X + chunk size(10) + flags(4) + 24-bit width-1 + 24-bit height-1
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  const w = width - 1;
  const h = height - 1;
  buf[24] = w & 0xff;
  buf[25] = (w >> 8) & 0xff;
  buf[26] = (w >> 16) & 0xff;
  buf[27] = h & 0xff;
  buf[28] = (h >> 8) & 0xff;
  buf[29] = (h >> 16) & 0xff;
  return 'data:image/webp;base64,' + buf.toString('base64');
}

function makeTinyGif(width = 1, height = 1): string {
  const buf = Buffer.alloc(14);
  buf.write('GIF89a', 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  buf[13] = 0x3b;
  return 'data:image/gif;base64,' + buf.toString('base64');
}

async function main() {
  console.log('\n=== Phase D.2B.6 Cloudinary Upload Reliability & Security Tests ===');

  const env = process.env as Record<string, string | undefined>;
  const origEnv = {
    NODE_ENV: env.NODE_ENV,
    APP_SECRET: env.APP_SECRET,
    ADMIN_PASSWORD: env.ADMIN_PASSWORD,
    ADMIN_SESSION_SECRET: env.ADMIN_SESSION_SECRET,
    NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: env.CLOUDINARY_API_SECRET,
  };

  env.NODE_ENV = 'test';
  env.APP_SECRET = 'test-app-secret-with-more-than-thirty-two-bytes-0001';
  env.ADMIN_PASSWORD = 'super-secure-admin-pass-1234';
  env.ADMIN_SESSION_SECRET = 'test-admin-session-secret-more-than-32-chars-0001';
  env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = 'hidewood_test_cloud';
  env.CLOUDINARY_API_KEY = '123456789012345';
  env.CLOUDINARY_API_SECRET = 'cldnry_super_secret_do_not_leak_987654';

  const auditLogs: Array<{ actor: string; action: string; entity: string | null; entityId: string | null; meta: unknown; ip: string | null }> = [];
  const revokedTokens = new Set<string>();
  const products = new Map<string, { id: string; slug: string; name: string; coverPrimary: string | null; images: string[]; price: number }>();
  products.set('prod_existing_1', {
    id: 'prod_existing_1',
    slug: 'bridle-belt',
    name: 'Bridle Belt',
    coverPrimary: 'https://res.cloudinary.com/hidewood_test_cloud/image/upload/v1/hidewood-catalog/original.jpg',
    images: ['https://res.cloudinary.com/hidewood_test_cloud/image/upload/v1/hidewood-catalog/original.jpg'],
    price: 2999,
  });
  let forceProductDbFail = false;

  const mockPrisma = {
    rateLimit: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        revokedTokens.has(where.key) ? { resetAt: new Date(Date.now() + 60_000) } : null,
      upsert: async () => ({ key: 'rl', count: 1, resetAt: new Date(Date.now() + 60_000) }),
    },
    auditLog: {
      create: async ({ data }: { data: { actor: string; action: string; entity: string | null; entityId: string | null; meta?: unknown; ip: string | null } }) => {
        auditLogs.push({
          actor: data.actor,
          action: data.action,
          entity: data.entity,
          entityId: data.entityId,
          meta: data.meta ?? null,
          ip: data.ip,
        });
        return data;
      },
    },
    product: {
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        if (forceProductDbFail) {
          throw new Error('Simulated PostgreSQL connection reset');
        }
        const cur = products.get(where.id);
        if (!cur) throw Object.assign(new Error('Not found'), { code: 'P2025' });
        const next = {
          ...cur,
          ...(typeof data.coverPrimary === 'string' || data.coverPrimary === null ? { coverPrimary: data.coverPrimary } : {}),
          ...(Array.isArray(data.images) ? { images: data.images as string[] } : {}),
        };
        products.set(where.id, next);
        return next;
      },
    },
    productStock: {
      findMany: async () => [],
    },
    $queryRaw: async () => [{ ok: 1 }],
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(mockPrisma),
  };

  (globalThis as unknown as { prisma: unknown }).prisma = mockPrisma;

  const { createAdminSession, adminCookieName } = await import('../lib/adminAuth');
  const { v2: cloudinary } = await import('cloudinary');
  const uploadRoute = await import('../app/api/upload/route');
  const productIdRoute = await import('../app/api/products/[id]/route');
  const { proxy } = await import('../proxy');
  const {
    ALLOWED_UPLOAD_FOLDER,
    inspectCloudinaryConfig,
    sanitizeCloudinaryError,
  } = await import('../lib/cloudinary');
  const { optimizeCloudinaryUrl, isCloudinaryUrl, isSafeDisplayImageUrl } = await import('../lib/cloudinaryUrl');

  const origUploaderUpload = cloudinary.uploader.upload;
  const origUploaderDestroy = cloudinary.uploader.destroy;
  const origConsoleError = console.error;
  let destroyCalls = 0;
  (cloudinary.uploader as unknown as { destroy: (...a: unknown[]) => Promise<unknown> }).destroy = async () => {
    destroyCalls++;
    return { result: 'ok' };
  };

  const makeAdminCookie = () => {
    const sess = createAdminSession();
    assert.ok(sess, 'Expected admin session');
    return `${adminCookieName()}=${sess.value}`;
  };

  const callUpload = async (
    bodyObjOrRaw: unknown,
    opts: { admin?: boolean; cookie?: string; headers?: Record<string, string> } = {}
  ) => {
    const cookie = opts.cookie !== undefined ? opts.cookie : opts.admin === false ? '' : makeAdminCookie();
    const rawBody = typeof bodyObjOrRaw === 'string' ? bodyObjOrRaw : JSON.stringify(bodyObjOrRaw);
    const req = new NextRequest('https://hidewood.in/api/upload', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': '10.20.30.40',
        ...(cookie ? { cookie } : {}),
        ...(opts.headers || {}),
      },
      body: rawBody,
    });
    const res = await uploadRoute.POST(req);
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  };

  try {
    // 1. Configuration & Authorization
    await test('config & auth: rejects missing cloud name, API key, API secret, malformed creds (503), unauth/non-admin (401), CSRF (403)', async () => {
      assert.equal(inspectCloudinaryConfig(true, { ...env, NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: '' }).ok, false);
      assert.equal(inspectCloudinaryConfig(true, { ...env, CLOUDINARY_API_KEY: '' }).ok, false);
      assert.equal(inspectCloudinaryConfig(true, { ...env, CLOUDINARY_API_SECRET: '' }).ok, false);
      assert.equal(
        inspectCloudinaryConfig(true, { ...env, NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: 'bad/cloud name' }).ok,
        false
      );
      // Partial config also rejected outside production
      assert.equal(inspectCloudinaryConfig(false, { ...env, CLOUDINARY_API_SECRET: '' }).ok, false);

      const tiny = makeTinyPng();
      // Unauthenticated
      const unauth = await callUpload({ image: tiny }, { admin: false });
      assert.equal(unauth.status, 401);

      // Non-admin customer cookie only
      const nonAdmin = await callUpload({ image: tiny }, { cookie: 'hw_user=fake_customer_session_token' });
      assert.equal(nonAdmin.status, 401);

      // CSRF cross-origin request blocked by proxy
      const csrfReq = new NextRequest('https://hidewood.in/api/upload', {
        method: 'POST',
        headers: {
          host: 'hidewood.in',
          origin: 'https://evil-attacker.example',
        },
      });
      const csrfRes = proxy(csrfReq);
      assert.equal(csrfRes.status, 403);

      // Runtime missing secret fails with 503
      const savedSecret = env.CLOUDINARY_API_SECRET;
      env.CLOUDINARY_API_SECRET = '';
      try {
        const missingSecRes = await callUpload({ image: tiny });
        assert.equal(missingSecRes.status, 503);
      } finally {
        env.CLOUDINARY_API_SECRET = savedSecret;
      }

      // Runtime malformed cloud name fails with 503
      const savedCloud = env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
      env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = 'invalid cloud/name';
      try {
        const badCloudRes = await callUpload({ image: tiny });
        assert.equal(badCloudRes.status, 503);
      } finally {
        env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = savedCloud;
      }
    });

    // 2. Valid formats + server-enforced params + zero secret leakage
    await test('upload validation: accepts valid JPEG, PNG, WebP, GIF, enforces folder/resource_type, leaks zero secrets', async () => {
      const capturedOpts: Array<Record<string, unknown>> = [];
      (cloudinary.uploader as unknown as { upload: (file: string, opts: Record<string, unknown>) => Promise<unknown> }).upload =
        async (_file, opts) => {
          capturedOpts.push(opts);
          return {
            public_id: `${ALLOWED_UPLOAD_FOLDER}/sample_${capturedOpts.length}`,
            format: 'png',
            bytes: 128,
            secure_url: `https://res.cloudinary.com/hidewood_test_cloud/image/upload/v1/${ALLOWED_UPLOAD_FOLDER}/sample_${capturedOpts.length}.png`,
          };
        };

      const startAudits = auditLogs.length;
      const samples = [makeTinyJpeg(), makeTinyPng(), makeTinyWebp(), makeTinyGif()];
      for (const s of samples) {
        const r = await callUpload({ image: s });
        assert.equal(r.status, 200);
        assert.match(String(r.json.url || ''), /^https:\/\/res\.cloudinary\.com\//);
        const bodyStr = JSON.stringify(r.json);
        assert.equal(bodyStr.includes(env.CLOUDINARY_API_SECRET!), false);
        assert.equal(bodyStr.includes(env.CLOUDINARY_API_KEY!), false);
      }

      assert.equal(capturedOpts.length, 4);
      for (const opts of capturedOpts) {
        assert.equal(opts.folder, ALLOWED_UPLOAD_FOLDER);
        assert.equal(opts.resource_type, 'image');
      }

      // Reject client-supplied extra params trying to override folder / preset / resource_type
      const tampered = await callUpload({
        image: makeTinyPng(),
        folder: 'arbitrary-folder',
        upload_preset: 'unsigned_preset',
        resource_type: 'raw',
      });
      assert.equal(tampered.status, 400);

      // Verify audit emitted without secrets or base64
      assert.equal(auditLogs.length - startAudits, 4);
      const lastMeta = JSON.stringify(auditLogs[auditLogs.length - 1].meta);
      assert.equal(lastMeta.includes('base64'), false);
      assert.equal(lastMeta.includes(env.CLOUDINARY_API_SECRET!), false);
    });

    // 3. Magic bytes, mismatch, empty, SVG, oversized, malformed, pixel bombs
    await test('upload security: blocks invalid magic bytes, MIME mismatch, empty, oversized (413), SVG/HTML, malformed JSON/base64, pixel bombs', async () => {
      let sdkCalled = 0;
      (cloudinary.uploader as unknown as { upload: () => Promise<unknown> }).upload = async () => {
        sdkCalled++;
        return {
          public_id: 'hidewood-catalog/unexpected',
          secure_url: 'https://res.cloudinary.com/hidewood_test_cloud/image/upload/v1/hidewood-catalog/unexpected.png',
        };
      };

      // Invalid magic bytes
      const fakePng = 'data:image/png;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
      assert.equal((await callUpload({ image: fakePng })).status, 400);

      // MIME/content mismatch: PNG bytes tagged as image/jpeg, JPEG bytes tagged as image/webp
      const pngPayloadOnly = makeTinyPng().split(',')[1];
      assert.equal((await callUpload({ image: `data:image/jpeg;base64,${pngPayloadOnly}` })).status, 400);
      const jpgPayloadOnly = makeTinyJpeg().split(',')[1];
      assert.equal((await callUpload({ image: `data:image/webp;base64,${jpgPayloadOnly}` })).status, 400);

      // Empty & malformed
      assert.equal((await callUpload({ image: '' })).status, 400);
      assert.equal((await callUpload('{not-valid-json')).status, 400);
      assert.equal((await callUpload({ image: 'data:image/png;base64,not_valid_base64!!' })).status, 400);

      // SVG rejected (direct & disguised)
      const svgUri = 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"></svg>').toString('base64');
      assert.equal((await callUpload({ image: svgUri })).status, 400);
      const polyglotGif = 'data:image/gif;base64,' + Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00<script>alert(1)</script>').toString('base64');
      assert.equal((await callUpload({ image: polyglotGif })).status, 400);

      // Unsupported format (BMP)
      const bmpUri = 'data:image/bmp;base64,' + Buffer.from('BM\x10\x00\x00\x00\x00\x00\x00\x00').toString('base64');
      assert.equal((await callUpload({ image: bmpUri })).status, 400);

      // Oversized (> 3 MB binary / > 4.2 MB data URI) -> 413 cleanly
      const bigPayload = 'A'.repeat(4_300_000);
      const bigRes = await callUpload({ image: `data:image/jpeg;base64,${bigPayload}` });
      assert.equal(bigRes.status, 413);

      // Oversized Content-Length header rejected before reading body -> 413
      const hdrBig = await callUpload({ image: makeTinyPng() }, { headers: { 'content-length': '5000000' } });
      assert.equal(hdrBig.status, 413);

      // Pixel-flood / decompression bomb IHDR (80000 x 80000 PNG) -> 400
      assert.equal((await callUpload({ image: makeTinyPng(80_000, 80_000) })).status, 400);

      assert.equal(sdkCalled, 0, 'Rejected payloads must never invoke Cloudinary uploader');
    });

    // 4. Timeout, Provider Error Redaction, Invalid Cloudinary Response, and DB Failure / No Premature Asset Deletion
    await test('failure & cleanup: handles timeout (504), redacts secrets in errors, rejects bad provider URLs (502), preserves existing product images on DB error', async () => {
      const capturedErrors: string[] = [];
      console.error = (...args: unknown[]) => {
        capturedErrors.push(args.map(String).join(' '));
      };

      try {
        // Explicit timeout error -> 504
        (cloudinary.uploader as unknown as { upload: () => Promise<unknown> }).upload = async () => {
          const e = new Error('Cloudinary upload timed out');
          e.name = 'UploadTimeoutError';
          throw e;
        };
        const toRes = await callUpload({ image: makeTinyPng() });
        assert.equal(toRes.status, 504);

        // Upstream SDK error embedding api_key, api_secret, signature -> redacted in logs & 502 response
        (cloudinary.uploader as unknown as { upload: () => Promise<unknown> }).upload = async () => {
          throw new Error(
            `Request failed: api_key=${env.CLOUDINARY_API_KEY} api_secret=${env.CLOUDINARY_API_SECRET} signature=deadbeef123`
          );
        };
        const errRes = await callUpload({ image: makeTinyPng() });
        assert.equal(errRes.status, 502);
        const loggedAll = capturedErrors.join('\n');
        assert.equal(loggedAll.includes(env.CLOUDINARY_API_SECRET!), false);
        assert.equal(loggedAll.includes(env.CLOUDINARY_API_KEY!), false);
        assert.equal(loggedAll.includes('deadbeef123'), false);

        const san = sanitizeCloudinaryError(
          new Error(`secret=${env.CLOUDINARY_API_SECRET} key=${env.CLOUDINARY_API_KEY}`),
          {
            cloudName: env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME!,
            apiKey: env.CLOUDINARY_API_KEY!,
            apiSecret: env.CLOUDINARY_API_SECRET!,
          }
        );
        assert.equal(san.includes(env.CLOUDINARY_API_SECRET!), false);
        assert.equal(san.includes(env.CLOUDINARY_API_KEY!), false);

        // Invalid Cloudinary URL returned (http://, javascript:, non-cloudinary domain) -> 502
        for (const badUrl of [
          'http://res.cloudinary.com/hidewood_test_cloud/image/upload/v1/x.png',
          'javascript:alert(1)',
          'https://evil.example.com/spoof.png',
          '',
        ]) {
          (cloudinary.uploader as unknown as { upload: () => Promise<unknown> }).upload = async () => ({
            public_id: 'hidewood-catalog/bad',
            secure_url: badUrl,
          });
          const badResp = await callUpload({ image: makeTinyPng() });
          assert.equal(badResp.status, 502);
        }

        // Upload succeeds -> DB product replacement fails -> original image preserved & destroy NOT called
        const nextCloudUrl = 'https://res.cloudinary.com/hidewood_test_cloud/image/upload/v2/hidewood-catalog/new-cover.png';
        (cloudinary.uploader as unknown as { upload: () => Promise<unknown> }).upload = async () => ({
          public_id: 'hidewood-catalog/new-cover',
          format: 'png',
          bytes: 512,
          secure_url: nextCloudUrl,
        });
        const upOk = await callUpload({ image: makeTinyPng() });
        assert.equal(upOk.status, 200);
        assert.equal(upOk.json.url, nextCloudUrl);

        forceProductDbFail = true;
        const dbFailReq = new NextRequest('https://hidewood.in/api/products/prod_existing_1', {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            cookie: makeAdminCookie(),
          },
          body: JSON.stringify({ coverPrimary: nextCloudUrl, images: [nextCloudUrl] }),
        });
        const dbFailRes = await productIdRoute.PUT(dbFailReq, { params: Promise.resolve({ id: 'prod_existing_1' }) });
        assert.equal(dbFailRes.status, 500);
        assert.equal(
          products.get('prod_existing_1')?.coverPrimary,
          'https://res.cloudinary.com/hidewood_test_cloud/image/upload/v1/hidewood-catalog/original.jpg'
        );
        assert.equal(destroyCalls, 0, 'Existing Cloudinary asset must never be deleted on failed DB replacement');

        // Retry after DB recovers -> succeeds cleanly without duplicating product records
        forceProductDbFail = false;
        const retryReq = new NextRequest('https://hidewood.in/api/products/prod_existing_1', {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            cookie: makeAdminCookie(),
          },
          body: JSON.stringify({ coverPrimary: nextCloudUrl, images: [nextCloudUrl] }),
        });
        const retryRes = await productIdRoute.PUT(retryReq, { params: Promise.resolve({ id: 'prod_existing_1' }) });
        assert.equal(retryRes.status, 200);
        assert.equal(products.size, 1);
        assert.equal(products.get('prod_existing_1')?.coverPrimary, nextCloudUrl);
      } finally {
        console.error = origConsoleError;
      }
    });

    // 5. Image Transformations & Next.js remotePatterns
    await test('image transformations & config: f_auto/q_auto/responsive width without duplication, external & local compatibility, XSS rejection, next.config.ts', () => {
      const raw = 'https://res.cloudinary.com/demo/image/upload/v1700000/hidewood-catalog/belt.jpg';
      assert.equal(isCloudinaryUrl(raw), true);

      const card = optimizeCloudinaryUrl(raw, { preset: 'card' });
      assert.equal(card, 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,w_800,c_limit/v1700000/hidewood-catalog/belt.jpg');

      const thumb = optimizeCloudinaryUrl(raw, { preset: 'thumb' });
      assert.equal(thumb, 'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,w_320,c_limit/v1700000/hidewood-catalog/belt.jpg');

      // Calling again must NOT duplicate f_auto, q_auto, w_*, or c_*
      assert.equal(optimizeCloudinaryUrl(card, { preset: 'card' }), card);
      assert.equal(optimizeCloudinaryUrl(card, { preset: 'gallery' }), card);

      // Existing custom transform preserves existing crop while safely appending f_auto,q_auto once
      const cropped = 'https://res.cloudinary.com/demo/image/upload/c_fill,g_face/v1700/a.png';
      assert.equal(
        optimizeCloudinaryUrl(cropped, { preset: 'thumb' }),
        'https://res.cloudinary.com/demo/image/upload/c_fill,g_face,f_auto,q_auto,w_320/v1700/a.png'
      );

      // Local & external HTTPS assets untouched
      assert.equal(optimizeCloudinaryUrl('/belt-macro.png', { preset: 'card' }), '/belt-macro.png');
      assert.equal(
        optimizeCloudinaryUrl('https://cdn.example.org/assets/leather.jpg', { preset: 'card' }),
        'https://cdn.example.org/assets/leather.jpg'
      );

      // Unsafe display URLs blocked cleanly
      assert.equal(isSafeDisplayImageUrl('javascript:alert(1)'), false);
      assert.equal(optimizeCloudinaryUrl('javascript:alert(1)'), '/belt-macro.png');
      assert.equal(optimizeCloudinaryUrl('data:text/html,<script>alert(1)</script>'), '/belt-macro.png');
      assert.equal(optimizeCloudinaryUrl('http://res.cloudinary.com/demo/image/upload/v1/a.png'), '/belt-macro.png');
      assert.equal(optimizeCloudinaryUrl('//evil.com/x.png'), '/belt-macro.png');

      // next.config.ts verification
      const nextCfg = fs.readFileSync(path.join(process.cwd(), 'next.config.ts'), 'utf8');
      assert.match(nextCfg, /poweredByHeader:\s*false/);
      assert.match(nextCfg, /hostname:\s*'res\.cloudinary\.com'/);
      assert.match(nextCfg, /protocol:\s*'https'/);
    });
  } finally {
    (cloudinary.uploader as unknown as { upload: typeof origUploaderUpload }).upload = origUploaderUpload;
    (cloudinary.uploader as unknown as { destroy: typeof origUploaderDestroy }).destroy = origUploaderDestroy;
    console.error = origConsoleError;
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0 || passed !== 5) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
