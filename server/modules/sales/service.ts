import mongoose, { ClientSession } from 'mongoose';
import { creditStatus } from '../../../shared/credit';
import { istEnd, istStart } from '../../../shared/dates';
import { calcDocument, placeOfSupply } from '../../../shared/gst';
import { lineAmount } from '../../../shared/money';
import type { SalePayload } from '../../../shared/validation';
import { withTransaction } from '../../config/db';
import { AppError } from '../../middleware/error';
import { Buyer, CustomerPayment, InvoiceTemplate, Product, Sale, SalesItem, SalesReturn, Shop, ShopSettings } from '../../models';
import { audit } from '../../utils/audit';
import { escapeRegex, withObjectIds } from '../../utils/http';
import { nextNumber } from '../../utils/numbering';
import { applyStock } from '../inventory/stock';

type Ctx = { shopId: string; uid: string; role?: string };
const MAY_OVERRIDE = ['owner', 'manager'];

async function build(session: ClientSession, ctx: Ctx, input: SalePayload) {
  if (input.stockOverride && !MAY_OVERRIDE.includes(ctx.role ?? '')) {
    throw new AppError(403, 'Only the owner or a manager can sell more than the recorded stock');
  }
  const [shop, settings] = await Promise.all([Shop.findById(ctx.shopId).session(session).lean(), ShopSettings.findOne({ shopId: ctx.shopId }).session(session).lean()]);
  if (!shop) throw new AppError(404, 'Shop not found');

  let buyer: any = null;
  if (input.buyerId) {
    buyer = mongoose.isValidObjectId(input.buyerId) ? await Buyer.findOne({ _id: input.buyerId, shopId: ctx.shopId }).session(session) : null;
    if (!buyer) throw new AppError(404, 'Customer not found');
    if (!buyer.isActive) throw new AppError(409, 'This customer is inactive. Activate them before billing.');
  }

  const ids = [...new Set(input.items.map((i) => i.productId))];
  const products = await Product.find({ _id: { $in: ids }, shopId: ctx.shopId }).session(session);
  const byId = new Map(products.map((p) => [String(p._id), p]));
  for (const id of ids) {
    const p = byId.get(id);
    if (!p) throw new AppError(404, 'One of the products no longer exists');
    if (!p.isActive) throw new AppError(409, `${p.productNo} (${p.name}) is inactive and cannot be sold`);
  }

  input.items.forEach((i, n) => {
    if (i.discount > lineAmount(i.qtyMilli, i.unitPrice)) throw new AppError(400, `Row ${n + 1}: the discount is more than the item amount`);
  });

  const pos = placeOfSupply(shop.stateCode, buyer?.gstin, input.placeOfSupply);
  const interState = pos !== shop.stateCode;
  const { lines, totals } = calcDocument(
    input.items.map((i) => ({ qtyMilli: i.qtyMilli, unitPrice: i.unitPrice, discount: i.discount, gstRateBp: byId.get(i.productId)!.gstRateBp, inclusive: input.priceMode === 'inclusive' })),
    interState,
  );

  const paid = input.payments.reduce((a, p) => a + p.amount, 0);
  if (paid > totals.grandTotal) throw new AppError(400, 'The amount received is more than the invoice total');
  if (!buyer && paid !== totals.grandTotal) throw new AppError(400, 'A sale without a registered customer must be paid in full. Choose a customer to sell on credit.');

  // Stock check, adding up lines that use the same product
  const need = new Map<string, number>();
  input.items.forEach((i) => need.set(i.productId, (need.get(i.productId) ?? 0) + i.qtyMilli));
  const short = [...need].filter(([id, q]) => byId.get(id)!.stockMilli < q).map(([id, q]) => ({ p: byId.get(id)!, q }));
  const allowShort = input.stockOverride || !!settings?.allowNegativeStock;
  if (short.length && !allowShort) {
    const list = short.map(({ p, q }) => `${p.productNo} ${p.name} (have ${p.stockMilli / 1000}, need ${q / 1000})`).join('; ');
    throw new AppError(409, `Not enough stock: ${list}`);
  }

  const balance = totals.grandTotal - paid;
  return { shop, settings, buyer, byId, pos, interState, lines, totals, paid, balance, oversold: short.length > 0, allowShort,
    paymentStatus: balance === 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid' };
}

export async function create(ctx: Ctx, input: SalePayload) {
  const id = await withTransaction(async (session) => {
    const b = await build(session, ctx, input);
    const date = new Date(`${input.date}T00:00:00+05:30`);
    const invoiceNo = await nextNumber(ctx.shopId, 'sale', b.settings?.invoiceNoFormat ?? 'INV/{FY}/{SEQ}', session, date);

    let templateId = input.templateId;
    if (!templateId) templateId = String((await InvoiceTemplate.findOne({ shopId: ctx.shopId, isDefault: true }, { _id: 1 }).session(session).lean())?._id ?? '') || undefined;

    const buyerSnapshot = b.buyer
      ? { name: b.buyer.shopName, clientName: b.buyer.clientName, gstin: b.buyer.gstin, address: b.buyer.address, mobile: b.buyer.mobile, code: b.buyer.code }
      : { name: 'Walk-in customer' };

    const [sale] = await Sale.create([{
      shopId: ctx.shopId, invoiceNo, date, buyerId: b.buyer?._id, buyerSnapshot, placeOfSupply: b.pos, interState: b.interState, priceMode: input.priceMode,
      subtotal: b.totals.subtotal, discount: b.totals.discount, taxable: b.totals.taxable, cgst: b.totals.cgst, sgst: b.totals.sgst, igst: b.totals.igst,
      roundOff: b.totals.roundOff, grandTotal: b.totals.grandTotal, paidAtBilling: b.paid, paid: b.paid, balance: b.balance, returnedTotal: 0,
      paymentStatus: b.paymentStatus, payments: input.payments.map((p) => ({ ...p, ref: p.ref || undefined })),
      stockOverride: b.oversold, remarks: input.remarks || undefined, templateId,
    }], { session });

    const items = await SalesItem.create(input.items.map((i, n) => {
      const p = b.byId.get(i.productId)!;
      const l = b.lines[n];
      return {
        shopId: ctx.shopId, saleId: sale._id, productId: p._id, productNo: p.productNo, name: p.name, brand: p.brand, color: p.color, size: p.size, hsn: p.hsn, unit: p.unit,
        qtyMilli: i.qtyMilli, unitPrice: i.unitPrice, discount: i.discount, gstRateBp: p.gstRateBp, taxable: l.taxable, cgst: l.cgst, sgst: l.sgst, igst: l.igst, total: l.total, costPrice: p.purchasePrice ?? 0,
      };
    }), { session, ordered: true });

    for (const it of items) {
      await applyStock(session, ctx.shopId, it.productId, -it.qtyMilli, 'sale', { model: 'Sale', id: sale._id, note: invoiceNo, date }, { allowNegative: b.allowShort });
    }
    if (b.buyer) await Buyer.updateOne({ _id: b.buyer._id, shopId: ctx.shopId }, { $inc: { outstanding: b.balance } }, { session });
    await audit(ctx, 'CREATE_SALE', 'Sale', sale._id, { after: { invoiceNo, grandTotal: b.totals.grandTotal, paid: b.paid, items: items.length, stockOverride: b.oversold } }, session);
    return sale._id;
  });
  return get(ctx.shopId, String(id));
}

export async function cancel(ctx: Ctx, id: string, reason: string) {
  await withTransaction(async (session) => {
    if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Invoice not found');
    const sale = await Sale.findOne({ _id: id, shopId: ctx.shopId }).session(session);
    if (!sale) throw new AppError(404, 'Invoice not found');
    if (sale.status === 'cancelled') throw new AppError(409, 'This invoice is already cancelled');

    const [pay, ret] = await Promise.all([
      CustomerPayment.exists({ shopId: ctx.shopId, status: 'active', $or: [{ saleId: id }, { 'allocations.docId': id }] }).session(session),
      SalesReturn.exists({ shopId: ctx.shopId, saleId: id, status: 'active' }).session(session),
    ]);
    if (pay) throw new AppError(409, 'Payments are recorded against this invoice. Cancel those payments first.');
    if (ret) throw new AppError(409, 'A sales return exists for this invoice. Cancel the return first.');

    const items = await SalesItem.find({ saleId: id, shopId: ctx.shopId }).session(session).lean();
    for (const it of items) {
      await applyStock(session, ctx.shopId, it.productId as any, it.qtyMilli, 'sale_cancel', { model: 'Sale', id: sale._id, note: `Cancelled ${sale.invoiceNo}` }, { allowNegative: true });
    }
    if (sale.buyerId) await Buyer.updateOne({ _id: sale.buyerId, shopId: ctx.shopId }, { $inc: { outstanding: -sale.balance } }, { session });
    sale.set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: reason, cancelledBy: ctx.uid });
    await sale.save({ session });
    await audit(ctx, 'CANCEL_SALE', 'Sale', sale._id, { after: { invoiceNo: sale.invoiceNo, reason } }, session);
  });
  return get(ctx.shopId, id);
}

