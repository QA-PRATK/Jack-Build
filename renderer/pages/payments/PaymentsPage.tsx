import { useCallback, useEffect, useState } from 'react';
import { PAYMENT_MODES } from '../../../shared/validation';
import { api, errorMessage } from '../../api/client';
import { Modal } from '../../components/Modal';
import { Pagination } from '../../components/Pagination';
import { Picker } from '../../components/Picker';
import { Tabs } from '../../components/Tabs';
import { fmtDate, formatINR } from '../../lib/format';
import { useAuth } from '../../store/auth';
import { useToast } from '../../store/toast';
import { MODE_LABEL } from '../purchases/shared';
import { RecordPaymentModal, SIDE, Side } from './RecordPaymentModal';

function PaymentList({ side }: { side: Side }) {
  const cfg = SIDE[side];
  const push = useToast((s) => s.push);
  const role = useAuth((s) => s.owner?.role);
  const [party, setParty] = useState<{ _id: string }>();
  const [mode, setMode] = useState('');
  const [status, setStatus] = useState('active');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>();
  const [error, setError] = useState('');
  const [recording, setRecording] = useState(false);
  const [detail, setDetail] = useState<any>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    api.get(cfg.api, { params: { partyId: party?._id, mode: mode || undefined, status, from: from || undefined, to: to || undefined, page } }).then((r) => setData(r.data)).catch((e) => setError(errorMessage(e)));
  }, [cfg.api, party, mode, status, from, to, page]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [party, mode, status, from, to]);

  const open = async (id: string) => { try { setDetail((await api.get(`${cfg.api}/${id}`)).data); setReason(''); } catch (e) { push(errorMessage(e), 'error'); } };
  const cancel = async () => {
    setBusy(true);
    try { await api.post(`${cfg.api}/${detail._id}/cancel`, { reason }); push('Payment cancelled. Invoices and balances were put back.'); setDetail(undefined); load(); }
    catch (e) { push(errorMessage(e), 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Picker<any> className="w-64" placeholder={`All ${cfg.who}s (type to pick one)`} label={(p) => p.shopName} ariaLabel={cfg.who}
          fetcher={(q) => api.get(cfg.party, { params: { q: q || undefined, status: 'all', limit: 8 } }).then((r) => r.data.items)}
          renderItem={(p) => <div><div className="font-medium">{p.shopName}</div><div className="text-xs text-slate-500">ID {p.code}</div></div>} onPick={setParty} onClear={() => setParty(undefined)} />
        <select className="input w-36" value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Payment mode"><option value="">Any mode</option>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</select>
        <select className="input w-36" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="active">Active</option><option value="cancelled">Cancelled</option><option value="all">All</option></select>
        <label className="flex items-center gap-2 text-sm">From <input type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm">To <input type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button className="btn-primary ml-auto" onClick={() => setRecording(true)}>{cfg.title}</button>
      </div>

      <div className="card overflow-x-auto p-0">
        {error && <p role="alert" className="p-4 text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
        {data && data.items.length === 0 && <p className="p-8 text-center text-sm text-slate-500">No payments match these filters.</p>}
        {data && data.items.length > 0 && (
          <table className="w-full">
            <thead><tr><th className="th">Date</th><th className="th">Receipt</th><th className="th">{side === 'customer' ? 'Customer' : 'Supplier'}</th><th className="th">Mode</th><th className="th text-right">Amount</th><th className="th">Applied to</th><th className="th">Status</th></tr></thead>
            <tbody>{data.items.map((p: any) => (
              <tr key={p._id} tabIndex={0} onClick={() => open(p._id)} onKeyDown={(e) => e.key === 'Enter' && open(p._id)} className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-ink-700 dark:hover:bg-ink-700 ${p.status === 'cancelled' ? 'opacity-60' : ''}`}>
                <td className="td">{fmtDate(p.date)}</td><td className="td font-medium">{p.receiptNo}</td><td className="td">{p.party?.shopName}</td><td className="td">{MODE_LABEL[p.mode]}</td>
                <td className="td text-right">{formatINR(p.amount)}</td><td className="td">{p.allocations.length ? `${p.allocations.length} ${cfg.doc}${p.allocations.length > 1 ? 's' : ''}` : 'Advance'}</td>
                <td className="td">{p.status === 'cancelled' ? <span className="badge bg-slate-200 text-slate-600 dark:bg-ink-600 dark:text-slate-300">Cancelled</span> : ''}</td>
              </tr>))}</tbody>
          </table>
        )}
        {data && data.items.length > 0 && <div className="flex justify-end border-t border-slate-100 px-3 py-2 text-sm dark:border-ink-700">Total {side === 'customer' ? 'received' : 'paid'} (active): <strong className="ml-2">{formatINR(data.totals.amount)}</strong></div>}
        {data && <Pagination page={page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>

      {recording && <RecordPaymentModal side={side} onClose={() => setRecording(false)} onDone={() => { setRecording(false); load(); }} />}
      {detail && (
        <Modal title={`${detail.receiptNo}${detail.status === 'cancelled' ? ' (cancelled)' : ''}`} onClose={() => setDetail(undefined)}>
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            <dt className="text-slate-500">{side === 'customer' ? 'Customer' : 'Supplier'}</dt><dd>{detail.party?.shopName}</dd>
            <dt className="text-slate-500">Date</dt><dd>{fmtDate(detail.date)}</dd>
            <dt className="text-slate-500">Amount</dt><dd className="font-medium">{formatINR(detail.amount)} by {MODE_LABEL[detail.mode]}</dd>
            {detail.reference && <><dt className="text-slate-500">Reference</dt><dd>{detail.reference}</dd></>}
            {detail.remarks && <><dt className="text-slate-500">Remarks</dt><dd>{detail.remarks}</dd></>}
            {detail.cancelReason && <><dt className="text-slate-500">Cancelled because</dt><dd>{detail.cancelReason}</dd></>}
          </dl>
          <h3 className="mb-1 mt-4 text-sm font-medium">Applied to</h3>
          {detail.allocations.length === 0 ? <p className="text-sm text-slate-500">Kept as an advance on the account.</p> : (
            <table className="w-full"><tbody>{detail.allocations.map((a: any) => <tr key={a.docId} className="border-t border-slate-100 dark:border-ink-700"><td className="td">{a.docNo}</td><td className="td text-right">{formatINR(a.amount)}</td></tr>)}</tbody></table>
          )}
          {detail.onAccount > 0 && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">{formatINR(detail.onAccount)} was kept as an advance.</p>}
          {detail.status === 'active' && (role === 'owner' || role === 'manager') && (
            <div className="mt-5 border-t border-slate-200 pt-4 dark:border-ink-700">
              <label className="block text-sm font-medium">Cancel this payment<input className="input mt-1" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
              <div className="mt-3 flex justify-end"><button className="btn-danger" disabled={busy || reason.trim().length < 3} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel payment'}</button></div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

export default function PaymentsPage() {
  const [tab, setTab] = useState<Side>('customer');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Payments</h1>
      <Tabs<Side> value={tab} onChange={setTab} tabs={[{ id: 'customer', label: 'Received from customers' }, { id: 'supplier', label: 'Paid to suppliers' }]} />
      <PaymentList key={tab} side={tab} />
    </div>
  );
}
