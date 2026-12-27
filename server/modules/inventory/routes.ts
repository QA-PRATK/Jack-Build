import { Router } from 'express';
import { adjustmentSchema, movementQuerySchema, stockQuerySchema } from '../../../shared/validation';
import { can, ctxOf, requireAuth } from '../../middleware/auth';
import { ah } from '../../utils/http';
import * as svc from './service';

const r = Router();
r.use(requireAuth);

r.get('/summary', can('inventory:read'), ah(async (req, res) => { res.json(await svc.summary(ctxOf(req).shopId)); }));
r.get('/stock', can('inventory:read'), ah(async (req, res) => { res.json(await svc.stock(ctxOf(req).shopId, stockQuerySchema.parse(req.query))); }));
r.get('/movements', can('inventory:read'), ah(async (req, res) => { res.json(await svc.movements(ctxOf(req).shopId, movementQuerySchema.parse(req.query))); }));
r.get('/integrity', can('inventory:read'), ah(async (req, res) => { res.json(await svc.integrity(ctxOf(req).shopId)); }));
r.post('/adjustments', can('inventory'), ah(async (req, res) => { res.status(201).json(await svc.adjust(ctxOf(req), adjustmentSchema.parse(req.body))); }));

export default r;
