import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { PartyForm as PartyFormValues, partyFormSchema, partyFormToPayload } from '../../../shared/validation';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { toRupees } from '../../lib/format';
import { useToast } from '../../store/toast';
import { Kind, PARTY, Party } from './config';

const blank: PartyFormValues = { code: '', shopName: '', clientName: '', gstin: '', address: '', mobile: '', phone: '', email: '', remarks: '', creditLimit: '', openingBalance: '' };

const fromParty = (p: Party): PartyFormValues => ({
  code: p.code, shopName: p.shopName, clientName: p.clientName ?? '', gstin: p.gstin ?? '', address: p.address ?? '',
  mobile: p.mobile ?? '', phone: p.phone ?? '', email: p.email ?? '', remarks: p.remarks ?? '',
  creditLimit: p.creditLimit ? toRupees(p.creditLimit) : '', openingBalance: p.openingBalance ? toRupees(p.openingBalance) : '',
});

export function PartyForm({ kind, party, onSaved, onCancel }: { kind: Kind; party?: Party; onSaved: (saved?: Party) => void; onCancel: () => void }) {
  const cfg = PARTY[kind];
  const push = useToast((s) => s.push);
  const [error, setError] = useState('');
  const [nextCode, setNextCode] = useState('');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<PartyFormValues>({
    resolver: zodResolver(partyFormSchema), defaultValues: party ? fromParty(party) : blank,
  });

  useEffect(() => { if (!party) api.get(`${cfg.api}/next-code`).then((r) => setNextCode(r.data.code)); }, [party, cfg.api]);

  const onSubmit = async (values: PartyFormValues) => {
    setError('');
    try {
      const payload = partyFormToPayload(values);
      const res = party ? await api.put(`${cfg.api}/${party._id}`, payload) : await api.post(cfg.api, payload);
      push(party ? 'Changes saved' : `${cfg.one[0].toUpperCase()}${cfg.one.slice(1)} added`);
      onSaved(res.data);
    } catch (e) { setError(errorMessage(e)); }
  };

  const cls = (n: keyof PartyFormValues) => `input ${errors[n] ? 'input-error' : ''}`;
  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
      <Field label="4-digit ID" hint={party ? 'The ID cannot be changed' : nextCode ? `Leave blank to use ${nextCode}` : undefined} error={errors.code?.message}>
        <input className={cls('code')} maxLength={4} inputMode="numeric" disabled={!!party} {...register('code')} />
      </Field>
      <Field label="Shop name" error={errors.shopName?.message}><input className={cls('shopName')} autoFocus {...register('shopName')} /></Field>
      <Field label="Client name" error={errors.clientName?.message}><input className={cls('clientName')} {...register('clientName')} /></Field>
      <Field label="GST number" error={errors.gstin?.message}><input className={cls('gstin')} maxLength={15} style={{ textTransform: 'uppercase' }} {...register('gstin')} /></Field>
      <div className="sm:col-span-2"><Field label="Address" error={errors.address?.message}><textarea rows={2} className={cls('address')} {...register('address')} /></Field></div>
      <Field label="Mobile number" error={errors.mobile?.message}><input className={cls('mobile')} maxLength={10} inputMode="numeric" {...register('mobile')} /></Field>
      <Field label="Phone number" error={errors.phone?.message}><input className={cls('phone')} {...register('phone')} /></Field>
      <Field label="Email" error={errors.email?.message}><input className={cls('email')} {...register('email')} /></Field>
      <Field label="Credit limit (₹)" hint="Leave blank for no limit" error={errors.creditLimit?.message}><input className={cls('creditLimit')} inputMode="decimal" {...register('creditLimit')} /></Field>
      <Field label="Opening balance (₹)" hint={cfg.owes} error={errors.openingBalance?.message}><input className={cls('openingBalance')} inputMode="decimal" {...register('openingBalance')} /></Field>
      <div className="sm:col-span-2"><Field label="Remarks" error={errors.remarks?.message}><textarea rows={2} className={cls('remarks')} {...register('remarks')} /></Field></div>
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-2">{error}</p>}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn-primary" disabled={isSubmitting}>{isSubmitting ? 'Saving…' : party ? 'Save changes' : cfg.add}</button>
      </div>
    </form>
  );
}
