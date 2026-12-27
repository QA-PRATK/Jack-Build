import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router-dom';
import { registerSchema, RegisterInput } from '../../shared/validation';
import { api, errorMessage } from '../api/client';
import { AuthShell } from '../components/AuthShell';
import { Field } from '../components/Field';

export default function Register() {
  const nav = useNavigate();
  const [error, setError] = useState('');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<RegisterInput>({ resolver: zodResolver(registerSchema) });

  const onSubmit = async (data: RegisterInput) => {
    setError('');
    try {
      await api.post('/auth/register', data);
      nav('/login', { state: { registered: true } });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const f = (name: keyof RegisterInput, extra: object = {}) => ({ className: `input ${errors[name] ? 'input-error' : ''}`, ...register(name), ...extra });

  return (
    <AuthShell wide title="Register your shop" subtitle="You'll use these details on every invoice.">
      <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
        <Field label="Owner name" error={errors.ownerName?.message}><input {...f('ownerName')} /></Field>
        <Field label="Shop ID" hint="Choose 4 digits. Each shop needs its own." error={errors.shopCode?.message}>
          <input {...f('shopCode', { inputMode: 'numeric', maxLength: 4 })} />
        </Field>
        <Field label="Shop name" error={errors.shopName?.message}><input {...f('shopName')} /></Field>
        <Field label="Client name" error={errors.clientName?.message}><input {...f('clientName')} /></Field>
        <Field label="GST number" error={errors.gstin?.message}><input {...f('gstin', { maxLength: 15, style: { textTransform: 'uppercase' } })} /></Field>
        <Field label="Mobile number" error={errors.mobile?.message}><input {...f('mobile', { inputMode: 'numeric', maxLength: 10 })} /></Field>
        <div className="sm:col-span-2">
          <Field label="Complete address" error={errors.address?.message}><textarea rows={2} {...f('address')} /></Field>
        </div>
        <Field label="Phone number (optional)" error={errors.phone?.message}><input {...f('phone')} /></Field>
        <Field label="Email" error={errors.email?.message}><input type="email" {...f('email')} /></Field>
        <Field label="Password" hint="At least 8 characters with upper, lower case and a number." error={errors.password?.message}>
          <input type="password" autoComplete="new-password" {...f('password')} />
        </Field>
        <Field label="Confirm password" error={errors.confirmPassword?.message}>
          <input type="password" autoComplete="new-password" {...f('confirmPassword')} />
        </Field>
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
        <div className="flex items-center justify-between sm:col-span-2">
          <Link className="text-sm text-brand-600 hover:underline" to="/login">I already have an account</Link>
          <button className="btn-primary" disabled={isSubmitting}>{isSubmitting ? 'Creating…' : 'Create shop'}</button>
        </div>
      </form>
    </AuthShell>
  );
}
