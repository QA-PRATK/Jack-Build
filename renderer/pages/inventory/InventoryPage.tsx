import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { Modal } from '../../components/Modal';
import { Pagination } from '../../components/Pagination';
import { Picker } from '../../components/Picker';
import { Tabs } from '../../components/Tabs';
import { useDebounce } from '../../hooks/useDebounce';
import { fmtDate, formatINR, formatQty } from '../../lib/format';
import { useToast } from '../../store/toast';
import { Meta } from '../products/ProductForm';
import { AdjustModal, StockProduct } from './AdjustModal';
import { TYPE_LABEL } from './labels';

type Tab = 'stock' | 'movements';
type GroupBy = 'product' | 'brand' | 'color' | 'category';

function Card({ label, value, tone }: { label: string; value: string; tone?: 'warn' }) {
  return <div className="card py-3"><div className="text-xs text-slate-500">{label}</div><div className={`mt-1 text-xl font-semibold ${tone === 'warn' ? 'text-amber-600' : ''}`}>{value}</div></div>;
}

function StockTab() {
  const push = useToast((s) => s.push);
  const [summary, setSummary] = useState<any>();
  const [meta, setMeta] = useState<Meta>();
  const [groupBy, setGroupBy] = useState<GroupBy>('product');
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [stock, setStock] = useState('all');
  const [filters, setFilters] = useState<{ category?: string; brand?: string; color?: string }>({});
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>();
  const [error, setError] = useState('');
  const [adjusting, setAdjusting] = useState<StockProduct>();
  const [check, setCheck] = useState<any>();

  const load = useCallback(() => {
    setError('');
    api.get('/inventory/summary').then((r) => setSummary(r.data)).catch(() => {});
    api.get('/inventory/stock', { params: { groupBy, q: dq || undefined, stock, sort: stock === 'all' ? 'name' : 'stock', page, ...filters } })
      .then((r) => setData(r.data)).catch((e) => setError(errorMessage(e)));
  }, [groupBy, dq, stock, page, filters]);

  useEffect(load, [load]);
  useEffect(() => { api.get('/products/meta').then((r) => setMeta(r.data)).catch(() => {}); }, []);
  useEffect(() => setPage(1), [groupBy, dq, stock, filters]);

  const setFilter = (k: 'category' | 'brand' | 'color', v: string) => setFilters((f) => { const n = { ...f }; if (v) n[k] = v; else delete n[k]; return n; });
  const drill = (name: string) => { setFilters({ [groupBy as 'brand']: name }); setGroupBy('product'); };

  const verify = async () => {
    try { const r = await api.get('/inventory/integrity'); r.data.ok ? push(`Stock records are consistent (${r.data.checked} products checked)`) : setCheck(r.data); }
    catch (e) { push(errorMessage(e), 'error'); }
  };

  return (
    <div className="space-y-4">
      {summary && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          <Card label="Products" value={String(summary.products)} />
          <Card label="Units in stock" value={formatQty(summary.unitsMilli)} />
          <Card label="Stock value (cost)" value={formatINR(summary.costValue)} />
          <Card label="Stock value (selling)" value={formatINR(summary.saleValue)} />
          <Card label="Low stock" value={String(summary.lowStock)} tone={summary.lowStock ? 'warn' : undefined} />
          <Card label="Out of stock" value={String(summary.outOfStock)} tone={summary.outOfStock ? 'warn' : undefined} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <select className="input w-44" value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)} aria-label="Group stock by">
          <option value="product">By product</option><option value="brand">By brand</option><option value="color">By color</option><option value="category">By category</option>
        </select>
        {groupBy === 'product' && <>
          <input className="input max-w-xs" placeholder="Search number, name, brand, color" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
          <select className="input w-36" value={stock} onChange={(e) => setStock(e.target.value)} aria-label="Stock level"><option value="all">All stock</option><option value="low">Low stock</option><option value="out">Out of stock</option></select>
          <select className="input w-40" value={filters.category ?? ''} onChange={(e) => setFilter('category', e.target.value)} aria-label="Category"><option value="">All categories</option>{meta?.categories.map((c) => <option key={c}>{c}</option>)}</select>
          <select className="input w-36" value={filters.brand ?? ''} onChange={(e) => setFilter('brand', e.target.value)} aria-label="Brand"><option value="">All brands</option>{meta?.brands.map((c) => <option key={c}>{c}</option>)}</select>
          <select className="input w-32" value={filters.color ?? ''} onChange={(e) => setFilter('color', e.target.value)} aria-label="Color"><option value="">All colors</option>{meta?.colors.map((c) => <option key={c}>{c}</option>)}</select>
        </>}
        <button className="btn-ghost ml-auto" onClick={verify}>Verify stock records</button>
      </div>

      <div className="card overflow-x-auto p-0">
        {error && <p role="alert" className="p-4 text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
        {data && data.items.length === 0 && <p className="p-8 text-center text-sm text-slate-500">Nothing matches. Try clearing a filter.</p>}
        {data && data.items.length > 0 && data.groupBy === 'product' && (
          <table className="w-full">
            <thead><tr><th className="th">Number</th><th className="th">Product</th><th className="th">Color / size</th><th className="th text-right">In stock</th><th className="th text-right">Minimum</th><th className="th text-right">Value (cost)</th><th className="th" /></tr></thead>
            <tbody>{data.items.map((p: any) => (
              <tr key={p._id} className="border-t border-slate-100 dark:border-ink-700">
                <td className="td font-medium">{p.productNo}</td>
                <td className="td"><div>{p.name}</div><div className="text-xs text-slate-500">{p.brand}</div></td>
                <td className="td">{[p.color, p.size].filter(Boolean).join(' / ')}</td>
                <td className="td text-right"><div>{formatQty(p.stockMilli)} {p.unit}</div>{p.stockMilli <= 0 ? <span className="badge bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300">Out of stock</span> : p.lowStock && <span className="badge bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">Low stock</span>}</td>
                <td className="td text-right">{p.minStockMilli ? formatQty(p.minStockMilli) : '—'}</td>
                <td className="td text-right">{formatINR(p.value)}</td>
                <td className="td text-right"><button className="btn-ghost btn-sm" onClick={() => setAdjusting(p)}>Adjust</button></td>
              </tr>))}</tbody>
          </table>
        )}
        {data && data.items.length > 0 && data.groupBy !== 'product' && (
          <table className="w-full">
            <thead><tr><th className="th capitalize">{data.groupBy}</th><th className="th text-right">Products</th><th className="th text-right">Units in stock</th><th className="th text-right">Value (cost)</th><th className="th text-right">Low stock</th><th className="th" /></tr></thead>
            <tbody>{data.items.map((g: any) => (
              <tr key={g.name || '(none)'} className="border-t border-slate-100 dark:border-ink-700">
                <td className="td font-medium">{g.name || <span className="text-slate-400">(none)</span>}</td>
                <td className="td text-right">{g.products}</td><td className="td text-right">{formatQty(g.stockMilli)}</td>
                <td className="td text-right">{formatINR(g.value)}</td><td className="td text-right">{g.lowStock || '—'}</td>
                <td className="td text-right">{g.name && <button className="btn-ghost btn-sm" onClick={() => drill(g.name)}>View products</button>}</td>
              </tr>))}</tbody>
          </table>
        )}
        {data && data.groupBy === 'product' && <Pagination page={page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>

      {adjusting && <AdjustModal product={adjusting} onClose={() => setAdjusting(undefined)} onDone={() => { setAdjusting(undefined); load(); }} />}
      {check && (
        <Modal title="Stock records do not match" onClose={() => setCheck(undefined)}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">These products show a different stock than their history adds up to. Fix them with a stock adjustment, and contact support if it keeps happening.</p>
          <table className="w-full"><thead><tr><th className="th">Product</th><th className="th text-right">Shown</th><th className="th text-right">History says</th></tr></thead>
            <tbody>{check.mismatches.map((m: any) => <tr key={m._id} className="border-t border-slate-100 dark:border-ink-700"><td className="td">{m.productNo} {m.color}</td><td className="td text-right">{formatQty(m.recorded)}</td><td className="td text-right">{formatQty(m.fromHistory)}</td></tr>)}</tbody></table>
        </Modal>
      )}
    </div>
  );
}

function MovementsTab() {
  const [product, setProduct] = useState<{ _id: string }>();
  const [type, setType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>();
  const [error, setError] = useState('');

  useEffect(() => setPage(1), [product, type, from, to]);
  useEffect(() => {
    setError('');
    api.get('/inventory/movements', { params: { productId: product?._id, type: type || undefined, from: from || undefined, to: to || undefined, page } })
      .then((r) => setData(r.data)).catch((e) => setError(errorMessage(e)));
  }, [product, type, from, to, page]);

  const t = data?.totalsByType ?? {};
  const qty = (k: string) => formatQty(Math.abs(t[k]?.qtyMilli ?? 0));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Picker<any> className="w-72" placeholder="All products (type to pick one)" label={(p) => p.productNo}
          fetcher={(s) => api.get('/products', { params: { q: s || undefined, status: 'all', limit: 8 } }).then((r) => r.data.items)}
          renderItem={(p) => <div><div className="font-medium">{p.productNo} <span className="font-normal text-slate-500">{[p.color, p.size].filter(Boolean).join(' / ')}</span></div><div className="text-xs text-slate-500">{p.name}</div></div>}
          onPick={setProduct} onClear={() => setProduct(undefined)} ariaLabel="Product" />
        <select className="input w-48" value={type} onChange={(e) => setType(e.target.value)} aria-label="Movement type"><option value="">All movements</option>{Object.entries(TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <label className="flex items-center gap-2 text-sm">From <input type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm">To <input type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>

      {data && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          <Card label="Purchased" value={qty('purchase')} /><Card label="Sold" value={qty('sale')} /><Card label="Sales returns" value={qty('sales_return')} />
          <Card label="Purchase returns" value={qty('purchase_return')} /><Card label="Adjustments (net)" value={formatQty(t.adjustment?.qtyMilli ?? 0)} /><Card label="Damaged" value={qty('damage')} tone={t.damage ? 'warn' : undefined} />
        </div>
      )}

      <div className="card overflow-x-auto p-0">
        {error && <p role="alert" className="p-4 text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
        {data && data.items.length === 0 && <p className="p-8 text-center text-sm text-slate-500">No stock movement for these filters.</p>}
        {data && data.items.length > 0 && (
          <table className="w-full">
            <thead><tr><th className="th">Date</th><th className="th">Product</th><th className="th">Movement</th><th className="th">Note</th><th className="th text-right">Change</th><th className="th text-right">Balance</th></tr></thead>
            <tbody>{data.items.map((m: any) => (
              <tr key={m._id} className="border-t border-slate-100 dark:border-ink-700">
                <td className="td">{fmtDate(m.date)}</td>
                <td className="td"><div className="font-medium">{m.product?.productNo}</div><div className="text-xs text-slate-500">{[m.product?.name, m.product?.color].filter(Boolean).join(' · ')}</div></td>
                <td className="td">{TYPE_LABEL[m.type] ?? m.type}</td><td className="td text-slate-500">{m.note}</td>
                <td className={`td text-right ${m.qtyMilli < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{m.qtyMilli > 0 ? '+' : ''}{formatQty(m.qtyMilli)}</td>
                <td className="td text-right">{formatQty(m.balanceAfterMilli)}</td>
              </tr>))}</tbody>
          </table>
        )}
        {data && <Pagination page={page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
    </div>
  );
}

export default function InventoryPage() {
  const [tab, setTab] = useState<Tab>('stock');
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Inventory</h1>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'stock', label: 'Current stock' }, { id: 'movements', label: 'Stock movement' }]} />
      {tab === 'stock' ? <StockTab /> : <MovementsTab />}
    </div>
  );
}
