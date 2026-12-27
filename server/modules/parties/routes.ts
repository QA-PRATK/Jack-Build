import { Router } from 'express';
import { z } from 'zod';
import { listQuerySchema, partySchema } from '../../../shared/validation';
import { can, ctxOf, requireAuth } from '../../middleware/auth';
import { ah } from '../../utils/http';
import * as svc from './service';

const rangeQuery = z.object({ from: z.string().optional(), to: z.string().optional() });

/** Sellers and buyers share one router; `kind` decides which collection it works on. */
export function partyRouter(kind: svc.Kind) {
  const r = Router();
  r.use(requireAuth);

  r.get('/', can('parties:read'), ah(async (req, res) => {
    res.json(await svc.list(kind, ctxOf(req).shopId, listQuerySchema.parse(req.query)));
  }));
  r.get('/next-code', can('parties:read'), ah(async (req, res) => {
    res.json({ code: await svc.nextCode(kind, ctxOf(req).shopId) });
  }));
  r.get('/:id', can('parties:read'), ah(async (req, res) => {
    res.json(await svc.get(kind, ctxOf(req).shopId, req.params.id));
  }));
  r.get('/:id/documents', can('parties:read'), ah(async (req, res) => {
    const { from, to } = rangeQuery.parse(req.query);
    res.json(await svc.documents(kind, ctxOf(req).shopId, req.params.id, from, to));
  }));
  r.get('/:id/payments', can('parties:read'), ah(async (req, res) => {
    const { from, to } = rangeQuery.parse(req.query);
    res.json(await svc.payments(kind, ctxOf(req).shopId, req.params.id, from, to));
  }));
  r.get('/:id/ledger', can('parties:read'), ah(async (req, res) => {
    res.json(await svc.ledger(kind, ctxOf(req).shopId, req.params.id));
  }));

  r.post('/', can('parties'), ah(async (req, res) => {
    res.status(201).json(await svc.create(kind, ctxOf(req), partySchema.parse(req.body)));
  }));
  r.put('/:id', can('parties'), ah(async (req, res) => {
    res.json(await svc.update(kind, ctxOf(req), req.params.id, partySchema.parse(req.body)));
  }));
  r.patch('/:id/active', can('parties'), ah(async (req, res) => {
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    res.json(await svc.setActive(kind, ctxOf(req), req.params.id, isActive));
  }));
  r.delete('/:id', can('parties'), ah(async (req, res) => {
    await svc.remove(kind, ctxOf(req), req.params.id);
    res.json({ ok: true });
  }));
  return r;
}
