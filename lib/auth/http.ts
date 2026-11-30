import { NextResponse } from 'next/server';
import { getUserFromRequest, type SessionUser } from './session';

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status });
export const unauthorized = () => json({ error: 'Please log in to continue.', loginRequired: true }, 401);

/** Resolves the logged-in customer or a ready-made 401 response. */
export async function needUser(req: Request): Promise<{ user: SessionUser; res?: undefined } | { user?: undefined; res: NextResponse }> {
  try {
    const user = await getUserFromRequest(req);
    return user ? { user } : { res: unauthorized() };
  } catch (e) {
    console.error('auth lookup failed', e);
    return { res: json({ error: 'Something went wrong. Please try again.' }, 500) };
  }
}
