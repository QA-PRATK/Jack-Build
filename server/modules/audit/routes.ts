import { Router } from 'express';
import { istEnd, istStart } from '../../../shared/dates';
import { auditQuerySchema } from '../../../shared/validation';
import { ctxOf, requireAuth, requireRole } from '../../middleware/auth';
import { AuditLog, Owner } from '../../models';
import { ah } from '../../utils/http';

const r = Router();
r.use(requireAuth, requireRole('owner'));

/** The activity log: who did what, newest first. Read-only. */
r.get('/', ah(async (req, res) => {
  const { shopId } = ctxOf(req);
  const q = auditQuerySchema.parse(req.query);
  const filter: Record<string, any> = { shopId };
  if (q.action) filter.action = q.action;
  if (q.userId) filter.userId = q.userId;
  if (q.from || q.to) filter.createdAt = { ...(q.from ? { $gte: istStart(q.from) } : {}), ...(q.to ? { $lte: istEnd(q.to) } : {}) };
  const [rows, total, actions] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    AuditLog.countDocuments(filter),
    AuditLog.distinct('action', { shopId }),
  ]);
  const users = await Owner.find({ shopId, _id: { $in: rows.map((x: any) => x.userId).filter(Boolean) } }, { name: 1 }).lean();
  const names = new Map(users.map((u: any) => [String(u._id), u.name]));
  res.json({
    items: rows.map((x: any) => ({ _id: x._id, at: x.createdAt, user: x.userId ? names.get(String(x.userId)) ?? '(removed user)' : 'System', action: x.action, entity: x.entity, after: x.after })),
    total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)), actions: actions.sort(),
  });
}));
export default r;
