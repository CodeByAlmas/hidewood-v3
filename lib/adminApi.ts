import { NextResponse } from 'next/server';
import { verifyAdminSession } from './adminAuth';
import { clientIp, rateLimit } from './rateLimit';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export const ok = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });
export const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: NO_STORE });

/** Returns a 401/429 response when the caller is not a logged-in admin (or is hammering the API), otherwise null. */
export async function adminGate(req: Request): Promise<NextResponse | null> {
  if (!(await verifyAdminSession(req))) return fail('Unauthorized', 401);
  if (!(await rateLimit(`admin-api:${clientIp(req.headers)}`, 600, 60_000))) return fail('Too many requests. Slow down for a minute.', 429);
  return null;
}

export const ipOf = (req: Request) => clientIp(req.headers);

export function pageParams(url: URL, maxSize = 100) {
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = Math.min(maxSize, Math.max(1, parseInt(url.searchParams.get('pageSize') || '25', 10) || 25));
  return { page, pageSize, skip: (page - 1) * pageSize };
}

/** Search text from the URL: control characters (a NUL byte makes Postgres throw) are dropped, length is capped. */
export function cleanQuery(raw: string | null, max = 100): string {
  return (raw || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

/** Prisma passes "contains" text straight into LIKE, so "%" and "_" would act as wildcards. Escape them for a literal search. */
export const likeSafe = (q: string) => q.replace(/[\\%_]/g, '\\$&');
