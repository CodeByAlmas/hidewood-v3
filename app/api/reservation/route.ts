import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { rateLimit, clientIp } from '@/lib/rateLimit';
import { notifyReservation } from '@/lib/notify/events';

export const dynamic = 'force-dynamic';

const strip = (s: string) => s.replace(/[<>]/g, '').trim();
const schema = z.object({
  email: z.string().trim().toLowerCase().email().max(120),
  name: z.string().transform(strip).pipe(z.string().max(80)).optional(),
  phone: z.string().transform((s) => s.replace(/[^0-9+]/g, '')).pipe(z.string().max(16)).optional(),
  category: z.string().transform(strip).pipe(z.string().max(60)).optional(),
});

// no 0/O/1/I so a pass key read out over the phone is not misheard
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newPassKey = () => 'HW-P2-' + Array.from({ length: 6 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

/** Early-access / drop waitlist. The pass key is made by the SERVER (never by the browser) and is e-mailed to the address. */
export async function POST(req: NextRequest) {
  if (!(await rateLimit(`reserve:${clientIp(req.headers)}`, 5, 10 * 60_000))) {
    return NextResponse.json({ error: 'Too many requests. Please try again in a few minutes.' }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Please enter a valid e-mail address.' }, { status: 400 });
  const { email, name, phone, category } = parsed.data;

  try {
    // pressing the button twice (or coming back later) must not create a second pass
    const existing = await prisma.reservation.findFirst({ where: { email }, select: { passKey: true } });
    if (existing) {
      await notifyReservation(email, existing.passKey).catch(() => {});
      return NextResponse.json({ success: true, existing: true });
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const passKey = newPassKey();
      try {
        await prisma.reservation.create({
          data: { patronName: name || 'Waitlist guest', email, phone: phone || '', passKey, silhouette: category || 'ANY' },
        });
        await notifyReservation(email, passKey).catch(() => {});
        return NextResponse.json({ success: true, passKey }, { status: 201 });
      } catch (e: any) {
        if (e?.code !== 'P2002') throw e; // pass key collision: draw another one
      }
    }
    throw new Error('could not create a unique pass key');
  } catch (e) {
    console.error('Reservation error:', e);
    return NextResponse.json({ error: 'We could not save your reservation. Please try again in a minute.' }, { status: 500 });
  }
}
