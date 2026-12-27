import { Router } from 'express';
import { passwordResetSchema, userCreateSchema, userUpdateSchema } from '../../../shared/validation';
import { ctxOf, requireAuth, requireRole } from '../../middleware/auth';
import { ah } from '../../utils/http';
import * as svc from './service';

const r = Router();
r.use(requireAuth, requireRole('owner'));
r.get('/', ah(async (req, res) => { res.json(await svc.list(ctxOf(req).shopId)); }));
r.post('/', ah(async (req, res) => { res.status(201).json(await svc.create(ctxOf(req), userCreateSchema.parse(req.body))); }));
r.put('/:id', ah(async (req, res) => { res.json(await svc.update(ctxOf(req), req.params.id, userUpdateSchema.parse(req.body))); }));
r.post('/:id/password', ah(async (req, res) => { await svc.resetPassword(ctxOf(req), req.params.id, passwordResetSchema.parse(req.body).password); res.json({ ok: true }); }));
export default r;
