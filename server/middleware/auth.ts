import jwt from 'jsonwebtoken';
import { Request, RequestHandler } from 'express';
import { AppError } from './error';
import { jwtSecret } from '../config/secret';
import { Owner } from '../models/Owner';

export type Role = 'owner' | 'manager' | 'staff';
export interface AuthCtx { uid: string; shopId: string; role: Role }

/** The signed-in user's context. shopId ALWAYS comes from here, never from the request body. */
export const ctxOf = (req: Request): AuthCtx => (req as any).ctx as AuthCtx;

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next(new AppError(401, 'Please sign in'));
  try {
    const t = jwt.verify(header.slice(7), jwtSecret()) as AuthCtx & { tv?: number };
    // The token proves who signed in. The database says whether they still may: a deactivated person, a
    // changed password or a changed role takes effect on the very next request, not when the token expires.
    const user = await Owner.findById(t.uid, { isActive: 1, role: 1, tokenVersion: 1, shopId: 1 }).lean();
    if (!user || !user.isActive || (user.tokenVersion ?? 0) !== (t.tv ?? 0) || String(user.shopId) !== t.shopId) {
      return next(new AppError(401, 'Your session has ended. Please sign in again.'));
    }
    (req as any).ctx = { uid: String(user._id), shopId: String(user.shopId), role: user.role } as AuthCtx;
    next();
  } catch {
    next(new AppError(401, 'Your session has expired. Please sign in again.'));
  }
};

const PERMS: Record<Role, string[]> = {
  owner: ['*'],
  manager: ['sales', 'purchases', 'products', 'parties', 'payments', 'reports', 'inventory'],
  staff: ['sales', 'products:read', 'parties:read', 'inventory:read'],
};

/** Usage: router.post('/', requireAuth, can('sales'), handler) */
export const can = (permission: string): RequestHandler => (req, _res, next) => {
  const allowed = PERMS[ctxOf(req).role] ?? [];
  const ok = allowed.includes('*') || allowed.includes(permission) || allowed.includes(permission.split(':')[0]);
  ok ? next() : next(new AppError(403, 'You do not have permission to do this'));
};

/** Restricts a route to certain roles, e.g. cancelling invoices is for the owner or a manager. */
export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) =>
  roles.includes(ctxOf(req).role) ? next() : next(new AppError(403, 'Only the owner or a manager can do this'));
