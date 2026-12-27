import { Router } from 'express';
import { settingsSchema, templateSchema } from '../../../shared/validation';
import { can, ctxOf, requireAuth, requireRole } from '../../middleware/auth';
import { ah } from '../../utils/http';
import * as svc from './service';

export const templateRoutes = Router();
templateRoutes.use(requireAuth);
templateRoutes.get('/', can('sales'), ah(async (req, res) => { res.json(await svc.list(ctxOf(req).shopId)); }));
templateRoutes.get('/:id', can('sales'), ah(async (req, res) => { res.json(await svc.get(ctxOf(req).shopId, req.params.id)); }));
templateRoutes.post('/', requireRole('owner', 'manager'), ah(async (req, res) => { res.status(201).json(await svc.create(ctxOf(req), templateSchema.parse(req.body))); }));
templateRoutes.put('/:id', requireRole('owner', 'manager'), ah(async (req, res) => { res.json(await svc.update(ctxOf(req), req.params.id, templateSchema.parse(req.body))); }));
templateRoutes.post('/:id/default', requireRole('owner', 'manager'), ah(async (req, res) => { res.json(await svc.setDefault(ctxOf(req), req.params.id)); }));
templateRoutes.delete('/:id', requireRole('owner', 'manager'), ah(async (req, res) => { await svc.remove(ctxOf(req), req.params.id); res.json({ ok: true }); }));

export const settingsRoutes = Router();
settingsRoutes.use(requireAuth);
settingsRoutes.get('/', can('sales'), ah(async (req, res) => { res.json(await svc.getSettings(ctxOf(req).shopId)); }));
settingsRoutes.put('/', requireRole('owner'), ah(async (req, res) => { res.json(await svc.updateSettings(ctxOf(req), settingsSchema.parse(req.body))); }));
