import { Schema, model, ClientSession } from 'mongoose';

export const Counter = model('Counter', new Schema({ _id: String, seq: { type: Number, default: 0 } }));

export { financialYear } from './fy';
import { financialYear } from './fy';

/** Atomic, restart-safe running number per shop, kind and financial year. */
export async function nextNumber(
  shopId: string, kind: 'sale' | 'purchase' | 'receipt' | 'voucher' | 'salesReturn' | 'purchaseReturn',
  format: string, session?: ClientSession, date = new Date(),
): Promise<string> {
  const fy = financialYear(date);
  const c = await Counter.findOneAndUpdate(
    { _id: `${shopId}:${kind}:${fy}` }, { $inc: { seq: 1 } },
    { upsert: true, new: true, session },
  );
  return format.replace('{FY}', fy).replace('{SEQ}', String(c!.seq).padStart(5, '0'));
}
