import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../../api/client';
import { InvoicePreview } from '../../components/InvoicePreview';
import { Modal } from '../../components/Modal';
import { Tabs } from '../../components/Tabs';
import { fmtDate, formatINR, formatQty } from '../../lib/format';
import { InvoiceBundle, loadInvoice, printInvoice, saveInvoicePdf } from '../../lib/print';
import { useAuth } from '../../store/auth';
import { useToast } from '../../store/toast';
import { RecordPaymentModal } from '../payments/RecordPaymentModal';
import { GST_OPTIONS } from '../products/ProductForm';
import { MODE_LABEL, PaymentBadge } from '../purchases/shared';

type Tab = 'details' | 'invoice';

export default function SaleView() {
  const { id } = useParams();
  const nav = useNavigate();
  const push = useToast((s) => s.push);
  const role = useAuth((s) => s.owner?.role);
  const manager = role === 'owner' || role === 'manager';

  const [sale, setSale] = useState<any>();
  const [later, setLater] = useState<any[]>([]);
  const [returns, setReturns] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [bundle, setBundle] = useState<InvoiceBundle>();
  const [tab, setTab] = useState<Tab>('details');
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [receiving, setReceiving] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/sales/${id}`);
      setSale(data);
      if (data.buyerId) api.get('/payments/customers', { params: { docId: id, partyId: data.buyerId } }).then((r) => setLater(r.data.items)).catch(() => {});
      api.get('/returns/sales', { params: { docId: id } }).then((r) => setReturns(r.data.items)).catch(() => {});
    } catch (e) { setError(errorMessage(e)); }
  }, [id]);

  useEffect(() => { load(); api.get('/templates').then((r) => setTemplates(r.data)).catch(() => {}); }, [load]);
  useEffect(() => { if (id) loadInvoice(id, templateId).then(setBundle).catch(() => setBundle(undefined)); }, [id, templateId, sale?.status, sale?.paid]);

  const act = async (fn: () => Promise<unknown>, okText?: string) => {
    setBusy(true);
    try { await fn(); if (okText) push(okText); } catch (e) { push(errorMessage(e), 'error'); } finally { setBusy(false); }
  };
  const print = () => act(async () => printInvoice(bundle ?? (await loadInvoice(id!, templateId))));
  const pdf = () => act(async () => { const path = await saveInvoicePdf(bundle ?? (await loadInvoice(id!, templateId))); if (path) push(`Saved to ${path}`); });
  const cancel = () => act(async () => {
    await api.post(`/sales/${id}/cancel`, { reason });
    setCancelling(false); setReason(''); await load();
  }, 'Invoice cancelled. Stock and the customer balance were restored.');

  if (error) return <div className="space-y-3"><p role="alert" className="text-red-600">{error}</p><button className="btn-ghost" onClick={() => nav('/sales')}>Back to invoices</button></div>;
  if (!sale) return <p className="text-slate-500">Loading…</p>;

  const cancelled = sale.status === 'cancelled';
  const gst = (bp: number) => GST_OPTIONS.find(([v]) => Number(v) === bp)?.[1] ?? '';
  const tax = sale.interState ? [['IGST', sale.igst]] : [['CGST', sale.cgst], ['SGST', sale.sgst]];
  const b = sale.buyerSnapshot ?? {};

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button className="btn-ghost btn-sm" onClick={() => nav('/sales')}>← Invoices</button>
          <h1 className="text-2xl font-semibold">{sale.invoiceNo}</h1>
          <PaymentBadge status={cancelled ? 'cancelled' : sale.paymentStatus} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select className="input w-44" value={templateId} onChange={(e) => setTemplateId(e.target.value)} aria-label="Invoice design"><option value="">Design: as billed</option>{templates.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}</select>
          <button className="btn-ghost" disabled={busy} onClick={pdf}>Download PDF</button>
          <button className="btn-primary" disabled={busy} onClick={print}>Print</button>
        </div>
      </div>

      {cancelled && <p className="rounded-md bg-slate-200 px-4 py-2 text-sm dark:bg-ink-700">Cancelled on {fmtDate(sale.cancelledAt)}. Reason: {sale.cancelReason}. Stock and the customer's balance were restored.</p>}
      {sale.stockOverride && <p className="rounded-md bg-amber-50 px-4 py-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">This invoice was billed with a stock override: more was sold than the recorded stock.</p>}

      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'details', label: 'Details' }, { id: 'invoice', label: 'Invoice preview' }]} />

      {tab === 'invoice' && (bundle ? <InvoicePreview data={bundle} height={760} /> : <p className="text-slate-500">Preparing preview…</p>)}

      {tab === 'details' && <>
        <section className="card grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <div><div className="text-slate-500">Customer</div><div className="font-medium">{b.name}</div>{b.gstin && <div className="text-xs text-slate-500">{b.gstin}</div>}</div>
          <div><div className="text-slate-500">Date</div><div>{fmtDate(sale.date)}</div></div>
          <div><div className="text-slate-500">GST type</div><div>{sale.interState ? 'Inter-state (IGST)' : 'Same state (CGST + SGST)'}</div></div>
          <div><div className="text-slate-500">Prices</div><div>{sale.priceMode === 'inclusive' ? 'Include GST' : 'Exclude GST'}</div></div>
          {sale.remarks && <div className="col-span-full"><div className="text-slate-500">Remarks</div><div>{sale.remarks}</div></div>}
        </section>

        <section className="card overflow-x-auto p-0">
          <table className="w-full">
            <thead><tr><th className="th">Product</th><th className="th">Color / size</th><th className="th text-right">Qty</th><th className="th text-right">Price</th><th className="th text-right">Discount</th><th className="th text-right">GST</th><th className="th text-right">Total</th><th className="th text-right">Returned</th></tr></thead>
            <tbody>{sale.items.map((i: any) => (
              <tr key={i._id} className="border-t border-slate-100 dark:border-ink-700">
                <td className="td"><div className="font-medium">{i.productNo}</div><div className="text-xs text-slate-500">{[i.name, i.brand].filter(Boolean).join(' · ')}</div></td>
                <td className="td">{[i.color, i.size].filter(Boolean).join(' / ')}</td>
                <td className="td text-right">{formatQty(i.qtyMilli)} {i.unit}</td><td className="td text-right">{formatINR(i.unitPrice)}</td>
                <td className="td text-right">{i.discount ? formatINR(i.discount) : '—'}</td><td className="td text-right">{gst(i.gstRateBp)}</td>
                <td className="td text-right">{formatINR(i.total)}</td><td className="td text-right">{i.returnedQtyMilli ? formatQty(i.returnedQtyMilli) : '—'}</td>
              </tr>))}</tbody>
          </table>
        </section>

        <div className="grid gap-5 sm:grid-cols-2">
          <section className="card space-y-2 text-sm">
            <h2 className="font-medium">Payments</h2>
            {sale.payments.length === 0 && later.length === 0 && <p className="text-slate-500">Nothing received yet.</p>}
            {sale.payments.map((p: any, n: number) => <div key={n} className="flex justify-between"><span>{MODE_LABEL[p.mode]} at billing{p.ref ? ` (${p.ref})` : ''}</span><span>{formatINR(p.amount)}</span></div>)}
            {later.map((p) => {
              const part = p.allocations.find((a: any) => a.docId === id)?.amount ?? 0;
              return <div key={p._id} className="flex justify-between"><span>{fmtDate(p.date)} · {p.receiptNo} · {MODE_LABEL[p.mode]}</span><span>{formatINR(part)}</span></div>;
            })}
            {!cancelled && sale.balance > 0 && sale.buyer && <button className="btn-primary btn-sm" onClick={() => setReceiving(true)}>Receive payment</button>}
          </section>

          <section className="card space-y-1 text-sm">
            <div className="flex justify-between"><span className="text-slate-500">Taxable amount</span><span>{formatINR(sale.taxable)}</span></div>
            {tax.map(([l, v]) => <div key={l as string} className="flex justify-between"><span className="text-slate-500">{l}</span><span>{formatINR(v as number)}</span></div>)}
            {sale.roundOff !== 0 && <div className="flex justify-between"><span className="text-slate-500">Round-off</span><span>{formatINR(sale.roundOff)}</span></div>}
            <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold dark:border-ink-600"><span>Total</span><span>{formatINR(sale.grandTotal)}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Received</span><span>{formatINR(sale.paid)}</span></div>
            {sale.returnedTotal > 0 && <div className="flex justify-between"><span className="text-slate-500">Returned (credit notes)</span><span>{formatINR(sale.returnedTotal)}</span></div>}
            <div className="flex justify-between font-medium"><span>Balance</span><span>{formatINR(sale.balance)}</span></div>
          </section>
        </div>

        {returns.length > 0 && (
          <section className="card space-y-2 text-sm">
            <h2 className="font-medium">Returns against this invoice</h2>
            {returns.map((r) => <div key={r._id} className="flex justify-between"><span>{fmtDate(r.date)} · {r.returnNo}{r.status === 'cancelled' ? ' (cancelled)' : ''}</span><span>{formatINR(r.totalValue)}</span></div>)}
          </section>
        )}

        {!cancelled && (
          <div className="flex flex-wrap gap-2">
            {manager && <button className="btn-ghost" onClick={() => nav(`/returns/new?type=sales&doc=${id}`)}>Return items</button>}
            {manager && <button className="btn-danger" onClick={() => setCancelling(true)}>Cancel invoice</button>}
          </div>
        )}
      </>}

      {cancelling && (
        <Modal title="Cancel this invoice?" onClose={() => setCancelling(false)}>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">The goods go back into stock{sale.balance > 0 ? ` and ${formatINR(sale.balance)} is removed from what the customer owes` : ''}. The invoice number is kept and cannot be reused.</p>
          <label className="block text-sm font-medium">Reason<textarea className="input mt-1" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></label>
          <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => setCancelling(false)}>Keep invoice</button><button className="btn-danger" disabled={busy || reason.trim().length < 3} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel invoice'}</button></div>
        </Modal>
      )}
      {receiving && sale.buyer && <RecordPaymentModal side="customer" preset={{ party: sale.buyer, docId: id }} onClose={() => setReceiving(false)} onDone={() => { setReceiving(false); load(); }} />}
    </div>
  );
}
