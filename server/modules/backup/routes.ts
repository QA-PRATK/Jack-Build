import { Router } from 'express';
import fs from 'fs';
import { backupCreateSchema, backupRestoreSchema, backupSettingsSchema } from '../../../shared/validation';
import { ctxOf, requireAuth, requireRole } from '../../middleware/auth';
import { audit } from '../../utils/audit';
import { ah } from '../../utils/http';
import * as svc from './service';

const header = (v: unknown) => (typeof v === 'string' && v ? decodeURIComponent(v) : undefined);

export const backupRoutes = Router();
backupRoutes.use(requireAuth, requireRole('owner'));

backupRoutes.get('/', ah(async (req, res) => {
  const { shopId } = ctxOf(req);
  res.json({ items: await svc.list(shopId), settings: await svc.getSettings(shopId) });
}));
backupRoutes.put('/settings', ah(async (req, res) => { res.json(await svc.updateSettings(ctxOf(req), backupSettingsSchema.parse(req.body))); }));

backupRoutes.post('/', ah(async (req, res) => {
  const { password } = backupCreateSchema.parse(req.body ?? {});
  const info = await svc.createBackup(ctxOf(req).shopId, 'manual', password || undefined);
  await audit(ctxOf(req), 'CREATE_BACKUP', 'Backup', ctxOf(req).shopId, { after: { name: info.name, encrypted: info.encrypted } });
  res.status(201).json(info);
}));

// Restore from a file the person chose on this computer: the file is sent as the raw request body.
backupRoutes.post('/upload/restore', ah(async (req, res) => {
  const { password, confirmShopCode } = backupRestoreSchema.parse({ password: header(req.headers['x-backup-password']), confirmShopCode: header(req.headers['x-confirm-shop-code']) ?? '' });
  const file = await svc.saveUpload(req, 'restore');
  try { res.json(await svc.restoreFromFile(ctxOf(req), file, password || undefined, confirmShopCode)); } finally { await fs.promises.rm(file, { force: true }); }
}));

backupRoutes.get('/:name/download', ah(async (req, res) => { res.download(await svc.fileFor(ctxOf(req).shopId, req.params.name), req.params.name); }));
backupRoutes.delete('/:name', ah(async (req, res) => { await svc.remove(ctxOf(req), req.params.name); res.json({ ok: true }); }));
backupRoutes.post('/:name/restore', ah(async (req, res) => {
  const { password, confirmShopCode } = backupRestoreSchema.parse(req.body ?? {});
  res.json(await svc.restoreFromFile(ctxOf(req), await svc.fileFor(ctxOf(req).shopId, req.params.name), password || undefined, confirmShopCode));
}));

/** Used on a new or wiped computer, before anyone can sign in. It can only create a shop that does not exist here yet. */
export const restoreNewRoute = Router();
restoreNewRoute.post('/', ah(async (req, res) => {
  const password = header(req.headers['x-backup-password']);
  const file = await svc.saveUpload(req, 'incoming');
  try { res.status(201).json(await svc.restoreAsNewShop(file, password)); } finally { await fs.promises.rm(file, { force: true }); }
}));
