import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { creditStatus } from '../../../shared/credit';
import { istDay } from '../../../shared/dates';
import { calcDocument, placeOfSupply } from '../../../shared/gst';
import { STATES, stateName } from '../../../shared/states';
import { PAYMENT_MODES } from '../../../shared/validation';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { Modal } from '../../components/Modal';
import { Picker } from '../../components/Picker';
import { formatINR, formatQty, toPaise, toQtyMilli, toRupees } from '../../lib/format';
import { loadInvoice, printInvoice } from '../../lib/print';
import { useAuth } from '../../store/auth';
import { useToast } from '../../store/toast';
import { PartyForm } from '../parties/PartyForm';
import { GST_OPTIONS } from '../products/ProductForm';
import { MODE_LABEL, PaymentBadge } from '../purchases/shared';

interface Product { _id: string; productNo: string; name: string; brand?: string; color?: string; size?: string; unit?: string; gstRateBp: number; sellingPrice: number; stockMilli: number }
interface Buyer { _id: string; code: string; shopName: string; gstin?: string; address?: string; mobile?: string; creditLimit: number; outstanding: number }
interface Row { key: number; product?: Product; qty: string; price: string; discount: string }
interface Pay { key: number; mode: string; amount: string; ref: string }

const DEC3 = /^\d*(\.\d{0,3})?$/;
const DEC2 = /^\d*(\.\d{0,2})?$/;
const num = (s: string, f: (v: string) => number) => (s && s !== '.' ? f(s) : 0);
let seq = 1;
const blankRow = (): Row => ({ key: seq++, qty: '1', price: '', discount: '' });

