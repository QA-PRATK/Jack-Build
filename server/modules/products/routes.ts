import { Router } from 'express';
import { z } from 'zod';
import { listQuerySchema, productSchema } from '../../../shared/validation';
import { can, ctxOf, requireAuth } from '../../middleware/auth';
import { ah } from '../../utils/http';
import * as svc from './service';

const r = Router();
r.use(requireAuth);

r.get('/', can('products:read'), ah(async (req, res) => {
  res.json(await svc.list(ctxOf(req).shopId, listQuerySchema.parse(req.query)));
}));
r.get('/meta', can('products:read'), ah(async (req, res) => { res.json(await svc.meta(ctxOf(req).shopId)); }));
r.get('/:id', can('products:read'), ah(async (req, res) => { res.json(await svc.get(ctxOf(req).shopId, req.params.id)); }));
r.get('/:id/stock-history', can('products:read'), ah(async (req, res) => {
  res.json(await svc.stockHistory(ctxOf(req).shopId, req.params.id));
}));

r.post('/', can('products'), ah(async (req, res) => {
  res.status(201).json(await svc.create(ctxOf(req), productSchema.parse(req.body)));
}));
r.put('/:id', can('products'), ah(async (req, res) => {
  res.json(await svc.update(ctxOf(req), req.params.id, productSchema.parse(req.body)));
}));
r.patch('/:id/active', can('products'), ah(async (req, res) => {
  const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
  res.json(await svc.setActive(ctxOf(req), req.params.id, isActive));
}));

export default r;
