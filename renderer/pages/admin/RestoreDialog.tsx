import { useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { Modal } from '../../components/Modal';
import { useToast } from '../../store/toast';

export type RestoreSource = { type: 'saved'; name: string; encrypted: boolean } | { type: 'file'; file: File };

/** Replaces this shop's data with a backup. Needs the shop ID typed in, so it cannot happen by accident. */
export function RestoreDialog({ source, shopCode, onClose, onDone }: { source: RestoreSource; shopCode: string; onClose: () => void; onDone: () => void }) {
  const push = useToast((s) => s.push);
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(source.type === 'saved' && source.encrypted);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const label = source.type === 'saved' ? source.name : source.file.name;

  const restore = async () => {
    setError(''); setBusy(true);
    try {
      const { data } = source.type === 'saved'
        ? await api.post(`/backups/${source.name}/restore`, { password, confirmShopCode: typed })
        : await api.post('/backups/upload/restore', source.file, { headers: { 'Content-Type': 'application/octet-stream', 'x-confirm-shop-code': typed, ...(password ? { 'x-backup-password': encodeURIComponent(password) } : {}) }, transformRequest: [(d: unknown) => d] });
      push(`Restored ${data.restored} records. A safety copy of what was here before was saved.`);
      onDone();
    } catch (e: any) {
      if (e?.response?.data?.code === 'PASSWORD_REQUIRED') setNeedsPassword(true);
      setError(errorMessage(e));
    } finally { setBusy(false); }
  };

  return (
    <Modal title="Restore from a backup" onClose={onClose}>
      <div className="space-y-4">
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-100">
          <strong>This replaces everything in this shop</strong> (invoices, stock, customers, payments and settings) with what was saved in <em>{label}</em>. Anything entered since that backup will be gone.
          Before replacing, the app saves a safety copy of the current data, so you can undo this from the list of backups.
        </p>
        {(needsPassword || source.type === 'file') && <Field label={needsPassword ? 'Backup password' : 'Backup password (only if it has one)'}><input className="input" type="password" autoComplete="off" autoFocus={needsPassword} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
        <Field label={`Type your shop ID (${shopCode}) to confirm`}><input className="input" inputMode="numeric" maxLength={4} autoFocus={!needsPassword && source.type === 'saved'} value={typed} onChange={(e) => setTyped(e.target.value)} /></Field>
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-danger" disabled={busy || typed !== shopCode || (needsPassword && !password)} onClick={restore}>{busy ? 'Restoring…' : 'Replace data with this backup'}</button></div>
      </div>
    </Modal>
  );
}
