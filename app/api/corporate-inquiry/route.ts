import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { rateLimit, clientIp } from '@/lib/rateLimit';
import { alertAdmin } from '@/lib/notify/events';

export const dynamic = 'force-dynamic';

const strip = (s: string) => s.replace(/[<>]/g, '').trim();
const t = (min: number, max: number) => z.string().transform(strip).pipe(z.string().min(min).max(max));

const schema = z.object({
  companyName: t(2, 120),
  name: t(2, 80),
  email: z.string().trim().toLowerCase().email().max(120),
  phone: z.string().transform((s) => s.replace(/[^0-9+]/g, '')).pipe(z.string().min(7).max(16)),
  quantity: z.union([z.string(), z.number()]).transform((v) => strip(String(v))).pipe(z.string().max(40)).optional(),
  budget: z.string().transform(strip).pipe(z.string().max(60)).optional(),
  notes: z.string().transform(strip).pipe(z.string().max(2000)).optional(),
});

export async function POST(req: NextRequest) {
  if (!(await rateLimit(`inquiry:${clientIp(req.headers)}`, 5, 10 * 60_000))) {
    return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Company, name, a valid email and phone are required.' }, { status: 400 });
  }
  const { companyName, name, email, phone, quantity = 'NA', budget = 'NA', notes } = parsed.data;

  try {
    const inquiry = await prisma.customInquiry.create({
      data: {
        name: `${name} (${companyName})`,
        email,
        notes: `[Company: ${companyName}] [Phone: ${phone}] [Quantity: ${quantity}] [Budget: ${budget}] - Notes: ${notes || 'None'}`,
        services: ['CORPORATE_GIFTING', `QTY_${quantity}`, `BUDGET_${budget}`],
      },
    });

    await alertAdmin('New corporate gifting enquiry', [`${name} (${companyName}) <${email}>`, `Phone: ${phone}`, `Quantity: ${quantity} | Budget: ${budget}`, notes || ''].filter(Boolean), `inquiry:${inquiry.id}`, '/admin/inbox').catch(() => {});

    // Register the lead as a customer ONLY if this email is new - an existing customer's data is never overwritten
    const existing = await prisma.user.findUnique({ where: { email } });
    if (!existing) {
      await prisma.user
        .create({ data: { email, name: `${name} (${companyName})`, phone } })
        .catch(() => {});
    }

    return NextResponse.json({ success: true, inquiryId: inquiry.id }, { status: 201 });
  } catch (e) {
    console.error('Corporate inquiry error:', e);
    return NextResponse.json({ error: 'Could not submit your inquiry. Please try again.' }, { status: 500 });
  }
}
