import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { ConfirmDialog, Modal } from '../../components/Modal';
import { Pagination } from '../../components/Pagination';
import { useDebounce } from '../../hooks/useDebounce';
import { formatINR } from '../../lib/format';
import { useToast } from '../../store/toast';
import { Kind, PARTY, Party } from './config';
import { CreditBadge } from './CreditBadge';
import { PartyDetail } from './PartyDetail';
import { PartyForm } from './PartyForm';

type Dialog =
  | { type: 'form'; party?: Party }
  | { type: 'view'; party: Party }
  | { type: 'toggle'; party: Party }
  | { type: 'delete'; party: Party };

export default function PartyPage({ kind }: { kind: Kind }) {
  const cfg = PARTY[kind];
  const push = useToast((s) => s.push);
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [status, setStatus] = useState('active');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: Party[]; total: number; pages: number }>();
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<Dialog>();
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    setError('');
    api.get(cfg.api, { params: { q: dq || undefined, status, page } }).then((r) => setData(r.data)).catch((e) => setError(errorMessage(e)));
  }, [cfg.api, dq, status, page]);

  useEffect(load, [load]);
  useEffect(() => setPage(1), [dq, status, kind]);

  // Keyboard shortcuts: Ctrl+N adds a record, "/" jumps to search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); setDialog({ type: 'form' }); }
      else if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const done = () => { setDialog(undefined); load(); };

  const toggle = async (p: Party) => {
    try { await api.patch(`${cfg.api}/${p._id}/active`, { isActive: !p.isActive }); push(p.isActive ? 'Deactivated' : 'Activated'); done(); }
    catch (e) { push(errorMessage(e), 'error'); setDialog(undefined); }
  };
  const remove = async (p: Party) => {
    try { await api.delete(`${cfg.api}/${p._id}`); push('Deleted'); done(); }
    catch (e) { push(errorMessage(e), 'error'); setDialog(undefined); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{cfg.title}</h1>
        <button className="btn-primary" onClick={() => setDialog({ type: 'form' })} title="Ctrl+N">{cfg.add}</button>
      </div>

      <div className="flex flex-wrap gap-3">
        <input ref={searchRef} className="input max-w-sm" placeholder="Search by name, ID, mobile or GST number  ( / )" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <select className="input w-40" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter">
          <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option>
        </select>
      </div>

      <div className="card overflow-x-auto p-0">
        {error && <p role="alert" className="p-4 text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
        {data && data.items.length === 0 && (
          <p className="p-8 text-center text-sm text-slate-500">{dq ? `No ${cfg.title.toLowerCase()} match “${dq}”.` : `No ${cfg.title.toLowerCase()} yet. Use “${cfg.add}” to create the first one.`}</p>
        )}
        {data && data.items.length > 0 && (
          <table className="w-full">
            <thead><tr><th className="th">ID</th><th className="th">Name</th><th className="th">GST number</th><th className="th">Mobile</th><th className="th text-right">Credit limit</th><th className="th text-right">Outstanding</th><th className="th" /></tr></thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p._id} className={`border-t border-slate-100 dark:border-ink-700 ${p.isActive ? '' : 'opacity-60'}`}>
                  <td className="td">{p.code}</td>
                  <td className="td"><div className="font-medium">{p.shopName}</div><div className="text-xs text-slate-500">{p.clientName}</div></td>
                  <td className="td">{p.gstin}</td>
                  <td className="td">{p.mobile}</td>
                  <td className="td text-right">{p.creditLimit ? formatINR(p.creditLimit) : '—'}</td>
                  <td className="td text-right"><div>{formatINR(p.outstanding)}</div><CreditBadge status={p.creditStatus} /></td>
                  <td className="td whitespace-nowrap text-right">
                    <button className="btn-ghost btn-sm" onClick={() => setDialog({ type: 'view', party: p })}>View</button>
                    <button className="btn-ghost btn-sm" onClick={() => setDialog({ type: 'form', party: p })}>Edit</button>
                    <button className="btn-ghost btn-sm" onClick={() => setDialog({ type: 'toggle', party: p })}>{p.isActive ? 'Deactivate' : 'Activate'}</button>
                    <button className="btn-ghost btn-sm text-red-600" onClick={() => setDialog({ type: 'delete', party: p })}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && <Pagination page={page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>

      {dialog?.type === 'form' && (
        <Modal size="lg" title={dialog.party ? `Edit ${cfg.one}` : cfg.add} onClose={() => setDialog(undefined)}>
          <PartyForm kind={kind} party={dialog.party} onSaved={done} onCancel={() => setDialog(undefined)} />
        </Modal>
      )}
      {dialog?.type === 'view' && <Modal size="lg" title={dialog.party.shopName} onClose={() => setDialog(undefined)}><PartyDetail kind={kind} party={dialog.party} /></Modal>}
      {dialog?.type === 'toggle' && (
        <ConfirmDialog title={dialog.party.isActive ? `Deactivate ${cfg.one}?` : `Activate ${cfg.one}?`}
          message={dialog.party.isActive ? `${dialog.party.shopName} will no longer appear when you create new ${kind === 'buyer' ? 'invoices' : 'purchases'}. Their history stays.` : `${dialog.party.shopName} will be available again.`}
          confirmLabel={dialog.party.isActive ? 'Deactivate' : 'Activate'} onConfirm={() => toggle(dialog.party)} onCancel={() => setDialog(undefined)} />
      )}
      {dialog?.type === 'delete' && (
        <ConfirmDialog danger title={`Delete ${cfg.one}?`} message={`Delete ${dialog.party.shopName}? This only works if there are no transactions. Otherwise deactivate instead.`}
          confirmLabel="Delete" onConfirm={() => remove(dialog.party)} onCancel={() => setDialog(undefined)} />
      )}
    </div>
  );
}
