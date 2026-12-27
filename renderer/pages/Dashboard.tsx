import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { financialYear, istDay } from '../../shared/dates';
import { api, errorMessage } from '../api/client';
import { BarChart } from '../components/BarChart';
import { fmtDate, formatINR, formatQty } from '../lib/format';
import { MODE_LABEL, PaymentBadge } from './purchases/shared';

function Stat({ label, value, sub, tone, to }: { label: string; value: string; sub?: string; tone?: 'warn' | 'good'; to?: string }) {
  const nav = useNavigate();
  const inner = <><div className="text-xs text-slate-500">{label}</div><div className={`mt-1 text-xl font-semibold ${tone === 'warn' ? 'text-amber-600' : tone === 'good' ? 'text-emerald-600' : ''}`}>{value}</div>{sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}</>;
  return to ? <button className="card py-3 text-left hover:border-brand-500" onClick={() => nav(to)}>{inner}</button> : <div className="card py-3">{inner}</div>;
}

const presets = () => {
  const t = istDay();
  const ago = (n: number) => istDay(new Date(Date.now() - n * 86_400_000));
  return [
    { id: 'today', label: 'Today', from: t, to: t },
    { id: '7', label: 'Last 7 days', from: ago(6), to: t },
    { id: '30', label: 'Last 30 days', from: ago(29), to: t },
    { id: 'month', label: 'This month', from: `${t.slice(0, 7)}-01`, to: t },
    { id: 'fy', label: 'This financial year', from: `${financialYear().slice(0, 4)}-04-01`, to: t },
  ];
};

