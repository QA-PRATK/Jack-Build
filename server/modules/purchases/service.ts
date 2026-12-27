import mongoose, { ClientSession } from 'mongoose';
import { creditStatus } from '../../../shared/credit';
import { istEnd, istStart } from '../../../shared/dates';
import { calcDocument, isInterState } from '../../../shared/gst';
import type { PurchasePayload } from '../../../shared/validation';
import { withTransaction } from '../../config/db';
import { AppError } from '../../middleware/error';
import { Product, Purchase, PurchaseItem, PurchaseReturn, Seller, Shop, ShopSettings, SupplierPayment } from '../../models';
import { audit } from '../../utils/audit';
import { escapeRegex, withObjectIds } from '../../utils/http';
import { nextNumber } from '../../utils/numbering';
import { applyStock } from '../inventory/stock';

type Ctx = { shopId: string; uid: string };

/** Validates the input and works out every line and total. Nothing is written here. */
async function buildDoc(session: ClientSession, ctx: Ctx, input: PurchasePayload) {
  const [shop, seller] = await Promise.all([
    Shop.findById(ctx.shopId).session(session).lean(),
    mongoose.isValidObjectId(input.sellerId) ? Seller.findOne({ _id: input.sellerId, shopId: ctx.shopId }).session(session) : null,
  ]);
  if (!shop) throw new AppError(404, 'Shop not found');
  if (!seller) throw new AppError(404, 'Supplier not found');
  if (!seller.isActive) throw new AppError(409, 'This supplier is inactive. Activate it before recording a purchase.');

  const ids = [...new Set(input.items.map((i) => i.productId))];
  const products = await Product.find({ _id: { $in: ids }, shopId: ctx.shopId }).session(session);
  const byId = new Map(products.map((p) => [String(p._id), p]));
  for (const id of ids) {
    const p = byId.get(id);
    if (!p) throw new AppError(404, 'One of the products no longer exists');
    if (!p.isActive) throw new AppError(409, `${p.productNo} (${p.name}) is inactive and cannot be received`);
  }

  const interState = isInterState(shop.gstin, seller.gstin);
  const { lines, totals } = calcDocument(
    input.items.map((i) => ({ qtyMilli: i.qtyMilli, unitPrice: i.unitPrice, discount: 0, gstRateBp: i.gstRateBp, inclusive: input.priceMode === 'inclusive' })),
    interState,
  );
  if (input.paid > totals.grandTotal) throw new AppError(400, 'The amount paid cannot be more than the invoice total');
  if (input.paid > 0 && !input.paymentMode) throw new AppError(400, 'Choose how the amount was paid');

  const balance = totals.grandTotal - input.paid;
  const paymentStatus = balance === 0 ? 'paid' : input.paid > 0 ? 'partial' : 'unpaid';
  return { seller, byId, interState, lines, totals, balance, paymentStatus };
}

type Built = Awaited<ReturnType<typeof buildDoc>>;

function itemDocs(ctx: Ctx, purchaseId: unknown, input: PurchasePayload, built: Built) {
  return input.items.map((i, n) => {
    const p = built.byId.get(i.productId)!;
    const l = built.lines[n];
    return {
      shopId: ctx.shopId, purchaseId, productId: p._id,
      productNo: p.productNo, name: p.name, brand: p.brand, color: p.color, size: p.size, hsn: p.hsn, unit: p.unit,
      qtyMilli: i.qtyMilli, unitPrice: i.unitPrice, gstRateBp: i.gstRateBp,
      taxable: l.taxable, cgst: l.cgst, sgst: l.sgst, igst: l.igst, total: l.total,
    };
  });
}

async function receiveStock(session: ClientSession, ctx: Ctx, purchase: any, items: { productId: unknown; qtyMilli: number }[]) {
  for (const it of items) {
    await applyStock(session, ctx.shopId, it.productId as any, it.qtyMilli, 'purchase', { model: 'Purchase', id: purchase._id, note: purchase.entryNo, date: purchase.date }, { allowNegative: true });
  }
}

/** Takes stock back out and lowers what is owed. Fails if the goods have already been sold. */
async function reverseEffects(session: ClientSession, ctx: Ctx, purchase: any, items: any[], type: 'purchase_cancel' | 'adjustment', note: string) {
  for (const it of items) {
    await applyStock(session, ctx.shopId, it.productId, -it.qtyMilli, type, { model: 'Purchase', id: purchase._id, note }, { allowNegative: false });
  }
  await Seller.updateOne({ _id: purchase.sellerId, shopId: ctx.shopId }, { $inc: { outstanding: -purchase.balance } }, { session });
}

