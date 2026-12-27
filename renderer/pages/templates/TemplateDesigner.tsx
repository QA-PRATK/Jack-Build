import { useEffect, useMemo, useRef, useState } from 'react';
import { InvoiceTemplateData } from '../../../shared/invoice';
import { sampleInvoice } from '../../../shared/invoiceSample';
import { api, errorMessage } from '../../api/client';
import { Field } from '../../components/Field';
import { InvoicePreview } from '../../components/InvoicePreview';
import { useDebounce } from '../../hooks/useDebounce';
import { imageToDataUrl } from '../../lib/image';
import { useToast } from '../../store/toast';

export const PAPER_LABEL: Record<string, string> = { A4: 'A4 page', A5: 'A5 page', THERMAL_58: 'Thermal roll 58 mm', THERMAL_80: 'Thermal roll 80 mm' };
const COLS: [string, string][] = [['sn', 'Serial number'], ['productNo', 'Item number'], ['hsn', 'HSN code'], ['qty', 'Quantity'], ['price', 'Rate'], ['discount', 'Discount'], ['gstRate', 'GST rate'], ['amount', 'Amount']];
const FONTS = ['Segoe UI', 'Arial', 'Verdana', 'Times New Roman', 'Courier New'];

export interface Template extends InvoiceTemplateData { _id?: string; name: string; isDefault?: boolean }
const blank: Template = {
  name: '', paperSize: 'A4', marginsMm: { top: 10, right: 10, bottom: 10, left: 10 }, title: 'TAX INVOICE', header: '', footer: '', terms: '', signatoryText: 'Authorised Signatory',
  fontFamily: 'Segoe UI', fontSize: 11, columns: {}, showGstBreakup: true, showCustomerDetails: true, showBrandColor: true,
};

