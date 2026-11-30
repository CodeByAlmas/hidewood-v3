import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { rateLimit, clientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/** Used by the success page. Returns ONLY the status - no personal data - for an unguessable order id. */
export async function GET(req: Request) {
  if (!(await rateLimit(`verify:${clientIp(req.headers)}`, 60, 60_000))) {
    return NextResponse.json({ status: 'ERROR' }, { status: 429 });
  }
  const id = new URL(req.url).searchParams.get('orderId') || '';
  // order ids are lower-case cuids - do NOT upper-case them
  if (!/^[a-z0-9]{10,40}$/.test(id)) return NextResponse.json({ status: 'INVALID' }, { status: 400 });

  try {
    const o = await prisma.order.findUnique({
      where: { id },
      select: { id: true, status: true, paymentMethod: true, totalAmount: true, currency: true, createdAt: true },
    });
    if (!o) return NextResponse.json({ status: 'INVALID' }, { status: 404 });
    return NextResponse.json({
      status: o.status,
      order: { id: o.id, paymentMethod: o.paymentMethod, totalAmount: o.totalAmount, currency: o.currency, date: o.createdAt },
    });
  } catch (e) {
    console.error('Order verify error', e);
    return NextResponse.json({ status: 'ERROR' }, { status: 500 });
  }
}
