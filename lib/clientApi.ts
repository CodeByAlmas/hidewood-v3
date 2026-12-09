/**
 * Small browser-side helpers shared by the customer pages.
 * (Admin pages have their own wrapper because their 401 means "show the admin login", not "customer login".)
 */

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
  get loginRequired() {
    return this.status === 401;
  }
  get code(): string | undefined {
    return typeof this.data?.code === 'string' ? this.data.code : undefined;
  }
}

interface ApiInit {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/** fetch + JSON + one error type. Never returns an error body as if it were data. */
export async function api<T = unknown>(url: string, init: ApiInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method || (init.body !== undefined ? 'POST' : 'GET'),
      headers: { ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(init.headers || {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
      credentials: 'same-origin',
      signal: init.signal,
    });
  } catch (e: unknown) {
    if ((e as { name?: string })?.name === 'AbortError') throw e;
    throw new ApiError('Network problem. Please check your connection and try again.', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(typeof data?.error === 'string' && data.error ? data.error : 'Something went wrong. Please try again.', res.status, data);
  }
  return data as T;
}

/**
 * Only same-site paths are accepted for "go back to where you were" after login, so a crafted link such as
 * /login?next=https://evil.example or //evil.example can never bounce a customer to another website.
 */
export function safeNextPath(raw: string | null | undefined, fallback = '/account'): string {
  if (!raw) return fallback;
  let v = raw;
  try {
    v = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  if (!v.startsWith('/') || v.startsWith('//') || v.includes('\\') || /[\u0000-\u001f]/.test(v) || v.length > 300) return fallback;
  if (v.startsWith('/login')) return fallback;
  return v;
}

export const loginUrl = (next: string) => `/login?next=${encodeURIComponent(next)}`;

export const newIdempotencyKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
