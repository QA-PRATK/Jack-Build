import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { AppError } from '../../middleware/error';
import { Owner } from '../../models';
import { audit } from '../../utils/audit';

type Ctx = { shopId: string; uid: string };
type Create = { name: string; email: string; mobile: string; role: 'owner' | 'manager' | 'staff'; password: string };
type Update = { name: string; email: string; mobile: string; role: 'owner' | 'manager' | 'staff'; isActive: boolean };

const view = (u: any) => ({ _id: u._id, name: u.name, email: u.email, mobile: u.mobile, role: u.role, isActive: u.isActive, lastLoginAt: u.lastLoginAt, lockedUntil: u.lockedUntil, createdAt: u.createdAt });

async function find(shopId: string, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'User not found');
  const u = await Owner.findOne({ _id: id, shopId });
  if (!u) throw new AppError(404, 'User not found');
  return u;
}

const dupEmail = (e: any) => (e?.code === 11000 ? new AppError(409, 'Someone already uses this email address') : e);

export async function list(shopId: string) {
  const users = await Owner.find({ shopId }).sort({ isActive: -1, role: 1, name: 1 }).lean();
  return users.map(view);
}

export async function create(ctx: Ctx, input: Create) {
  try {
    const u = await Owner.create({ shopId: ctx.shopId, name: input.name, email: input.email, mobile: input.mobile, role: input.role, passwordHash: await bcrypt.hash(input.password, 12) });
    await audit(ctx, 'CREATE_USER', 'Owner', u._id, { after: { name: input.name, email: input.email, role: input.role } });
    return view(u.toObject());
  } catch (e) { throw dupEmail(e); }
}

export async function update(ctx: Ctx, id: string, input: Update) {
  const u = await find(ctx.shopId, id);
  const self = String(u._id) === ctx.uid;
  if (self && input.role !== u.role) throw new AppError(409, 'You cannot change your own role. Ask another owner.');
  if (self && !input.isActive) throw new AppError(409, 'You cannot deactivate your own account.');
  if (u.role === 'owner' && (input.role !== 'owner' || !input.isActive)) {
    const others = await Owner.countDocuments({ shopId: ctx.shopId, role: 'owner', isActive: true, _id: { $ne: u._id } });
    if (others === 0) throw new AppError(409, 'The shop must keep at least one active owner.');
  }
  const before = { name: u.name, email: u.email, role: u.role, isActive: u.isActive };
  const sessionsEnd = input.role !== u.role || input.isActive !== u.isActive || input.email.toLowerCase() !== u.email;
  u.set({ name: input.name, email: input.email, mobile: input.mobile, role: input.role, isActive: input.isActive });
  if (sessionsEnd) u.tokenVersion = (u.tokenVersion ?? 0) + 1;   // takes effect on their next request
  try { await u.save(); } catch (e) { throw dupEmail(e); }
  await audit(ctx, 'UPDATE_USER', 'Owner', u._id, { before, after: { name: input.name, email: input.email, role: input.role, isActive: input.isActive } });
  return view(u.toObject());
}

/** The owner sets a new password for someone else. It also unlocks the account and ends their open sessions. */
export async function resetPassword(ctx: Ctx, id: string, password: string) {
  const u = await find(ctx.shopId, id);
  u.passwordHash = await bcrypt.hash(password, 12);
  u.tokenVersion = (u.tokenVersion ?? 0) + 1;
  u.failedLogins = 0;
  u.lockedUntil = undefined;
  await u.save();
  await audit(ctx, 'RESET_PASSWORD', 'Owner', u._id, { after: { email: u.email } });
}
