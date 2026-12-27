import { ClientSession, Types } from 'mongoose';
import { AppError } from '../../middleware/error';
import { Product, ShopSettings, StockTransaction } from '../../models';

export type StockTxnType =
  | 'opening' | 'purchase' | 'sale' | 'sales_return' | 'purchase_return'
  | 'adjustment' | 'damage' | 'sale_cancel' | 'purchase_cancel';

/**
 * The ONLY function that changes Product.stockMilli. Every change is written to the stock ledger in the
 * same transaction, so product balances and StockTransaction history can never disagree.
 * `delta` is signed milli-units: positive adds stock, negative removes it.
 */
export async function applyStock(
  session: ClientSession,
  shopId: string,
  productId: string | Types.ObjectId,
  delta: number,
  type: StockTxnType,
  ref: { model?: string; id?: unknown; note?: string; date?: Date } = {},
  opts: { allowNegative?: boolean } = {},
) {
  if (!Number.isInteger(delta)) throw new AppError(400, 'Quantity must be a whole number of milli-units');

  let allowNegative = opts.allowNegative;
  if (allowNegative === undefined && delta < 0) {
    const settings = await ShopSettings.findOne({ shopId }).session(session).lean();
    allowNegative = !!settings?.allowNegativeStock;
  }

  const filter: Record<string, unknown> = { _id: productId, shopId };
  if (delta < 0 && !allowNegative) filter.stockMilli = { $gte: -delta };

  const product = await Product.findOneAndUpdate(filter, { $inc: { stockMilli: delta } }, { new: true, session });
  if (!product) {
    const exists = await Product.exists({ _id: productId, shopId }).session(session);
    throw new AppError(exists ? 409 : 404, exists ? 'Not enough stock available' : 'Product not found');
  }

  await StockTransaction.create([{
    shopId, productId, type, qtyMilli: delta, balanceAfterMilli: product.stockMilli,
    refModel: ref.model, refId: ref.id, note: ref.note, date: ref.date ?? new Date(),
  }], { session });

  return product;
}
