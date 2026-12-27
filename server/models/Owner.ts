import { model, Schema } from 'mongoose';
import { MOBILE_REGEX } from '../../shared/constants';

const OwnerSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true, unique: true },
    mobile: { type: String, required: true, match: MOBILE_REGEX },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['owner', 'manager', 'staff'], default: 'owner' },
    isActive: { type: Boolean, default: true },
    failedLogins: { type: Number, default: 0 },
    tokenVersion: { type: Number, default: 0 }, // raised when the password, role or active state changes, which ends every open session
    lastLoginAt: Date,
    lockedUntil: Date,
  },
  { timestamps: true },
);

export const Owner = model('Owner', OwnerSchema);
