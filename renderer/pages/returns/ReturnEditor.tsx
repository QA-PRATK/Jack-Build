import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { istDay } from '../../../shared/dates';
import { remainingQty, returnLineValue, splitCredit } from '../../../shared/returns';
import { PAYMENT_MODES } from '../../../shared/validation';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { Picker } from '../../components/Picker';
import { fmtDate, formatINR, formatQty, toPaise, toQtyMilli, toRupees } from '../../lib/format';
import { useToast } from '../../store/toast';
import { MODE_LABEL } from '../purchases/shared';

const T = {
  sales: { api: '/sales', ret: '/returns/sales', doc: 'invoice', docNo: 'invoiceNo', party: 'Customer', cash: 'Refund paid to the customer (₹)', held: 'Credit kept on the customer account', sold: 'Sold' },
  purchase: { api: '/purchases', ret: '/returns/purchases', doc: 'purchase', docNo: 'entryNo', party: 'Supplier', cash: 'Refund received from the supplier (₹)', held: 'Credit kept with the supplier', sold: 'Received' },
} as const;

export default function ReturnEditor() {
  const nav = useNavigate();
  const push = useToast((s) => s.push);
  const [params] = useSearchParams();
  const [type, setType] = useState<'sales' | 'purchase'>(params.get('type') === 'purchase' ? 'purchase' : 'sales');
  const cfg = T[type];
  const [doc, setDoc] = useState<any>();
  const [qty, setQty] = useState<Record<string, string>>({});
  const [date, setDate] = useState(istDay());
  const [reason, setReason] = useState('');
  const [refund, setRefund] = useState('');
  const [mode, setMode] = useState('cash');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const presetId = params.get('doc');
  useEffect(() => { if (presetId) api.get(`${cfg.api}/${presetId}`).then((r) => setDoc(r.data)).catch((e) => setError(errorMessage(e))); }, [presetId, cfg.api]);

  const pickDoc = (d: any) => api.get(`${cfg.api}/${d._id}`).then((r) => { setDoc(r.data); setQty({}); setRefund(''); }).catch((e) => setError(errorMessage(e)));
  const hasParty = !!(doc?.buyerId || doc?.sellerId);

  const calc = useMemo(() => {
    const lines = (doc?.items ?? []).map((it: any) => {
      const text = qty[it._id] ?? '';
      const q = text && text !== '.' ? toQtyMilli(text) : 0;
      if (q <= 0) return { it, q: 0 };
      if (q > remainingQty(it)) return { it, q, invalid: true };
      return { it, q, v: returnLineValue(it, q) };
    });
    const picked = lines.filter((l: any) => l.q > 0);
    const total = picked.reduce((a: number, l: any) => a + (l.v?.total ?? 0), 0);
    const gst = picked.reduce((a: number, l: any) => a + (l.v?.gst ?? 0), 0);
    return { lines, picked, total, gst, hasInvalid: picked.some((l: any) => l.invalid), ...splitCredit(total, doc?.balance ?? 0) };
  }, [doc, qty]);

  const refundPaise = hasParty ? (refund && refund !== '.' ? toPaise(refund) : 0) : calc.remainder;
  const kept = calc.remainder - refundPaise;

  const save = async () => {
    setError('');
    if (!doc) return setError(`Choose the ${cfg.doc} being returned.`);
    if (calc.picked.length === 0) return setError('Enter the quantity being returned.');
    if (calc.hasInvalid) return setError('A return quantity is more than what can still be returned.');
    if (reason.trim().length < 3) return setError('Enter a reason for the return.');
    if (refundPaise > calc.remainder) return setError('The refund is more than the credit left.');
    setSaving(true);
    try {
      const { data } = await api.post(cfg.ret, {
        docId: doc._id, date, reason, refundAmount: refundPaise, refundMode: refundPaise > 0 ? mode : undefined,
        items: calc.picked.map((l: any) => ({ itemId: l.it._id, qtyMilli: l.q })),
      });
      push(`Return ${data.returnNo} saved. Stock updated.`);
      nav('/returns');
    } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-semibold">New {type === 'sales' ? 'sales' : 'purchase'} return</h1><button className="btn-ghost" onClick={() => nav('/returns')}>Cancel</button></div>

      <section className="card grid grid-cols-1 gap-4 sm:grid-cols-4">
        {!presetId && (
          <Field label="Return type">
            <select className="input" value={type} onChange={(e) => { setType(e.target.value as 'sales' | 'purchase'); setDoc(undefined); setQty({}); }}><option value="sales">From a customer</option><option value="purchase">To a supplier</option></select>
          </Field>
        )}
        <div className={presetId ? 'sm:col-span-3' : 'sm:col-span-2'}>
          <Field label={`Original ${cfg.doc}`}>
            <Picker<any> key={presetId ? (doc?._id ?? 'loading') : type} initial={doc?.[cfg.docNo] ?? ''} disabled={!!presetId} placeholder={`Search by ${cfg.doc} number or name`} autoFocus={!presetId} ariaLabel={`Original ${cfg.doc}`}
              fetcher={(q) => api.get(cfg.api, { params: { q: q || undefined, limit: 8 } }).then((r) => r.data.items)} label={(d) => d[cfg.docNo]}
              renderItem={(d) => <div className="flex justify-between gap-4"><div><div className="font-medium">{d[cfg.docNo]}</div><div className="text-xs text-slate-500">{d.buyerSnapshot?.name ?? ''}{fmtDate(d.date)}</div></div><div className="text-sm">{formatINR(d.grandTotal)}</div></div>}
              onPick={pickDoc} onClear={() => { setDoc(undefined); setQty({}); }} />
          </Field>
        </div>
        <Field label="Return date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        {doc && <p className="text-sm text-slate-600 dark:text-slate-300 sm:col-span-4">{doc.buyerSnapshot?.name ?? doc.seller?.shopName ?? 'Walk-in customer'} · {fmtDate(doc.date)} · total {formatINR(doc.grandTotal)} · unpaid balance {formatINR(doc.balance)}</p>}
      </section>

      {doc && (
        <>
          <section className="card overflow-x-auto p-0">
            <table className="w-full">
              <thead><tr><th className="th">Product</th><th className="th text-right">{cfg.sold}</th><th className="th text-right">Already returned</th><th className="th text-right">Can return</th><th className="th w-28 text-right">Return qty</th><th className="th text-right">Credit (incl. GST)</th></tr></thead>
              <tbody>{calc.lines.map(({ it, q, v, invalid }: any) => {
                const left = remainingQty(it);
                return (
                  <tr key={it._id} className="border-t border-slate-100 dark:border-ink-700">
                    <td className="td"><div className="font-medium">{it.productNo} <span className="font-normal text-slate-500">{[it.color, it.size].filter(Boolean).join(' / ')}</span></div><div className="text-xs text-slate-500">{it.name}</div></td>
                    <td className="td text-right">{formatQty(it.qtyMilli)}</td><td className="td text-right">{it.returnedQtyMilli ? formatQty(it.returnedQtyMilli) : '—'}</td><td className="td text-right">{formatQty(left)}</td>
                    <td className="td"><div className="flex items-center justify-end gap-1">
                      <input className={`input text-right ${invalid ? 'input-error' : ''}`} inputMode="decimal" disabled={left <= 0} aria-label={`Return quantity ${it.productNo}`} value={qty[it._id] ?? ''} onChange={(e) => /^\d*(\.\d{0,3})?$/.test(e.target.value) && setQty({ ...qty, [it._id]: e.target.value })} />
                      {left > 0 && <button className="btn-ghost btn-sm" title="Return all that is left" onClick={() => setQty({ ...qty, [it._id]: String(left / 1000) })}>All</button>}
                    </div>{invalid && <div className="text-right text-xs text-red-600">Only {formatQty(left)} left</div>}</td>
                    <td className="td text-right">{v ? formatINR(v.total) : q ? '' : '—'}</td>
                  </tr>);
              })}</tbody>
            </table>
          </section>

          <div className="grid gap-5 sm:grid-cols-2">
            <section className="card space-y-4">
              <Field label="Reason for the return"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              {calc.remainder > 0 && (hasParty ? (
                <div className="grid grid-cols-2 gap-4">
                  <Field label={cfg.cash} hint={`Up to ${formatINR(calc.remainder)}`}><input className="input" inputMode="decimal" value={refund} onChange={(e) => /^\d*(\.\d{0,2})?$/.test(e.target.value) && setRefund(e.target.value)} /></Field>
                  <Field label="Refund paid by"><select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</select></Field>
                  <button className="btn-ghost btn-sm col-span-2 justify-self-start" onClick={() => setRefund(toRupees(calc.remainder))}>Refund everything left</button>
                </div>
              ) : (
                <div className="space-y-2"><p className="text-sm text-slate-600 dark:text-slate-300">A walk-in sale has no account, so the full {formatINR(calc.remainder)} is refunded in cash.</p>
                  <Field label="Refund paid by"><select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</select></Field></div>
              ))}
            </section>

            <section className="card space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">GST taken back</span><span>{formatINR(calc.gst)}</span></div>
              <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold dark:border-ink-600"><span>Credit note value</span><span>{formatINR(calc.total)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Set against the unpaid balance</span><span>{formatINR(calc.adjustedToDoc)}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Refund in cash</span><span>{formatINR(refundPaise)}</span></div>
              {hasParty && kept > 0 && <div className="flex justify-between"><span className="text-slate-500">{cfg.held}</span><span>{formatINR(kept)}</span></div>}
            </section>
          </div>
        </>
      )}

      {error && <p role="alert" className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2 pb-6"><button className="btn-ghost" onClick={() => nav('/returns')}>Cancel</button><button className="btn-primary" onClick={save} disabled={saving || !doc}>{saving ? 'Saving…' : 'Save return'}</button></div>
    </div>
  );
}