export default function BillingPage() {
  const nav = useNavigate();
  const push = useToast((s) => s.push);
  const role = useAuth((s) => s.owner?.role);
  const canOverride = role === 'owner' || role === 'manager';

  const [shop, setShop] = useState<any>();
  const [settings, setSettings] = useState<any>();
  const [templates, setTemplates] = useState<any[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [buyer, setBuyer] = useState<Buyer>();
  const [buyerKey, setBuyerKey] = useState(0);          // changes to reset the customer search box
  const [chosenState, setChosenState] = useState('');
  const [date, setDate] = useState(istDay());
  const [inclusive, setInclusive] = useState(false);
  const [rows, setRows] = useState<Row[]>([blankRow()]);
  const [pays, setPays] = useState<Pay[]>([]);
  const [override, setOverride] = useState(false);
  const [remarks, setRemarks] = useState('');
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [focusKey, setFocusKey] = useState<number>();

  useEffect(() => {
    api.get('/auth/shop').then((r) => setShop(r.data));
    api.get('/settings').then((r) => { setSettings(r.data); setInclusive(r.data.priceMode === 'inclusive'); });
    api.get('/templates').then((r) => setTemplates(r.data));
  }, []);

  const pos = shop ? placeOfSupply(shop.stateCode, buyer?.gstin, chosenState) : '';
  const interState = !!shop && pos !== shop.stateCode;

  const calc = useMemo(() => calcDocument(
    rows.map((r) => ({ qtyMilli: num(r.qty, toQtyMilli), unitPrice: num(r.price, toPaise), discount: num(r.discount, toPaise), gstRateBp: r.product?.gstRateBp ?? 0, inclusive })),
    interState,
  ), [rows, inclusive, interState]);
  const total = calc.totals.grandTotal;
  const paid = pays.reduce((a, p) => a + num(p.amount, toPaise), 0);
  const balance = total - paid;
  const status = total > 0 && balance === 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';

  // Stock per product across all rows
  const short = useMemo(() => {
    const need = new Map<string, { p: Product; qty: number }>();
    rows.forEach((r) => { if (r.product) need.set(r.product._id, { p: r.product, qty: (need.get(r.product._id)?.qty ?? 0) + num(r.qty, toQtyMilli) }); });
    return [...need.values()].filter((x) => x.qty > x.p.stockMilli);
  }, [rows]);
  const allowShort = !!settings?.allowNegativeStock || (override && canOverride);

  const credit = buyer && balance > 0 ? creditStatus(buyer.creditLimit, buyer.outstanding + balance) : 'none';

  const setRow = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => { const r = blankRow(); setRows((rs) => [...rs, r]); setFocusKey(r.key); };
  const removeRow = (key: number) => setRows((rs) => (rs.length === 1 ? [blankRow()] : rs.filter((r) => r.key !== key)));
  const setPay = (key: number, patch: Partial<Pay>) => setPays((ps) => ps.map((p) => (p.key === key ? { ...p, ...patch } : p)));

  const save = async (andPrint: boolean) => {
    setError('');
    const used = rows.filter((r) => r.product || r.price);
    if (used.length === 0) return setError('Add at least one product.');
    for (const [n, r] of used.entries()) {
      if (!r.product) return setError(`Row ${n + 1}: choose a product.`);
      if (!(num(r.qty, toQtyMilli) > 0)) return setError(`Row ${n + 1}: enter a quantity.`);
      if (r.price === '') return setError(`Row ${n + 1}: enter the price.`);
    }
    if (short.length && !allowShort) return setError(`Not enough stock for ${short.map((s) => s.p.productNo).join(', ')}.${canOverride ? ' Tick the stock override to sell anyway.' : ' Ask the owner or a manager to approve selling beyond stock.'}`);
    if (paid > total) return setError('The amount received is more than the invoice total.');
    if (!buyer && paid !== total) return setError('Without a registered customer the sale must be paid in full. Choose a customer to sell on credit.');
    const bad = pays.find((p) => num(p.amount, toPaise) <= 0);
    if (bad) return setError('Enter an amount for every payment line, or remove it.');

    setSaving(true);
    try {
      const { data } = await api.post('/sales', {
        buyerId: buyer?._id, date, priceMode: inclusive ? 'inclusive' : 'exclusive', placeOfSupply: buyer?.gstin ? undefined : chosenState || undefined,
        items: used.map((r) => ({ productId: r.product!._id, qtyMilli: toQtyMilli(r.qty), unitPrice: toPaise(r.price || 0), discount: num(r.discount, toPaise) })),
        payments: pays.map((p) => ({ mode: p.mode, amount: toPaise(p.amount), ref: p.ref || undefined })),
        stockOverride: short.length > 0 && override && canOverride, templateId: templateId || undefined, remarks,
      });
      push(`Invoice ${data.invoiceNo} saved`);
      if (andPrint) {
        try { await printInvoice(await loadInvoice(data._id)); } catch (e) { push(errorMessage(e), 'error'); }
      }
      nav(`/sales/${data._id}`);
    } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); }
  };

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === 's') { e.preventDefault(); saveRef.current(false); }
      else if (e.key.toLowerCase() === 'p') { e.preventDefault(); saveRef.current(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const fetchProducts = (q: string) => api.get('/products', { params: { q: q || undefined, status: 'active', limit: 8 } }).then((r) => r.data.items as Product[]);
  const fetchBuyers = (q: string) => api.get('/buyers', { params: { q: q || undefined, status: 'active', limit: 8 } }).then((r) => r.data.items as Buyer[]);
  const pickBuyer = (b?: Buyer) => { setBuyer(b); if (b?.gstin) setChosenState(''); };

  if (!shop || !settings) return <p className="text-slate-500">Loading…</p>;

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex items-center justify-between">
        <div><h1 className="text-2xl font-semibold">New invoice</h1><p className="text-sm text-slate-500">{shop.shopName} · GSTIN {shop.gstin}</p></div>
        <button className="btn-ghost" onClick={() => nav('/sales')}>Cancel</button>
      </div>

      <section className="card grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <Field label="Customer" hint="Leave empty for a walk-in cash sale">
            <div className="flex gap-2">
              <Picker<Buyer> key={buyerKey} initial={buyer?.shopName ?? ''} className="flex-1" placeholder="Walk-in customer. Type to find a registered one" fetcher={fetchBuyers} label={(b) => b.shopName} autoFocus ariaLabel="Customer"
                renderItem={(b) => <div><div className="font-medium">{b.shopName}</div><div className="text-xs text-slate-500">ID {b.code}{b.mobile ? ` · ${b.mobile}` : ''}{b.gstin ? ` · ${b.gstin}` : ''}</div></div>}
                onPick={pickBuyer} onClear={() => pickBuyer(undefined)} />
              <button className="btn-ghost whitespace-nowrap" onClick={() => setAddingCustomer(true)}>+ New</button>
            </div>
          </Field>
        </div>
        <Field label="Invoice date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Invoice design"><select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}><option value="">Default</option>{templates.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}</select></Field>

        <div className="text-sm text-slate-600 dark:text-slate-300 sm:col-span-4">
          {buyer ? (
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              {buyer.gstin && <span>GSTIN {buyer.gstin}</span>}{buyer.address && <span>{buyer.address}</span>}{buyer.mobile && <span>Mobile {buyer.mobile}</span>}
              <span>Owes you {formatINR(buyer.outstanding)}</span>
              {buyer.creditLimit > 0 && <span>Credit limit {formatINR(buyer.creditLimit)}</span>}
            </div>
          ) : <span>Walk-in customer. The sale must be paid in full.</span>}
        </div>
        {!buyer?.gstin && (
          <div className="sm:col-span-2">
            <Field label="Place of supply" hint="Only change this when selling to another state without a GST number">
              <select className="input" value={chosenState} onChange={(e) => setChosenState(e.target.value)}>
                <option value="">Your own state ({stateName(shop.stateCode)})</option>{STATES.filter(([c]) => c !== shop.stateCode).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            </Field>
          </div>
        )}
        <p className="self-end text-xs text-slate-500 sm:col-span-2">{interState ? `Sold to ${stateName(pos)}: IGST applies.` : 'Same state: CGST + SGST apply.'}</p>
        {(credit === 'near' || credit === 'exceeded') && (
          <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200 sm:col-span-4">
            {credit === 'exceeded' ? 'This credit sale takes the customer over' : 'This credit sale takes the customer close to'} their credit limit of {formatINR(buyer!.creditLimit)}.
          </p>
        )}
      </section>

      <section className="card p-0">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="font-medium">Items</h2>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inclusive} onChange={(e) => setInclusive(e.target.checked)} /> Prices include GST</label>
        </div>
        <table className="w-full">
          <thead><tr>
            <th className="th w-8">#</th><th className="th w-56">Product number</th><th className="th">Product</th><th className="th w-20 text-right">In stock</th><th className="th w-20 text-right">Qty</th>
            <th className="th w-24 text-right">Price ₹</th><th className="th w-20 text-right">Disc ₹</th><th className="th w-14 text-right">GST</th><th className="th w-24 text-right">GST ₹</th><th className="th w-28 text-right">Total ₹</th><th className="th w-8" />
          </tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const l = calc.lines[i];
              const isShort = !!r.product && short.some((s) => s.p._id === r.product!._id);
              return (
                <tr key={r.key} className="border-t border-slate-100 align-top dark:border-ink-700">
                  <td className="td pt-4 text-slate-500">{i + 1}</td>
                  <td className="td">
                    <Picker<Product> initial={r.product?.productNo ?? ''} placeholder="Number or name" fetcher={fetchProducts} label={(p) => p.productNo} autoFocus={focusKey === r.key} ariaLabel={`Product ${i + 1}`}
                      renderItem={(p) => <div className="flex justify-between gap-4"><div><div className="font-medium">{p.productNo} <span className="font-normal text-slate-500">{[p.color, p.size].filter(Boolean).join(' / ')}</span></div><div className="text-xs text-slate-500">{[p.name, p.brand].filter(Boolean).join(' · ')}</div></div><div className={`text-xs ${p.stockMilli <= 0 ? 'text-red-600' : 'text-slate-500'}`}>{formatQty(p.stockMilli)} in stock</div></div>}
                      onPick={(p) => setRow(r.key, { product: p, price: toRupees(p.sellingPrice) })} onClear={() => setRow(r.key, { product: undefined })} />
                  </td>
                  <td className="td pt-4 text-sm">{r.product ? <><div>{r.product.name}</div><div className="text-xs text-slate-500">{[r.product.brand, r.product.color, r.product.size].filter(Boolean).join(' · ')}</div></> : <span className="text-slate-400">—</span>}</td>
                  <td className={`td pt-4 text-right ${isShort ? 'font-medium text-red-600' : ''}`}>{r.product ? formatQty(r.product.stockMilli) : ''}</td>
                  <td className="td"><input className="input text-right" inputMode="decimal" aria-label={`Quantity ${i + 1}`} value={r.qty} onChange={(e) => DEC3.test(e.target.value) && setRow(r.key, { qty: e.target.value })} /></td>
                  <td className="td"><input className="input text-right" inputMode="decimal" aria-label={`Price ${i + 1}`} value={r.price} onChange={(e) => DEC2.test(e.target.value) && setRow(r.key, { price: e.target.value })} /></td>
                  <td className="td"><input className="input text-right" inputMode="decimal" aria-label={`Discount ${i + 1}`} value={r.discount} onChange={(e) => DEC2.test(e.target.value) && setRow(r.key, { discount: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter' && i === rows.length - 1) { e.preventDefault(); addRow(); } }} /></td>
                  <td className="td pt-4 text-right">{r.product ? GST_OPTIONS.find(([v]) => Number(v) === r.product!.gstRateBp)?.[1] : ''}</td>
                  <td className="td pt-4 text-right">{formatINR(l.gst)}</td>
                  <td className="td pt-4 text-right font-medium">{formatINR(l.total)}</td>
                  <td className="td pt-3"><button className="btn-ghost btn-sm" onClick={() => removeRow(r.key)} aria-label={`Remove row ${i + 1}`}>✕</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <button className="btn-ghost btn-sm" onClick={addRow}>+ Add item</button>
          <span className="text-xs text-slate-500">Enter in the last discount adds a row · Ctrl+S save · Ctrl+P save and print</span>
        </div>
        {short.length > 0 && (
          <div className="mx-4 mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-200">
            Not enough stock: {short.map((s) => `${s.p.productNo} (have ${formatQty(s.p.stockMilli)}, selling ${formatQty(s.qty)})`).join('; ')}.
            {settings.allowNegativeStock ? ' Your settings allow selling below zero stock.' : canOverride
              ? <label className="ml-2 inline-flex items-center gap-2 font-medium"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Sell anyway (stock override)</label>
              : ' Ask the owner or a manager to approve this sale.'}
          </div>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-3">
          <div className="flex items-center justify-between"><h2 className="font-medium">Payment received</h2><PaymentBadge status={status} /></div>
          {pays.map((p) => (
            <div key={p.key} className="grid grid-cols-[8rem_1fr_1fr_auto] items-center gap-2">
              <select className="input" aria-label="Payment mode" value={p.mode} onChange={(e) => setPay(p.key, { mode: e.target.value })}>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</select>
              <input className="input text-right" inputMode="decimal" placeholder="Amount ₹" aria-label="Payment amount" value={p.amount} onChange={(e) => DEC2.test(e.target.value) && setPay(p.key, { amount: e.target.value })} />
              <input className="input" placeholder="Reference" aria-label="Payment reference" value={p.ref} onChange={(e) => setPay(p.key, { ref: e.target.value })} />
              <button className="btn-ghost btn-sm" onClick={() => setPays((ps) => ps.filter((x) => x.key !== p.key))} aria-label="Remove payment">✕</button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost btn-sm" disabled={total <= 0} onClick={() => setPays([{ key: seq++, mode: 'cash', amount: toRupees(total), ref: '' }])}>Paid in full (cash)</button>
            <button className="btn-ghost btn-sm" disabled={total <= 0} onClick={() => setPays([{ key: seq++, mode: 'upi', amount: toRupees(total), ref: '' }])}>Paid in full (UPI)</button>
            <button className="btn-ghost btn-sm" onClick={() => setPays((ps) => [...ps, { key: seq++, mode: 'cash', amount: balance > 0 ? toRupees(balance) : '', ref: '' }])}>+ Add payment</button>
            {pays.length > 0 && <button className="btn-ghost btn-sm" onClick={() => setPays([])}>Credit (nothing paid now)</button>}
          </div>
          {balance > 0 && <p className="text-sm text-slate-600 dark:text-slate-300">{buyer ? `${formatINR(balance)} will be added to what ${buyer.shopName} owes you.` : 'A walk-in sale must be paid in full.'}</p>}
          <Field label="Remarks"><input className="input" value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
        </section>

        <section className="card space-y-1 text-sm">
          <div className="flex justify-between"><span className="text-slate-500">Subtotal</span><span>{formatINR(calc.totals.subtotal)}</span></div>
          {calc.totals.discount > 0 && <div className="flex justify-between"><span className="text-slate-500">Discount</span><span>- {formatINR(calc.totals.discount)}</span></div>}
          <div className="flex justify-between"><span className="text-slate-500">Taxable amount</span><span>{formatINR(calc.totals.taxable)}</span></div>
          {interState ? <div className="flex justify-between"><span className="text-slate-500">IGST</span><span>{formatINR(calc.totals.igst)}</span></div>
            : <><div className="flex justify-between"><span className="text-slate-500">CGST</span><span>{formatINR(calc.totals.cgst)}</span></div><div className="flex justify-between"><span className="text-slate-500">SGST</span><span>{formatINR(calc.totals.sgst)}</span></div></>}
          {calc.totals.roundOff !== 0 && <div className="flex justify-between"><span className="text-slate-500">Round-off</span><span>{calc.totals.roundOff > 0 ? '+' : '-'} {formatINR(Math.abs(calc.totals.roundOff))}</span></div>}
          <div className="flex justify-between border-t border-slate-200 pt-2 text-xl font-semibold dark:border-ink-600"><span>Total</span><span>{formatINR(total)}</span></div>
          <div className="flex justify-between"><span className="text-slate-500">Received</span><span>{formatINR(paid)}</span></div>
          <div className={`flex justify-between font-medium ${balance < 0 ? 'text-red-600' : ''}`}><span>Balance</span><span>{formatINR(balance)}</span></div>
        </section>
      </div>

      {error && <p role="alert" className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2 pb-6">
        <button className="btn-ghost" onClick={() => save(false)} disabled={saving}>Save</button>
        <button className="btn-primary" onClick={() => save(true)} disabled={saving}>{saving ? 'Saving…' : 'Save and print'}</button>
      </div>

      {addingCustomer && (
        <Modal size="lg" title="Add customer" onClose={() => setAddingCustomer(false)}>
          <PartyForm kind="buyer" onCancel={() => setAddingCustomer(false)} onSaved={(saved) => { setAddingCustomer(false); if (saved) { pickBuyer(saved as unknown as Buyer); setBuyerKey((k) => k + 1); } }} />
        </Modal>
      )}
    </div>
  );
}
