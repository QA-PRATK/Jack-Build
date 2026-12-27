import { model, Schema } from 'mongoose';
import { baseSchema, objectId, paise, qty } from './_base';

const taxFields = { taxable: paise, cgst: paise, sgst: paise, igst: paise };
const status = { type: String, enum: ['active', 'cancelled'], default: 'active' };
const payMode = ['cash', 'upi', 'bank', 'cheque', 'other'];
const returned = { returnedQtyMilli: qty, returnedTaxable: paise, returnedCgst: paise, returnedSgst: paise, returnedIgst: paise };

// ---------- Purchases ----------
const PurchaseSchema = baseSchema({
  entryNo: { type: String, required: true },
  supplierInvoiceNo: String,
  sellerId: objectId('Seller', true),
  date: { type: Date, required: true },
  priceMode: { type: String, enum: ['exclusive', 'inclusive'], default: 'exclusive' },
  interState: { type: Boolean, default: false },
  subtotal: paise, ...taxFields,
  roundOff: { type: Number, default: 0 },
  grandTotal: paise,
  paidAtEntry: paise,              // paid when the entry was made. Never changes after.
  paid: paise,                     // total settled so far: paid at entry + later payments
  balance: paise,                  // still to pay: reduced by payments and purchase returns
  returnedTotal: paise,
  paymentStatus: { type: String, enum: ['paid', 'partial', 'unpaid'], default: 'unpaid' },
  paymentMode: { type: String, enum: payMode },
  status,
  cancelledAt: Date, cancelReason: String,
  remarks: String,
});
PurchaseSchema.index({ shopId: 1, entryNo: 1 }, { unique: true });
PurchaseSchema.index({ shopId: 1, date: -1 });
PurchaseSchema.index({ shopId: 1, sellerId: 1, date: -1 });
// A supplier's own invoice number can be entered once while it is active (a cancelled entry frees it up).
PurchaseSchema.index({ shopId: 1, sellerId: 1, supplierInvoiceNo: 1 }, {
  unique: true, partialFilterExpression: { status: 'active', supplierInvoiceNo: { $gt: '' } },
});
export const Purchase = model('Purchase', PurchaseSchema);

const PurchaseItemSchema = baseSchema({
  purchaseId: { ...objectId('Purchase', true), index: true },
  productId: objectId('Product', true),
  productNo: String, name: String, brand: String, color: String, size: String, hsn: String, unit: String, // snapshot
  qtyMilli: qty, unitPrice: paise, gstRateBp: Number, ...taxFields, total: paise, ...returned,
});
export const PurchaseItem = model('PurchaseItem', PurchaseItemSchema);

// ---------- Sales ----------
const SaleSchema = baseSchema({
  invoiceNo: { type: String, required: true },
  date: { type: Date, required: true },
  buyerId: objectId('Buyer'),
  buyerSnapshot: Schema.Types.Mixed, // name, GSTIN, address frozen at invoice time
  placeOfSupply: String,             // 2-digit state code
  interState: { type: Boolean, default: false },
  priceMode: { type: String, enum: ['exclusive', 'inclusive'], default: 'exclusive' },
  subtotal: paise, discount: paise, ...taxFields,
  roundOff: { type: Number, default: 0 },
  grandTotal: paise,
  paidAtBilling: paise,              // received when the invoice was made. Never changes after.
  paid: paise,                       // total received so far: at billing + later payments
  balance: paise,                    // still to receive: reduced by payments and sales returns
  returnedTotal: paise,
  paymentStatus: { type: String, enum: ['paid', 'partial', 'unpaid'], default: 'unpaid' },
  payments: [{ mode: { type: String, enum: payMode }, amount: Number, ref: String }],
  stockOverride: { type: Boolean, default: false },
  remarks: String,
  templateId: objectId('InvoiceTemplate'),
  status,
  cancelledAt: Date, cancelReason: String, cancelledBy: objectId('Owner'),
});
SaleSchema.index({ shopId: 1, invoiceNo: 1 }, { unique: true });
SaleSchema.index({ shopId: 1, date: -1 });
SaleSchema.index({ shopId: 1, buyerId: 1, date: -1 });
export const Sale = model('Sale', SaleSchema);

