import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { creditStatus } from '../../../shared/credit';
import { istDay } from '../../../shared/dates';
import { calcDocument, isInterState } from '../../../shared/gst';
import { PAYMENT_MODES } from '../../../shared/validation';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { Picker } from '../../components/Picker';
import { formatINR, toPaise, toQtyMilli, toRupees } from '../../lib/format';
import { useToast } from '../../store/toast';
import { GST_OPTIONS } from '../products/ProductForm';
import { MODE_LABEL, PaymentBadge } from './shared';

interface Picked { _id: string; productNo: string; name: string; brand?: string; color?: string; size?: string; unit?: string; gstRateBp: number; purchasePrice: number }
interface Supplier { _id: string; code: string; shopName: string; clientName?: string; gstin?: string; creditLimit: number; outstanding: number }
interface Row { key: number; product?: Picked; qty: string; price: string; gstRate: string }

const DEC3 = /^\d*(\.\d{0,3})?$/;
const DEC2 = /^\d*(\.\d{0,2})?$/;
const num = (s: string, f: (v: string) => number) => (s && s !== '.' ? f(s) : 0);
let nextKey = 1;
const blankRow = (): Row => ({ key: nextKey++, qty: '', price: '', gstRate: '1800' });

export default function PurchaseEditor() {
  const { id } = useParams();
  const editing = !!id;
  const nav = useNavigate();
  const push = useToast((s) => s.push);

  const [shopGstin, setShopGstin] = useState('');
  const [supplier, setSupplier] = useState<Supplier>();
  const [supplierText, setSupplierText] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [date, setDate] = useState(istDay());
  const [inclusive, setInclusive] = useState(false);
  const [rows, setRows] = useState<Row[]>([blankRow()]);
  const [paid, setPaid] = useState('');
  const [mode, setMode] = useState<string>('cash');
  const [remarks, setRemarks] = useState('');
  const [entryNo, setEntryNo] = useState('');
  const [oldBalance, setOldBalance] = useState(0);
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [focusKey, setFocusKey] = useState<number>();

  useEffect(() => { api.get('/auth/shop').then((r) => setShopGstin(r.data.gstin)); }, []);

  // Load the existing purchase when editing
  useEffect(() => {
    if (!id) return;
    api.get(`/purchases/${id}`).then(({ data: p }) => {
      if (p.status === 'cancelled') { setError('This purchase is cancelled and cannot be edited.'); setLoading(false); return; }
      setSupplier(p.seller); setSupplierText(p.seller.shopName); setInvoiceNo(p.supplierInvoiceNo ?? ''); setDate(istDay(p.date));
      setInclusive(p.priceMode === 'inclusive'); setPaid(p.paid ? toRupees(p.paid) : ''); setMode(p.paymentMode ?? 'cash'); setRemarks(p.remarks ?? '');
      setEntryNo(p.entryNo); setOldBalance(p.balance);
      setRows(p.items.map((i: any) => ({
        key: nextKey++, qty: String(i.qtyMilli / 1000), price: toRupees(i.unitPrice), gstRate: String(i.gstRateBp),
        product: { _id: i.productId, productNo: i.productNo, name: i.name, brand: i.brand, color: i.color, size: i.size, unit: i.unit, gstRateBp: i.gstRateBp, purchasePrice: i.unitPrice },
      })));
      setLoading(false);
    }).catch((e) => { setError(errorMessage(e)); setLoading(false); });
  }, [id]);

  const interState = isInterState(shopGstin, supplier?.gstin);
  const calc = useMemo(() => calcDocument(
    rows.map((r) => ({ qtyMilli: num(r.qty, toQtyMilli), unitPrice: num(r.price, toPaise), discount: 0, gstRateBp: Number(r.gstRate), inclusive })),
    interState,
  ), [rows, inclusive, interState]);
  const total = calc.totals.grandTotal;
  const paidPaise = num(paid, toPaise);
  const balance = total - paidPaise;
  const status = balance === 0 && total > 0 ? 'paid' : paidPaise > 0 ? 'partial' : 'unpaid';

  const projected = supplier ? creditStatus(supplier.creditLimit, supplier.outstanding - oldBalance + Math.max(balance, 0)) : 'none';

  const setRow = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => { const r = blankRow(); setRows((rs) => [...rs, r]); setFocusKey(r.key); };
  const removeRow = (key: number) => setRows((rs) => (rs.length === 1 ? [blankRow()] : rs.filter((r) => r.key !== key)));

  const save = async () => {
    setError('');
    const used = rows.filter((r) => r.product || r.qty || r.price);
    if (!supplier) return setError('Choose the supplier.');
    if (used.length === 0) return setError('Add at least one product.');
    for (const [n, r] of used.entries()) {
      if (!r.product) return setError(`Row ${n + 1}: choose a product.`);
      if (!(num(r.qty, toQtyMilli) > 0)) return setError(`Row ${n + 1}: enter a quantity.`);
      if (r.price === '') return setError(`Row ${n + 1}: enter the price.`);
    }
    if (paidPaise > total) return setError('The amount paid cannot be more than the total.');

    setSaving(true);
    try {
      const payload = {
        sellerId: supplier._id, supplierInvoiceNo: invoiceNo, date, priceMode: inclusive ? 'inclusive' : 'exclusive',
        items: used.map((r) => ({ productId: r.product!._id, qtyMilli: toQtyMilli(r.qty), unitPrice: toPaise(r.price || 0), gstRateBp: Number(r.gstRate) })),
        paid: paidPaise, paymentMode: paidPaise > 0 ? mode : undefined, remarks,
      };
      const res = editing ? await api.put(`/purchases/${id}`, payload) : await api.post('/purchases', payload);
      push(editing ? 'Purchase updated' : `Purchase ${res.data.entryNo} saved. Stock updated.`);
      nav(`/purchases/${res.data._id}`);
    } catch (e) { setError(errorMessage(e)); }
    finally { setSaving(false); }
  };

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveRef.current(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (loading) return <p className="text-slate-500">Loading…</p>;

  const fetchProducts = (q: string) => api.get('/products', { params: { q: q || undefined, status: 'active', limit: 8 } }).then((r) => r.data.items as Picked[]);
  const fetchSuppliers = (q: string) => api.get('/sellers', { params: { q: q || undefined, status: 'active', limit: 8 } }).then((r) => r.data.items as Supplier[]);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{editing ? `Edit ${entryNo}` : 'New purchase'}</h1>
        <button className="btn-ghost" onClick={() => nav(editing ? `/purchases/${id}` : '/purchases')}>Cancel</button>
      </div>

      <section className="card grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <Field label="Supplier">
            <Picker<Supplier> initial={supplierText} placeholder="Search supplier by name, ID or mobile" fetcher={fetchSuppliers} label={(s) => s.shopName}
              renderItem={(s) => <div><div className="font-medium">{s.shopName}</div><div className="text-xs text-slate-500">ID {s.code}{s.gstin ? ` · ${s.gstin}` : ''}</div></div>}
              onPick={setSupplier} onClear={() => setSupplier(undefined)} autoFocus={!editing} ariaLabel="Supplier" />
          </Field>
        </div>
        <Field label="Supplier invoice no."><input className="input" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} /></Field>
        <Field label="Purchase date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {supplier && (
          <p className="text-xs text-slate-500 sm:col-span-4">
            {interState ? 'Supplier is in another state: IGST applies.' : 'Supplier is in your state: CGST + SGST apply.'} Currently you owe them {formatINR(supplier.outstanding - oldBalance)}.
          </p>
        )}
        {(projected === 'near' || projected === 'exceeded') && (
          <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200 sm:col-span-4">
            {projected === 'exceeded' ? 'This purchase takes you over' : 'This purchase takes you close to'} the credit limit of {formatINR(supplier!.creditLimit)} with this supplier.
          </p>
        )}
      </section>

      <section className="card p-0">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="font-medium">Products received</h2>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inclusive} onChange={(e) => setInclusive(e.target.checked)} /> Prices include GST</label>
        </div>
        <table className="w-full">
          <thead><tr>
            <th className="th w-8">#</th><th className="th w-64">Product number</th><th className="th">Product</th><th className="th w-24 text-right">Qty</th>
            <th className="th w-28 text-right">Price ₹</th><th className="th w-24">GST</th><th className="th w-24 text-right">GST ₹</th><th className="th w-28 text-right">Total ₹</th><th className="th w-8" />
          </tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const l = calc.lines[i];
              return (
                <tr key={r.key} className="border-t border-slate-100 align-top dark:border-ink-700">
                  <td className="td pt-4 text-slate-500">{i + 1}</td>
                  <td className="td">
                    <Picker<Picked> initial={r.product?.productNo ?? ''} placeholder="Type number or name" fetcher={fetchProducts} label={(p) => p.productNo} autoFocus={focusKey === r.key} ariaLabel={`Product ${i + 1}`}
                      renderItem={(p) => <div><div className="font-medium">{p.productNo} <span className="font-normal text-slate-500">{[p.color, p.size].filter(Boolean).join(' / ')}</span></div><div className="text-xs text-slate-500">{[p.name, p.brand].filter(Boolean).join(' · ')}</div></div>}
                      onPick={(p) => setRow(r.key, { product: p, price: r.price || toRupees(p.purchasePrice), gstRate: String(p.gstRateBp) })}
                      onClear={() => setRow(r.key, { product: undefined })} />
                  </td>
                  <td className="td pt-4 text-sm">{r.product ? <><div>{r.product.name}</div><div className="text-xs text-slate-500">{[r.product.brand, r.product.color, r.product.size].filter(Boolean).join(' · ')}</div></> : <span className="text-slate-400">—</span>}</td>
                  <td className="td"><input className="input text-right" inputMode="decimal" aria-label={`Quantity ${i + 1}`} value={r.qty} onChange={(e) => DEC3.test(e.target.value) && setRow(r.key, { qty: e.target.value })} /></td>
                  <td className="td"><input className="input text-right" inputMode="decimal" aria-label={`Price ${i + 1}`} value={r.price} onChange={(e) => DEC2.test(e.target.value) && setRow(r.key, { price: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter' && i === rows.length - 1) { e.preventDefault(); addRow(); } }} /></td>
                  <td className="td"><select className="input" aria-label={`GST rate ${i + 1}`} value={r.gstRate} onChange={(e) => setRow(r.key, { gstRate: e.target.value })}>{GST_OPTIONS.map(([v, lb]) => <option key={v} value={v}>{lb}</option>)}</select></td>
                  <td className="td pt-4 text-right">{formatINR(l.gst)}</td>
                  <td className="td pt-4 text-right font-medium">{formatINR(l.total)}</td>
                  <td className="td pt-3"><button className="btn-ghost btn-sm" onClick={() => removeRow(r.key)} aria-label={`Remove row ${i + 1}`}>✕</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="px-4 py-3"><button className="btn-ghost btn-sm" onClick={addRow}>+ Add product</button><span className="ml-3 text-xs text-slate-500">Press Enter in the last price to add a row · Ctrl+S to save</span></div>
      </section>

      <div className="grid gap-5 sm:grid-cols-2">
        <section className="card space-y-4">
          <h2 className="font-medium">Payment</h2>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Paid now (₹)"><input className="input" inputMode="decimal" value={paid} onChange={(e) => DEC2.test(e.target.value) && setPaid(e.target.value)} /></Field>
            <Field label="Paid by"><select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</select></Field>
          </div>
          <div className="flex items-center justify-between">
            <button className="btn-ghost btn-sm" onClick={() => setPaid(total ? toRupees(total) : '')}>Paid in full</button>
            <PaymentBadge status={status} />
          </div>
          <Field label="Remarks"><textarea rows={2} className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
        </section>

        <section className="card space-y-1 text-sm">
          <div className="flex justify-between"><span className="text-slate-500">Taxable amount</span><span>{formatINR(calc.totals.taxable)}</span></div>
          {interState
            ? <div className="flex justify-between"><span className="text-slate-500">IGST</span><span>{formatINR(calc.totals.igst)}</span></div>
            : <><div className="flex justify-between"><span className="text-slate-500">CGST</span><span>{formatINR(calc.totals.cgst)}</span></div><div className="flex justify-between"><span className="text-slate-500">SGST</span><span>{formatINR(calc.totals.sgst)}</span></div></>}
          {calc.totals.roundOff !== 0 && <div className="flex justify-between"><span className="text-slate-500">Round-off</span><span>{formatINR(calc.totals.roundOff)}</span></div>}
          <div className="flex justify-between border-t border-slate-200 pt-2 text-lg font-semibold dark:border-ink-600"><span>Total</span><span>{formatINR(total)}</span></div>
          <div className="flex justify-between"><span className="text-slate-500">Paid</span><span>{formatINR(paidPaise)}</span></div>
          <div className={`flex justify-between font-medium ${balance < 0 ? 'text-red-600' : ''}`}><span>Balance to pay</span><span>{formatINR(balance)}</span></div>
        </section>
      </div>

      {error && <p role="alert" className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2 pb-6">
        <button className="btn-ghost" onClick={() => nav(editing ? `/purchases/${id}` : '/purchases')}>Cancel</button>
        <button className="btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Save purchase'}</button>
      </div>
    </div>
  );
}
