import mongoose, { ClientSession } from 'mongoose';
import { istEnd, istStart } from '../../../shared/dates';
import { returnLineValue, splitCredit } from '../../../shared/returns';
import type { ReturnPayload } from '../../../shared/validation';
import { withTransaction } from '../../config/db';
import { AppError } from '../../middleware/error';
import { Buyer, Purchase, PurchaseItem, PurchaseReturn, Sale, SalesItem, SalesReturn, Seller, ShopSettings } from '../../models';
import { audit } from '../../utils/audit';
import { withObjectIds } from '../../utils/http';
import { nextNumber } from '../../utils/numbering';
import { applyStock } from '../inventory/stock';

export type Kind = 'sales' | 'purchase';
type Ctx = { shopId: string; uid: string };

const KINDS: Record<Kind, any> = {
  sales: { Doc: Sale, Item: SalesItem, Ret: SalesReturn, Party: Buyer, partyKey: 'buyerId', docKey: 'saleId', docNo: 'invoiceNo', numberKind: 'salesReturn', fmt: 'salesReturnNoFormat', defaultFmt: 'SRN/{FY}/{SEQ}', cashField: 'refundAmount', stockType: 'sales_return', stockSign: 1, word: 'invoice', soldWord: 'sold' },
  purchase: { Doc: Purchase, Item: PurchaseItem, Ret: PurchaseReturn, Party: Seller, partyKey: 'sellerId', docKey: 'purchaseId', docNo: 'entryNo', numberKind: 'purchaseReturn', fmt: 'purchaseReturnNoFormat', defaultFmt: 'PRN/{FY}/{SEQ}', cashField: 'returnAmount', stockType: 'purchase_return', stockSign: -1, word: 'purchase', soldWord: 'received' },
};