/** A purchase with payments or returns recorded against it must be unwound in the right order first. */
async function assertUntouched(session: ClientSession, ctx: Ctx, id: unknown) {
  const [pay, ret] = await Promise.all([
    SupplierPayment.exists({ shopId: ctx.shopId, status: 'active', $or: [{ purchaseId: id }, { 'allocations.docId': id }] }).session(session),
    PurchaseReturn.exists({ shopId: ctx.shopId, purchaseId: id, status: 'active' }).session(session),
  ]);
  if (pay) throw new AppError(409, 'Payments are recorded against this purchase. Cancel those payments first.');
  if (ret) throw new AppError(409, 'A purchase return exists for this entry. Cancel the return first.');
}

const priceFields = (input: PurchasePayload, built: Built) => ({
  sellerId: input.sellerId, supplierInvoiceNo: input.supplierInvoiceNo || undefined, date: new Date(`${input.date}T00:00:00+05:30`),
  priceMode: input.priceMode, interState: built.interState,
  subtotal: built.totals.subtotal, taxable: built.totals.taxable, cgst: built.totals.cgst, sgst: built.totals.sgst, igst: built.totals.igst,
  roundOff: built.totals.roundOff, grandTotal: built.totals.grandTotal, paid: input.paid, paidAtEntry: input.paid, balance: built.balance, returnedTotal: 0,
  paymentStatus: built.paymentStatus, paymentMode: input.paid > 0 ? input.paymentMode : undefined, remarks: input.remarks || undefined,
});

async function assertSupplierInvoiceFree(session: ClientSession, ctx: Ctx, input: PurchasePayload, exceptId?: unknown) {
  if (!input.supplierInvoiceNo) return;
  const dup = await Purchase.exists({
    shopId: ctx.shopId, sellerId: input.sellerId, supplierInvoiceNo: input.supplierInvoiceNo, status: 'active',
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
  }).session(session);
  if (dup) throw new AppError(409, 'This supplier invoice number is already entered for this supplier');
}

const summary = async (shopId: string, id: unknown) => {
  const result = await get(shopId, String(id));
  const s: any = result.seller;
  return { ...result, supplierCreditStatus: creditStatus(s?.creditLimit ?? 0, s?.outstanding ?? 0) };
};

export async function create(ctx: Ctx, input: PurchasePayload) {
  const id = await withTransaction(async (session) => {
    await assertSupplierInvoiceFree(session, ctx, input);
    const built = await buildDoc(session, ctx, input);
    const settings = await ShopSettings.findOne({ shopId: ctx.shopId }).session(session).lean();
    const date = new Date(`${input.date}T00:00:00+05:30`);
    const entryNo = await nextNumber(ctx.shopId, 'purchase', settings?.purchaseNoFormat ?? 'PUR/{FY}/{SEQ}', session, date);

    const [purchase] = await Purchase.create([{ ...priceFields(input, built), shopId: ctx.shopId, entryNo }], { session });
    const items = await PurchaseItem.create(itemDocs(ctx, purchase._id, input, built), { session, ordered: true });
    await receiveStock(session, ctx, purchase, items);
    await Seller.updateOne({ _id: input.sellerId, shopId: ctx.shopId }, { $inc: { outstanding: built.balance } }, { session });
    await audit(ctx, 'CREATE_PURCHASE', 'Purchase', purchase._id, { after: { entryNo, grandTotal: built.totals.grandTotal, paid: input.paid, items: items.length } }, session);
    return purchase._id;
  });
  return summary(ctx.shopId, id);
}

/**
 * Editing a saved purchase reverses its old effects and applies the new ones in one transaction,
 * keeping the same entry number. Both steps appear in the stock history and the audit log.
 */
