import { useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { Modal } from '../../components/Modal';
import { formatQty, toQtyMilli } from '../../lib/format';
import { useToast } from '../../store/toast';

export interface StockProduct { _id: string; productNo: string; name: string; color?: string; size?: string; unit: string; stockMilli: number }

const KINDS = [
  { id: 'increase', label: 'Add stock', hint: 'Goods found or received without a purchase entry' },
  { id: 'decrease', label: 'Remove stock', hint: 'Goods lost, used or given away' },
  { id: 'damage', label: 'Damaged / write-off', hint: 'Goods that can no longer be sold' },
  { id: 'count', label: 'Set to counted quantity', hint: 'Type what is actually on the shelf. The difference is recorded.' },
] as const;

export function AdjustModal({ product, onClose, onDone }: { product: StockProduct; onClose: () => void; onDone: () => void }) {
  const push = useToast((s) => s.push);
  const [kind, setKind] = useState<(typeof KINDS)[number]['id']>('count');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const q = qty && qty !== '.' ? toQtyMilli(qty) : 0;
  const after = kind === 'count' ? q : kind === 'increase' ? product.stockMilli + q : product.stockMilli - q;

  const save = async () => {
    setError(''); setSaving(true);
    try {
      await api.post('/inventory/adjustments', { productId: product._id, kind, qtyMilli: q, reason });
      push(`Stock updated: ${product.productNo} now ${formatQty(after)} ${product.unit}`);
      onDone();
    } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); }
  };

  return (
    <Modal title={`Adjust stock: ${product.productNo}`} onClose={onClose}>
      <p className="mb-4 text-sm text-slate-500">{product.name}{product.color ? ` · ${product.color}` : ''}{product.size ? ` · ${product.size}` : ''}. In stock now: <strong>{formatQty(product.stockMilli)} {product.unit}</strong></p>
      <div className="space-y-4">
        <Field label="What happened?" hint={KINDS.find((k) => k.id === kind)?.hint}>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
        </Field>
        <Field label={kind === 'count' ? 'Quantity counted' : 'Quantity'}>
          <input className="input" inputMode="decimal" autoFocus value={qty} onChange={(e) => /^\d*(\.\d{0,3})?$/.test(e.target.value) && setQty(e.target.value)} />
        </Field>
        <Field label="Reason" hint="Kept in the stock history"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {qty !== '' && <p className={`text-sm ${after < 0 ? 'text-red-600' : 'text-slate-600 dark:text-slate-300'}`}>Stock after this change: <strong>{formatQty(after)} {product.unit}</strong></p>}
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={saving || qty === '' || reason.trim().length < 3}>{saving ? 'Saving…' : 'Save adjustment'}</button>
        </div>
      </div>
    </Modal>
  );
}
