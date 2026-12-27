import { Router } from 'express';
import { cancelSchema, paymentListSchema, paymentSchema } from '../../../shared/validation';
import { can, ctxOf, requireAuth, requireRole } from '../../middleware/auth';
import { ah } from '../../utils/http';
import * as svc from './service';

function paymentRouter(side: svc.Side) {
  const r = Router();
  r.use(requireAuth);
  r.get('/', can('payments'), ah(async (req, res) => { res.json(await svc.list(side, ctxOf(req).shopId, paymentListSchema.parse(req.query))); }));
  r.get('/open/:partyId', can('payments'), ah(async (req, res) => { res.json(await svc.openDocuments(side, ctxOf(req).shopId, req.params.partyId)); }));
  r.get('/:id', can('payments'), ah(async (req, res) => { res.json(await svc.get(side, ctxOf(req).shopId, req.params.id)); }));
  r.post('/', can('payments'), ah(async (req, res) => { res.status(201).json(await svc.create(side, ctxOf(req), paymentSchema.parse(req.body))); }));
  r.post('/:id/cancel', requireRole('owner', 'manager'), ah(async (req, res) => { res.json(await svc.cancel(side, ctxOf(req), req.params.id, cancelSchema.parse(req.body).reason)); }));
  return r;
}

const r = Router();
r.use('/customers', paymentRouter('customer'));
r.use('/suppliers', paymentRouter('supplier'));
export default r;
