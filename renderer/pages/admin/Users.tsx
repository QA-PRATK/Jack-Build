import { useCallback, useEffect, useState } from 'react';
import { ROLE_LABEL, ROLES } from '../../../shared/validation';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { ConfirmDialog, Modal } from '../../components/Modal';
import { fmtDate } from '../../lib/format';
import { useAuth } from '../../store/auth';
import { useToast } from '../../store/toast';

interface User { _id: string; name: string; email: string; mobile: string; role: 'owner' | 'manager' | 'staff'; isActive: boolean; lastLoginAt?: string; lockedUntil?: string }
const ROLE_HELP: Record<string, string> = {
  owner: 'Everything, including users, settings and backups.',
  manager: 'Billing, purchases, payments, returns, reports and stock. No users, settings or backups.',
  staff: 'Billing, and looking up products, customers and stock.',
};
const blank = { name: '', email: '', mobile: '', role: 'staff', password: '' };

function UserForm({ user, onClose, onDone }: { user?: User; onClose: () => void; onDone: () => void }) {
  const push = useToast((s) => s.push);
  const [f, setF] = useState(user ? { name: user.name, email: user.email, mobile: user.mobile, role: user.role, password: '' } : blank);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const me = useAuth((s) => s.owner?.email) === user?.email;
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    setError(''); setFields({}); setSaving(true);
    try {
      if (user) await api.put(`/users/${user._id}`, { name: f.name, email: f.email, mobile: f.mobile, role: f.role, isActive: user.isActive });
      else await api.post('/users', f);
      push(user ? 'Changes saved' : 'User added');
      onDone();
    } catch (e: any) { setError(errorMessage(e)); setFields(e?.response?.data?.fields ?? {}); } finally { setSaving(false); }
  };
  return (
    <Modal title={user ? `Edit ${user.name}` : 'Add a user'} onClose={onClose}>
      <div className="space-y-4">
        <Field label="Name" error={fields.name}><input className="input" autoFocus value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Email (used to sign in)" error={fields.email}><input className="input" type="email" value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field label="Mobile number" error={fields.mobile}><input className="input" inputMode="numeric" maxLength={10} value={f.mobile} onChange={(e) => set('mobile', e.target.value)} /></Field>
        <Field label="Role" hint={me ? 'You cannot change your own role.' : ROLE_HELP[f.role]}>
          <select className="input" disabled={me} value={f.role} onChange={(e) => set('role', e.target.value)}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
        {!user && <Field label="Password" hint="At least 8 characters with an uppercase letter, a lowercase letter and a number." error={fields.password}><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => set('password', e.target.value)} /></Field>}
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : user ? 'Save changes' : 'Add user'}</button></div>
      </div>
    </Modal>
  );
}

function ResetPassword({ user, onClose }: { user: User; onClose: () => void }) {
  const push = useToast((s) => s.push);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setError(''); setSaving(true);
    try { await api.post(`/users/${user._id}/password`, { password }); push(`New password set for ${user.name}. They are signed out everywhere.`); onClose(); }
    catch (e: any) { setError(e?.response?.data?.fields?.password ?? errorMessage(e)); } finally { setSaving(false); }
  };
  return (
    <Modal title={`New password for ${user.name}`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">This replaces their password, unlocks the account if it was locked, and signs them out of every computer. Tell them the new password in person.</p>
        <Field label="New password" hint="At least 8 characters with an uppercase letter, a lowercase letter and a number."><input className="input" type="text" autoFocus autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={saving || password.length < 8}>{saving ? 'Saving…' : 'Set password'}</button></div>
      </div>
    </Modal>
  );
}