const statusOf = (paid: number, balance: number) => (balance === 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid');

async function applyToItem(session: ClientSession, Item: any, id: unknown, v: { qty: number; taxable: number; cgst: number; sgst: number; igst: number }, sign: 1 | -1) {
  await Item.updateOne({ _id: id }, { $inc: {
    returnedQtyMilli: sign * v.qty, returnedTaxable: sign * v.taxable, returnedCgst: sign * v.cgst, returnedSgst: sign * v.sgst, returnedIgst: sign * v.igst,
  } }, { session });
}

export async function create(kind: Kind, ctx: Ctx, input: ReturnPayload) {
  const c = KINDS[kind];
  const id = await withTransaction(async (session) => {
    const doc = mongoose.isValidObjectId(input.docId) ? await c.Doc.findOne({ _id: input.docId, shopId: ctx.shopId }).session(session) : null;
    if (!doc) throw new AppError(404, `${c.word[0].toUpperCase()}${c.word.slice(1)} not found`);
    if (doc.status === 'cancelled') throw new AppError(409, `This ${c.word} is cancelled, so nothing can be returned against it`);

    const items = await c.Item.find({ [c.docKey]: doc._id, shopId: ctx.shopId }).session(session);
    const byId = new Map<string, any>(items.map((i: any) => [String(i._id), i]));
    const seen = new Set<string>();
    const lines: any[] = [];
    for (const req of input.items) {
      const item = byId.get(req.itemId);
      if (!item) throw new AppError(400, `One of the items is not on this ${c.word}`);
      if (seen.has(req.itemId)) throw new AppError(400, 'The same item is listed twice');
      seen.add(req.itemId);
      let v;
      try { v = returnLineValue(item, req.qtyMilli); } catch { throw new AppError(400, `${item.productNo}: you can only return up to what was ${c.soldWord} and not yet returned`); }
      lines.push({ item, req, v });
    }

    const sum = (f: (l: any) => number) => lines.reduce((a, l) => a + f(l), 0);
    const taxable = sum((l) => l.v.taxable), cgst = sum((l) => l.v.cgst), sgst = sum((l) => l.v.sgst), igst = sum((l) => l.v.igst);
    const totalValue = taxable + cgst + sgst + igst;

    const { adjustedToDoc, remainder } = splitCredit(totalValue, doc.balance);
    const cash = input.refundAmount;
    if (cash > remainder) throw new AppError(400, `The refund is more than the credit left after settling the ${c.word} balance (₹${(remainder / 100).toFixed(2)})`);
    if (cash > 0 && !input.refundMode) throw new AppError(400, 'Choose how the refund is paid');
    if (!doc[c.partyKey] && cash !== remainder) throw new AppError(400, 'There is no customer account to hold credit, so the full amount must be refunded');

    for (const { item, req, v } of lines) {
      await applyStock(session, ctx.shopId, item.productId, c.stockSign * req.qtyMilli, c.stockType,
        { model: kind === 'sales' ? 'SalesReturn' : 'PurchaseReturn', id: doc._id, note: `Return against ${doc[c.docNo]}`, date: new Date(`${input.date}T00:00:00+05:30`) },
        { allowNegative: c.stockSign > 0 });   // sold goods can always come back; goods sent back to a supplier must be in stock
      await applyToItem(session, c.Item, item._id, { qty: req.qtyMilli, ...pick(v) }, 1);
    }

    doc.balance -= adjustedToDoc;
    doc.returnedTotal = (doc.returnedTotal ?? 0) + totalValue;
    doc.paymentStatus = statusOf(doc.paid, doc.balance);
    await doc.save({ session });
    if (doc[c.partyKey]) await c.Party.updateOne({ _id: doc[c.partyKey], shopId: ctx.shopId }, { $inc: { outstanding: -(totalValue - cash) } }, { session });

    const settings = await ShopSettings.findOne({ shopId: ctx.shopId }).session(session).lean();
    const date = new Date(`${input.date}T00:00:00+05:30`);
    const returnNo = await nextNumber(ctx.shopId, c.numberKind, (settings as any)?.[c.fmt] ?? c.defaultFmt, session, date);
    const [ret] = await c.Ret.create([{
      shopId: ctx.shopId, returnNo, date, [c.docKey]: doc._id, [c.partyKey]: doc[c.partyKey], reason: input.reason,
      items: lines.map(({ item, req, v }) => ({ itemId: item._id, productId: item.productId, productNo: item.productNo, name: item.name, color: item.color, qtyMilli: req.qtyMilli, unitPrice: item.unitPrice, gstRateBp: item.gstRateBp, taxable: v.taxable, cgst: v.cgst, sgst: v.sgst, igst: v.igst, total: v.total })),
      taxable, cgst, sgst, igst, gstAdjustment: cgst + sgst + igst, totalValue, adjustedToDoc, [c.cashField]: cash, refundMode: cash > 0 ? input.refundMode : undefined,
    }], { session });
    await audit(ctx, `CREATE_${kind.toUpperCase()}_RETURN`, c.Ret.modelName, ret._id, { after: { returnNo, against: doc[c.docNo], totalValue, adjustedToDoc, cash } }, session);
    return ret._id;
  });
  return get(kind, ctx.shopId, String(id));
}

const pick = (v: any) => ({ taxable: v.taxable, cgst: v.cgst, sgst: v.sgst, igst: v.igst });

export async function cancel(kind: Kind, ctx: Ctx, id: string, reason: string) {
  const c = KINDS[kind];
  await withTransaction(async (session) => {
    const ret = mongoose.isValidObjectId(id) ? await c.Ret.findOne({ _id: id, shopId: ctx.shopId }).session(session) : null;
    if (!ret) throw new AppError(404, 'Return not found');
    if (ret.status === 'cancelled') throw new AppError(409, 'This return is already cancelled');
    const doc = await c.Doc.findOne({ _id: ret[c.docKey], shopId: ctx.shopId }).session(session);
    if (!doc) throw new AppError(404, 'The original document no longer exists');

    for (const l of ret.items) {
      await applyStock(session, ctx.shopId, l.productId, -c.stockSign * l.qtyMilli, c.stockType === 'sales_return' ? 'sale' : 'purchase',
        { model: kind === 'sales' ? 'SalesReturn' : 'PurchaseReturn', id: ret._id, note: `Cancelled return ${ret.returnNo}` },
        { allowNegative: c.stockSign < 0 });   // taking back a sales return needs the goods still in stock
      await applyToItem(session, c.Item, l.itemId, { qty: l.qtyMilli, taxable: l.taxable, cgst: l.cgst, sgst: l.sgst, igst: l.igst }, -1);
    }
    const cash = ret[c.cashField] ?? 0;
    doc.balance += ret.adjustedToDoc;
    doc.returnedTotal -= ret.totalValue;
    doc.paymentStatus = statusOf(doc.paid, doc.balance);
    await doc.save({ session });
    if (doc[c.partyKey]) await c.Party.updateOne({ _id: doc[c.partyKey], shopId: ctx.shopId }, { $inc: { outstanding: ret.totalValue - cash } }, { session });
    ret.set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: reason });
    await ret.save({ session });
    await audit(ctx, `CANCEL_${kind.toUpperCase()}_RETURN`, c.Ret.modelName, ret._id, { after: { returnNo: ret.returnNo, reason } }, session);
  });
  return get(kind, ctx.shopId, id);
}

