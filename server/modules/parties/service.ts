import mongoose from 'mongoose';
import { creditStatus } from '../../../shared/credit';
import { istEnd, istStart } from '../../../shared/dates';
import type { PartyPayload } from '../../../shared/validation';
import { AppError } from '../../middleware/error';
import { Buyer, CustomerPayment, Purchase, PurchaseReturn, Sale, SalesReturn, Seller, SupplierPayment } from '../../models';
import { audit } from '../../utils/audit';
import { escapeRegex } from '../../utils/http';

export type Kind = 'seller' | 'buyer';
type Ctx = { shopId: string; uid: string };

const model = (kind: Kind) => (kind === 'seller' ? Seller : Buyer);
const label = (kind: Kind) => (kind === 'seller' ? 'Supplier' : 'Customer');

const present = (doc: any) => ({
  ...doc,
  creditStatus: creditStatus(doc.creditLimit ?? 0, doc.outstanding ?? 0),
});

async function find(kind: Kind, shopId: string, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, `${label(kind)} not found`);
  const doc = await model(kind).findOne({ _id: id, shopId });
  if (!doc) throw new AppError(404, `${label(kind)} not found`);
  return doc;
}

export async function list(kind: Kind, shopId: string, p: { q?: string; status: string; page: number; limit: number }) {
  const filter: Record<string, unknown> = { shopId };
  if (p.status !== 'all') filter.isActive = p.status === 'active';
  if (p.q) {
    const rx = new RegExp(escapeRegex(p.q), 'i');
    filter.$or = [{ shopName: rx }, { clientName: rx }, { code: rx }, { mobile: rx }, { gstin: rx }];
  }
  const [items, total] = await Promise.all([
    model(kind).find(filter).sort({ shopName: 1 }).skip((p.page - 1) * p.limit).limit(p.limit).lean(),
    model(kind).countDocuments(filter),
  ]);
  return { items: items.map(present), total, page: p.page, pages: Math.max(1, Math.ceil(total / p.limit)) };
}

/** Smallest unused 4-digit ID after the highest one in use. */
export async function nextCode(kind: Kind, shopId: string): Promise<string> {
  const used = new Set((await model(kind).find({ shopId }, { code: 1 }).lean()).map((d: any) => Number(d.code)));
  const max = used.size ? Math.max(...used) : 1000;
  for (let n = Math.max(max + 1, 1001); n <= 9999; n++) if (!used.has(n)) return String(n);
  for (let n = 1000; n <= 9999; n++) if (!used.has(n)) return String(n);
  throw new AppError(409, 'All 4-digit IDs are in use');
}

export async function get(kind: Kind, shopId: string, id: string) {
  return present((await find(kind, shopId, id)).toObject());
}

export async function create(kind: Kind, ctx: Ctx, input: PartyPayload) {
  const code = input.code || (await nextCode(kind, ctx.shopId));
  if (await model(kind).exists({ shopId: ctx.shopId, code })) throw new AppError(409, 'This ID is already in use');
  const doc = await model(kind).create({
    ...input, code, shopId: ctx.shopId,
    gstin: input.gstin || undefined, stateCode: input.gstin ? input.gstin.slice(0, 2) : undefined,
    outstanding: input.openingBalance,
  });
  await audit(ctx, `CREATE_${kind.toUpperCase()}`, label(kind), doc._id, { after: doc.toObject() });
  return present(doc.toObject());
}

export async function update(kind: Kind, ctx: Ctx, id: string, input: PartyPayload) {
  const doc = await find(kind, ctx.shopId, id);
  const before = doc.toObject();

  // The 4-digit ID never changes once issued. Changing the opening balance shifts the outstanding by the same amount.
  const openingDelta = input.openingBalance - (doc.openingBalance ?? 0);
  doc.set({
    shopName: input.shopName, clientName: input.clientName, address: input.address, mobile: input.mobile || undefined,
    phone: input.phone, email: input.email || undefined, remarks: input.remarks,
    gstin: input.gstin || undefined, stateCode: input.gstin ? input.gstin.slice(0, 2) : undefined,
    creditLimit: input.creditLimit, openingBalance: input.openingBalance,
    outstanding: (doc.outstanding ?? 0) + openingDelta,
  });
  await doc.save();
  await audit(ctx, `UPDATE_${kind.toUpperCase()}`, label(kind), doc._id, { before, after: doc.toObject() });
  return present(doc.toObject());
}

export async function setActive(kind: Kind, ctx: Ctx, id: string, isActive: boolean) {
  const doc = await find(kind, ctx.shopId, id);
  doc.isActive = isActive;
  await doc.save();
  await audit(ctx, isActive ? `ACTIVATE_${kind.toUpperCase()}` : `DEACTIVATE_${kind.toUpperCase()}`, label(kind), doc._id);
  return present(doc.toObject());
}

async function hasTransactions(kind: Kind, shopId: string, id: string): Promise<boolean> {
  const checks = kind === 'buyer'
    ? [Sale.exists({ shopId, buyerId: id }), CustomerPayment.exists({ shopId, buyerId: id })]
    : [Purchase.exists({ shopId, sellerId: id }), SupplierPayment.exists({ shopId, sellerId: id })];
  return (await Promise.all(checks)).some(Boolean);
}