export function TemplateDesigner({ initial, shop, onSaved, onCancel }: { initial?: Template; shop: any; onSaved: () => void; onCancel: () => void }) {
  const push = useToast((s) => s.push);
  const [t, setT] = useState<Template>({ ...blank, ...initial, marginsMm: { ...blank.marginsMm!, ...initial?.marginsMm }, columns: { ...initial?.columns } });
  const [interState, setInterState] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const logoRef = useRef<HTMLInputElement>(null);
  const signRef = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Template>) => setT((x) => ({ ...x, ...patch }));
  const margin = (k: 'top' | 'right' | 'bottom' | 'left', v: string) => set({ marginsMm: { ...t.marginsMm!, [k]: Number(v) || 0 } });

  const preview = useDebounce(t, 250);
  const data = useMemo(() => ({ ...sampleInvoice(shop, interState), template: preview }), [preview, shop, interState]);

  const upload = async (file: File | undefined, key: 'logo' | 'signatureImage', width: number) => {
    if (!file) return;
    try { set({ [key]: await imageToDataUrl(file, width) }); setError(''); } catch (e) { setError(errorMessage(e)); }
  };

  useEffect(() => { /* keep thermal margins sensible */ if (t.paperSize?.startsWith('THERMAL') && (t.marginsMm?.left ?? 0) > 5) set({ marginsMm: { top: 2, right: 2, bottom: 2, left: 2 } }); }, [t.paperSize]); // eslint-disable-line

  const save = async () => {
    setError(''); setSaving(true);
    try {
      const payload = { ...t, fontSize: Number(t.fontSize), logo: t.logo || undefined, signatureImage: t.signatureImage || undefined };
      delete (payload as any)._id; delete (payload as any).isDefault; delete (payload as any).createdAt; delete (payload as any).updatedAt; delete (payload as any).__v; delete (payload as any).shopId;
      if (t._id) await api.put(`/templates/${t._id}`, payload); else await api.post('/templates', payload);
      push(t._id ? 'Design saved' : 'Design created');
      onSaved();
    } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
      <div className="max-h-[75vh] space-y-4 overflow-y-auto pr-2">
        <Field label="Design name"><input className="input" autoFocus value={t.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Paper"><select className="input" value={t.paperSize} onChange={(e) => set({ paperSize: e.target.value })}>{Object.entries(PAPER_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <div><span className="mb-1 block text-sm font-medium">Page margins (mm)</span>
          <div className="grid grid-cols-4 gap-2">{(['top', 'right', 'bottom', 'left'] as const).map((k) => <label key={k} className="text-xs text-slate-500">{k}<input className="input mt-0.5" inputMode="numeric" value={t.marginsMm![k]} onChange={(e) => margin(k, e.target.value)} /></label>)}</div></div>
        <Field label="Invoice title"><input className="input" value={t.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label="Shop logo">
          <div className="flex items-center gap-2">{t.logo && <img src={t.logo} alt="Logo" className="h-10 rounded border border-slate-200" />}
            <button className="btn-ghost btn-sm" onClick={() => logoRef.current?.click()}>{t.logo ? 'Change' : 'Upload'}</button>{t.logo && <button className="btn-ghost btn-sm" onClick={() => set({ logo: undefined })}>Remove</button>}</div>
          <input ref={logoRef} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { upload(e.target.files?.[0], 'logo', 500); e.target.value = ''; }} />
        </Field>
        <Field label="Text under the shop name"><textarea rows={2} className="input" value={t.header} onChange={(e) => set({ header: e.target.value })} /></Field>
        <div><span className="mb-1 block text-sm font-medium">Columns to show</span>
          <div className="grid grid-cols-2 gap-1 text-sm">{COLS.map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={t.columns?.[k] !== false} onChange={(e) => set({ columns: { ...t.columns, [k]: e.target.checked } })} />{l}</label>)}</div></div>
        <div className="space-y-1 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={t.showBrandColor !== false} onChange={(e) => set({ showBrandColor: e.target.checked })} />Show brand and color under each item</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={t.showGstBreakup !== false} onChange={(e) => set({ showGstBreakup: e.target.checked })} />Show GST breakup by rate</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={t.showCustomerDetails !== false} onChange={(e) => set({ showCustomerDetails: e.target.checked })} />Show customer details</label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Font"><select className="input" value={t.fontFamily} onChange={(e) => set({ fontFamily: e.target.value })}>{FONTS.map((f) => <option key={f}>{f}</option>)}</select></Field>
          <Field label="Font size (pt)"><input className="input" type="number" min={7} max={16} value={t.fontSize} onChange={(e) => set({ fontSize: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Terms and conditions"><textarea rows={3} className="input" value={t.terms} onChange={(e) => set({ terms: e.target.value })} /></Field>
        <Field label="Footer message"><textarea rows={2} className="input" value={t.footer} onChange={(e) => set({ footer: e.target.value })} /></Field>
        <Field label="Signature">
          <div className="flex items-center gap-2">{t.signatureImage && <img src={t.signatureImage} alt="Signature" className="h-10 rounded border border-slate-200 bg-white" />}
            <button className="btn-ghost btn-sm" onClick={() => signRef.current?.click()}>{t.signatureImage ? 'Change image' : 'Upload signature image'}</button>{t.signatureImage && <button className="btn-ghost btn-sm" onClick={() => set({ signatureImage: undefined })}>Use blank space</button>}</div>
          <input ref={signRef} type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { upload(e.target.files?.[0], 'signatureImage', 400); e.target.value = ''; }} />
        </Field>
        <Field label="Text under the signature"><input className="input" value={t.signatoryText} onChange={(e) => set({ signatoryText: e.target.value })} /></Field>
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 pb-2"><button className="btn-ghost" onClick={onCancel}>Cancel</button><button className="btn-primary" onClick={save} disabled={saving || t.name.trim().length < 2}>{saving ? 'Saving…' : 'Save design'}</button></div>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between"><span className="text-sm font-medium">Live preview (sample data)</span>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={interState} onChange={(e) => setInterState(e.target.checked)} /> Show an inter-state (IGST) bill</label></div>
        <InvoicePreview data={data} height={720} />
      </div>
    </div>
  );
}
