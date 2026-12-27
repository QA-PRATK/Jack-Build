import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../../api/client';
import { Modal } from '../../components/Modal';
import { fmtDate, formatINR, formatQty } from '../../lib/format';
import { useToast } from '../../store/toast';
import { GST_OPTIONS } from '../products/ProductForm';
import { MODE_LABEL, PaymentBadge } from './shared';

export default function PurchaseView() {
  const { id } = useParams();
  const nav = useNavigate();
  const push = useToast((s) => s.push);
  const [p, setP] = useState<any>();
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api.get(`/purchases/${id}`).then((r) => setP(r.data)).catch((e) => setError(errorMessage(e)));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);

  const cancel = async () => {
    setBusy(true);
    try { await api.post(`/purchases/${id}/cancel`, { reason }); push('Purchase cancelled and stock reversed'); setCancelling(false); setReason(''); await load(); }
    catch (e) { push(errorMessage(e), 'error'); setCancelling(false); }
    finally { setBusy(false); }
  };

  if (error) return <div className="space-y-3"><p role="alert" className="text-red-600">{error}</p><button className="btn-ghost" onClick={() => nav('/purchases')}>Back to purchases</button></div>;
  if (!p) return <p className="text-slate-500">Loading…</p>;

  const gst = (bp: number) => GST_OPTIONS.find(([v]) => Number(v) === bp)?.[1] ?? '';
  const cancelled = p.status === 'cancelled';
  const tax = p.interState ? [['IGST', p.igst]] : [['CGST', p.cgst], ['SGST', p.sgst]];

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button className="btn-ghost btn-sm" onClick={() => nav('/purchases')}>← Purchases</button>
          <h1 className="text-2xl font-semibold">{p.entryNo}</h1>
          <PaymentBadge status={cancelled ? 'cancelled' : p.paymentStatus} />
        </div>
        {!cancelled && (
          <div className="flex gap-2">
            <button className="btn-ghost" onClick={() => nav(`/purchases/${id}/edit`)}>Edit</button>
            <button className="btn-danger" onClick={() => setCancelling(true)}>Cancel purchase</button>
          </div>
        )}
      </div>

      {cancelled && (
        <p className="rounded-md bg-slate-200 px-4 py-2 text-sm dark:bg-ink-700">
          Cancelled on {fmtDate(p.cancelledAt)}. Reason: {p.cancelReason}. Stock and the supplier's balance were reversed.
        </p>
      )}

      <section className="card grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
        <div><div className="text-slate-500">Supplier</div><div className="font-medium">{p.seller?.shopName}</div><div className="text-xs text-slate-500">{p.seller?.gstin}</div></div>
        <div><div className="text-slate-500">Date</div><div>{fmtDate(p.date)}</div></div>
        <div><div className="text-slate-500">Supplier invoice</div><div>{p.supplierInvoiceNo || '—'}</div></div>
        <div><div className="text-slate-500">GST type</div><div>{p.interState ? 'Inter-state (IGST)' : 'Same state (CGST + SGST)'}</div></div>
        {p.remarks && <div className="col-span-full"><div className="text-slate-500">Remarks</div><div>{p.remarks}</div></div>}
      </section>

      <section className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead><tr><th className="th">Product</th><th className="th">Color / size</th><th className="th text-right">Qty</th><th className="th text-right">Price</th><th className="th text-right">GST</th><th className="th text-right">Taxable</th><th className="th text-right">Total</th></tr></thead>
          <tbody>{p.items.map((i: any) => (
            <tr key={i._id} className="border-t border-slate-100 dark:border-ink-700">
              <td className="td"><div className="font-medium">{i.productNo}</div><div className="text-xs text-slate-500">{[i.name, i.brand].filter(Boolean).join(' · ')}</div></td>
              <td className="td">{[i.color, i.size].filter(Boolean).join(' / ')}</td>
              <td className="td text-right">{formatQty(i.qtyMilli)} {i.unit}</td>
              <td className="td text-right">{formatINR(i.unitPrice)}</td>
              <td className="td text-right">{gst(i.gstRateBp)}</td>
              <td className="td text-right">{formatINR(i.taxable)}</td>
              <td className="td text-right">{formatINR(i.total)}</td>
            </tr>))}</tbody>
        </table>
      </section>

      <section className="ml-auto w-full max-w-sm space-y-1 text-sm">
        <div className="flex justify-between"><span className="text-slate-500">Taxable amount</span><span>{formatINR(p.taxable)}</span></div>
        {tax.map(([l, v]) => <div key={l as string} className="flex justify-between"><span className="text-slate-500">{l}</span><span>{formatINR(v as number)}</span></div>)}
        {p.roundOff !== 0 && <div className="flex justify-between"><span className="text-slate-500">Round-off</span><span>{formatINR(p.roundOff)}</span></div>}
        <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold dark:border-ink-600"><span>Total</span><span>{formatINR(p.grandTotal)}</span></div>
        <div className="flex justify-between"><span className="text-slate-500">Paid{p.paymentMode ? ` (${MODE_LABEL[p.paymentMode]})` : ''}</span><span>{formatINR(p.paid)}</span></div>
        <div className="flex justify-between font-medium"><span>Balance to pay</span><span>{formatINR(p.balance)}</span></div>
      </section>

      {cancelling && (
        <Modal title="Cancel this purchase?" onClose={() => setCancelling(false)}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">The received stock will be taken out again and {formatINR(p.balance)} removed from what you owe this supplier. This cannot be undone, but the entry stays in your history.</p>
          <label className="block text-sm font-medium">Reason<textarea className="input mt-1" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></label>
          <div className="mt-4 flex justify-end gap-2">
            <button className="btn-ghost" onClick={() => setCancelling(false)}>Keep purchase</button>
            <button className="btn-danger" disabled={busy || reason.trim().length < 3} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel purchase'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