/** Only parties with no transactions can be removed. Others must be deactivated so history stays intact. */
export async function remove(kind: Kind, ctx: Ctx, id: string) {
  const doc = await find(kind, ctx.shopId, id);
  if (await hasTransactions(kind, ctx.shopId, id)) {
    throw new AppError(409, `This ${label(kind).toLowerCase()} has transactions and cannot be deleted. Deactivate it instead.`);
  }
  await doc.deleteOne();
  await audit(ctx, `DELETE_${kind.toUpperCase()}`, label(kind), doc._id, { before: doc.toObject() });
}

const rangeFilter = (from?: string, to?: string) => {
  const r: Record<string, Date> = {};
  if (from) r.$gte = istStart(from);
  if (to) r.$lte = istEnd(to);
  return Object.keys(r).length ? { date: r } : {};
};

/** Invoices (buyer) or purchase entries (seller), newest first. */
export async function documents(kind: Kind, shopId: string, id: string, from?: string, to?: string) {
  await find(kind, shopId, id);
  const M: any = kind === 'buyer' ? Sale : Purchase;
  const key = kind === 'buyer' ? 'buyerId' : 'sellerId';
  return M.find({ shopId, [key]: id, ...rangeFilter(from, to) }).sort({ date: -1 }).limit(500).lean();
}

export async function payments(kind: Kind, shopId: string, id: string, from?: string, to?: string) {
  await find(kind, shopId, id);
  const M: any = kind === 'buyer' ? CustomerPayment : SupplierPayment;
  const key = kind === 'buyer' ? 'buyerId' : 'sellerId';
  return M.find({ shopId, [key]: id, ...rangeFilter(from, to) }).sort({ date: -1 }).limit(500).lean();
}

/**
 * Ledger from the opening balance. `charge` raises the outstanding (an invoice or purchase), `settled`
 * lowers it (money paid at billing, or a payment). Cancelled documents are listed but carry no amounts.
 * Phases 8 and 10 must keep this in step with how they post invoices and payments.
 */
export async function ledger(kind: Kind, shopId: string, id: string) {
  const party: any = await find(kind, shopId, id);
  const DocM: any = kind === 'buyer' ? Sale : Purchase;
  const PayM: any = kind === 'buyer' ? CustomerPayment : SupplierPayment;
  const docs: any[] = await DocM.find({ shopId, [kind === 'buyer' ? 'buyerId' : 'sellerId']: id }).lean();
  const pays: any[] = await PayM.find({ shopId, [kind === 'buyer' ? 'buyerId' : 'sellerId']: id }).lean();

  type Row = { date: Date; type: string; ref: string; note?: string; charge: number; settled: number; cancelled?: boolean; order: number };
  const rows: Row[] = [];
  for (const d of docs) {
    const ref = d.invoiceNo ?? d.entryNo;
    const cancelled = d.status === 'cancelled';
    rows.push({ date: d.date, type: kind === 'buyer' ? 'Invoice' : 'Purchase', ref, charge: cancelled ? 0 : d.grandTotal, settled: 0, cancelled, note: cancelled ? 'Cancelled' : undefined, order: 0 });
    const upfront = d.paidAtBilling ?? d.paidAtEntry ?? d.paid;
    if (!cancelled && upfront > 0) rows.push({ date: d.date, type: kind === 'buyer' ? 'Paid at billing' : 'Paid at entry', ref, charge: 0, settled: upfront, order: 1 });
  }
  // Returns: the credit note lowers what is owed; any cash handed back (or received back) raises it again.
  const RetM: any = kind === 'buyer' ? SalesReturn : PurchaseReturn;
  const rets: any[] = await RetM.find({ shopId, [kind === 'buyer' ? 'buyerId' : 'sellerId']: id }).lean();
  for (const r of rets) {
    const cancelled = r.status === 'cancelled';
    const cash = r.refundAmount ?? r.returnAmount ?? 0;
    rows.push({ date: r.date, type: kind === 'buyer' ? 'Sales return' : 'Purchase return', ref: r.returnNo, charge: 0, settled: cancelled ? 0 : r.totalValue, cancelled, note: cancelled ? 'Cancelled' : undefined, order: 3 });
    if (!cancelled && cash > 0) rows.push({ date: r.date, type: 'Refund', ref: r.returnNo, charge: cash, settled: 0, order: 4 });
  }
  for (const p of pays) {
    const cancelled = p.status === 'cancelled';
    rows.push({ date: p.date, type: 'Payment', ref: p.reference ?? '', charge: 0, settled: cancelled ? 0 : p.amount, cancelled, note: cancelled ? 'Cancelled' : p.remarks, order: 2 });
  }
  rows.sort((a, b) => +new Date(a.date) - +new Date(b.date) || a.order - b.order);

  let balance = party.openingBalance ?? 0;
  const entries = rows.map((r) => ({ ...r, balance: (balance += r.charge - r.settled) }));
  return { openingBalance: party.openingBalance ?? 0, entries, closingBalance: balance, recordedOutstanding: party.outstanding ?? 0 };
}
