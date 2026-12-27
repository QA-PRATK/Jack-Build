import { model, Schema } from 'mongoose';
import { GSTIN_REGEX, MOBILE_REGEX, SHOP_CODE_REGEX } from '../../shared/constants';

const ShopSchema = new Schema(
  {
    shopCode: { type: String, required: true, unique: true, match: SHOP_CODE_REGEX },
    shopName: { type: String, required: true, trim: true },
    clientName: { type: String, trim: true },
    gstin: { type: String, required: true, uppercase: true, match: GSTIN_REGEX },
    stateCode: { type: String, required: true }, // first two digits of the GSTIN
    address: { type: String, required: true },
    mobile: { type: String, required: true, match: MOBILE_REGEX },
    phone: String,
    email: { type: String, lowercase: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'Owner' },
  },
  { timestamps: true },
);

export const Shop = model('Shop', ShopSchema);
