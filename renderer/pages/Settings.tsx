import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api/client';
import { Field } from '../components/Field';
import { financialYear } from '../lib/fy';
import { useAuth } from '../store/auth';
import { useToast } from '../store/toast';
import { PAPER_LABEL } from './templates/TemplateDesigner';

const FORMATS: [string, string][] = [
  ['invoiceNoFormat', 'Sales invoices'], ['purchaseNoFormat', 'Purchase entries'], ['receiptNoFormat', 'Payment receipts'],
  ['voucherNoFormat', 'Supplier payments'], ['salesReturnNoFormat', 'Sales returns'], ['purchaseReturnNoFormat', 'Purchase returns'],
];

export default function Settings() {
  const push = useToast((s) => s.push);
  const isOwner = useAuth((s) => s.owner?.role) === 'owner';
  const [s, setS] = useState<any>();
  const [printers, setPrinters] = useState<{ name: string; displayName: string; isDefault: boolean }[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get('/settings').then((r) => setS({ ...r.data, payment: { upiId: '', bankName: '', accountNo: '', ifsc: '', ...r.data.payment }, printer: { name: '', paperSize: 'A4', ...r.data.printer } })).catch((e) => setError(errorMessage(e)));
    window.desktop?.listPrinters().then(setPrinters).catch(() => {});
  }, []);

  if (!s) return error ? <p role="alert" className="text-red-600">{error}</p> : <p className="text-slate-500">Loading…</p>;
  const set = (patch: object) => setS((x: any) => ({ ...x, ...patch }));
  const example = (f: string) => f.replace('{FY}', financialYear()).replace('{SEQ}', '00001');

  const save = async () => {
    setError(''); setSaving(true);
    try {
      const body = {
        priceMode: s.priceMode, allowNegativeStock: s.allowNegativeStock, printer: s.printer, payment: s.payment,
        ...Object.fromEntries(FORMATS.map(([k]) => [k, s[k]])),
      };
      await api.put('/settings', body);
      push('Settings saved');
    } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); }
  };

  return (
    <fieldset disabled={!isOwner} className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      {!isOwner && <p className="rounded-md bg-slate-200 px-4 py-2 text-sm dark:bg-ink-700">Only the owner can change settings.</p>}

      <section className="card space-y-4">
        <h2 className="font-medium">Billing</h2>
        <Field label="Default way of entering prices"><select className="input" value={s.priceMode} onChange={(e) => set({ priceMode: e.target.value })}><option value="exclusive">Prices do not include GST (GST is added)</option><option value="inclusive">Prices include GST</option></select></Field>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={s.allowNegativeStock} onChange={(e) => set({ allowNegativeStock: e.target.checked })} /><span>Allow selling more than the recorded stock<br /><span className="text-slate-500">Off is safer. When off, only the owner or a manager can override for a single invoice.</span></span></label>
        <dl className="grid grid-cols-[10rem_1fr] gap-y-1 text-sm"><dt className="text-slate-500">Currency</dt><dd>Indian Rupee (₹)</dd><dt className="text-slate-500">Time zone</dt><dd>Asia/Kolkata (IST)</dd><dt className="text-slate-500">Date format</dt><dd>DD/MM/YYYY</dd></dl>
      </section>

      <section className="card space-y-4">
        <div><h2 className="font-medium">Numbering</h2><p className="text-sm text-slate-500">Use <code>{'{FY}'}</code> for the financial year (April to March) and <code>{'{SEQ}'}</code> for the running number. Numbers restart each financial year.</p></div>
        <div className="grid gap-4 sm:grid-cols-2">{FORMATS.map(([k, label]) => <Field key={k} label={label} hint={`Example: ${example(s[k])}`}><input className="input" value={s[k]} onChange={(e) => set({ [k]: e.target.value })} /></Field>)}</div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-medium">Printer</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Print invoices to" hint="With a printer chosen, Print sends the bill straight to it. Otherwise Windows asks each time.">
            {printers.length > 0 ? (
              <select className="input" value={s.printer.name} onChange={(e) => set({ printer: { ...s.printer, name: e.target.value } })}><option value="">Ask me each time</option>{printers.map((p) => <option key={p.name} value={p.name}>{p.displayName}{p.isDefault ? ' (Windows default)' : ''}</option>)}</select>
            ) : <input className="input" placeholder="Printer name (optional)" value={s.printer.name} onChange={(e) => set({ printer: { ...s.printer, name: e.target.value } })} />}
          </Field>
          <Field label="Usual paper"><select className="input" value={s.printer.paperSize} onChange={(e) => set({ printer: { ...s.printer, paperSize: e.target.value } })}>{Object.entries(PAPER_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        </div>
      </section>

      <section className="card space-y-4">
        <div><h2 className="font-medium">Payment details on invoices</h2><p className="text-sm text-slate-500">Shown at the bottom of each invoice when filled in.</p></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="UPI ID"><input className="input" value={s.payment.upiId} onChange={(e) => set({ payment: { ...s.payment, upiId: e.target.value } })} /></Field>
          <Field label="Bank name"><input className="input" value={s.payment.bankName} onChange={(e) => set({ payment: { ...s.payment, bankName: e.target.value } })} /></Field>
          <Field label="Account number"><input className="input" value={s.payment.accountNo} onChange={(e) => set({ payment: { ...s.payment, accountNo: e.target.value } })} /></Field>
          <Field label="IFSC code"><input className="input" value={s.payment.ifsc} onChange={(e) => set({ payment: { ...s.payment, ifsc: e.target.value } })} /></Field>
        </div>
      </section>

      {error && <p role="alert" className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {isOwner && <div className="flex justify-end pb-6"><button type="button" className="btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</button></div>}
    </fieldset>
  );
}
