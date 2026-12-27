import { z } from 'zod';
import { GSTIN_REGEX, GST_RATES_BP, MOBILE_REGEX, SHOP_CODE_REGEX } from './constants';
import { toPaise, toQtyMilli } from './money';

export const registerSchema = z
  .object({
    ownerName: z.string().trim().min(2, 'Enter the owner name').max(80),
    shopCode: z.string().regex(SHOP_CODE_REGEX, 'Shop ID must be exactly 4 digits'),
    shopName: z.string().trim().min(2, 'Enter the shop name').max(120),
    clientName: z.string().trim().max(120).optional().or(z.literal('')),
    gstin: z.string().trim().toUpperCase().regex(GSTIN_REGEX, 'Enter a valid 15-character GST number'),
    address: z.string().trim().min(5, 'Enter the complete address').max(300),
    mobile: z.string().regex(MOBILE_REGEX, 'Enter a valid 10-digit mobile number'),
    phone: z.string().trim().max(20).optional().or(z.literal('')),
    email: z.string().trim().email('Enter a valid email address'),
    password: z
      .string()
      .min(8, 'Use at least 8 characters')
      .regex(/[A-Z]/, 'Add an uppercase letter')
      .regex(/[a-z]/, 'Add a lowercase letter')
      .regex(/\d/, 'Add a number'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  });

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});

