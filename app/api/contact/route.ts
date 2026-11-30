import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { rateLimit, clientIp } from '@/lib/rateLimit';
import { alertAdmin, notifyContactReceived } from '@/lib/notify/events';

export const dynamic = 'force-dynamic';

const strip = (s: string) => s.replace(/[<>]/g, '').trim();
const t = (min: number, max: number) => z.string().transform(strip).pipe(z.string().min(min).max(max));

const schema = z.object({
  name: t(2, 80),
  email: z.string().trim().toLowerCase().email().max(120),
  phone: z.string().transform((s) => s.replace(/[^0-9+]/g, '')).pipe(z.string().max(16)).optional(),
  topic: t(1, 80).optional(),
  size: t(1, 40).optional(),
  message: t(5, 2000),
  website: z.string().max(200).optional(), // honeypot: real people never see this field
});

/** Customer enquiries are saved first (so they can never be lost), then the owner is e-mailed. */
export async function POST(req: NextRequest) {
  if (!(await rateLimit(`contact:${clientIp(req.headers)}`, 5, 10 * 60_000))) {
    return NextResponse.json({ error: 'Too many messages. Please try again in a few minutes.' }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Please enter your name, a valid e-mail address and a message (at least 5 characters).' }, { status: 400 });
  }
  const { name, email, phone, topic = 'General', size, message, website } = parsed.data;
  if (website) return NextResponse.json({ success: true }); // bot: pretend it worked

  try {
    const inquiry = await prisma.customInquiry.create({
      data: {
        name,
        email,
        services: ['CONTACT', `TOPIC_${topic}`],
        notes: `[Phone: ${phone || 'NA'}] [Size: ${size || 'NA'}] - ${message}`,
      },
      select: { id: true },
    });
    const lines = [`From: ${name} <${email}>`, `Phone: ${phone || 'not given'}`];
    if (size) lines.push(`Size: ${size}`);
    lines.push(message);
    await alertAdmin(`New customer message: ${topic}`, lines, `inquiry:${inquiry.id}`, '/admin/inbox').catch(() => {});
    await notifyContactReceived(inquiry.id, email, name).catch(() => {});
    return NextResponse.json({ success: true }, { status: 201 });
  } catch (e) {
    console.error('Contact error:', e);
    return NextResponse.json({ error: 'We could not send your message. Please try again, or write to us by e-mail.' }, { status: 500 });
  }
}
