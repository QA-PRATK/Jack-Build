import { model, Schema } from 'mongoose';
import { baseSchema } from './_base';

const ShopSettingsSchema = baseSchema({
  currency: { type: String, default: '₹' },
  timezone: { type: String, default: 'Asia/Kolkata' },
  dateFormat: { type: String, default: 'DD/MM/YYYY' },
  theme: { type: String, enum: ['light', 'dark'], default: 'light' },
  priceMode: { type: String, enum: ['exclusive', 'inclusive'], default: 'exclusive' },
  allowNegativeStock: { type: Boolean, default: false },
  invoiceNoFormat: { type: String, default: 'INV/{FY}/{SEQ}' },
  purchaseNoFormat: { type: String, default: 'PUR/{FY}/{SEQ}' },
  receiptNoFormat: { type: String, default: 'RCP/{FY}/{SEQ}' },
  voucherNoFormat: { type: String, default: 'PAY/{FY}/{SEQ}' },
  salesReturnNoFormat: { type: String, default: 'SRN/{FY}/{SEQ}' },
  purchaseReturnNoFormat: { type: String, default: 'PRN/{FY}/{SEQ}' },
  printer: { name: String, paperSize: { type: String, default: 'A4' } },
  payment: { upiId: String, bankName: String, accountNo: String, ifsc: String },
  backup: {
    autoEnabled: { type: Boolean, default: true },
    intervalHours: { type: Number, default: 24 },
    keepLast: { type: Number, default: 10 },
  },
}, { uniquePerShop: true });
export const ShopSettings = model('ShopSettings', ShopSettingsSchema);

const InvoiceTemplateSchema = baseSchema({
  name: { type: String, required: true },
  isDefault: { type: Boolean, default: false },
  paperSize: { type: String, enum: ['A4', 'A5', 'THERMAL_58', 'THERMAL_80'], default: 'A4' },
  marginsMm: { top: { type: Number, default: 10 }, right: { type: Number, default: 10 }, bottom: { type: Number, default: 10 }, left: { type: Number, default: 10 } },
  logo: String, // data URL
  title: { type: String, default: 'TAX INVOICE' },
  header: String, footer: String, terms: String,
  signatureImage: String, signatoryText: { type: String, default: 'Authorised Signatory' },
  fontFamily: { type: String, default: 'Segoe UI' },
  fontSize: { type: Number, default: 11 },
  columns: {
    type: Schema.Types.Mixed,
    default: () => ({ sn: true, productNo: true, name: true, brand: true, color: true, hsn: true, qty: true, price: true, discount: true, gstRate: true, amount: true }),
  },
  showGstBreakup: { type: Boolean, default: true },
  showCustomerDetails: { type: Boolean, default: true },
  showBrandColor: { type: Boolean, default: true },
});
InvoiceTemplateSchema.index({ shopId: 1, name: 1 }, { unique: true });
export const InvoiceTemplate = model('InvoiceTemplate', InvoiceTemplateSchema);

const AuditLogSchema = baseSchema({
  userId: { type: Schema.Types.ObjectId, ref: 'Owner' },
  action: { type: String, required: true },
  entity: String,
  entityId: Schema.Types.ObjectId,
  before: Schema.Types.Mixed,
  after: Schema.Types.Mixed,
});
AuditLogSchema.index({ shopId: 1, createdAt: -1 });
export const AuditLog = model('AuditLog', AuditLogSchema);
