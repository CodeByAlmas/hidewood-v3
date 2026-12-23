import { prisma } from './prisma';

/**
 * Rate limiting that works across many serverless instances: one atomic UPSERT per call in the database
 * (fixed window). If the database itself is unreachable we fall back to an in-memory limiter so the
 * site keeps working (and is still protected per instance).
 */
const mem = new Map<string, number[]>();

function memLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (mem.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    mem.set(key, hits);
    return false;
  }
  hits.push(now);
  mem.set(key, hits);
  if (mem.size > 5000) {
    for (const [k, v] of mem) if (!v.some((t) => now - t < windowMs)) mem.delete(k);
  }
  return true;
}

/** Returns true if the call is allowed, false if the caller is over the limit. */
export async function rateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  const seconds = Math.max(1, Math.round(windowMs / 1000));
  try {
    const rows = await prisma.$queryRaw<{ count: number | bigint }[]>`
      INSERT INTO "RateLimit" ("key", "count", "resetAt")
      VALUES (${key}, 1, now() + (${seconds}::double precision * interval '1 second'))
      ON CONFLICT ("key") DO UPDATE SET
        "count"   = CASE WHEN "RateLimit"."resetAt" <= now() THEN 1 ELSE "RateLimit"."count" + 1 END,
        "resetAt" = CASE WHEN "RateLimit"."resetAt" <= now()
                         THEN now() + (${seconds}::double precision * interval '1 second')
                         ELSE "RateLimit"."resetAt" END
      RETURNING "count"`;
    return Number(rows[0]?.count ?? 1) <= limit;
  } catch (e) {
    console.error('rateLimit: database unavailable, using in-memory fallback', (e as Error)?.message);
    return memLimit(key, limit, windowMs);
  }
}

export function clientIp(headers: Headers): string {
  const cf = headers.get('cf-connecting-ip')?.trim();
  if (cf) return cf;
  const vercel = headers.get('x-vercel-forwarded-for')?.split(',').map((s) => s.trim()).filter(Boolean).pop();
  if (vercel) return vercel;
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const xffParts = headers.get('x-forwarded-for')?.split(',').map((s) => s.trim()).filter(Boolean) || [];
  if (xffParts.length > 0) {
    // In production without an edge single-IP header, trust only the rightmost proxy-appended hop rather than client-spoofable leftmost entries.
    return process.env.NODE_ENV === 'production' ? xffParts[xffParts.length - 1] : xffParts[0];
  }
  return 'unknown';
}

export async function cleanupRateLimits() {
  await prisma.rateLimit.deleteMany({ where: { resetAt: { lt: new Date() } } });
}
