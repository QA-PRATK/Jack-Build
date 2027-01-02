import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { ConfirmDialog } from '../../components/Modal';
import { saveBytes } from '../../lib/print';
import { useToast } from '../../store/toast';
import { RestoreDialog, RestoreSource } from './RestoreDialog';

interface Item { name: string; kind: 'manual' | 'auto' | 'pre-restore'; size: number; createdAt: string; encrypted: boolean }
const KIND = { manual: 'Made by you', auto: 'Automatic', 'pre-restore': 'Before a restore' } as const;
const size = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const when = (d: string) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const EVERY = [[1, 'every hour'], [6, 'every 6 hours'], [12, 'every 12 hours'], [24, 'every day'], [72, 'every 3 days'], [168, 'every week']] as const;

export default function Backup() {
  const push = useToast((s) => s.push);
  const [items, setItems] = useState<Item[]>();
  const [settings, setSettings] = useState({ autoEnabled: true, intervalHours: 24, keepLast: 10 });
  const [shopCode, setShopCode] = useState('');
  const [error, setError] = useState('');
  const [protect, setProtect] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState<RestoreSource>();
  const [deleting, setDeleting] = useState<Item>();
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    api.get('/backups').then((r) => { setItems(r.data.items); setSettings(r.data.settings); }).catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => { load(); api.get('/auth/shop').then((r) => setShopCode(r.data.shopCode)); }, [load]);

  const run = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); } catch (e) { push(errorMessage(e), 'error'); } finally { setBusy(false); } };
  const backUp = () => run(async () => {
    await api.post('/backups', protect ? { password: pw } : {});
    push('Backup saved. Copy it to a USB drive or cloud folder too.');
    setPw(''); setPw2(''); setProtect(false); load();
  });
  const saveCopy = (it: Item) => run(async () => {
    const r = await api.get(`/backups/${it.name}/download`, { responseType: 'arraybuffer' });
    const path = await saveBytes(r.data, it.name, 'sbbackup', 'application/octet-stream');
    if (path) push(`Saved to ${path}`);
  });
  const saveSettings = () => run(async () => { await api.put('/backups/settings', settings); push('Automatic backup settings saved'); });
  const remove = (it: Item) => run(async () => { await api.delete(`/backups/${it.name}`); push('Backup deleted'); setDeleting(undefined); load(); });

  const pwOk = !protect || (pw.length >= 8 && pw === pw2);
  return (
    <div className="max-w-4xl space-y-6">
      <div><h1 className="text-2xl font-semibold">Backup and restore</h1><p className="text-sm text-slate-500">A backup is a single file with all of this shop's data. Keep copies somewhere other than this computer.</p></div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      <section className="card space-y-4">
        <h2 className="font-medium">Back up now</h2>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={protect} onChange={(e) => setProtect(e.target.checked)} />
          <span>Protect this backup with a password<br /><span className="text-slate-500">Recommended if you keep copies on a USB drive or in the cloud: a backup holds customer details. There is no way to open it if the password is forgotten.</span></span></label>
        {protect && <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Password" hint="At least 8 characters"><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="Type it again" error={pw2 && pw !== pw2 ? 'The passwords do not match' : undefined}><input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field></div>}
        <button className="btn-primary" disabled={busy || !pwOk} onClick={backUp}>{busy ? 'Working…' : 'Back up now'}</button>
      </section>

      <section className="card space-y-4">
        <div><h2 className="font-medium">Automatic backups</h2><p className="text-sm text-slate-500">Made quietly while the app is open. They are not password protected, so they stay in this computer's app folder.</p></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={settings.autoEnabled} onChange={(e) => setSettings({ ...settings, autoEnabled: e.target.checked })} />Make automatic backups</label>
        {settings.autoEnabled && <div className="grid gap-4 sm:grid-cols-2">
          <Field label="How often"><select className="input" value={settings.intervalHours} onChange={(e) => setSettings({ ...settings, intervalHours: Number(e.target.value) })}>{EVERY.map(([h, l]) => <option key={h} value={h}>{l[0].toUpperCase() + l.slice(1)}</option>)}</select></Field>
          <Field label="Keep the newest" hint="Older automatic backups are removed"><select className="input" value={settings.keepLast} onChange={(e) => setSettings({ ...settings, keepLast: Number(e.target.value) })}>{[3, 5, 10, 20, 30, 60].map((n) => <option key={n} value={n}>{n} backups</option>)}</select></Field></div>}
        <button className="btn-ghost" disabled={busy} onClick={saveSettings}>Save automatic backup settings</button>
      </section>

      <section className="card p-0">
        <div className="px-4 py-3"><h2 className="font-medium">Saved backups</h2></div>
        {!items && !error && <p className="px-4 pb-4 text-sm text-slate-500">Loading…</p>}
        {items?.length === 0 && <p className="px-4 pb-4 text-sm text-slate-500">No backups yet. Use “Back up now”.</p>}
        {!!items?.length && (
          <table className="w-full"><thead><tr><th className="th">Made</th><th className="th">Kind</th><th className="th text-right">Size</th><th className="th" /></tr></thead>
            <tbody>{items.map((it) => (
              <tr key={it.name} className="border-t border-slate-100 dark:border-ink-700">
                <td className="td">{when(it.createdAt)}{it.encrypted && <span className="badge ml-2 bg-slate-200 text-slate-700 dark:bg-ink-600 dark:text-slate-200">Password protected</span>}</td>
                <td className="td">{KIND[it.kind]}</td><td className="td text-right">{size(it.size)}</td>
                <td className="td whitespace-nowrap text-right">
                  <button className="btn-ghost btn-sm" disabled={busy} onClick={() => saveCopy(it)}>Save a copy…</button>
                  <button className="btn-ghost btn-sm" onClick={() => setRestoring({ type: 'saved', name: it.name, encrypted: it.encrypted })}>Restore</button>
                  <button className="btn-ghost btn-sm text-red-600" onClick={() => setDeleting(it)}>Delete</button></td>
              </tr>))}</tbody></table>
        )}
      </section>

      <section className="card space-y-3">
        <div><h2 className="font-medium">Restore from a file</h2><p className="text-sm text-slate-500">Choose a backup file you saved earlier, for example from a USB drive.</p></div>
        <input ref={fileRef} type="file" accept=".sbbackup" hidden aria-label="Backup file" onChange={(e) => { const f = e.target.files?.[0]; if (f) setRestoring({ type: 'file', file: f }); e.target.value = ''; }} />
        <button className="btn-ghost" onClick={() => fileRef.current?.click()}>Choose a backup file…</button>
      </section>

      {restoring && shopCode && <RestoreDialog source={restoring} shopCode={shopCode} onClose={() => setRestoring(undefined)} onDone={() => { setRestoring(undefined); load(); }} />}
      {deleting && <ConfirmDialog danger title="Delete this backup?" message={`The backup made ${when(deleting.createdAt)} will be removed from this computer. Copies you saved elsewhere are not affected.`} confirmLabel="Delete" onCancel={() => setDeleting(undefined)} onConfirm={() => remove(deleting)} />}
    </div>
  );
}