const SalesItemSchema = baseSchema({
  saleId: { ...objectId('Sale', true), index: true },
  productId: objectId('Product', true),
  productNo: String, name: String, brand: String, color: String, size: String, hsn: String, unit: String, // snapshot
  qtyMilli: qty, unitPrice: paise, discount: paise, gstRateBp: Number, ...taxFields, total: paise, ...returned,
  costPrice: paise,   // the product's purchase price when sold: used to estimate profit
});
export const SalesItem = model('SalesItem', SalesItemSchema);

// ---------- Payments ----------
const allocation = [{ _id: false, docId: { type: Schema.Types.ObjectId, required: true }, amount: paise }];

function paymentSchema(partyKey: 'buyerId' | 'sellerId', partyRef: string, docKey: 'saleId' | 'purchaseId', docRef: string) {
  const s = baseSchema({
    receiptNo: { type: String, required: true },
    [partyKey]: { ...objectId(partyRef, true), index: true },
    [docKey]: objectId(docRef),      // set when the payment was made against one specific document
    date: { type: Date, required: true },
    amount: { ...paise, required: true },
    mode: { type: String, enum: payMode, required: true },
    reference: String, remarks: String,
    allocations: allocation,         // how the amount was applied to documents. Any remainder is on account.
    status,
    cancelledAt: Date, cancelReason: String,
  });
  s.index({ shopId: 1, receiptNo: 1 }, { unique: true });
  s.index({ shopId: 1, date: -1 });
  s.index({ shopId: 1, 'allocations.docId': 1 });
  return s;
}
export const CustomerPayment = model('CustomerPayment', paymentSchema('buyerId', 'Buyer', 'saleId', 'Sale'));
export const SupplierPayment = model('SupplierPayment', paymentSchema('sellerId', 'Seller', 'purchaseId', 'Purchase'));

// ---------- Returns ----------
const returnLine = {
  _id: false,
  itemId: { type: Schema.Types.ObjectId, required: true }, // the SalesItem / PurchaseItem returned
  productId: objectId('Product', true), productNo: String, name: String, color: String,
  qtyMilli: qty, unitPrice: paise, gstRateBp: Number, ...taxFields, total: paise,
};
const returnMoney = {
  returnNo: { type: String, required: true },
  date: { type: Date, required: true },
  reason: String,
  taxable: paise, cgst: paise, sgst: paise, igst: paise,
  gstAdjustment: paise,           // total GST taken back
  totalValue: paise,              // value of the credit note: taxable + GST
  adjustedToDoc: paise,           // part used to reduce the unpaid balance of the original document
  refundMode: { type: String, enum: payMode },
  status, cancelledAt: Date, cancelReason: String,
};

const SalesReturnSchema = baseSchema({
  ...returnMoney, saleId: objectId('Sale', true), buyerId: objectId('Buyer'), items: [returnLine],
  refundAmount: paise,            // cash given back to the customer; the rest stays as credit on their account
});
SalesReturnSchema.index({ shopId: 1, returnNo: 1 }, { unique: true });
SalesReturnSchema.index({ shopId: 1, saleId: 1 });
export const SalesReturn = model('SalesReturn', SalesReturnSchema);

const PurchaseReturnSchema = baseSchema({
  ...returnMoney, purchaseId: objectId('Purchase', true), sellerId: objectId('Seller'), items: [returnLine],
  returnAmount: paise,            // refund received from the supplier; the rest stays as credit with them
});
PurchaseReturnSchema.index({ shopId: 1, returnNo: 1 }, { unique: true });
PurchaseReturnSchema.index({ shopId: 1, purchaseId: 1 });
export const PurchaseReturn = model('PurchaseReturn', PurchaseReturnSchema);

// ---------- Stock ledger ----------
const StockTransactionSchema = baseSchema({
  productId: { ...objectId('Product', true) },
  type: {
    type: String, required: true,
    enum: ['opening', 'purchase', 'sale', 'sales_return', 'purchase_return', 'adjustment', 'damage', 'sale_cancel', 'purchase_cancel'],
  },
  qtyMilli: { type: Number, required: true }, // signed: +in / -out
  balanceAfterMilli: Number,
  refModel: String, refId: Schema.Types.ObjectId, note: String,
  date: { type: Date, default: Date.now },
});
StockTransactionSchema.index({ shopId: 1, productId: 1, date: -1 });
export const StockTransaction = model('StockTransaction', StockTransactionSchema);
