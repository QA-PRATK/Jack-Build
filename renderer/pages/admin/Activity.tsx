import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { Pagination } from '../../components/Pagination';

const label = (a: string) => a.toLowerCase().replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const when = (d: string) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const HIDE = new Set(['passwordHash', 'password']);
const details = (after: any) => {
  if (!after || typeof after !== 'object') return '';
  return Object.entries(after).filter(([k, v]) => !HIDE.has(k) && v !== undefined && v !== null && typeof v !== 'object').slice(0, 5).map(([k, v]) => `${k}: ${v}`).join(' · ');
};

export default function Activity() {
  const [action, setAction] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>();
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    api.get('/audit', { params: { action: action || undefined, from: from || undefined, to: to || undefined, page } }).then((r) => setData(r.data)).catch((e) => setError(errorMessage(e)));
  }, [action, from, to, page]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [action, from, to]);

  return (
    <div className="space-y-4">
      <div><h1 className="text-2xl font-semibold">Activity log</h1><p className="text-sm text-slate-500">Who did what, newest first. This record cannot be edited.</p></div>
      <div className="flex flex-wrap items-center gap-3">
        <select className="input w-60" value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action">
          <option value="">All actions</option>{data?.actions.map((a: string) => <option key={a} value={a}>{label(a)}</option>)}</select>
        <label className="flex items-center gap-2 text-sm">From <input type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm">To <input type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <div className="card overflow-x-auto p-0">
        {error && <p role="alert" className="p-4 text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
        {data && data.items.length === 0 && <p className="p-8 text-center text-sm text-slate-500">Nothing recorded for these filters.</p>}
        {data && data.items.length > 0 && (
          <table className="w-full"><thead><tr><th className="th">When</th><th className="th">Who</th><th className="th">What</th><th className="th">Details</th></tr></thead>
            <tbody>{data.items.map((x: any) => (
              <tr key={x._id} className="border-t border-slate-100 align-top dark:border-ink-700"><td className="td whitespace-nowrap">{when(x.at)}</td><td className="td">{x.user}</td><td className="td font-medium">{label(x.action)}</td><td className="td text-slate-500">{details(x.after)}</td></tr>))}</tbody></table>
        )}
        {data && <Pagination page={page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
    </div>
  );
}
