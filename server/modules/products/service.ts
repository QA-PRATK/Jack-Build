import mongoose from 'mongoose';
import type { ProductPayload } from '../../../shared/validation';
import { withTransaction } from '../../config/db';
import { AppError } from '../../middleware/error';
import { Product, StockTransaction } from '../../models';
import { audit } from '../../utils/audit';
import { escapeRegex } from '../../utils/http';
import { applyStock } from '../inventory/stock';

type Ctx = { shopId: string; uid: string };

async function find(shopId: string, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Product not found');
  const p = await Product.findOne({ _id: id, shopId });
  if (!p) throw new AppError(404, 'Product not found');
  return p;
}

const withFlags = (p: any) => ({ ...p, lowStock: (p.stockMilli ?? 0) <= (p.minStockMilli ?? 0) && (p.minStockMilli ?? 0) > 0 });

export async function list(shopId: string, q: { q?: string; status: string; page: number; limit: number; category?: string; lowStock?: string }) {
  const filter: Record<string, any> = { shopId };
  if (q.status !== 'all') filter.isActive = q.status === 'active';
  if (q.category) filter.category = q.category;
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [{ productNo: rx }, { name: rx }, { brand: rx }, { color: rx }];
  }
  if (q.lowStock === 'true') {
    filter.minStockMilli = { $gt: 0 };
    filter.$expr = { $lte: ['$stockMilli', '$minStockMilli'] };
  }
  const [items, total] = await Promise.all([
    Product.find(filter).sort({ productNo: 1, color: 1, size: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    Product.countDocuments(filter),
  ]);
  return { items: items.map(withFlags), total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)) };
}

/** Values for filter dropdowns and form suggestions. */
export async function meta(shopId: string) {
  const [categories, brands, colors, lowStock] = await Promise.all([
    Product.distinct('category', { shopId, category: { $nin: [null, ''] } }),
    Product.distinct('brand', { shopId, brand: { $nin: [null, ''] } }),
    Product.distinct('color', { shopId, color: { $nin: [null, ''] } }),
    Product.countDocuments({ shopId, isActive: true, minStockMilli: { $gt: 0 }, $expr: { $lte: ['$stockMilli', '$minStockMilli'] } }),
  ]);
  return { categories: categories.sort(), brands: brands.sort(), colors: colors.sort(), lowStockCount: lowStock };
}

export async function get(shopId: string, id: string) {
  return withFlags((await find(shopId, id)).toObject());
}

export async function create(ctx: Ctx, input: ProductPayload) {
  const { openingStockMilli, ...fields } = input;
  const product = await withTransaction(async (session) => {
    const [created] = await Product.create([{
      ...fields, productNo: fields.productNo.toUpperCase(), shopId: ctx.shopId, stockMilli: 0,
      priceHistory: [{ at: new Date(), purchasePrice: fields.purchasePrice, sellingPrice: fields.sellingPrice }],
    }], { session });
    if (openingStockMilli > 0) {
      await applyStock(session, ctx.shopId, created._id, openingStockMilli, 'opening', { model: 'Product', id: created._id, note: 'Opening stock' }, { allowNegative: true });
    }
    await audit(ctx, 'CREATE_PRODUCT', 'Product', created._id, { after: created.toObject() }, session);
    return created._id;
  });
  return get(ctx.shopId, String(product));
}

/** Stock cannot be edited here. It changes only through purchases, sales, returns and stock adjustments. */
export async function update(ctx: Ctx, id: string, input: ProductPayload) {
  const product = await find(ctx.shopId, id);
  const before = product.toObject();
  const priceChanged = product.purchasePrice !== input.purchasePrice || product.sellingPrice !== input.sellingPrice;

  const { openingStockMilli: _ignored, ...fields } = input;
  product.set({ ...fields, productNo: fields.productNo.toUpperCase() });
  if (priceChanged) product.priceHistory.push({ at: new Date(), purchasePrice: input.purchasePrice, sellingPrice: input.sellingPrice } as any);
  await product.save();
  await audit(ctx, 'UPDATE_PRODUCT', 'Product', product._id, { before, after: product.toObject() });
  return withFlags(product.toObject());
}

export async function setActive(ctx: Ctx, id: string, isActive: boolean) {
  const product = await find(ctx.shopId, id);
  product.isActive = isActive;
  await product.save();
  await audit(ctx, isActive ? 'ACTIVATE_PRODUCT' : 'DEACTIVATE_PRODUCT', 'Product', product._id);
  return withFlags(product.toObject());
}

export async function stockHistory(shopId: string, id: string) {
  await find(shopId, id);
  return StockTransaction.find({ shopId, productId: id }).sort({ date: -1, _id: -1 }).limit(200).lean();
}
