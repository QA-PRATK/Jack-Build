import { useState } from 'react';
import { api, errorMessage } from '../api/client';
import { Field } from '../components/Field';
import { Modal } from '../components/Modal';

/** For a new or reinstalled computer: rebuilds the shop from a backup file, before anyone has signed in. */
export function RestoreNewShop({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File>();
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ shopCode: string; shopName: string; owners: string[] }>();

  const restore = async () => {
    setError(''); setBusy(true);
    try {
      const { data } = await api.post('/restore-new', file, { headers: { 'Content-Type': 'application/octet-stream', ...(password ? { 'x-backup-password': encodeURIComponent(password) } : {}) }, transformRequest: [(d: unknown) => d] });
      setDone(data);
    } catch (e: any) {
      if (e?.response?.data?.code === 'PASSWORD_REQUIRED') setNeedsPassword(true);
      setError(errorMessage(e));
    } finally { setBusy(false); }
  };

  return (
    <Modal title="Restore a shop from a backup" onClose={onClose}>
      {done ? (
        <div className="space-y-4">
          <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-100"><strong>{done.shopName}</strong> (shop ID {done.shopCode}) has been restored with all its records.</p>
          <p className="text-sm text-slate-600 dark:text-slate-300">Sign in with the same email and password as before{done.owners.length ? `, for example ${done.owners.join(' or ')}` : ''}.</p>
          <div className="flex justify-end"><button className="btn-primary" onClick={onClose}>Go to sign in</button></div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">Use this on a new computer, or after reinstalling, to bring your shop back from a backup file you saved. It will not overwrite a shop that is already on this computer.</p>
          <Field label="Backup file"><input className="input" type="file" accept=".sbbackup" aria-label="Backup file" onChange={(e) => { setFile(e.target.files?.[0]); setError(''); }} /></Field>
          {needsPassword && <Field label="Backup password"><input className="input" type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
          {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!file || busy || (needsPassword && !password)} onClick={restore}>{busy ? 'Restoring…' : 'Restore shop'}</button></div>
        </div>
      )}
    </Modal>
  );
}
