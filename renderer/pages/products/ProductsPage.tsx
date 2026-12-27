import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { ConfirmDialog, Modal } from '../../components/Modal';
import { Pagination } from '../../components/Pagination';
import { useDebounce } from '../../hooks/useDebounce';
import { formatINR, formatQty } from '../../lib/format';
import { useToast } from '../../store/toast';
import { GST_OPTIONS, Meta, Product, ProductForm } from './ProductForm';
import { ProductDetail } from './ProductDetail';

type Dialog = { type: 'form'; product?: Product } | { type: 'view'; product: Product } | { type: 'toggle'; product: Product };

export default function ProductsPage() {
  const push = useToast((s) => s.push);
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [status, setStatus] = useState('active');
  const [category, setCategory] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: Product[]; total: number; pages: number }>();
  const [meta, setMeta] = useState<Meta>();
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState<Dialog>();
  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    setError('');
    api.get('/products', { params: { q: dq || undefined, status, category: category || undefined, lowStock: lowOnly ? 'true' : undefined, page } })
      .then((r) => setData(r.data)).catch((e) => setError(errorMessage(e)));
    api.get('/products/meta').then((r) => setMeta(r.data)).catch(() => {});
  }, [dq, status, category, lowOnly, page]);

  useEffect(load, [load]);
  useEffect(() => setPage(1), [dq, status, category, lowOnly]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); setDialog({ type: 'form' }); }
      else if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA') { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const done = () => { setDialog(undefined); load(); };
  const toggle = async (p: Product) => {
    try { await api.patch(`/products/${p._id}/active`, { isActive: !p.isActive }); push(p.isActive ? 'Product deactivated' : 'Product activated'); done(); }
    catch (e) { push(errorMessage(e), 'error'); setDialog(undefined); }
  };

  const gst = (bp: number) => GST_OPTIONS.find(([v]) => Number(v) === bp)?.[1] ?? '';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Products</h1>
        <button className="btn-primary" onClick={() => setDialog({ type: 'form' })} title="Ctrl+N">Add product</button>
      </div>

      {!!meta?.lowStockCount && !lowOnly && (
        <div className="flex items-center justify-between rounded-md bg-amber-50 px-4 py-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
          <span>{meta.lowStockCount} {meta.lowStockCount === 1 ? 'product is' : 'products are'} at or below minimum stock.</span>
          <button className="font-medium underline" onClick={() => setLowOnly(true)}>Show them</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input ref={searchRef} className="input max-w-sm" placeholder="Search by number, name, brand or color  ( / )" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <select className="input w-44" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category filter">
          <option value="">All categories</option>{meta?.categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="input w-36" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter">
          <option value="active">Active</option><option value="inactive">Inactive</option><option value="all">All</option>
        </select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} /> Low stock only</label>
      </div>

      <div className="card overflow-x-auto p-0">
        {error && <p role="alert" className="p-4 text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="p-6 text-center text-sm text-slate-500">Loading…</p>}
        {data && data.items.length === 0 && <p className="p-8 text-center text-sm text-slate-500">{dq || lowOnly || category ? 'No products match these filters.' : 'No products yet. Use “Add product” to create the first one.'}</p>}
        {data && data.items.length > 0 && (
          <table className="w-full">
            <thead><tr><th className="th">Number</th><th className="th">Product</th><th className="th">Color / size</th><th className="th text-right">Stock</th><th className="th text-right">Purchase</th><th className="th text-right">Selling</th><th className="th text-right">GST</th><th className="th" /></tr></thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p._id} className={`border-t border-slate-100 dark:border-ink-700 ${p.isActive ? '' : 'opacity-60'}`}>
                  <td className="td font-medium">{p.productNo}</td>
                  <td className="td"><div>{p.name}</div><div className="text-xs text-slate-500">{p.brand}</div></td>
                  <td className="td">{[p.color, p.size].filter(Boolean).join(' / ')}</td>
                  <td className="td text-right">
                    <div>{formatQty(p.stockMilli)} {p.unit}</div>
                    {p.lowStock && <span className="badge bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">Low stock</span>}
                  </td>
                  <td className="td text-right">{formatINR(p.purchasePrice)}</td>
                  <td className="td text-right">{formatINR(p.sellingPrice)}</td>
                  <td className="td text-right">{gst(p.gstRateBp)}</td>
                  <td className="td whitespace-nowrap text-right">
                    <button className="btn-ghost btn-sm" onClick={() => setDialog({ type: 'view', product: p })}>View</button>
                    <button className="btn-ghost btn-sm" onClick={() => setDialog({ type: 'form', product: p })}>Edit</button>
                    <button className="btn-ghost btn-sm" onClick={() => setDialog({ type: 'toggle', product: p })}>{p.isActive ? 'Deactivate' : 'Activate'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && <Pagination page={page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>

      {dialog?.type === 'form' && (
        <Modal size="xl" title={dialog.product ? 'Edit product' : 'Add product'} onClose={() => setDialog(undefined)}>
          <ProductForm product={dialog.product} meta={meta} onSaved={done} onCancel={() => setDialog(undefined)} />
        </Modal>
      )}
      {dialog?.type === 'view' && <Modal size="lg" title={`${dialog.product.productNo} · ${dialog.product.name}`} onClose={() => setDialog(undefined)}><ProductDetail product={dialog.product} /></Modal>}
      {dialog?.type === 'toggle' && (
        <ConfirmDialog title={dialog.product.isActive ? 'Deactivate product?' : 'Activate product?'}
          message={dialog.product.isActive ? `${dialog.product.name} will no longer be offered when billing. Stock and history stay.` : `${dialog.product.name} will be available for billing again.`}
          confirmLabel={dialog.product.isActive ? 'Deactivate' : 'Activate'} onConfirm={() => toggle(dialog.product)} onCancel={() => setDialog(undefined)} />
      )}
    </div>
  );
}
