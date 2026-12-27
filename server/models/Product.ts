import { model } from 'mongoose';
import { baseSchema, paise, qty } from './_base';
import { GST_RATES_BP } from '../../shared/constants';

const ProductSchema = baseSchema({
  productNo: { type: String, required: true, trim: true, uppercase: true },
  brand: { type: String, trim: true },
  name: { type: String, required: true, trim: true },
  category: String,
  color: { type: String, default: '' },
  size: { type: String, default: '' },
  unit: { type: String, default: 'PCS' },
  hsn: String,
  gstRateBp: { type: Number, enum: GST_RATES_BP, required: true },
  purchasePrice: paise,
  sellingPrice: paise,
  minStockMilli: qty,
  stockMilli: qty, // running balance, changed only inside transactions together with a StockTransaction
  description: String,
  isActive: { type: Boolean, default: true },
  priceHistory: [{ at: { type: Date, default: Date.now }, purchasePrice: Number, sellingPrice: Number }],
});
// Same product number may exist as different colour/size variants, never as a duplicate variant.
ProductSchema.index({ shopId: 1, productNo: 1, color: 1, size: 1 }, { unique: true });
ProductSchema.index({ shopId: 1, name: 'text', brand: 'text', productNo: 'text', color: 'text' });

export const Product = model('Product', ProductSchema);