export async function get(kind: Kind, shopId: string, id: string) {
  const c = KINDS[kind];
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Return not found');
  const ret = await c.Ret.findOne({ _id: id, shopId }).lean();
  if (!ret) throw new AppError(404, 'Return not found');
  const [doc, party] = await Promise.all([
    c.Doc.findOne({ _id: ret[c.docKey], shopId }, { [c.docNo]: 1, date: 1, grandTotal: 1, balance: 1 }).lean(),
    ret[c.partyKey] ? c.Party.findOne({ _id: ret[c.partyKey], shopId }, { shopName: 1, code: 1, outstanding: 1 }).lean() : null,
  ]);
  const cash = ret[c.cashField] ?? 0;
  return { ...ret, cash, creditOnAccount: ret.totalValue - ret.adjustedToDoc - cash, doc: doc && { ...doc, docNo: (doc as any)[c.docNo] }, party };
}

export async function list(kind: Kind, shopId: string, q: { partyId?: string; docId?: string; status: string; from?: string; to?: string; page: number; limit: number }) {
  const c = KINDS[kind];
  const filter: Record<string, any> = { shopId };
  if (q.status !== 'all') filter.status = q.status;
  if (q.partyId) filter[c.partyKey] = q.partyId;
  if (q.docId) filter[c.docKey] = q.docId;
  if (q.from || q.to) filter.date = { ...(q.from ? { $gte: istStart(q.from) } : {}), ...(q.to ? { $lte: istEnd(q.to) } : {}) };
  const [rows, total, sum] = await Promise.all([
    c.Ret.find(filter).sort({ date: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    c.Ret.countDocuments(filter),
    c.Ret.aggregate([{ $match: { ...withObjectIds(filter, ['shopId', c.partyKey, c.docKey]), status: 'active' } }, { $group: { _id: null, value: { $sum: '$totalValue' }, gst: { $sum: '$gstAdjustment' } } }]),
  ]);
  const [docs, parties] = await Promise.all([
    c.Doc.find({ shopId, _id: { $in: rows.map((r: any) => r[c.docKey]) } }, { [c.docNo]: 1 }).lean(),
    c.Party.find({ shopId, _id: { $in: rows.map((r: any) => r[c.partyKey]).filter(Boolean) } }, { shopName: 1, code: 1 }).lean(),
  ]);
  const dById = new Map(docs.map((d: any) => [String(d._id), d[c.docNo]]));
  const pById = new Map(parties.map((p: any) => [String(p._id), p]));
  return {
    items: rows.map((r: any) => ({ ...r, docNo: dById.get(String(r[c.docKey])), party: pById.get(String(r[c.partyKey])) })),
    total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)), totals: { value: sum[0]?.value ?? 0, gst: sum[0]?.gst ?? 0 },
  };
}
