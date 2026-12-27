import { Router } from 'express';
import { changePasswordSchema, loginSchema, registerSchema, shopUpdateSchema } from '../../../shared/validation';
import { ctxOf, requireAuth } from '../../middleware/auth';
import { AppError } from '../../middleware/error';
import { AuditLog, Owner, Shop } from '../../models';
import * as service from './service';

const r = Router();

r.post('/register', async (req, res, next) => {
  try {
    res.status(201).json(await service.register(registerSchema.parse(req.body)));
  } catch (e) { next(e); }
});

r.post('/login', async (req, res, next) => {
  try {
    const { email, password } = loginSchema.parse(req.body);
    res.json(await service.login(email, password));
  } catch (e) { next(e); }
});

r.post('/logout', requireAuth, async (req, res, next) => {
  try {
    const { uid, shopId } = ctxOf(req);
    await AuditLog.create({ shopId, userId: uid, action: 'LOGOUT', entity: 'Owner', entityId: uid });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

r.post('/change-password', requireAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    res.json(await service.changePassword(ctxOf(req), currentPassword, newPassword));
  } catch (e) { next(e); }
});

r.get('/me', requireAuth, async (req, res, next) => {
  try {
    const { uid, shopId } = ctxOf(req);
    res.json(await Owner.findOne({ _id: uid, shopId }, { name: 1, email: 1, role: 1, mobile: 1 }).lean());
  } catch (e) { next(e); }
});

r.get('/shop', requireAuth, async (req, res, next) => {
  try {
    const shop = await Shop.findById(ctxOf(req).shopId);
    if (!shop) throw new AppError(404, 'Shop not found');
    res.json(shop);
  } catch (e) { next(e); }
});

// Shop ID and GST number are fixed after registration; everything else can be edited.
r.put('/shop', requireAuth, async (req, res, next) => {
  try {
    const { shopId, uid, role } = ctxOf(req);
    if (role !== 'owner') throw new AppError(403, 'Only the owner can change shop details');
    const before = await Shop.findById(shopId).lean();
    const data = shopUpdateSchema.parse(req.body);
    const shop = await Shop.findByIdAndUpdate(shopId, data, { new: true, runValidators: true });
    await AuditLog.create({ shopId, userId: uid, action: 'UPDATE_SHOP', entity: 'Shop', entityId: shopId, before, after: data });
    res.json(shop);
  } catch (e) { next(e); }
});

export default r;
