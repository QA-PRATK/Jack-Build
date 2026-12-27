import { Router } from 'express';
import { cancelSchema, purchaseListSchema, purchaseSchema } from '../../../shared/validation';
import { can, ctxOf, requireAuth } from '../../middleware/auth';
import { ah } from '../../utils/http';
import * as svc from './service';

const r = Router();
r.use(requireAuth);

r.get('/', can('purchases:read'), ah(async (req, res) => { res.json(await svc.list(ctxOf(req).shopId, purchaseListSchema.parse(req.query))); }));
r.get('/:id', can('purchases:read'), ah(async (req, res) => { res.json(await svc.get(ctxOf(req).shopId, req.params.id)); }));
r.post('/', can('purchases'), ah(async (req, res) => { res.status(201).json(await svc.create(ctxOf(req), purchaseSchema.parse(req.body))); }));
r.put('/:id', can('purchases'), ah(async (req, res) => { res.json(await svc.update(ctxOf(req), req.params.id, purchaseSchema.parse(req.body))); }));
r.post('/:id/cancel', can('purchases'), ah(async (req, res) => { res.json(await svc.cancel(ctxOf(req), req.params.id, cancelSchema.parse(req.body).reason)); }));

export default r;
