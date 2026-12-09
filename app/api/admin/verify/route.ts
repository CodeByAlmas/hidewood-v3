import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminToken } from '@/lib/adminAuth';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export async function GET(req: NextRequest) {
  return verifyAdminToken(req)
    ? NextResponse.json({ valid: true }, { headers: NO_STORE })
    : NextResponse.json({ valid: false }, { status: 401, headers: NO_STORE });
}
