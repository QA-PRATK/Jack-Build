import mongoose from 'mongoose';
import { istEnd, istStart } from '../../../shared/dates';
import type { AdjustmentPayload } from '../../../shared/validation';
import { withTransaction } from '../../config/db';
import { AppError } from '../../middleware/error';
import { Product, StockTransaction } from '../../models';
import { audit } from '../../utils/audit';
import { escapeRegex } from '../../utils/http';
import { applyStock } from './stock';

type Ctx = { shopId: string; uid: string };
const oid = (id: string) => new mongoose.Types.ObjectId(id);

/** Aggregation expression equal to Math.round(stockMilli * price / 1000), so lists and totals always agree. */
const valueExpr = (price: string) => ({ $floor: { $add: [{ $divide: [{ $multiply: ['$stockMilli', price] }, 1000] }, 0.5] } });

/** Stock value of one product at cost, rounded to a whole paisa. */
const costValue = (stockMilli: number, purchasePrice: number) => Math.round((stockMilli * purchasePrice) / 1000);
const isLow = (p: { stockMilli: number; minStockMilli: number }) => p.minStockMilli > 0 && p.stockMilli <= p.minStockMilli;

function productFilter(shopId: string, q: { q?: string; category?: string; brand?: string; color?: string; stock: string; status: string }) {
  const f: Record<string, any> = { shopId };
  if (q.status !== 'all') f.isActive = q.status === 'active';
  for (const k of ['category', 'brand', 'color'] as const) {
    if (q[k] !== undefined) f[k] = q[k] === '' ? { $in: [null, ''] } : q[k];
  }
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    f.$or = [{ productNo: rx }, { name: rx }, { brand: rx }, { color: rx }];
  }
  if (q.stock === 'low') { f.minStockMilli = { $gt: 0 }; f.$expr = { $lte: ['$stockMilli', '$minStockMilli'] }; }
  if (q.stock === 'out') f.stockMilli = { $lte: 0 };
  return f;
}

/** Headline numbers for active products. */
export async function summary(shopId: string) {
  const [row] = await Product.aggregate([
    { $match: { shopId: oid(shopId), isActive: true } },
    { $group: {
      _id: null,
      products: { $sum: 1 },
      units: { $sum: '$stockMilli' },
      costValue: { $sum: valueExpr('$purchasePrice') },
      saleValue: { $sum: valueExpr('$sellingPrice') },
      low: { $sum: { $cond: [{ $and: [{ $gt: ['$minStockMilli', 0] }, { $lte: ['$stockMilli', '$minStockMilli'] }] }, 1, 0] } },
      out: { $sum: { $cond: [{ $lte: ['$stockMilli', 0] }, 1, 0] } },
    } },
  ]);
  return { products: row?.products ?? 0, unitsMilli: row?.units ?? 0, costValue: row?.costValue ?? 0, saleValue: row?.saleValue ?? 0, lowStock: row?.low ?? 0, outOfStock: row?.out ?? 0 };
}

export async function stock(shopId: string, q: any) {
  const filter = productFilter(shopId, q);

  if (q.groupBy === 'product') {
    const sort: Record<string, 1 | -1> = q.sort === 'stock' ? { stockMilli: 1, productNo: 1 } : { productNo: 1, color: 1, size: 1 };
    const [rows, total] = await Promise.all([
      Product.find(filter).sort(sort).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
      Product.countDocuments(filter),
    ]);
    return {
      groupBy: 'product', total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)),
      items: rows.map((p) => ({ ...p, lowStock: isLow(p), value: costValue(p.stockMilli, p.purchasePrice) })),
    };
  }

  const field = `$${q.groupBy}`;
  const groups = await Product.aggregate([
    { $match: { ...filter, shopId: oid(shopId) } },
    { $group: {
      _id: { $ifNull: [field, ''] },
      products: { $sum: 1 },
      stockMilli: { $sum: '$stockMilli' },
      value: { $sum: valueExpr('$purchasePrice') },
      low: { $sum: { $cond: [{ $and: [{ $gt: ['$minStockMilli', 0] }, { $lte: ['$stockMilli', '$minStockMilli'] }] }, 1, 0] } },
    } },
    { $sort: { _id: 1 } },
    { $limit: 500 },
  ]);
  return { groupBy: q.groupBy, total: groups.length, page: 1, pages: 1, items: groups.map((g) => ({ name: g._id, products: g.products, stockMilli: g.stockMilli, value: g.value, lowStock: g.low })) };
}

