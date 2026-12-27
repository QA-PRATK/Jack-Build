import { Router } from 'express';
import { cancelSchema, returnListSchema, returnSchema } from '../../../shared/validation';
import { can, ctxOf, requireAuth, requireRole } from '../../middleware/auth';
import { ah } from '../../utils/http';
import * as svc from './service';

function returnRouter(kind: svc.Kind) {
  const r = Router();
  r.use(requireAuth);
  r.get('/', can(kind === 'sales' ? 'sales' : 'purchases'), ah(async (req, res) => { res.json(await svc.list(kind, ctxOf(req).shopId, returnListSchema.parse(req.query))); }));
  r.get('/:id', can(kind === 'sales' ? 'sales' : 'purchases'), ah(async (req, res) => { res.json(await svc.get(kind, ctxOf(req).shopId, req.params.id)); }));
  r.post('/', requireRole('owner', 'manager'), ah(async (req, res) => { res.status(201).json(await svc.create(kind, ctxOf(req), returnSchema.parse(req.body))); }));
  r.post('/:id/cancel', requireRole('owner', 'manager'), ah(async (req, res) => { res.json(await svc.cancel(kind, ctxOf(req), req.params.id, cancelSchema.parse(req.body).reason)); }));
  return r;
}

const r = Router();
r.use('/sales', returnRouter('sales'));
r.use('/purchases', returnRouter('purchase'));
export default r;
