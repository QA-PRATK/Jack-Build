import mongoose, { ClientSession } from 'mongoose';
import { istEnd, istStart } from '../../../shared/dates';
import type { PaymentPayload } from '../../../shared/validation';
import { withTransaction } from '../../config/db';
import { AppError } from '../../middleware/error';
import { Buyer, CustomerPayment, Purchase, Sale, Seller, ShopSettings, SupplierPayment } from '../../models';
import { audit } from '../../utils/audit';
import { withObjectIds } from '../../utils/http';
import { nextNumber } from '../../utils/numbering';

export type Side = 'customer' | 'supplier';
type Ctx = { shopId: string; uid: string };

const SIDES: Record<Side, any> = {
  customer: { Party: Buyer, Doc: Sale, Pay: CustomerPayment, partyKey: 'buyerId', docKey: 'saleId', docNo: 'invoiceNo', numberKind: 'receipt', fmt: 'receiptNoFormat', defaultFmt: 'RCP/{FY}/{SEQ}', who: 'customer', docWord: 'invoice' },
  supplier: { Party: Seller, Doc: Purchase, Pay: SupplierPayment, partyKey: 'sellerId', docKey: 'purchaseId', docNo: 'entryNo', numberKind: 'voucher', fmt: 'voucherNoFormat', defaultFmt: 'PAY/{FY}/{SEQ}', who: 'supplier', docWord: 'purchase' },
};