export const shopUpdateSchema = z.object({
  shopName: z.string().trim().min(2).max(120),
  clientName: z.string().trim().max(120).optional().or(z.literal('')),
  address: z.string().trim().min(5).max(300),
  mobile: z.string().regex(MOBILE_REGEX, 'Enter a valid 10-digit mobile number'),
  phone: z.string().trim().max(20).optional().or(z.literal('')),
  email: z.string().trim().email(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ShopUpdateInput = z.infer<typeof shopUpdateSchema>;

// ---------- Parties (sellers and buyers) ----------
const opt = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));
const moneyStr = z.string().trim().regex(/^\d*(\.\d{0,2})?$/, 'Enter an amount like 1500 or 1500.50');
const qtyStr = z.string().trim().regex(/^\d*(\.\d{0,3})?$/, 'Enter a quantity like 10 or 2.5');

const partyFields = {
  code: z.string().regex(SHOP_CODE_REGEX, 'ID must be exactly 4 digits').optional().or(z.literal('')),
  shopName: z.string().trim().min(2, 'Enter the shop name').max(120),
  clientName: opt(120),
  gstin: z.string().trim().toUpperCase().regex(GSTIN_REGEX, 'Enter a valid 15-character GST number').optional().or(z.literal('')),
  address: opt(300),
  mobile: z.string().regex(MOBILE_REGEX, 'Enter a valid 10-digit mobile number').optional().or(z.literal('')),
  phone: opt(20),
  email: z.string().trim().email('Enter a valid email address').optional().or(z.literal('')),
  remarks: opt(500),
};

/** API payload: amounts in paise. */
export const partySchema = z.object({
  ...partyFields,
  creditLimit: z.number().int().min(0).default(0),
  openingBalance: z.number().int().min(0).default(0),
});
/** Form values: amounts as rupee strings. */
export const partyFormSchema = z.object({ ...partyFields, creditLimit: moneyStr, openingBalance: moneyStr });

export type PartyPayload = z.infer<typeof partySchema>;
export type PartyForm = z.infer<typeof partyFormSchema>;

export const partyFormToPayload = (f: PartyForm): z.input<typeof partySchema> => ({
  ...f,
  creditLimit: toPaise(f.creditLimit || 0),
  openingBalance: toPaise(f.openingBalance || 0),
});

// ---------- Products ----------
const productFields = {
  productNo: z.string().trim().min(1, 'Enter the product number').max(40),
  brand: opt(60),
  name: z.string().trim().min(2, 'Enter the product name').max(120),
  category: opt(60),
  color: opt(40),
  size: opt(20),
  unit: z.string().trim().min(1, 'Enter a unit').max(10),
  hsn: z.string().trim().regex(/^(\d{4,8})?$/, 'HSN code is 4 to 8 digits'),
  description: opt(500),
};

export const productSchema = z.object({
  ...productFields,
  gstRateBp: z.number().refine((v) => (GST_RATES_BP as readonly number[]).includes(v), 'Choose a valid GST rate'),
  purchasePrice: z.number().int().min(0),
  sellingPrice: z.number().int().min(0),
  minStockMilli: z.number().int().min(0).default(0),
  openingStockMilli: z.number().int().min(0).default(0), // used on create only
});

export const productFormSchema = z.object({
  ...productFields,
  gstRate: z.string().regex(/^(0|250|500|1200|1800|2800)$/, 'Choose a GST rate'),
  purchasePrice: moneyStr,
  sellingPrice: moneyStr,
  minStock: qtyStr,
  openingStock: qtyStr,
});

export type ProductPayload = z.infer<typeof productSchema>;
export type ProductForm = z.infer<typeof productFormSchema>;

export const productFormToPayload = (f: ProductForm): z.input<typeof productSchema> => ({
  productNo: f.productNo, brand: f.brand, name: f.name, category: f.category, color: f.color, size: f.size,
  unit: f.unit, hsn: f.hsn, description: f.description,
  gstRateBp: Number(f.gstRate),
  purchasePrice: toPaise(f.purchasePrice || 0),
  sellingPrice: toPaise(f.sellingPrice || 0),
  minStockMilli: toQtyMilli(f.minStock || 0),
  openingStockMilli: toQtyMilli(f.openingStock || 0),
});

export const listQuerySchema = z.object({
  q: z.string().trim().optional(),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  category: z.string().trim().optional(),
  lowStock: z.enum(['true', 'false']).optional(),
});

// ---------- Purchases ----------
const objectIdStr = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid selection');
const dayStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date');
export const PAYMENT_MODES = ['cash', 'upi', 'bank', 'cheque', 'other'] as const;
const gstRateBp = z.number().refine((v) => (GST_RATES_BP as readonly number[]).includes(v), 'Choose a valid GST rate');

export const purchaseSchema = z.object({
  sellerId: objectIdStr,
  supplierInvoiceNo: z.string().trim().max(40).optional().or(z.literal('')),
  date: dayStr,
  priceMode: z.enum(['exclusive', 'inclusive']).default('exclusive'),
  items: z.array(z.object({
    productId: objectIdStr,
    qtyMilli: z.number().int().positive('Quantity must be more than zero'),
    unitPrice: z.number().int().min(0),
    gstRateBp,
  })).min(1, 'Add at least one product').max(200),
  paid: z.number().int().min(0).default(0),
  paymentMode: z.enum(PAYMENT_MODES).optional(),
  remarks: z.string().trim().max(500).optional().or(z.literal('')),
});
export type PurchasePayload = z.infer<typeof purchaseSchema>;

export const purchaseListSchema = z.object({
  q: z.string().trim().optional(),
  sellerId: objectIdStr.optional(),
  status: z.enum(['active', 'cancelled', 'all']).default('active'),
  paymentStatus: z.enum(['paid', 'partial', 'unpaid']).optional(),
  from: dayStr.optional(),
  to: dayStr.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const cancelSchema = z.object({ reason: z.string().trim().min(3, 'Enter a reason').max(300) });

// ---------- Inventory ----------
export const STOCK_GROUPS = ['product', 'brand', 'color', 'category'] as const;

export const stockQuerySchema = z.object({
  groupBy: z.enum(STOCK_GROUPS).default('product'),
  q: z.string().trim().optional(),
  category: z.string().optional(),
  brand: z.string().optional(),
  color: z.string().optional(),
  stock: z.enum(['all', 'low', 'out']).default('all'),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  sort: z.enum(['name', 'stock']).default('name'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const MOVEMENT_TYPES = ['opening', 'purchase', 'sale', 'sales_return', 'purchase_return', 'adjustment', 'damage', 'sale_cancel', 'purchase_cancel'] as const;

export const movementQuerySchema = z.object({
  productId: objectIdStr.optional(),
  type: z.enum(MOVEMENT_TYPES).optional(),
  from: dayStr.optional(),
  to: dayStr.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const ADJUSTMENT_KINDS = ['increase', 'decrease', 'damage', 'count'] as const;
export const adjustmentSchema = z.object({
  productId: objectIdStr,
  kind: z.enum(ADJUSTMENT_KINDS),
  // increase / decrease / damage: the quantity to add or remove. count: the quantity actually on the shelf.
  qtyMilli: z.number().int().min(0),
  reason: z.string().trim().min(3, 'Enter a reason').max(300),
}).refine((d) => d.kind === 'count' || d.qtyMilli > 0, { path: ['qtyMilli'], message: 'Quantity must be more than zero' });
export type AdjustmentPayload = z.infer<typeof adjustmentSchema>;

// ---------- Sales ----------
const payLine = z.object({
  mode: z.enum(PAYMENT_MODES),
  amount: z.number().int().positive('Enter the amount received'),
  ref: z.string().trim().max(60).optional().or(z.literal('')),
});

export const saleSchema = z.object({
  buyerId: objectIdStr.optional(),          // leave out for a walk-in cash sale
  date: dayStr,
  priceMode: z.enum(['exclusive', 'inclusive']).default('exclusive'),
  placeOfSupply: z.string().regex(/^\d{2}$/, 'Choose a state').optional(), // used when the buyer has no GST number
  items: z.array(z.object({
    productId: objectIdStr,
    qtyMilli: z.number().int().positive('Quantity must be more than zero'),
    unitPrice: z.number().int().min(0),
    discount: z.number().int().min(0).default(0),   // for the whole line, in paise
  })).min(1, 'Add at least one product').max(200),
  payments: z.array(payLine).max(10).default([]),    // whatever is not paid now stays as credit
  stockOverride: z.boolean().default(false),         // owner or manager may sell more than the recorded stock
  templateId: objectIdStr.optional(),
  remarks: z.string().trim().max(500).optional().or(z.literal('')),
});
export type SalePayload = z.infer<typeof saleSchema>;

export const saleListSchema = z.object({
  q: z.string().trim().optional(),
  buyerId: objectIdStr.optional(),
  status: z.enum(['active', 'cancelled', 'all']).default('active'),
  paymentStatus: z.enum(['paid', 'partial', 'unpaid']).optional(),
  from: dayStr.optional(),
  to: dayStr.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

// ---------- Payments ----------
export const paymentSchema = z.object({
  partyId: objectIdStr,
  date: dayStr,
  amount: z.number().int().positive('Enter the amount'),
  mode: z.enum(PAYMENT_MODES),
  docId: objectIdStr.optional(),   // pay one specific invoice or purchase; otherwise oldest first
  reference: z.string().trim().max(60).optional().or(z.literal('')),
  remarks: z.string().trim().max(300).optional().or(z.literal('')),
});
export type PaymentPayload = z.infer<typeof paymentSchema>;

export const paymentListSchema = z.object({
  partyId: objectIdStr.optional(),
  docId: objectIdStr.optional(),   // payments applied to one invoice or purchase
  mode: z.enum(PAYMENT_MODES).optional(),
  status: z.enum(['active', 'cancelled', 'all']).default('active'),
  from: dayStr.optional(),
  to: dayStr.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

// ---------- Returns ----------
export const returnSchema = z.object({
  docId: objectIdStr,   // the original invoice (sales return) or purchase (purchase return)
  date: dayStr,
  items: z.array(z.object({ itemId: objectIdStr, qtyMilli: z.number().int().positive('Return quantity must be more than zero') })).min(1, 'Choose what is being returned').max(200),
  reason: z.string().trim().min(3, 'Enter a reason').max(300),
  refundAmount: z.number().int().min(0).default(0),   // cash given back (sales) or received back (purchases)
  refundMode: z.enum(PAYMENT_MODES).optional(),
});
export type ReturnPayload = z.infer<typeof returnSchema>;

export const returnListSchema = z.object({
  partyId: objectIdStr.optional(),
  docId: objectIdStr.optional(),
  status: z.enum(['active', 'cancelled', 'all']).default('active'),
  from: dayStr.optional(),
  to: dayStr.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

// ---------- Invoice templates and settings ----------
export const PAPER_SIZES = ['A4', 'A5', 'THERMAL_58', 'THERMAL_80'] as const;
export const COLUMN_KEYS = ['sn', 'productNo', 'name', 'brand', 'color', 'hsn', 'qty', 'price', 'discount', 'gstRate', 'amount'] as const;
const image = z.string().max(1_400_000, 'Image is too large (keep it under 1 MB)').regex(/^(data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+)?$/, 'Use a PNG or JPEG image');

export const templateSchema = z.object({
  name: z.string().trim().min(2, 'Enter a name').max(60),
  paperSize: z.enum(PAPER_SIZES).default('A4'),
  marginsMm: z.object({ top: z.number().min(0).max(40), right: z.number().min(0).max(40), bottom: z.number().min(0).max(40), left: z.number().min(0).max(40) }).default({ top: 10, right: 10, bottom: 10, left: 10 }),
  logo: image.optional(),
  title: z.string().trim().max(40).default('TAX INVOICE'),
  header: z.string().trim().max(300).optional().or(z.literal('')),
  footer: z.string().trim().max(300).optional().or(z.literal('')),
  terms: z.string().trim().max(1000).optional().or(z.literal('')),
  signatureImage: image.optional(),
  signatoryText: z.string().trim().max(60).default('Authorised Signatory'),
  fontFamily: z.enum(['Segoe UI', 'Arial', 'Times New Roman', 'Courier New', 'Verdana']).default('Segoe UI'),
  fontSize: z.number().min(7).max(16).default(11),
  columns: z.record(z.enum(COLUMN_KEYS), z.boolean()).default({}),
  showGstBreakup: z.boolean().default(true),
  showCustomerDetails: z.boolean().default(true),
  showBrandColor: z.boolean().default(true),
});
export type TemplatePayload = z.infer<typeof templateSchema>;

const fmt = (token: string) => z.string().trim().min(3).max(40).refine((v) => v.includes('{SEQ}'), `Must include ${token}`);
export const settingsSchema = z.object({
  priceMode: z.enum(['exclusive', 'inclusive']),
  allowNegativeStock: z.boolean(),
  invoiceNoFormat: fmt('{SEQ}'),
  purchaseNoFormat: fmt('{SEQ}'),
  receiptNoFormat: fmt('{SEQ}'),
  voucherNoFormat: fmt('{SEQ}'),
  salesReturnNoFormat: fmt('{SEQ}'),
  purchaseReturnNoFormat: fmt('{SEQ}'),
  printer: z.object({ name: z.string().trim().max(120).optional().or(z.literal('')), paperSize: z.enum(PAPER_SIZES) }),
  payment: z.object({ upiId: z.string().trim().max(60).optional().or(z.literal('')), bankName: z.string().trim().max(80).optional().or(z.literal('')), accountNo: z.string().trim().max(30).optional().or(z.literal('')), ifsc: z.string().trim().max(15).optional().or(z.literal('')) }),
});
export type SettingsPayload = z.infer<typeof settingsSchema>;

// ---------- Users and accounts ----------
export const ROLES = ['owner', 'manager', 'staff'] as const;
export const ROLE_LABEL: Record<string, string> = { owner: 'Owner', manager: 'Manager', staff: 'Cashier' };

const passwordRule = z.string().min(8, 'Use at least 8 characters').regex(/[A-Z]/, 'Add an uppercase letter').regex(/[a-z]/, 'Add a lowercase letter').regex(/\d/, 'Add a number');

export const userCreateSchema = z.object({
  name: z.string().trim().min(2, 'Enter a name').max(80),
  email: z.string().trim().email('Enter a valid email address'),
  mobile: z.string().regex(MOBILE_REGEX, 'Enter a valid 10-digit mobile number'),
  role: z.enum(ROLES),
  password: passwordRule,
});
export const userUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email('Enter a valid email address'),
  mobile: z.string().regex(MOBILE_REGEX, 'Enter a valid 10-digit mobile number'),
  role: z.enum(ROLES),
  isActive: z.boolean(),
});
export const passwordResetSchema = z.object({ password: passwordRule });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1, 'Enter your current password'), newPassword: passwordRule })
  .refine((d) => d.currentPassword !== d.newPassword, { path: ['newPassword'], message: 'Choose a password different from the current one' });

// ---------- Backups ----------
export const backupCreateSchema = z.object({ password: z.string().min(8, 'Use at least 8 characters').max(128).optional().or(z.literal('')) });
export const backupRestoreSchema = z.object({ password: z.string().max(128).optional().or(z.literal('')), confirmShopCode: z.string().regex(SHOP_CODE_REGEX, 'Type your 4-digit shop ID to confirm') });
export const backupSettingsSchema = z.object({
  autoEnabled: z.boolean(),
  intervalHours: z.number().int().min(1, 'At least every hour').max(168, 'At most every 7 days'),
  keepLast: z.number().int().min(1).max(60),
});

export const auditQuerySchema = z.object({
  action: z.string().trim().max(60).optional(),
  userId: objectIdStr.optional(),
  from: dayStr.optional(),
  to: dayStr.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
