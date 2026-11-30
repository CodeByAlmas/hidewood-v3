import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';

/** Who did what, when. Written for every admin action that changes money, stock, coupons or customers. Never throws. */
export async function audit(actor: string, action: string, entity?: string, entityId?: string, meta?: Record<string, unknown>, ip?: string) {
  try {
    await prisma.auditLog.create({
      data: { actor, action, entity: entity ?? null, entityId: entityId ?? null, meta: (meta ?? undefined) as Prisma.InputJsonValue | undefined, ip: ip && ip !== 'unknown' ? ip : null },
    });
  } catch (e: any) {
    console.error('audit log failed', e?.message || e);
  }
}