export default function Users() {
  const push = useToast((s) => s.push);
  const myEmail = useAuth((s) => s.owner?.email);
  const [users, setUsers] = useState<User[]>();
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<{ type: 'form'; user?: User } | { type: 'reset'; user: User } | { type: 'toggle'; user: User }>();

  const load = useCallback(() => { api.get('/users').then((r) => setUsers(r.data)).catch((e) => setError(errorMessage(e))); }, []);
  useEffect(load, [load]);

  const toggle = async (u: User) => {
    try { await api.put(`/users/${u._id}`, { name: u.name, email: u.email, mobile: u.mobile, role: u.role, isActive: !u.isActive }); push(u.isActive ? `${u.name} can no longer sign in` : `${u.name} can sign in again`); }
    catch (e) { push(errorMessage(e), 'error'); }
    setDialog(undefined); load();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-semibold">Users</h1><p className="text-sm text-slate-500">People who can sign in to this shop. Changes take effect straight away.</p></div>
        <button className="btn-primary" onClick={() => setDialog({ type: 'form' })}>Add a user</button></div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!users && !error && <p className="text-slate-500">Loading…</p>}
      {users && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full">
            <thead><tr><th className="th">Name</th><th className="th">Email</th><th className="th">Role</th><th className="th">Last sign-in</th><th className="th">Status</th><th className="th" /></tr></thead>
            <tbody>{users.map((u) => {
              const you = u.email === myEmail, locked = u.lockedUntil && new Date(u.lockedUntil) > new Date();
              return (
                <tr key={u._id} className={`border-t border-slate-100 dark:border-ink-700 ${u.isActive ? '' : 'opacity-60'}`}>
                  <td className="td font-medium">{u.name}{you && <span className="ml-2 text-xs font-normal text-slate-500">(you)</span>}</td><td className="td">{u.email}</td>
                  <td className="td">{ROLE_LABEL[u.role]}</td><td className="td">{u.lastLoginAt ? fmtDate(u.lastLoginAt) : 'Never'}</td>
                  <td className="td">{!u.isActive ? <span className="badge bg-slate-200 text-slate-600 dark:bg-ink-600 dark:text-slate-300">Inactive</span> : locked ? <span className="badge bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">Locked</span> : <span className="badge bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">Active</span>}</td>
                  <td className="td whitespace-nowrap text-right">
                    <button className="btn-ghost btn-sm" onClick={() => setDialog({ type: 'form', user: u })}>Edit</button>
                    <button className="btn-ghost btn-sm" onClick={() => setDialog({ type: 'reset', user: u })}>New password</button>
                    {!you && <button className="btn-ghost btn-sm" onClick={() => setDialog({ type: 'toggle', user: u })}>{u.isActive ? 'Deactivate' : 'Activate'}</button>}
                  </td>
                </tr>);
            })}</tbody>
          </table>
        </div>
      )}
      <div className="card text-sm text-slate-600 dark:text-slate-300"><h2 className="mb-2 font-medium text-slate-800 dark:text-slate-100">What each role can do</h2>
        <ul className="space-y-1">{ROLES.map((r) => <li key={r}><strong>{ROLE_LABEL[r]}.</strong> {ROLE_HELP[r]}</li>)}</ul></div>

      {dialog?.type === 'form' && <UserForm user={dialog.user} onClose={() => setDialog(undefined)} onDone={() => { setDialog(undefined); load(); }} />}
      {dialog?.type === 'reset' && <ResetPassword user={dialog.user} onClose={() => setDialog(undefined)} />}
      {dialog?.type === 'toggle' && <ConfirmDialog title={dialog.user.isActive ? 'Deactivate this user?' : 'Activate this user?'}
        message={dialog.user.isActive ? `${dialog.user.name} will be signed out at once and cannot sign in again until you activate them. Their past work stays in your records.` : `${dialog.user.name} will be able to sign in again.`}
        confirmLabel={dialog.user.isActive ? 'Deactivate' : 'Activate'} danger={dialog.user.isActive} onCancel={() => setDialog(undefined)} onConfirm={() => toggle(dialog.user)} />}
    </div>
  );
}
