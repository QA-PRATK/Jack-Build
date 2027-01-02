import { useState } from 'react';
import { api, errorMessage } from '../api/client';
import { Field } from '../components/Field';
import { ROLE_LABEL } from '../../shared/validation';
import { useAuth } from '../store/auth';
import { useToast } from '../store/toast';

export default function Account() {
  const { owner, setSession } = useAuth();
  const push = useToast((s) => s.push);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const tooWeak = next.length > 0 && !(next.length >= 8 && /[A-Z]/.test(next) && /[a-z]/.test(next) && /\d/.test(next));
  const mismatch = again.length > 0 && again !== next;

  const save = async () => {
    setError(''); setSaving(true);
    try {
      const { data } = await api.post('/auth/change-password', { currentPassword: current, newPassword: next });
      setSession(data.token, owner!);            // this window stays signed in; every other session is ended
      setCurrent(''); setNext(''); setAgain('');
      push('Password changed. Any other computer signed in with this account has been signed out.');
    } catch (e: any) { setError(e?.response?.data?.fields?.newPassword ?? errorMessage(e)); } finally { setSaving(false); }
  };

  return (
    <div className="max-w-xl space-y-6">
      <h1 className="text-2xl font-semibold">Your account</h1>
      <dl className="card grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
        <dt className="text-slate-500">Name</dt><dd>{owner?.name}</dd>
        <dt className="text-slate-500">Email</dt><dd>{owner?.email}</dd>
        <dt className="text-slate-500">Role</dt><dd>{ROLE_LABEL[owner?.role ?? ''] ?? owner?.role}</dd>
      </dl>
      <section className="card space-y-4">
        <h2 className="font-medium">Change password</h2>
        <Field label="Current password"><input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
        <Field label="New password" hint="At least 8 characters with an uppercase letter, a lowercase letter and a number." error={tooWeak ? 'Not strong enough yet' : undefined}>
          <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <Field label="Type the new password again" error={mismatch ? 'The passwords do not match' : undefined}>
          <input className="input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end"><button className="btn-primary" disabled={saving || !current || !next || tooWeak || next !== again} onClick={save}>{saving ? 'Saving…' : 'Change password'}</button></div>
      </section>
    </div>
  );
}