export async function get(shopId: string, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Invoice not found');
  const sale = await Sale.findOne({ _id: id, shopId }).lean();
  if (!sale) throw new AppError(404, 'Invoice not found');
  const [items, buyer] = await Promise.all([
    SalesItem.find({ saleId: id, shopId }).sort({ _id: 1 }).lean(),
    sale.buyerId ? Buyer.findOne({ _id: sale.buyerId, shopId }).lean() : null,
  ]);
  return { ...sale, items, buyer, buyerCreditStatus: buyer ? creditStatus(buyer.creditLimit ?? 0, buyer.outstanding ?? 0) : 'none' };
}

export async function list(shopId: string, q: { q?: string; buyerId?: string; status: string; paymentStatus?: string; from?: string; to?: string; page: number; limit: number }) {
  const filter: Record<string, any> = { shopId };
  if (q.status !== 'all') filter.status = q.status;
  if (q.paymentStatus) filter.paymentStatus = q.paymentStatus;
  if (q.buyerId) filter.buyerId = q.buyerId;
  if (q.from || q.to) filter.date = { ...(q.from ? { $gte: istStart(q.from) } : {}), ...(q.to ? { $lte: istEnd(q.to) } : {}) };
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [{ invoiceNo: rx }, { 'buyerSnapshot.name': rx }, { 'buyerSnapshot.mobile': rx }];
  }
  const [items, total, sum] = await Promise.all([
    Sale.find(filter).sort({ date: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Sale.countDocuments(filter),
    Sale.aggregate([{ $match: { ...withObjectIds(filter, ['shopId', 'buyerId']), status: 'active' } }, { $group: { _id: null, grandTotal: { $sum: '$grandTotal' }, balance: { $sum: '$balance' }, gst: { $sum: { $add: ['$cgst', '$sgst', '$igst'] } } } }]),
  ]);
  return { items, total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)), totals: { grandTotal: sum[0]?.grandTotal ?? 0, balance: sum[0]?.balance ?? 0, gst: sum[0]?.gst ?? 0 } };
}