const statusOf = (paid: number, balance: number) => (balance === 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid');
const rupees = (p: number) => `₹${(p / 100).toFixed(2)}`;

/** Moves `amount` onto (or off) a document's paid and balance, keeping its payment status right. */
async function shiftDoc(session: ClientSession, doc: any, amount: number) {
  doc.paid += amount;
  doc.balance -= amount;
  doc.paymentStatus = statusOf(doc.paid, doc.balance);
  await doc.save({ session });
}

export async function create(side: Side, ctx: Ctx, input: PaymentPayload) {
  const c = SIDES[side];
  const id = await withTransaction(async (session) => {
    const party = mongoose.isValidObjectId(input.partyId) ? await c.Party.findOne({ _id: input.partyId, shopId: ctx.shopId }).session(session) : null;
    if (!party) throw new AppError(404, `${c.who[0].toUpperCase()}${c.who.slice(1)} not found`);

    const allocations: { docId: any; amount: number }[] = [];
    let left = input.amount;
    if (input.docId) {
      const doc = mongoose.isValidObjectId(input.docId) ? await c.Doc.findOne({ _id: input.docId, shopId: ctx.shopId, [c.partyKey]: party._id, status: 'active' }).session(session) : null;
      if (!doc) throw new AppError(404, `That ${c.docWord} was not found for this ${c.who}`);
      if (doc.balance <= 0) throw new AppError(409, `That ${c.docWord} is already fully settled`);
      if (input.amount > doc.balance) throw new AppError(400, `The amount is more than the balance of that ${c.docWord} (${rupees(doc.balance)})`);
      await shiftDoc(session, doc, input.amount);
      allocations.push({ docId: doc._id, amount: input.amount });
      left = 0;
    } else {
      // Oldest unpaid first
      const open = await c.Doc.find({ shopId: ctx.shopId, [c.partyKey]: party._id, status: 'active', balance: { $gt: 0 } }).sort({ date: 1, _id: 1 }).session(session);
      for (const doc of open) {
        if (left <= 0) break;
        const take = Math.min(left, doc.balance);
        await shiftDoc(session, doc, take);
        allocations.push({ docId: doc._id, amount: take });
        left -= take;
      }
    }

    const settings = await ShopSettings.findOne({ shopId: ctx.shopId }).session(session).lean();
    const date = new Date(`${input.date}T00:00:00+05:30`);
    const receiptNo = await nextNumber(ctx.shopId, c.numberKind, (settings as any)?.[c.fmt] ?? c.defaultFmt, session, date);
    const [pay] = await c.Pay.create([{
      shopId: ctx.shopId, receiptNo, [c.partyKey]: party._id, [c.docKey]: input.docId, date, amount: input.amount, mode: input.mode,
      reference: input.reference || undefined, remarks: input.remarks || undefined, allocations,
    }], { session });
    await c.Party.updateOne({ _id: party._id, shopId: ctx.shopId }, { $inc: { outstanding: -input.amount } }, { session });
    await audit(ctx, `CREATE_${side.toUpperCase()}_PAYMENT`, c.Pay.modelName, pay._id, { after: { receiptNo, amount: input.amount, allocated: input.amount - left, onAccount: left } }, session);
    return pay._id;
  });
  return get(side, ctx.shopId, String(id));
}

export async function cancel(side: Side, ctx: Ctx, id: string, reason: string) {
  const c = SIDES[side];
  await withTransaction(async (session) => {
    const pay = mongoose.isValidObjectId(id) ? await c.Pay.findOne({ _id: id, shopId: ctx.shopId }).session(session) : null;
    if (!pay) throw new AppError(404, 'Payment not found');
    if (pay.status === 'cancelled') throw new AppError(409, 'This payment is already cancelled');
    for (const a of pay.allocations) {
      const doc = await c.Doc.findOne({ _id: a.docId, shopId: ctx.shopId }).session(session);
      if (doc) await shiftDoc(session, doc, -a.amount);
    }
    await c.Party.updateOne({ _id: pay[c.partyKey], shopId: ctx.shopId }, { $inc: { outstanding: pay.amount } }, { session });
    pay.set({ status: 'cancelled', cancelledAt: new Date(), cancelReason: reason });
    await pay.save({ session });
    await audit(ctx, `CANCEL_${side.toUpperCase()}_PAYMENT`, c.Pay.modelName, pay._id, { after: { receiptNo: pay.receiptNo, reason } }, session);
  });
  return get(side, ctx.shopId, id);
}

export async function get(side: Side, shopId: string, id: string) {
  const c = SIDES[side];
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Payment not found');
  const pay = await c.Pay.findOne({ _id: id, shopId }).lean();
  if (!pay) throw new AppError(404, 'Payment not found');
  const [party, docs] = await Promise.all([
    c.Party.findOne({ _id: pay[c.partyKey], shopId }, { shopName: 1, code: 1, outstanding: 1 }).lean(),
    c.Doc.find({ shopId, _id: { $in: pay.allocations.map((a: any) => a.docId) } }, { [c.docNo]: 1, grandTotal: 1 }).lean(),
  ]);
  const byId = new Map<string, any>(docs.map((d: any) => [String(d._id), d]));
  const allocated = pay.allocations.reduce((a: number, x: any) => a + x.amount, 0);
  return {
    ...pay, party,
    allocations: pay.allocations.map((a: any) => ({ ...a, docNo: byId.get(String(a.docId))?.[c.docNo], docTotal: byId.get(String(a.docId))?.grandTotal })),
    onAccount: pay.amount - allocated,
  };
}

export async function list(side: Side, shopId: string, q: { partyId?: string; docId?: string; mode?: string; status: string; from?: string; to?: string; page: number; limit: number }) {
  const c = SIDES[side];
  const filter: Record<string, any> = { shopId };
  if (q.status !== 'all') filter.status = q.status;
  if (q.partyId) filter[c.partyKey] = q.partyId;
  if (q.mode) filter.mode = q.mode;
  if (q.docId) filter['allocations.docId'] = q.docId;
  if (q.from || q.to) filter.date = { ...(q.from ? { $gte: istStart(q.from) } : {}), ...(q.to ? { $lte: istEnd(q.to) } : {}) };
  const [rows, total, sum] = await Promise.all([
    c.Pay.find(filter).sort({ date: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    c.Pay.countDocuments(filter),
    c.Pay.aggregate([{ $match: { ...withObjectIds(filter, ['shopId', c.partyKey, 'allocations.docId']), status: 'active' } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]),
  ]);
  const parties = await c.Party.find({ shopId, _id: { $in: rows.map((r: any) => r[c.partyKey]) } }, { shopName: 1, code: 1 }).lean();
  const byId = new Map(parties.map((p: any) => [String(p._id), p]));
  return { items: rows.map((r: any) => ({ ...r, party: byId.get(String(r[c.partyKey])) })), total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)), totals: { amount: sum[0]?.amount ?? 0 } };
}

/** Unpaid invoices or purchases for one customer or supplier, oldest first. */
export async function openDocuments(side: Side, shopId: string, partyId: string) {
  const c = SIDES[side];
  if (!mongoose.isValidObjectId(partyId)) throw new AppError(404, 'Not found');
  const party = await c.Party.findOne({ _id: partyId, shopId }, { shopName: 1, code: 1, outstanding: 1, creditLimit: 1 }).lean();
  if (!party) throw new AppError(404, `${c.who[0].toUpperCase()}${c.who.slice(1)} not found`);
  const docs = await c.Doc.find({ shopId, [c.partyKey]: partyId, status: 'active', balance: { $gt: 0 } }).sort({ date: 1, _id: 1 })
    .select(`${c.docNo} date grandTotal paid balance`).lean();
  return { party, documents: docs.map((d: any) => ({ _id: d._id, docNo: d[c.docNo], date: d.date, grandTotal: d.grandTotal, paid: d.paid, balance: d.balance })) };
}
