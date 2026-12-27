import mongoose from 'mongoose';
import type { SettingsPayload, TemplatePayload } from '../../../shared/validation';
import { withTransaction } from '../../config/db';
import { AppError } from '../../middleware/error';
import { InvoiceTemplate, Sale, SalesItem, Shop, ShopSettings } from '../../models';
import { audit } from '../../utils/audit';

type Ctx = { shopId: string; uid: string };

export async function list(shopId: string) {
  return InvoiceTemplate.find({ shopId }).sort({ isDefault: -1, name: 1 }).lean();
}

async function find(shopId: string, id: string) {
  if (!mongoose.isValidObjectId(id)) throw new AppError(404, 'Template not found');
  const t = await InvoiceTemplate.findOne({ _id: id, shopId });
  if (!t) throw new AppError(404, 'Template not found');
  return t;
}

export async function get(shopId: string, id: string) { return (await find(shopId, id)).toObject(); }

const clean = (input: TemplatePayload) => ({ ...input, logo: input.logo || undefined, signatureImage: input.signatureImage || undefined });

export async function create(ctx: Ctx, input: TemplatePayload) {
  const first = !(await InvoiceTemplate.exists({ shopId: ctx.shopId }));
  try {
    const t = await InvoiceTemplate.create({ ...clean(input), shopId: ctx.shopId, isDefault: first });
    await audit(ctx, 'CREATE_TEMPLATE', 'InvoiceTemplate', t._id, { after: { name: input.name } });
    return t.toObject();
  } catch (e: any) {
    if (e?.code === 11000) throw new AppError(409, 'You already have a template with this name');
    throw e;
  }
}

export async function update(ctx: Ctx, id: string, input: TemplatePayload) {
  const t = await find(ctx.shopId, id);
  try {
    t.set(clean(input));
    await t.save();
  } catch (e: any) {
    if (e?.code === 11000) throw new AppError(409, 'You already have a template with this name');
    throw e;
  }
  await audit(ctx, 'UPDATE_TEMPLATE', 'InvoiceTemplate', t._id, { after: { name: input.name } });
  return t.toObject();
}

export async function setDefault(ctx: Ctx, id: string) {
  await withTransaction(async (session) => {
    const t = await InvoiceTemplate.findOne({ _id: id, shopId: ctx.shopId }).session(session);
    if (!t) throw new AppError(404, 'Template not found');
    await InvoiceTemplate.updateMany({ shopId: ctx.shopId }, { isDefault: false }, { session });
    t.isDefault = true;
    await t.save({ session });
    await audit(ctx, 'SET_DEFAULT_TEMPLATE', 'InvoiceTemplate', t._id, {}, session);
  });
  return list(ctx.shopId);
}

export async function remove(ctx: Ctx, id: string) {
  const t = await find(ctx.shopId, id);
  if (t.isDefault) throw new AppError(409, 'This is your default template. Choose another default first.');
  await t.deleteOne();
  await audit(ctx, 'DELETE_TEMPLATE', 'InvoiceTemplate', t._id, { before: { name: t.name } });
}

/** Everything needed to draw an invoice. Used to preview, print, save as PDF and reprint. */
export async function invoiceBundle(shopId: string, saleId: string, templateId?: string) {
  if (!mongoose.isValidObjectId(saleId)) throw new AppError(404, 'Invoice not found');
  const sale = await Sale.findOne({ _id: saleId, shopId }).lean();
  if (!sale) throw new AppError(404, 'Invoice not found');
  const wanted = templateId && mongoose.isValidObjectId(templateId) ? templateId : sale.templateId ? String(sale.templateId) : undefined;
  const [items, shop, settings] = await Promise.all([
    SalesItem.find({ saleId, shopId }).sort({ _id: 1 }).lean(),
    Shop.findById(shopId).lean(),
    ShopSettings.findOne({ shopId }).lean(),
  ]);
  const template = (wanted && (await InvoiceTemplate.findOne({ _id: wanted, shopId }).lean()))
    || (await InvoiceTemplate.findOne({ shopId, isDefault: true }).lean())
    || (await InvoiceTemplate.findOne({ shopId }).lean());
  return { sale, items, shop, template, payment: settings?.payment ?? {} };
}

// ---------- Settings ----------
export async function getSettings(shopId: string) {
  return (await ShopSettings.findOne({ shopId }).lean()) ?? (await ShopSettings.create({ shopId })).toObject();
}

export async function updateSettings(ctx: Ctx, input: SettingsPayload) {
  const before = await getSettings(ctx.shopId);
  const s = await ShopSettings.findOneAndUpdate({ shopId: ctx.shopId }, input, { new: true, upsert: true, runValidators: true }).lean();
  await audit(ctx, 'UPDATE_SETTINGS', 'ShopSettings', s!._id, { before, after: input });
  return s;
}
