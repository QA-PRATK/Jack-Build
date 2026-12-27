import { Schema, SchemaDefinition } from 'mongoose';

/** Money field: integer paise. */
export const paise = {
  type: Number,
  default: 0,
  validate: { validator: Number.isInteger, message: '{PATH} must be a whole number of paise' },
};
/** Quantity field: integer thousandths of a unit. */
export const qty = {
  type: Number,
  default: 0,
  validate: { validator: Number.isInteger, message: '{PATH} must be a whole number of milli-units' },
};
export const objectId = (ref: string, required = false) => ({ type: Schema.Types.ObjectId, ref, required });

/**
 * Every business collection carries a shopId and createdAt/updatedAt.
 * Pass { uniquePerShop: true } for collections that hold exactly one document per shop (e.g. settings).
 */
export function baseSchema<T extends SchemaDefinition>(def: T, opts: { uniquePerShop?: boolean } = {}) {
  const shopId = opts.uniquePerShop
    ? { type: Schema.Types.ObjectId, ref: 'Shop', required: true, unique: true }
    : { type: Schema.Types.ObjectId, ref: 'Shop', required: true, index: true };
  return new Schema({ shopId, ...def }, { timestamps: true });
}
