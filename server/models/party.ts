import { model } from 'mongoose';
import { baseSchema, paise } from './_base';
import { GSTIN_REGEX, MOBILE_REGEX, SHOP_CODE_REGEX } from '../../shared/constants';

function makeParty(name: 'Seller' | 'Buyer') {
  const schema = baseSchema({
    code: { type: String, required: true, match: SHOP_CODE_REGEX }, // unique 4-digit ID within the shop
    shopName: { type: String, required: true, trim: true },
    clientName: { type: String, trim: true },
    gstin: { type: String, uppercase: true, match: GSTIN_REGEX },
    stateCode: String,
    address: String,
    mobile: { type: String, match: MOBILE_REGEX },
    phone: String,
    email: { type: String, lowercase: true },
    creditLimit: paise,
    openingBalance: paise,
    outstanding: paise, // maintained transactionally by services
    remarks: String,
    isActive: { type: Boolean, default: true },
  });
  schema.index({ shopId: 1, code: 1 }, { unique: true });
  schema.index({ shopId: 1, mobile: 1 });
  schema.index({ shopId: 1, gstin: 1 });
  schema.index({ shopId: 1, shopName: 'text', clientName: 'text' });
  return model(name, schema);
}

export const Seller = makeParty('Seller');
export const Buyer = makeParty('Buyer');
