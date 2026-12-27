import { Router } from 'express';
import { z } from 'zod';
import { REPORTS } from '../../../shared/reports';
import { can, ctxOf, requireAuth } from '../../middleware/auth';
import { ah } from '../../utils/http';
import * as svc from './service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date').optional();
const query = z.object({ from: day, to: day, q: z.string().trim().max(100).optional(), partyId: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid selection').optional() });

export const reportRoutes = Router();
reportRoutes.use(requireAuth, can('reports'));
reportRoutes.get('/', (_req, res) => { res.json(REPORTS); });
reportRoutes.get('/:id', ah(async (req, res) => {
  const { q, ...params } = query.parse(req.query);
  res.json(await svc.run(ctxOf(req).shopId, req.params.id, params, q));
}));
reportRoutes.get('/:id/xlsx', ah(async (req, res) => {
  const { q, ...params } = query.parse(req.query);
  const result = await svc.run(ctxOf(req).shopId, req.params.id, params, q);
  const buffer = await svc.toXlsx(ctxOf(req).shopId, result, params);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}.xlsx"`);
  res.send(buffer);
}));

export const dashboardRoutes = Router();
dashboardRoutes.use(requireAuth, can('reports'));
dashboardRoutes.get('/', ah(async (req, res) => {
  const { from, to } = query.parse(req.query);
  res.json(await svc.dashboard(ctxOf(req).shopId, { from, to }));
}));
