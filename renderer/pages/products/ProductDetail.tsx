import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../api/client';
import { Tabs } from '../../components/Tabs';
import { fmtDate, formatINR, formatQty } from '../../lib/format';
import { GST_OPTIONS, Product } from './ProductForm';

type Tab = 'details' | 'prices' | 'stock';
const TYPE_LABEL: Record<string, string> = {
  opening: 'Opening stock', purchase: 'Purchase', sale: 'Sale', sales_return: 'Sales return', purchase_return: 'Purchase return',
  adjustment: 'Adjustment', damage: 'Damaged', sale_cancel: 'Invoice cancelled', purchase_cancel: 'Purchase cancelled',
};

export function ProductDetail({ product }: { product: Product }) {
  const [tab, setTab] = useState<Tab>('details');
  const [history, setHistory] = useState<any[]>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (tab !== 'stock') return;
    api.get(`/products/${product._id}/stock-history`).then((r) => setHistory(r.data)).catch((e) => setError(errorMessage(e)));
  }, [tab, product._id]);

  const gst = GST_OPTIONS.find(([v]) => Number(v) === product.gstRateBp)?.[1];
  const row = (l: string, v?: string | number) => (v !== undefined && v !== '' ? <><dt className="text-slate-500">{l}</dt><dd>{v}</dd></> : null);

  return (
    <div>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'details', label: 'Details' }, { id: 'prices', label: 'Price history' }, { id: 'stock', label: 'Stock movement' }]} />
      {tab === 'details' && (
        <dl className="grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
          {row('Product number', product.productNo)}{row('Name', product.name)}{row('Brand', product.brand)}{row('Category', product.category)}
          {row('Color', product.color)}{row('Size', product.size)}{row('Unit', product.unit)}{row('HSN code', product.hsn)}{row('GST rate', gst)}
          {row('Purchase price', formatINR(product.purchasePrice))}{row('Selling price', formatINR(product.sellingPrice))}
          {row('Stock on hand', `${formatQty(product.stockMilli)} ${product.unit}`)}
          {row('Minimum stock', product.minStockMilli ? `${formatQty(product.minStockMilli)} ${product.unit}` : undefined)}
          {row('Description', product.description)}
        </dl>
      )}
      {tab === 'prices' && (
        <table className="w-full"><thead><tr><th className="th">Changed on</th><th className="th text-right">Purchase price</th><th className="th text-right">Selling price</th></tr></thead>
          <tbody>{[...product.priceHistory].reverse().map((h, i) => (
            <tr key={i} className="border-t border-slate-100 dark:border-ink-700"><td className="td">{fmtDate(h.at)}</td><td className="td text-right">{formatINR(h.purchasePrice)}</td><td className="td text-right">{formatINR(h.sellingPrice)}</td></tr>
          ))}</tbody></table>
      )}
      {tab === 'stock' && (
        error ? <p role="alert" className="text-sm text-red-600">{error}</p> :
        !history ? <p className="py-6 text-center text-sm text-slate-500">Loading…</p> :
        history.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">No stock movement yet</p> : (
          <div className="max-h-96 overflow-auto"><table className="w-full">
            <thead className="sticky top-0 bg-white dark:bg-ink-800"><tr><th className="th">Date</th><th className="th">Type</th><th className="th text-right">Change</th><th className="th text-right">Balance</th></tr></thead>
            <tbody>{history.map((h) => (
              <tr key={h._id} className="border-t border-slate-100 dark:border-ink-700">
                <td className="td">{fmtDate(h.date)}</td><td className="td">{TYPE_LABEL[h.type] ?? h.type}</td>
                <td className={`td text-right ${h.qtyMilli < 0 ? 'text-red-600' : 'text-emerald-600'}`}>{h.qtyMilli > 0 ? '+' : ''}{formatQty(h.qtyMilli)}</td>
                <td className="td text-right">{formatQty(h.balanceAfterMilli)}</td>
              </tr>
            ))}</tbody></table></div>
        )
      )}
    </div>
  );
}
