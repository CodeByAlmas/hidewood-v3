import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminSession } from '@/lib/adminAuth';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export async function GET(req: NextRequest) {
  return (await verifyAdminSession(req))
    ? NextResponse.json({ valid: true }, { headers: NO_STORE })
    : NextResponse.json({ valid: false }, { status: 401, headers: NO_STORE });
}
