import { prisma } from '../prisma';
import { hmac, randomDigits, randomToken, safeEqual } from '../security';

export type OtpPurpose = 'LOGIN' | 'COD_PHONE';
export type OtpChannel = 'EMAIL' | 'SMS';

const OTP_TTL_MS = 10 * 60_000;
export const OTP_RESEND_COOLDOWN_SEC = 30;
const MAX_ATTEMPTS = 5;

const hashCode = (id: string, target: string, code: string) => hmac(`${id}|${target}|${code}`, 'otp');

/**
 * Creates a fresh 6-digit code. Older, unused codes for the same target/purpose are invalidated,
 * so only the newest SMS / e-mail works. The code itself is never stored - only a keyed hash.
 */
export async function issueOtp(p: {
  purpose: OtpPurpose;
  channel: OtpChannel;
  target: string;
  userId?: string | null;
}): Promise<{ ok: true; code: string; id: string } | { ok: false; retryAfterSec: number }> {
  const scope = p.purpose === 'COD_PHONE' && p.userId ? { target: p.target, purpose: p.purpose, userId: p.userId } : { target: p.target, purpose: p.purpose };

  return prisma.$transaction(async (tx) => {
    // Serialize concurrent OTP requests for the same target & purpose so cooldown and invalidation remain race-free.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'otp:' + p.purpose + ':' + p.target}))`;

    const recent = await tx.otpChallenge.findFirst({
      where: scope,
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (recent) {
      const wait = OTP_RESEND_COOLDOWN_SEC * 1000 - (Date.now() - recent.createdAt.getTime());
      if (wait > 0) return { ok: false, retryAfterSec: Math.ceil(wait / 1000) };
    }

    const code = randomDigits(6);
    const id = `otp_${randomToken(12)}`;
    await tx.otpChallenge.updateMany({
      where: { ...scope, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    await tx.otpChallenge.create({
      data: {
        id,
        purpose: p.purpose,
        channel: p.channel,
        target: p.target,
        userId: p.userId ?? null,
        codeHash: hashCode(id, p.target, code),
        maxAttempts: MAX_ATTEMPTS,
        expiresAt: new Date(Date.now() + OTP_TTL_MS),
      },
    });
    return { ok: true, code, id };
  });
}

export type OtpResult =
  | { ok: true; userId: string | null }
  | { ok: false; reason: 'NONE' | 'EXPIRED' | 'INVALID' | 'TOO_MANY'; attemptsLeft?: number };

export async function verifyOtp(p: { purpose: OtpPurpose; target: string; code: string; userId?: string }): Promise<OtpResult> {
  const code = String(p.code || '').replace(/\D/g, '');
  const ch = await prisma.otpChallenge.findFirst({
    where: { target: p.target, purpose: p.purpose, consumedAt: null, ...(p.userId !== undefined ? { userId: p.userId } : {}) },
    orderBy: { createdAt: 'desc' },
  });
  if (!ch) return { ok: false, reason: 'NONE' };
  if (ch.expiresAt.getTime() < Date.now()) return { ok: false, reason: 'EXPIRED' };

  // Count the attempt BEFORE comparing, atomically: parallel guesses cannot beat the attempt limit.
  const claimed = await prisma.otpChallenge.updateMany({
    where: { id: ch.id, consumedAt: null, attempts: { lt: ch.maxAttempts } },
    data: { attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return { ok: false, reason: 'TOO_MANY' };

  if (code.length !== 6 || !safeEqual(hashCode(ch.id, ch.target, code), ch.codeHash)) {
    return { ok: false, reason: 'INVALID', attemptsLeft: Math.max(0, ch.maxAttempts - ch.attempts - 1) };
  }

  // Single use: only one request can consume it.
  const used = await prisma.otpChallenge.updateMany({
    where: { id: ch.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (used.count === 0) return { ok: false, reason: 'INVALID' };
  return { ok: true, userId: ch.userId };
}

export async function cleanupOtps() {
  await prisma.otpChallenge.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 24 * 3600_000) } } });
}