export async function movements(shopId: string, q: { productId?: string; type?: string; from?: string; to?: string; page: number; limit: number }) {
  const filter: Record<string, any> = { shopId };
  if (q.productId) filter.productId = q.productId;
  if (q.type) filter.type = q.type;
  if (q.from || q.to) filter.date = { ...(q.from ? { $gte: istStart(q.from) } : {}), ...(q.to ? { $lte: istEnd(q.to) } : {}) };

  const [rows, total, byType] = await Promise.all([
    StockTransaction.find(filter).sort({ date: -1, _id: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    StockTransaction.countDocuments(filter),
    StockTransaction.aggregate([
      { $match: { ...filter, shopId: oid(shopId), ...(q.productId ? { productId: oid(q.productId) } : {}) } },
      { $group: { _id: '$type', qtyMilli: { $sum: '$qtyMilli' }, count: { $sum: 1 } } },
    ]),
  ]);
  const products = await Product.find({ shopId, _id: { $in: rows.map((r) => r.productId) } }, { productNo: 1, name: 1, color: 1, size: 1, unit: 1 }).lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  return {
    items: rows.map((r) => ({ ...r, product: byId.get(String(r.productId)) })),
    total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)),
    totalsByType: Object.fromEntries(byType.map((t) => [t._id, { qtyMilli: t.qtyMilli, count: t.count }])),
  };
}

/** Manual stock changes. Every one needs a reason and lands in the stock history and the audit log. */
export async function adjust(ctx: Ctx, input: AdjustmentPayload) {
  if (!mongoose.isValidObjectId(input.productId)) throw new AppError(404, 'Product not found');
  return withTransaction(async (session) => {
    const current = await Product.findOne({ _id: input.productId, shopId: ctx.shopId }).session(session);
    if (!current) throw new AppError(404, 'Product not found');
    const ref = { model: 'Adjustment', id: new mongoose.Types.ObjectId() as unknown };

    let result;
    if (input.kind === 'count') {
      const delta = input.qtyMilli - current.stockMilli;
      if (delta === 0) throw new AppError(400, 'The count matches the stock already recorded. Nothing to change.');
      result = await applyStock(session, ctx.shopId, current._id, delta, 'adjustment', { ...ref, note: `Stock count: ${input.reason}` }, { allowNegative: true });
    } else if (input.kind === 'increase') {
      result = await applyStock(session, ctx.shopId, current._id, input.qtyMilli, 'adjustment', { ...ref, note: input.reason }, { allowNegative: true });
    } else {
      result = await applyStock(session, ctx.shopId, current._id, -input.qtyMilli, input.kind === 'damage' ? 'damage' : 'adjustment', { ...ref, note: input.reason });
    }
    await audit(ctx, 'STOCK_ADJUSTMENT', 'Product', current._id, { before: { stockMilli: current.stockMilli }, after: { stockMilli: result.stockMilli, kind: input.kind, reason: input.reason } }, session);
    return { _id: current._id, productNo: result.productNo, name: result.name, before: current.stockMilli, stockMilli: result.stockMilli };
  });
}

/** Compares each product's balance with the sum of its stock history. Any difference means something bypassed the stock service. */
export async function integrity(shopId: string) {
  const [sums, products] = await Promise.all([
    StockTransaction.aggregate([{ $match: { shopId: oid(shopId) } }, { $group: { _id: '$productId', qtyMilli: { $sum: '$qtyMilli' } } }]),
    Product.find({ shopId }, { productNo: 1, name: 1, color: 1, stockMilli: 1 }).lean(),
  ]);
  const ledger = new Map(sums.map((s) => [String(s._id), s.qtyMilli as number]));
  const mismatches = products
    .map((p) => ({ _id: p._id, productNo: p.productNo, name: p.name, color: p.color, recorded: p.stockMilli, fromHistory: ledger.get(String(p._id)) ?? 0 }))
    .filter((p) => p.recorded !== p.fromHistory);
  return { checked: products.length, ok: mismatches.length === 0, mismatches };
}
