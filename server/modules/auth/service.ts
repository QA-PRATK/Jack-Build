import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { withTransaction } from '../../config/db';
import { jwtSecret } from '../../config/secret';
import { AppError } from '../../middleware/error';
import { AuditLog, InvoiceTemplate, Owner, Shop, ShopSettings } from '../../models';
import type { RegisterInput } from '../../../shared/validation';

export async function register(input: RegisterInput) {
  if (await Shop.exists({ shopCode: input.shopCode })) throw new AppError(409, 'This shop ID is already in use');
  if (await Owner.exists({ email: input.email.toLowerCase() })) throw new AppError(409, 'This email is already registered');

  const passwordHash = await bcrypt.hash(input.password, 12);

  return withTransaction(async (session) => {
    const [shop] = await Shop.create(
      [{
        shopCode: input.shopCode, shopName: input.shopName, clientName: input.clientName || undefined,
        gstin: input.gstin, stateCode: input.gstin.slice(0, 2), address: input.address,
        mobile: input.mobile, phone: input.phone || undefined, email: input.email,
      }],
      { session },
    );
    const [owner] = await Owner.create(
      [{ shopId: shop._id, name: input.ownerName, email: input.email, mobile: input.mobile, passwordHash, role: 'owner' }],
      { session },
    );
    await Shop.updateOne({ _id: shop._id }, { ownerId: owner._id }, { session });
    await ShopSettings.create([{ shopId: shop._id }], { session });
    await InvoiceTemplate.create([{ shopId: shop._id, name: 'Default A4', isDefault: true }], { session });
    await AuditLog.create([{ shopId: shop._id, userId: owner._id, action: 'REGISTER', entity: 'Shop', entityId: shop._id }], { session });
    return { shopId: String(shop._id), ownerId: String(owner._id) };
  });
}

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export async function login(email: string, password: string) {
  const bad = () => new AppError(401, 'Incorrect email or password');
  const owner = await Owner.findOne({ email: email.toLowerCase() }).select('+passwordHash');
  if (!owner || !owner.isActive) throw bad();

  if (owner.lockedUntil && owner.lockedUntil > new Date()) {
    throw new AppError(423, 'Too many attempts. This account is locked for a few minutes.');
  }

  if (!(await bcrypt.compare(password, owner.passwordHash))) {
    owner.failedLogins += 1;
    if (owner.failedLogins >= MAX_ATTEMPTS) {
      owner.lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60_000);
      owner.failedLogins = 0;
    }
    await owner.save();
    throw bad();
  }

  owner.failedLogins = 0;
  owner.lockedUntil = undefined;
  owner.lastLoginAt = new Date();
  await owner.save();
  await AuditLog.create({ shopId: owner.shopId, userId: owner._id, action: 'LOGIN', entity: 'Owner', entityId: owner._id });

  const token = signToken(owner);
  return { token, owner: { id: String(owner._id), name: owner.name, email: owner.email, role: owner.role } };
}

export const signToken = (owner: { _id: unknown; shopId: unknown; role: string; tokenVersion?: number | null }) =>
  jwt.sign({ uid: String(owner._id), shopId: String(owner.shopId), role: owner.role, tv: owner.tokenVersion ?? 0 }, jwtSecret(), { expiresIn: '12h' });

const strongPassword = (p: string) => p.length >= 8 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /\d/.test(p);

/** Changing your own password signs you out everywhere else, and hands this session a fresh token. */
export async function changePassword(ctx: { uid: string; shopId: string }, current: string, next: string) {
  const owner = await Owner.findOne({ _id: ctx.uid, shopId: ctx.shopId }).select('+passwordHash');
  if (!owner || !(await bcrypt.compare(current, owner.passwordHash))) throw new AppError(400, 'Your current password is not right');
  if (!strongPassword(next)) throw new AppError(400, 'Use at least 8 characters with an uppercase letter, a lowercase letter and a number');
  if (await bcrypt.compare(next, owner.passwordHash)) throw new AppError(400, 'Choose a password different from the current one');
  owner.passwordHash = await bcrypt.hash(next, 12);
  owner.tokenVersion = (owner.tokenVersion ?? 0) + 1;
  await owner.save();
  await AuditLog.create({ shopId: owner.shopId, userId: owner._id, action: 'CHANGE_PASSWORD', entity: 'Owner', entityId: owner._id });
  return { token: signToken(owner) };
}
