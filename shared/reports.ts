import { istDay } from './dates';
import { formatINR, formatQty } from './money';

export type ColType = 'text' | 'int' | 'money' | 'qty' | 'date';
export interface Col { key: string; label: string; type: ColType; sum?: boolean }
export interface ReportResult {
  id: string; title: string; subtitle?: string;
  columns: Col[]; rows: Record<string, any>[]; totals: Record<string, number>;
  notes?: string[]; truncated?: boolean;
}

export interface ReportDef { id: string; title: string; group: string; range: boolean; party?: 'buyer' | 'seller'; about: string }

/** Every report the app offers. The server builds them; the screen, Excel and PDF all read this same shape. */
export const REPORTS: ReportDef[] = [
  { id: 'sales-daily', title: 'Daily sales', group: 'Sales', range: true, about: 'Invoices, GST and totals for each day' },
  { id: 'sales-weekly', title: 'Weekly sales', group: 'Sales', range: true, about: 'The same, week by week' },
  { id: 'sales-monthly', title: 'Monthly sales', group: 'Sales', range: true, about: 'The same, month by month' },
  { id: 'sales-yearly', title: 'Yearly sales', group: 'Sales', range: true, about: 'By financial year (April to March)' },
  { id: 'sales-by-product', title: 'Product-wise sales', group: 'Sales', range: true, about: 'Quantity, sales and estimated profit for each product' },
  { id: 'sales-by-customer', title: 'Customer-wise sales', group: 'Sales', range: true, about: 'What each customer bought, paid and still owes' },
  { id: 'gst-sales', title: 'GST sales report', group: 'Sales', range: true, about: 'Invoice-wise taxable value, CGST, SGST and IGST' },
  { id: 'gst-by-rate', title: 'GST by rate', group: 'Sales', range: true, about: 'Taxable value and GST for each GST rate, after returns' },
  { id: 'invoice-history', title: 'Invoice history', group: 'Sales', range: true, about: 'Every invoice, including cancelled ones' },
  { id: 'purchase-daily', title: 'Daily purchases', group: 'Purchases', range: true, about: 'Purchase entries for each day' },
  { id: 'purchase-monthly', title: 'Monthly purchases', group: 'Purchases', range: true, about: 'Purchases month by month' },
  { id: 'purchase-by-supplier', title: 'Supplier-wise purchases', group: 'Purchases', range: true, about: 'What you bought from each supplier and still owe' },
  { id: 'purchase-by-product', title: 'Product-wise purchases', group: 'Purchases', range: true, about: 'Quantity and cost of each product bought' },
  { id: 'stock-current', title: 'Current stock', group: 'Inventory', range: false, about: 'Stock on hand and its value' },
  { id: 'stock-low', title: 'Low-stock products', group: 'Inventory', range: false, about: 'Products at or below their minimum stock' },
  { id: 'stock-movement', title: 'Stock movement', group: 'Inventory', range: true, about: 'Every stock in and out' },
  { id: 'stock-valuation', title: 'Stock valuation', group: 'Inventory', range: false, about: 'Value of stock by category, at cost and at selling price' },
  { id: 'outstanding-customers', title: 'Customer outstanding', group: 'Money', range: false, about: 'Who owes you, and since when' },
  { id: 'outstanding-suppliers', title: 'Supplier outstanding', group: 'Money', range: false, about: 'Whom you owe, and since when' },
  { id: 'payment-collection', title: 'Payment collection', group: 'Money', range: true, about: 'Money received, by payment mode' },
  { id: 'payment-history', title: 'Payment history', group: 'Money', range: true, about: 'Every payment received from customers or made to suppliers' },
  { id: 'profit-loss', title: 'Estimated profit and loss', group: 'Money', range: true, about: 'Sales less the estimated cost of what was sold' },
  { id: 'customer-ledger', title: 'Customer ledger', group: 'Ledgers', range: true, party: 'buyer', about: 'Every entry on one customer\'s account' },
  { id: 'supplier-ledger', title: 'Supplier ledger', group: 'Ledgers', range: true, party: 'seller', about: 'Every entry on one supplier\'s account' },
];