export async function update(ctx: Ctx, id: string, input: PurchasePayload) {
  await withTransaction(async (session) => {
    const purchase = await findActive(session, ctx, id);
    await assertUntouched(session, ctx, purchase._id);
    await assertSupplierInvoiceFree(session, ctx, input, purchase._id);

    const oldItems = await PurchaseItem.find({ purchaseId: purchase._id, shopId: ctx.shopId }).session(session).lean();
    const before = { ...purchase.toObject(), items: oldItems };
    await reverseEffects(session, ctx, purchase, oldItems, 'adjustment', `Edit of ${purchase.entryNo} (old quantities removed)`);

    const built = await buildDoc(session, ctx, input);
    purchase.set(priceFields(input, built));
    await purchase.save({ session });
    await PurchaseItem.deleteMany({ purchaseId: purchase._id, shopId: ctx.shopId }, { session });
    const items = await PurchaseItem.create(itemDocs(ctx, purchase._id, input, built), { session, ordered: true });
    await receiveStock(session, ctx, purchase, items);
    await Seller.updateOne({ _id: input.sellerId, shopId: ctx.shopId }, { $inc: { outstanding: built.balance } }, { session });
    await audit(ctx, 'UPDATE_PURCHASE', 'Purchase', purchase._id, { before, after: { ...purchase.toObject(), items: items.map((i) => i.toObject()) } }, session);
  });
  return summary(ctx.shopId, id);
}

export async function cancel(ctx: Ctx, id: string, reason: string) {
  await withTransaction(async (session) => {
    const purchase = await findActive(session, ctx, id);
    await assertUntouched(session, ctx, purchase._id);
    const items = await PurchaseItem.find({ purchaseId: purchase._id, shopId: ctx.shopId }).session(session).lean();
    await reverseEffects(session, ctx, purchase, items, 'purchase_cancel', `Cancelled ${purchase.entryNo}`);
    purchase.set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: reason });
    await purchase.save({ session });
    await audit(ctx, 'CANCEL_PURCHASE', 'Purchase', purchase._id, { after: { entryNo: purchase.entryNo, reason } }, session);
  });
  return summary(ctx.shopId, id);
}

async function findActive(session: ClientSession, ctx: Ctx, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Purchase not found');
  const purchase = await Purchase.findOne({ _id: id, shopId: ctx.shopId }).session(session);
  if (!purchase) throw new AppError(404, 'Purchase not found');
  if (purchase.status === 'cancelled') throw new AppError(409, 'This purchase is already cancelled');
  return purchase;
}

export async function get(shopId: string, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Purchase not found');
  const purchase = await Purchase.findOne({ _id: id, shopId }).lean();
  if (!purchase) throw new AppError(404, 'Purchase not found');
  const [items, seller] = await Promise.all([
    PurchaseItem.find({ purchaseId: id, shopId }).sort({ _id: 1 }).lean(),
    Seller.findOne({ _id: purchase.sellerId, shopId }).lean(),
  ]);
  return { ...purchase, items, seller };
}

export async function list(shopId: string, q: { q?: string; sellerId?: string; status: string; paymentStatus?: string; from?: string; to?: string; page: number; limit: number }) {
  const filter: Record<string, any> = { shopId };
  if (q.status !== 'all') filter.status = q.status;
  if (q.paymentStatus) filter.paymentStatus = q.paymentStatus;
  if (q.sellerId) filter.sellerId = q.sellerId;
  if (q.from || q.to) filter.date = { ...(q.from ? { $gte: istStart(q.from) } : {}), ...(q.to ? { $lte: istEnd(q.to) } : {}) };
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    const sellers = await Seller.find({ shopId, $or: [{ shopName: rx }, { clientName: rx }] }, { _id: 1 }).lean();
    filter.$or = [{ entryNo: rx }, { supplierInvoiceNo: rx }, { sellerId: { $in: sellers.map((s) => s._id) } }];
  }
  const [rows, total, sum] = await Promise.all([
    Purchase.find(filter).sort({ date: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Purchase.countDocuments(filter),
    Purchase.aggregate([{ $match: { ...withObjectIds(filter, ['shopId', 'sellerId']), status: 'active' } }, { $group: { _id: null, grandTotal: { $sum: '$grandTotal' }, balance: { $sum: '$balance' } } }]),
  ]);
  const sellers = await Seller.find({ shopId, _id: { $in: rows.map((r) => r.sellerId) } }, { shopName: 1, code: 1 }).lean();
  const byId = new Map(sellers.map((s) => [String(s._id), s]));
  return {
    items: rows.map((r) => ({ ...r, seller: byId.get(String(r.sellerId)) })),
    total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)),
    totals: { grandTotal: sum[0]?.grandTotal ?? 0, balance: sum[0]?.balance ?? 0 }, // of active purchases matching the filters
  };
}
