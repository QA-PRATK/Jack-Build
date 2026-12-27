import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ProductForm as ProductFormValues, productFormSchema, productFormToPayload } from '../../../shared/validation';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { fromQtyMilli, toRupees } from '../../lib/format';
import { useToast } from '../../store/toast';

export interface Product {
  _id: string; productNo: string; brand?: string; name: string; category?: string; color?: string; size?: string; unit: string;
  hsn?: string; gstRateBp: number; purchasePrice: number; sellingPrice: number; minStockMilli: number; stockMilli: number;
  description?: string; isActive: boolean; lowStock: boolean; priceHistory: { at: string; purchasePrice: number; sellingPrice: number }[];
}
export interface Meta { categories: string[]; brands: string[]; colors: string[]; lowStockCount: number }

export const GST_OPTIONS = [['0', '0%'], ['250', '2.5%'], ['500', '5%'], ['1200', '12%'], ['1800', '18%'], ['2800', '28%']];

const blank: ProductFormValues = { productNo: '', brand: '', name: '', category: '', color: '', size: '', unit: 'PCS', hsn: '', gstRate: '1800', purchasePrice: '', sellingPrice: '', minStock: '', openingStock: '', description: '' };

const fromProduct = (p: Product): ProductFormValues => ({
  productNo: p.productNo, brand: p.brand ?? '', name: p.name, category: p.category ?? '', color: p.color ?? '', size: p.size ?? '', unit: p.unit,
  hsn: p.hsn ?? '', gstRate: String(p.gstRateBp), purchasePrice: toRupees(p.purchasePrice), sellingPrice: toRupees(p.sellingPrice),
  minStock: p.minStockMilli ? String(fromQtyMilli(p.minStockMilli)) : '', openingStock: '', description: p.description ?? '',
});

export function ProductForm({ product, meta, onSaved, onCancel }: { product?: Product; meta?: Meta; onSaved: () => void; onCancel: () => void }) {
  const push = useToast((s) => s.push);
  const [error, setError] = useState('');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema), defaultValues: product ? fromProduct(product) : blank,
  });

  const onSubmit = async (values: ProductFormValues) => {
    setError('');
    try {
      const payload = productFormToPayload(values);
      if (product) await api.put(`/products/${product._id}`, payload);
      else await api.post('/products', payload);
      push(product ? 'Changes saved' : 'Product added');
      onSaved();
    } catch (e) { setError(errorMessage(e)); }
  };

  const cls = (n: keyof ProductFormValues) => `input ${errors[n] ? 'input-error' : ''}`;
  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 gap-4 sm:grid-cols-3" noValidate>
      <Field label="Product number / SKU" error={errors.productNo?.message}><input className={cls('productNo')} autoFocus style={{ textTransform: 'uppercase' }} {...register('productNo')} /></Field>
      <div className="sm:col-span-2"><Field label="Product name" error={errors.name?.message}><input className={cls('name')} {...register('name')} /></Field></div>
      <Field label="Brand" error={errors.brand?.message}><input className={cls('brand')} list="brands" {...register('brand')} /></Field>
      <Field label="Category" error={errors.category?.message}><input className={cls('category')} list="categories" {...register('category')} /></Field>
      <Field label="Unit" error={errors.unit?.message}><input className={cls('unit')} {...register('unit')} /></Field>
      <Field label="Color" hint="Same product number can have several colors" error={errors.color?.message}><input className={cls('color')} list="colors" {...register('color')} /></Field>
      <Field label="Size (optional)" error={errors.size?.message}><input className={cls('size')} {...register('size')} /></Field>
      <Field label="HSN code" error={errors.hsn?.message}><input className={cls('hsn')} inputMode="numeric" maxLength={8} {...register('hsn')} /></Field>
      <Field label="GST rate" error={errors.gstRate?.message}>
        <select className={cls('gstRate')} {...register('gstRate')}>{GST_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </Field>
      <Field label="Purchase price (₹)" error={errors.purchasePrice?.message}><input className={cls('purchasePrice')} inputMode="decimal" {...register('purchasePrice')} /></Field>
      <Field label="Selling price (₹)" error={errors.sellingPrice?.message}><input className={cls('sellingPrice')} inputMode="decimal" {...register('sellingPrice')} /></Field>
      <Field label="Minimum stock" hint="You'll get a low-stock alert at or below this" error={errors.minStock?.message}><input className={cls('minStock')} inputMode="decimal" {...register('minStock')} /></Field>
      <Field label="Opening stock" hint={product ? 'Change stock through purchases or stock adjustment' : undefined} error={errors.openingStock?.message}>
        <input className={cls('openingStock')} inputMode="decimal" disabled={!!product} {...register('openingStock')} />
      </Field>
      <div className="sm:col-span-3"><Field label="Description" error={errors.description?.message}><textarea rows={2} className={cls('description')} {...register('description')} /></Field></div>
      <datalist id="brands">{meta?.brands.map((b) => <option key={b} value={b} />)}</datalist>
      <datalist id="categories">{meta?.categories.map((b) => <option key={b} value={b} />)}</datalist>
      <datalist id="colors">{meta?.colors.map((b) => <option key={b} value={b} />)}</datalist>
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-3">{error}</p>}
      <div className="flex justify-end gap-2 sm:col-span-3">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : product ? 'Save changes' : 'Add product'}</button>
      </div>
    </form>
  );
}