export const computeTotals = (cols: Col[], rows: Record<string, any>[]): Record<string, number> => {
  const t: Record<string, number> = {};
  for (const c of cols) if (c.sum) t[c.key] = rows.reduce((a, r) => a + (typeof r[c.key] === 'number' ? r[c.key] : 0), 0);
  return t;
};

/** Search over the text columns, the same way on screen and in exports. */
export function filterRows(cols: Col[], rows: Record<string, any>[], q?: string) {
  const needle = q?.trim().toLowerCase();
  if (!needle) return rows;
  const keys = cols.filter((c) => c.type === 'text').map((c) => c.key);
  return rows.filter((r) => keys.some((k) => String(r[k] ?? '').toLowerCase().includes(needle)));
}

const dmy = (d: string | Date) => istDay(d).split('-').reverse().join('/');
export const periodText = (from?: string, to?: string) =>
  from && to ? `${from.split('-').reverse().join('/')} to ${to.split('-').reverse().join('/')}` : from ? `From ${from.split('-').reverse().join('/')}` : to ? `Up to ${to.split('-').reverse().join('/')}` : '';

export function formatCell(c: Col, v: any): string {
  if (v === null || v === undefined || v === '') return '';
  switch (c.type) {
    case 'money': return formatINR(v);
    case 'qty': return formatQty(v);
    case 'int': return Number(v).toLocaleString('en-IN');
    case 'date': return dmy(v);
    default: return String(v);
  }
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** A printable page for a report: shop name, title, period, table and totals. */
export function reportHtml(r: ReportResult, shop: { shopName: string; gstin?: string }, period: string): string {
  const wide = r.columns.length > 7;
  const right = (c: Col) => c.type === 'money' || c.type === 'qty' || c.type === 'int';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
@page { size: A4 ${wide ? 'landscape' : 'portrait'}; margin: 12mm; }
* { box-sizing: border-box; } body { font-family: "Segoe UI", Arial, sans-serif; font-size: 9.5pt; color: #111; margin: 0; }
@media screen { html { background: #e5e7eb; } body { max-width: ${wide ? 297 : 210}mm; margin: 12px auto; background: #fff; padding: 12mm; } }
h1 { font-size: 15pt; margin: 0; } h2 { font-size: 12pt; margin: 4px 0 0; } .muted { color: #555; margin-top: 2px; }
table { width: 100%; border-collapse: collapse; margin-top: 10px; } th, td { padding: 3px 5px; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top; }
thead th { background: #f3f4f6; border-top: 1px solid #333; border-bottom: 1px solid #333; } .r { text-align: right; }
tfoot td { font-weight: 700; border-top: 1px solid #333; border-bottom: 1px solid #333; } tr { page-break-inside: avoid; } thead { display: table-header-group; }
.notes { margin-top: 8px; color: #555; font-size: 8.5pt; }
</style></head><body>
<h1>${esc(shop.shopName)}</h1>${shop.gstin ? `<div class="muted">GSTIN: ${esc(shop.gstin)}</div>` : ''}
<h2>${esc(r.title)}</h2><div class="muted">${[r.subtitle, period].filter(Boolean).map(esc).join(' · ')}</div>
<table><thead><tr>${r.columns.map((c) => `<th class="${right(c) ? 'r' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
<tbody>${r.rows.map((row) => `<tr>${r.columns.map((c) => `<td class="${right(c) ? 'r' : ''}">${esc(formatCell(c, row[c.key]))}</td>`).join('')}</tr>`).join('')}</tbody>
${r.columns.some((c) => c.sum) && r.rows.length ? `<tfoot><tr>${r.columns.map((c, i) => `<td class="${right(c) ? 'r' : ''}">${c.sum ? esc(formatCell(c, r.totals[c.key] ?? 0)) : i === 0 ? 'Total' : ''}</td>`).join('')}</tr></tfoot>` : ''}
</table>
${r.truncated ? '<div class="notes">Only the first 5,000 rows are shown. Narrow the dates to see the rest.</div>' : ''}
${(r.notes ?? []).map((n) => `<div class="notes">${esc(n)}</div>`).join('')}
<div class="notes">Printed ${dmy(new Date())}</div>
</body></html>`;
}
