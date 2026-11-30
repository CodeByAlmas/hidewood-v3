import { NextRequest } from 'next/server';
import { prisma } from '@/lib/prisma';
import { adminGate, ok } from '@/lib/adminApi';

export const dynamic = 'force-dynamic';

/** Customer messages, corporate-gifting enquiries and the drop waitlist (latest 200 of each). */
export async function GET(req: NextRequest) {
  const g = await adminGate(req);
  if (g) return g;
  const [inquiries, reservations, inquiryTotal, reservationTotal] = await Promise.all([
    prisma.customInquiry.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.reservation.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, patronName: true, email: true, phone: true, passKey: true, silhouette: true, createdAt: true },
    }),
    prisma.customInquiry.count(),
    prisma.reservation.count(),
  ]);
  return ok({ inquiries, reservations, totals: { inquiries: inquiryTotal, reservations: reservationTotal } });
}
