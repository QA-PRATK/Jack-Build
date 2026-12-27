import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { ConfirmDialog, Modal } from '../../components/Modal';
import { useAuth } from '../../store/auth';
import { useToast } from '../../store/toast';
import { PAPER_LABEL, Template, TemplateDesigner } from './TemplateDesigner';

export default function TemplatesPage() {
  const push = useToast((s) => s.push);
  const role = useAuth((s) => s.owner?.role);
  const canEdit = role === 'owner' || role === 'manager';
  const [list, setList] = useState<Template[]>();
  const [shop, setShop] = useState<any>();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<{ t?: Template } | undefined>();
  const [deleting, setDeleting] = useState<Template>();

  const load = useCallback(() => { api.get('/templates').then((r) => setList(r.data)).catch((e) => setError(errorMessage(e))); }, []);
  useEffect(() => { load(); api.get('/auth/shop').then((r) => setShop(r.data)); }, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); push(ok); load(); } catch (e) { push(errorMessage(e), 'error'); } };
  const duplicate = (t: Template) => {
    const { _id, isDefault, ...rest } = t as any;
    ['createdAt', 'updatedAt', '__v', 'shopId'].forEach((k) => delete rest[k]);
    return run(() => api.post('/templates', { ...rest, name: `${t.name} copy` }), 'Design copied');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">Invoice design</h1><p className="text-sm text-slate-500">Choose how your printed bills look. The default design is used for new invoices.</p></div>
        {canEdit && <button className="btn-primary" onClick={() => setEditing({})}>New design</button>}
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!list && !error && <p className="text-slate-500">Loading…</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list?.map((t) => (
          <div key={t._id} className="card space-y-2">
            <div className="flex items-start justify-between gap-2"><h2 className="font-medium">{t.name}</h2>{t.isDefault && <span className="badge bg-brand-100 text-brand-700 dark:bg-brand-700/40 dark:text-brand-100">Default</span>}</div>
            <p className="text-sm text-slate-500">{PAPER_LABEL[t.paperSize ?? 'A4']} · {t.title}</p>
            {canEdit && (
              <div className="flex flex-wrap gap-1">
                <button className="btn-ghost btn-sm" onClick={() => setEditing({ t })}>Edit</button>
                <button className="btn-ghost btn-sm" onClick={() => duplicate(t)}>Copy</button>
                {!t.isDefault && <button className="btn-ghost btn-sm" onClick={() => run(() => api.post(`/templates/${t._id}/default`, {}), `${t.name} is now the default`)}>Make default</button>}
                {!t.isDefault && <button className="btn-ghost btn-sm text-red-600" onClick={() => setDeleting(t)}>Delete</button>}
              </div>
            )}
          </div>
        ))}
      </div>
      {editing && shop && (
        <Modal size="xl" title={editing.t ? `Edit design: ${editing.t.name}` : 'New invoice design'} onClose={() => setEditing(undefined)}>
          <TemplateDesigner initial={editing.t} shop={shop} onCancel={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); load(); }} />
        </Modal>
      )}
      {deleting && <ConfirmDialog danger title="Delete this design?" message={`“${deleting.name}” will be removed. Invoices already printed with it are not affected, and reprints will use the default design.`} confirmLabel="Delete" onCancel={() => setDeleting(undefined)} onConfirm={() => { const d = deleting; setDeleting(undefined); run(() => api.delete(`/templates/${d._id}`), 'Design deleted'); }} />}
    </div>
  );
}