export default function Dashboard() {
  const nav = useNavigate();
  const [range, setRange] = useState(() => { const p = presets()[2]; return { from: p.from, to: p.to }; });
  const [d, setD] = useState<any>();
  const [shop, setShop] = useState<any>();
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);

  useEffect(() => { api.get('/auth/shop').then((r) => setShop(r.data)).catch(() => {}); }, []);
  const load = useCallback(() => {
    setError('');
    api.get('/dashboard', { params: range }).then((r) => setD(r.data)).catch((e) => { if (e.response?.status === 403) setDenied(true); else setError(errorMessage(e)); });
  }, [range]);
  useEffect(load, [load]);

  if (denied) return (
    <div className="max-w-2xl space-y-4"><h1 className="text-2xl font-semibold">Welcome{shop ? `, ${shop.shopName}` : ''}</h1>
      <p className="text-slate-600 dark:text-slate-300">Your role can make invoices and look up products and customers. The business overview is for the owner and managers.</p>
      <button className="btn-primary" onClick={() => nav('/sales/new')}>New invoice</button></div>
  );

  const p = d?.period, day = d?.day, t = d?.totals;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold">{shop?.shopName ?? 'Dashboard'}</h1><p className="text-sm text-slate-500">GSTIN {shop?.gstin}</p></div>
        <div className="flex flex-wrap items-center gap-2">
          {presets().map((x) => <button key={x.id} className={`btn-ghost btn-sm ${range.from === x.from && range.to === x.to ? 'bg-slate-200 dark:bg-ink-700' : ''}`} onClick={() => setRange({ from: x.from, to: x.to })}>{x.label}</button>)}
          <input type="date" className="input w-40" aria-label="From" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
          <span className="text-slate-500">to</span>
          <input type="date" className="input w-40" aria-label="To" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!d && !error && <p className="text-slate-500">Loading…</p>}

      {d && <>
        <section aria-label="Today"><h2 className="mb-2 text-sm font-medium text-slate-500">Today</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label="Sales today" value={formatINR(day.sales.net)} sub={`${day.sales.count} invoice${day.sales.count === 1 ? '' : 's'}`} to="/sales" />
            <Stat label="Purchases today" value={formatINR(day.purchases.net)} sub={`${day.purchases.count} entr${day.purchases.count === 1 ? 'y' : 'ies'}`} to="/purchases" />
            <Stat label="Estimated profit today" value={formatINR(day.profit.profit)} tone={day.profit.profit > 0 ? 'good' : undefined} sub="Before rent, wages and other costs" />
          </div></section>

        <section aria-label="Selected period"><h2 className="mb-2 text-sm font-medium text-slate-500">{fmtDate(range.from)} to {fmtDate(range.to)}</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Sales" value={formatINR(p.sales.net)} sub={`${p.sales.count} invoices${p.sales.returned ? `, ${formatINR(p.sales.returned)} returned` : ''}`} />
            <Stat label="Purchases" value={formatINR(p.purchases.net)} sub={`${p.purchases.count} entries`} />
            <Stat label="Estimated profit" value={formatINR(p.profit.profit)} tone={p.profit.profit > 0 ? 'good' : undefined} sub={p.profit.revenue ? `${((p.profit.profit / p.profit.revenue) * 100).toFixed(1)}% of sales (excl. GST)` : undefined} />
            <Stat label="Money received" value={formatINR(d.payments.received)} />
            <Stat label="Money paid out" value={formatINR(d.payments.paid)} />
          </div></section>

        <section aria-label="Business now"><h2 className="mb-2 text-sm font-medium text-slate-500">Your business now</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-7">
            <Stat label="Customers" value={String(t.customers)} to="/buyers" /><Stat label="Suppliers" value={String(t.suppliers)} to="/sellers" /><Stat label="Products" value={String(t.products)} to="/products" />
            <Stat label="Stock value (at cost)" value={formatINR(t.inventoryValue)} to="/inventory" />
            <Stat label="Customers owe you" value={formatINR(t.customerOutstanding)} tone={t.customerOutstanding > 0 ? 'warn' : undefined} to="/reports/outstanding-customers" />
            <Stat label="You owe suppliers" value={formatINR(t.supplierOutstanding)} tone={t.supplierOutstanding > 0 ? 'warn' : undefined} to="/reports/outstanding-suppliers" />
            <Stat label="Low-stock products" value={String(t.lowStock)} tone={t.lowStock ? 'warn' : undefined} to="/reports/stock-low" />
          </div></section>

        <div className="grid gap-4 xl:grid-cols-2">
          <BarChart title="Monthly sales (after returns)" color="#0E8583" data={d.monthlySales.map((m: any) => ({ label: m.label, value: m.total }))} format={formatINR} />
          <BarChart title="Monthly purchases (after returns)" color="#B45309" data={d.monthlyPurchases.map((m: any) => ({ label: m.label, value: m.total }))} format={formatINR} />
        </div>

        <div className="grid gap-4 xl:grid-cols-2">
          <section className="card p-0"><div className="flex items-center justify-between px-4 py-3"><h2 className="font-medium">Recent invoices</h2><button className="btn-ghost btn-sm" onClick={() => nav('/sales')}>All invoices</button></div>
            {d.recentInvoices.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-500">No invoices yet.</p> : <table className="w-full"><tbody>{d.recentInvoices.map((i: any) => (
              <tr key={i._id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-ink-700 dark:hover:bg-ink-700" onClick={() => nav(`/sales/${i._id}`)}>
                <td className="td">{fmtDate(i.date)}</td><td className="td font-medium">{i.invoiceNo}</td><td className="td">{i.customer}</td><td className="td text-right">{formatINR(i.total)}</td><td className="td"><PaymentBadge status={i.status} /></td></tr>))}</tbody></table>}</section>
          <section className="card p-0"><div className="flex items-center justify-between px-4 py-3"><h2 className="font-medium">Recent purchases</h2><button className="btn-ghost btn-sm" onClick={() => nav('/purchases')}>All purchases</button></div>
            {d.recentPurchases.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-500">No purchases yet.</p> : <table className="w-full"><tbody>{d.recentPurchases.map((i: any) => (
              <tr key={i._id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50 dark:border-ink-700 dark:hover:bg-ink-700" onClick={() => nav(`/purchases/${i._id}`)}>
                <td className="td">{fmtDate(i.date)}</td><td className="td font-medium">{i.entryNo}</td><td className="td">{i.supplier}</td><td className="td text-right">{formatINR(i.total)}</td><td className="td"><PaymentBadge status={i.status} /></td></tr>))}</tbody></table>}</section>
          <section className="card p-0"><div className="flex items-center justify-between px-4 py-3"><h2 className="font-medium">Low stock</h2><button className="btn-ghost btn-sm" onClick={() => nav('/inventory')}>Inventory</button></div>
            {d.lowStock.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-500">Everything is above its minimum stock.</p> : <table className="w-full"><tbody>{d.lowStock.map((x: any) => (
              <tr key={x._id} className="border-t border-slate-100 dark:border-ink-700"><td className="td font-medium">{x.productNo}</td><td className="td">{x.name}{x.color ? ` · ${x.color}` : ''}</td><td className="td text-right"><span className={x.stockMilli <= 0 ? 'text-red-600' : 'text-amber-600'}>{formatQty(x.stockMilli)}</span> <span className="text-slate-500">of {formatQty(x.minStockMilli)} min</span></td></tr>))}</tbody></table>}</section>
          <section className="card p-0"><div className="px-4 py-3"><h2 className="font-medium">Payments in this period</h2></div>
            {d.payments.byMode.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-500">No payments in this period.</p> : (
              <table className="w-full"><thead><tr><th className="th">Mode</th><th className="th text-right">Received</th><th className="th text-right">Paid out</th></tr></thead>
                <tbody>{d.payments.byMode.map((m: any) => <tr key={m.mode} className="border-t border-slate-100 dark:border-ink-700"><td className="td">{MODE_LABEL[m.mode]}</td><td className="td text-right">{formatINR(m.received)}</td><td className="td text-right">{formatINR(m.paid)}</td></tr>)}
                  <tr className="border-t border-slate-300 font-semibold dark:border-ink-600"><td className="td">Total</td><td className="td text-right">{formatINR(d.payments.received)}</td><td className="td text-right">{formatINR(d.payments.paid)}</td></tr></tbody></table>)}</section>
        </div>
      </>}
    </div>
  );
}
