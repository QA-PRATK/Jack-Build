import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../../api/client';
import { Modal } from '../../components/Modal';
import { Pagination } from '../../components/Pagination';
import { Tabs } from '../../components/Tabs';
import { fmtDate, formatINR, formatQty } from '../../lib/format';
import { useAuth } from '../../store/auth';
import { useToast } from '../../store/toast';
import { MODE_LABEL } from '../purchases/shared';

type Kind = 'sales' | 'purchases';
const CFG = { sales: { title: 'Sales returns', who: 'Customer', doc: 'Invoice', cash: 'Refunded to customer' }, purchases: { title: 'Purchase returns', who: 'Supplier', doc: 'Purchase', cash: 'Refund from supplier' } } as const;

function ReturnList({ kind }: { kind: Kind }) {
  const cfg = CFG[kind];
  const nav = useNavigate();
  const push = useToast((s) => s.push);
  const role = useAuth((s) => s.owner?.role);
  const [status, setStatus] = useState('active');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>();
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<any>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.get(`/returns/${kind}`, { params: { status, from: from || undefined, to: to || undefined, page } }).then((r) => setData(r.data)).catch((e) => setError(errorMessage(e)));
  }, [kind, status, from, to, page]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [status, from, to]);

  const open = async (id: string) => { try { setDetail((await api.get(`/returns/${kind}/${id}`)).data); setReason(''); } catch (e) { push(errorMessage(e), 'error'); } };
  const cancel = async () => {
    setBusy(true);
    try { await api.post(`/returns/${kind}/${detail._id}/cancel`, { reason }); push('Return cancelled. Stock and balances were put back.'); setDetail(undefined); load(); }
    catch (e) { push(errorMessage(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <select className="input w-36" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="active">Active</option><option value="cancelled">Cancelled</option><option value="all">All</option></select>
        <label className="flex items-center gap-2 text-sm">From <input type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm">To <input type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {(role === 'owner' || role === 'manager') && <button className="btn-primary ml-auto" onClick={() => nav(`/returns/new?type=${kind === 'sales' ? 'sales' : 'purchase'}`)}>New {kind === 'sales' ? 'sales' : 'purchase'} return</button>}
      </div>
      <div className="card overflow-x-auto p-0">
        {error && <p role="alert" className="p-4 text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
        {data && data.items.length === 0 && <p className="p-8 text-center text-sm text-slate-500">No returns yet.</p>}
        {data && data.items.length > 0 && (
          <table className="w-full">
            <thead><tr><th className="th">Date</th><th className="th">Return no.</th><th className="th">{cfg.doc}</th><th className="th">{cfg.who}</th><th className="th text-right">Value</th><th className="th text-right">GST</th><th className="th text-right">Cash back</th><th className="th">Status</th></tr></thead>
            <tbody>{data.items.map((r: any) => (
              <tr key={r._id} tabIndex={0} onClick={() => open(r._id)} onKeyDown={(e) => e.key === 'Enter' && open(r._id)} className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-ink-700 dark:hover:bg-ink-700 ${r.status === 'cancelled' ? 'opacity-60' : ''}`}>
                <td className="td">{fmtDate(r.date)}</td><td className="td font-medium">{r.returnNo}</td><td className="td">{r.docNo}</td><td className="td">{r.party?.shopName ?? 'Walk-in'}</td>
                <td className="td text-right">{formatINR(r.totalValue)}</td><td className="td text-right">{formatINR(r.gstAdjustment)}</td><td className="td text-right">{formatINR(r.refundAmount ?? r.returnAmount ?? 0)}</td>
                <td className="td">{r.status === 'cancelled' ? <span className="badge bg-slate-200 text-slate-600 dark:bg-ink-600 dark:text-slate-300">Cancelled</span> : ''}</td>
              </tr>))}</tbody>
          </table>
        )}
        {data && data.items.length > 0 && <div className="flex justify-end gap-6 border-t border-slate-100 px-3 py-2 text-sm dark:border-ink-700"><span>Value (active): <strong>{formatINR(data.totals.value)}</strong></span><span>GST taken back: <strong>{formatINR(data.totals.gst)}</strong></span></div>}
        {data && <Pagination page={page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>

      {detail && (
        <Modal size="lg" title={`${detail.returnNo}${detail.status === 'cancelled' ? ' (cancelled)' : ''}`} onClose={() => setDetail(undefined)}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">{cfg.doc} {detail.doc?.docNo} · {detail.party?.shopName ?? 'Walk-in customer'} · {fmtDate(detail.date)}<br />Reason: {detail.reason}</p>
          <table className="w-full"><thead><tr><th className="th">Product</th><th className="th text-right">Qty</th><th className="th text-right">Taxable</th><th className="th text-right">GST</th><th className="th text-right">Value</th></tr></thead>
            <tbody>{detail.items.map((i: any) => <tr key={i.itemId} className="border-t border-slate-100 dark:border-ink-700"><td className="td">{i.productNo} {i.color}<div className="text-xs text-slate-500">{i.name}</div></td><td className="td text-right">{formatQty(i.qtyMilli)}</td><td className="td text-right">{formatINR(i.taxable)}</td><td className="td text-right">{formatINR(i.cgst + i.sgst + i.igst)}</td><td className="td text-right">{formatINR(i.total)}</td></tr>)}</tbody></table>
          <div className="ml-auto mt-3 w-full max-w-sm space-y-1 text-sm">
            <div className="flex justify-between font-medium"><span>Credit note value</span><span>{formatINR(detail.totalValue)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Set against the unpaid balance</span><span>{formatINR(detail.adjustedToDoc)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">{cfg.cash}{detail.refundMode ? ` (${MODE_LABEL[detail.refundMode]})` : ''}</span><span>{formatINR(detail.cash)}</span></div>
            {detail.creditOnAccount > 0 && <div className="flex justify-between"><span className="text-slate-500">Kept as credit on the account</span><span>{formatINR(detail.creditOnAccount)}</span></div>}
          </div>
          {detail.cancelReason && <p className="mt-3 text-sm text-slate-500">Cancelled because: {detail.cancelReason}</p>}
          {detail.status === 'active' && (role === 'owner' || role === 'manager') && (
            <div className="mt-5 border-t border-slate-200 pt-4 dark:border-ink-700">
              <label className="block text-sm font-medium">Cancel this return<input className="input mt-1" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              <div className="mt-3 flex justify-end"><button className="btn-danger" disabled={busy || reason.trim().length < 3} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel return'}</button></div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

export default function ReturnsPage() {
  const [tab, setTab] = useState<Kind>('sales');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Returns</h1>
      <Tabs<Kind> value={tab} onChange={setTab} tabs={[{ id: 'sales', label: 'Sales returns' }, { id: 'purchases', label: 'Purchase returns' }]} />
      <ReturnList key={tab} kind={tab} />
    </div>
  );
}
