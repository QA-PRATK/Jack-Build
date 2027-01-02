import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router-dom';
import { loginSchema, LoginInput } from '../../shared/validation';
import { api, errorMessage } from '../api/client';
import { useAuth } from '../store/auth';
import { AuthShell } from '../components/AuthShell';
import { Field } from '../components/Field';
import { RestoreNewShop } from './RestoreNewShop';

export default function Login() {
  const nav = useNavigate();
  const setSession = useAuth((s) => s.setSession);
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState(false);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (data: LoginInput) => {
    setError('');
    try {
      const res = await api.post('/auth/login', data);
      setSession(res.data.token, res.data.owner);
      nav('/');
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <AuthShell title="Sign in" subtitle="Open your shop's billing and stock.">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <Field label="Email" error={errors.email?.message}>
          <input className="input" type="email" autoFocus autoComplete="username" {...register('email')} />
        </Field>
        <Field label="Password" error={errors.password?.message}>
          <input className="input" type="password" autoComplete="current-password" {...register('password')} />
        </Field>
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button className="btn-primary w-full" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="mt-5 text-center text-sm text-slate-500">
        New shop? <Link className="font-medium text-brand-600 hover:underline" to="/register">Register your shop</Link>
      </p>
      <p className="mt-2 text-center text-sm text-slate-500">
        New computer? <button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => setRestoring(true)}>Restore from a backup file</button>
      </p>
      {restoring && <RestoreNewShop onClose={() => setRestoring(false)} />}
    </AuthShell>
  );
}
