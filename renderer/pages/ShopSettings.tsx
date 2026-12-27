import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { shopUpdateSchema, ShopUpdateInput } from '../../shared/validation';
import { api, errorMessage } from '../api/client';
import { Field } from '../components/Field';

export default function ShopSettings() {
  const [fixed, setFixed] = useState({ shopCode: '', gstin: '' });
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm<ShopUpdateInput>({ resolver: zodResolver(shopUpdateSchema) });

  useEffect(() => {
    api.get('/auth/shop').then((r) => {
      setFixed({ shopCode: r.data.shopCode, gstin: r.data.gstin });
      reset({ shopName: r.data.shopName, clientName: r.data.clientName ?? '', address: r.data.address, mobile: r.data.mobile, phone: r.data.phone ?? '', email: r.data.email ?? '' });
    });
  }, [reset]);

  const onSubmit = async (data: ShopUpdateInput) => {
    setMessage(undefined);
    try {
      await api.put('/auth/shop', data);
      setMessage({ ok: true, text: 'Shop details saved' });
    } catch (e) {
      setMessage({ ok: false, text: errorMessage(e) });
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold">Shop settings</h1>
      <form onSubmit={handleSubmit(onSubmit)} className="card grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
        <Field label="Shop ID" hint="Fixed after registration"><input className="input" value={fixed.shopCode} disabled readOnly /></Field>
        <Field label="GST number" hint="Fixed after registration"><input className="input" value={fixed.gstin} disabled readOnly /></Field>
        <Field label="Shop name" error={errors.shopName?.message}><input className="input" {...register('shopName')} /></Field>
        <Field label="Client name" error={errors.clientName?.message}><input className="input" {...register('clientName')} /></Field>
        <div className="sm:col-span-2"><Field label="Complete address" error={errors.address?.message}><textarea rows={2} className="input" {...register('address')} /></Field></div>
        <Field label="Mobile number" error={errors.mobile?.message}><input className="input" {...register('mobile')} /></Field>
        <Field label="Phone number" error={errors.phone?.message}><input className="input" {...register('phone')} /></Field>
        <Field label="Email" error={errors.email?.message}><input className="input" {...register('email')} /></Field>
        <div className="flex items-center justify-between sm:col-span-2">
          <span role="status" className={`text-sm ${message?.ok ? 'text-emerald-600' : 'text-red-600'}`}>{message?.text}</span>
          <button className="btn-primary" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : 'Save changes'}</button>
        </div>
      </form>
    </div>
  );
}
