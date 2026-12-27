import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../../api/client';
import { Pagination } from '../../components/Pagination';
import { useDebounce } from '../../hooks/useDebounce';
import { fmtDate, formatINR } from '../../lib/format';
import { PaymentBadge, PurchaseRow } from './shared';

export default function PurchasesPage() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [status, setStatus] = useState('active');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: PurchaseRow[]; total: number; pages: number; totals: { grandTotal: number; balance: number } }>();
  const [error, setError] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    setError('');
    api.get('/purchases', { params: { q: dq || undefined, status, paymentStatus: paymentStatus || undefined, from: from || undefined, to: to || undefined, page } })
      .then((r) => setData(r.data)).catch((e) => setError(errorMessage(e)));
  }, [dq, status, paymentStatus, from, to, page]);

  useEffect(load, [load]);
  useEffect(() => setPage(1), [dq, status, paymentStatus, from, to]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); nav('/purchases/new'); }
      else if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Purchases</h1>
        <button className="btn-primary" onClick={() => nav('/purchases/new')} title="Ctrl+N">New purchase</button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input ref={searchRef} className="input max-w-xs" placeholder="Entry no., supplier invoice or supplier  ( / )" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <select className="input w-40" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter">
          <option value="active">Active</option><option value="cancelled">Cancelled</option><option value="all">All</option>
        </select>
        <select className="input w-40" value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} aria-label="Payment filter">
          <option value="">Any payment</option><option value="unpaid">Unpaid</option><option value="partial">Partly paid</option><option value="paid">Paid</option>
        </select>
        <label className="flex items-center gap-2 text-sm">From <input type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm">To <input type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {(from || to) && <button className="btn-ghost btn-sm" onClick={() => { setFrom(''); setTo(''); }}>Clear dates</button>}
      </div>

      <div className="card overflow-x-auto p-0">
        {error && <p role="alert" className="p-4 text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
        {data && data.items.length === 0 && <p className="p-8 text-center text-sm text-slate-500">{dq || from || to || paymentStatus ? 'No purchases match these filters.' : 'No purchases yet. Use “New purchase” when goods arrive.'}</p>}
        {data && data.items.length > 0 && (
          <table className="w-full">
            <thead><tr><th className="th">Date</th><th className="th">Entry no.</th><th className="th">Supplier invoice</th><th className="th">Supplier</th><th className="th text-right">Total</th><th className="th text-right">Paid</th><th className="th text-right">Balance</th><th className="th">Status</th></tr></thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p._id} tabIndex={0} onClick={() => nav(`/purchases/${p._id}`)} onKeyDown={(e) => e.key === 'Enter' && nav(`/purchases/${p._id}`)}
                  className={`cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-ink-700 dark:hover:bg-ink-700 ${p.status === 'cancelled' ? 'opacity-60' : ''}`}>
                  <td className="td">{fmtDate(p.date)}</td>
                  <td className="td font-medium">{p.entryNo}</td>
                  <td className="td">{p.supplierInvoiceNo}</td>
                  <td className="td">{p.seller?.shopName}</td>
                  <td className="td text-right">{formatINR(p.grandTotal)}</td>
                  <td className="td text-right">{formatINR(p.paid)}</td>
                  <td className="td text-right">{formatINR(p.balance)}</td>
                  <td className="td"><PaymentBadge status={p.status === 'cancelled' ? 'cancelled' : p.paymentStatus} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && data.items.length > 0 && (
          <div className="flex justify-end gap-6 border-t border-slate-100 px-3 py-2 text-sm dark:border-ink-700">
            <span>Purchases (active): <strong>{formatINR(data.totals.grandTotal)}</strong></span>
            <span>Still to pay: <strong>{formatINR(data.totals.balance)}</strong></span>
          </div>
        )}
        {data && <Pagination page={page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
    </div>
  );
}
