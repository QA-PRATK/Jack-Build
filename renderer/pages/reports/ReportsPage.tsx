import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { financialYear, istDay } from '../../../shared/dates';
import { REPORTS, ReportResult, formatCell, periodText, reportHtml } from '../../../shared/reports';
import { api, errorMessage } from '../../api/client';
import { Picker } from '../../components/Picker';
import { useDebounce } from '../../hooks/useDebounce';
import { printReport, saveBytes, saveReportPdf } from '../../lib/print';
import { useToast } from '../../store/toast';

const GROUPS = ['Sales', 'Purchases', 'Inventory', 'Money', 'Ledgers'];
const RANGES = () => {
  const t = istDay();
  const ago = (n: number) => istDay(new Date(Date.now() - n * 86_400_000));
  const fy = `${financialYear().slice(0, 4)}-04-01`;
  const lastMonthEnd = istDay(new Date(new Date(`${t.slice(0, 7)}-01T00:00:00+05:30`).getTime() - 86_400_000));
  return [
    { id: 'today', label: 'Today', from: t, to: t },
    { id: '7', label: 'Last 7 days', from: ago(6), to: t },
    { id: 'month', label: 'This month', from: `${t.slice(0, 7)}-01`, to: t },
    { id: 'last', label: 'Last month', from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
    { id: 'fy', label: 'This financial year', from: fy, to: t },
    { id: 'all', label: 'All time', from: '', to: '' },
  ];
};

export default function ReportsPage() {
  const { id = 'sales-monthly' } = useParams();
  const nav = useNavigate();
  const push = useToast((s) => s.push);
  const def = REPORTS.find((r) => r.id === id) ?? REPORTS[0];

  const [range, setRange] = useState(() => { const m = RANGES().find((r) => r.id === 'month')!; return { from: m.from, to: m.to }; });
  const [party, setParty] = useState<{ _id: string; shopName: string }>();
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [data, setData] = useState<ReportResult>();
  const [shop, setShop] = useState<any>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.get('/auth/shop').then((r) => setShop(r.data)).catch(() => {}); }, []);
  useEffect(() => { setParty(undefined); setQ(''); setData(undefined); }, [def.id]);

  const params = useMemo(() => ({ from: def.range && range.from ? range.from : undefined, to: def.range && range.to ? range.to : undefined, partyId: party?._id, q: dq || undefined }), [def, range, party, dq]);
  const needsParty = !!def.party && !party;

  const load = useCallback(() => {
    if (needsParty) { setData(undefined); return; }
    setLoading(true); setError('');
    api.get(`/reports/${def.id}`, { params }).then((r) => setData(r.data)).catch((e) => { setData(undefined); setError(errorMessage(e)); }).finally(() => setLoading(false));
  }, [def.id, params, needsParty]);
  useEffect(load, [load]);

  const period = def.range ? periodText(range.from || undefined, range.to || undefined) || 'All dates' : '';
  const wide = (data?.columns.length ?? 0) > 7;
  const page = () => reportHtml(data!, { shopName: shop?.shopName ?? '', gstin: shop?.gstin }, period);
  const guard = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { push(errorMessage(e), 'error'); } finally { setBusy(false); } };
  const print = () => guard(() => printReport(page(), wide));
  const pdf = () => guard(async () => { const p = await saveReportPdf(page(), def.id, wide); if (p) push(`Saved to ${p}`); });
  const excel = () => guard(async () => {
    const r = await api.get(`/reports/${def.id}/xlsx`, { params, responseType: 'arraybuffer' });
    const p = await saveBytes(r.data, def.id, 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    if (p) push(`Saved to ${p}`);
  });

  const right = (t: string) => t === 'money' || t === 'qty' || t === 'int';
  const hasTotals = !!data && data.rows.length > 0 && data.columns.some((c) => c.sum);

  return (
    <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
      <nav aria-label="Reports" className="space-y-4">
        <h1 className="text-2xl font-semibold">Reports</h1>
        {GROUPS.map((g) => (
          <div key={g}><h2 className="mb-1 text-xs font-semibold text-slate-500">{g}</h2>
            <ul className="space-y-0.5">{REPORTS.filter((r) => r.group === g).map((r) => (
              <li key={r.id}><button onClick={() => nav(`/reports/${r.id}`)} aria-current={r.id === def.id ? 'page' : undefined}
                className={`w-full rounded-md px-3 py-1.5 text-left text-sm ${r.id === def.id ? 'bg-brand-600 text-white' : 'hover:bg-slate-200 dark:hover:bg-ink-700'}`}>{r.title}</button></li>))}</ul></div>
        ))}
      </nav>

      <div className="min-w-0 space-y-4">
        <div><h2 className="text-xl font-semibold">{def.title}</h2><p className="text-sm text-slate-500">{def.about}</p></div>

        <div className="flex flex-wrap items-center gap-3">
          {def.range && <>
            <select className="input w-44" aria-label="Quick dates" value="" onChange={(e) => { const r = RANGES().find((x) => x.id === e.target.value); if (r) setRange({ from: r.from, to: r.to }); }}>
              <option value="">Quick dates…</option>{RANGES().map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select>
            <label className="flex items-center gap-2 text-sm">From <input type="date" className="input w-40" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></label>
            <label className="flex items-center gap-2 text-sm">To <input type="date" className="input w-40" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></label>
          </>}
          {def.party && (
            <Picker<any> key={def.id} className="w-64" placeholder={def.party === 'buyer' ? 'Choose a customer' : 'Choose a supplier'} autoFocus label={(p) => p.shopName} ariaLabel={def.party === 'buyer' ? 'Customer' : 'Supplier'}
              fetcher={(s) => api.get(def.party === 'buyer' ? '/buyers' : '/sellers', { params: { q: s || undefined, status: 'all', limit: 8 } }).then((r) => r.data.items)}
              renderItem={(p) => <div><div className="font-medium">{p.shopName}</div><div className="text-xs text-slate-500">ID {p.code}</div></div>} onPick={setParty} onClear={() => setParty(undefined)} />
          )}
          <input className="input w-56" placeholder="Search in this report" aria-label="Search in report" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="ml-auto flex gap-2">
            <button className="btn-ghost" disabled={!data || busy} onClick={print}>Print</button>
            <button className="btn-ghost" disabled={!data || busy} onClick={pdf}>PDF</button>
            <button className="btn-primary" disabled={!data || busy} onClick={excel}>Excel</button>
          </div>
        </div>

        {needsParty && <p className="card text-sm text-slate-500">Choose {def.party === 'buyer' ? 'a customer' : 'a supplier'} to see their account.</p>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {loading && !data && <p className="text-slate-500">Loading…</p>}

        {data && (
          <div className="card overflow-x-auto p-0" aria-busy={loading}>
            {(data.subtitle || period) && <p className="px-4 pt-3 text-sm text-slate-600 dark:text-slate-300">{[data.subtitle, period].filter(Boolean).join(' · ')}</p>}
            {data.rows.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">{dq ? `Nothing matches “${dq}”.` : 'No data for these dates.'}</p> : (
              <table className="w-full">
                <thead className="sticky top-0 bg-white dark:bg-ink-800"><tr>{data.columns.map((c) => <th key={c.key} className={`th ${right(c.type) ? 'text-right' : ''}`}>{c.label}</th>)}</tr></thead>
                <tbody>{data.rows.map((row, i) => (
                  <tr key={i} className="border-t border-slate-100 dark:border-ink-700">{data.columns.map((c) => <td key={c.key} className={`td ${right(c.type) ? 'text-right tabular-nums' : ''}`}>{formatCell(c, row[c.key])}</td>)}</tr>))}</tbody>
                {hasTotals && <tfoot><tr className="border-t-2 border-slate-300 font-semibold dark:border-ink-600">{data.columns.map((c, i) => <td key={c.key} className={`td ${right(c.type) ? 'text-right tabular-nums' : ''}`}>{c.sum ? formatCell(c, data.totals[c.key] ?? 0) : i === 0 ? 'Total' : ''}</td>)}</tr></tfoot>}
              </table>
            )}
            <div className="space-y-1 border-t border-slate-100 px-4 py-2 text-xs text-slate-500 dark:border-ink-700">
              <div>{data.rows.length} {data.rows.length === 1 ? 'row' : 'rows'}</div>
              {data.truncated && <div className="text-amber-700 dark:text-amber-300">Only the first 5,000 rows are shown. Narrow the dates to see the rest.</div>}
              {data.notes?.map((n) => <div key={n}>{n}</div>)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
