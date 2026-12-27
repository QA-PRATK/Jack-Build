import { ClientSession } from 'mongoose';
import { AuditLog } from '../models';

export async function audit(
  ctx: { shopId: string; uid: string },
  action: string, entity: string, entityId: unknown,
  data: { before?: unknown; after?: unknown } = {}, session?: ClientSession,
) {
  await AuditLog.create([{ shopId: ctx.shopId, userId: ctx.uid, action, entity, entityId, ...data }], { session });
}
