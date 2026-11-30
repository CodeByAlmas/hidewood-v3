
import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminToken } from '@/lib/adminAuth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return verifyAdminToken(req)
    ? NextResponse.json({ valid: true })
    : NextResponse.json({ valid: false }, { status: 401 });
}
