import { Router } from 'express';
import { cancelSchema, saleListSchema, saleSchema } from '../../../shared/validation';
import { can, ctxOf, requireAuth, requireRole } from '../../middleware/auth';
import { ah } from '../../utils/http';
import { invoiceBundle } from '../templates/service';
import * as svc from './service';

const r = Router();
r.use(requireAuth);

r.get('/', can('sales'), ah(async (req, res) => { res.json(await svc.list(ctxOf(req).shopId, saleListSchema.parse(req.query))); }));
r.get('/:id', can('sales'), ah(async (req, res) => { res.json(await svc.get(ctxOf(req).shopId, req.params.id)); }));
r.get('/:id/invoice', can('sales'), ah(async (req, res) => { res.json(await invoiceBundle(ctxOf(req).shopId, req.params.id, req.query.templateId as string | undefined)); }));
r.post('/', can('sales'), ah(async (req, res) => { res.status(201).json(await svc.create(ctxOf(req), saleSchema.parse(req.body))); }));
r.post('/:id/cancel', requireRole('owner', 'manager'), ah(async (req, res) => { res.json(await svc.cancel(ctxOf(req), req.params.id, cancelSchema.parse(req.body).reason)); }));

export default r;
