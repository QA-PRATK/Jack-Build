import { istDay } from './dates';
import { stateName } from './states';
import { rupeesInWords } from './words';

export interface InvoiceItem {
  productNo?: string; name?: string; brand?: string; color?: string; size?: string; hsn?: string; unit?: string;
  qtyMilli: number; unitPrice: number; discount: number; gstRateBp: number; taxable: number; cgst: number; sgst: number; igst: number; total: number;
}
export interface InvoiceSale {
  invoiceNo: string; date: string | Date; interState: boolean; placeOfSupply?: string; priceMode?: string;
  subtotal: number; discount: number; taxable: number; cgst: number; sgst: number; igst: number; roundOff: number; grandTotal: number;
  paid: number; balance: number; status?: string; remarks?: string;
  payments?: { mode: string; amount: number; ref?: string }[];
  buyerSnapshot?: { name?: string; clientName?: string; gstin?: string; address?: string; mobile?: string };
}
export interface InvoiceTemplateData {
  paperSize?: string; marginsMm?: { top: number; right: number; bottom: number; left: number };
  logo?: string; title?: string; header?: string; footer?: string; terms?: string; signatureImage?: string; signatoryText?: string;
  fontFamily?: string; fontSize?: number; columns?: Record<string, boolean>;
  showGstBreakup?: boolean; showCustomerDetails?: boolean; showBrandColor?: boolean;
}
export interface InvoiceData {
  sale: InvoiceSale; items: InvoiceItem[];
  shop: { shopName: string; gstin: string; address: string; mobile?: string; phone?: string; email?: string };
  template?: InvoiceTemplateData | null;
  payment?: { upiId?: string; bankName?: string; accountNo?: string; ifsc?: string };
}

export const PAPER: Record<string, { css: string; widthMm?: number; thermal: boolean }> = {
  A4: { css: 'A4', widthMm: 210, thermal: false },
  A5: { css: 'A5', widthMm: 148, thermal: false },
  THERMAL_58: { css: '58mm auto', widthMm: 58, thermal: true },
  THERMAL_80: { css: '80mm auto', widthMm: 80, thermal: true },
};

const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const inr = (p: number) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (m: number) => (m / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const rate = (bp: number) => `${bp / 100}%`;
const dmy = (d: string | Date) => istDay(d).split('-').reverse().join('/');
const nl = (s?: string) => esc(s).replace(/\n/g, '<br>');
const MODE: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', other: 'Other' };
const IMG = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

type Col = { key: string; label: string; right?: boolean; cell: (i: InvoiceItem, n: number) => string };

export function renderInvoiceHtml(d: InvoiceData): string {
  const t = d.template ?? {};
  const paper = PAPER[t.paperSize ?? 'A4'] ?? PAPER.A4;
  const thermal = paper.thermal;
  const m = t.marginsMm ?? { top: 10, right: 10, bottom: 10, left: 10 };
  const fs = thermal ? Math.min(t.fontSize ?? 11, 10) : (t.fontSize ?? 11);
  const font = t.fontFamily ?? 'Segoe UI';
  const on = (k: string) => t.columns?.[k] !== false;
  const showBC = t.showBrandColor !== false;
  const s = d.sale;
  const sub = (i: InvoiceItem) => [showBC ? i.brand : '', showBC ? i.color : '', i.size].filter(Boolean).join(' · ');

  // Thermal paper is narrow: keep only what fits (name, qty, rate, amount) whatever the template says.
  const all: Col[] = [
    { key: 'sn', label: '#', cell: (_i, n) => String(n + 1) },
    { key: 'productNo', label: 'Item no.', cell: (i) => esc(i.productNo) },
    { key: 'name', label: 'Description', cell: (i) => `${esc(i.name)}${sub(i) ? `<div class="sub">${esc(sub(i))}</div>` : ''}${thermal && i.hsn ? '' : ''}` },
    { key: 'hsn', label: 'HSN', cell: (i) => esc(i.hsn) },
    { key: 'qty', label: 'Qty', right: true, cell: (i) => `${qtyText(i.qtyMilli)}${i.unit ? ` ${esc(i.unit)}` : ''}` },
    { key: 'price', label: 'Rate', right: true, cell: (i) => inr(i.unitPrice) },
    { key: 'discount', label: 'Disc.', right: true, cell: (i) => (i.discount ? inr(i.discount) : '') },
    { key: 'gstRate', label: 'GST', right: true, cell: (i) => rate(i.gstRateBp) },
    { key: 'amount', label: 'Amount', right: true, cell: (i) => inr(i.total) },
  ];
  // brand and colour are shown under the product name, so they have no column of their own
  const cols = all.filter((c) => (thermal ? ['name', 'qty', 'price', 'amount'].includes(c.key) : on(c.key)) && !(c.key === 'productNo' && thermal));

  const b = s.buyerSnapshot ?? {};
  const pos = s.placeOfSupply ? `${stateName(s.placeOfSupply)} (${s.placeOfSupply})` : '';
  const cancelled = s.status === 'cancelled';

  const byRate = new Map<number, { taxable: number; cgst: number; sgst: number; igst: number }>();
  for (const i of d.items) {
    const r = byRate.get(i.gstRateBp) ?? { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    r.taxable += i.taxable; r.cgst += i.cgst; r.sgst += i.sgst; r.igst += i.igst;
    byRate.set(i.gstRateBp, r);
  }
  const taxHead = s.interState ? '<th class="r">IGST</th>' : '<th class="r">CGST</th><th class="r">SGST</th>';

  const logo = t.logo && IMG.test(t.logo) ? `<img class="logo" src="${t.logo}" alt="">` : '';
  const sign = t.signatureImage && IMG.test(t.signatureImage) ? `<img class="sign" src="${t.signatureImage}" alt="">` : '<div class="sign-space"></div>';
  const upi = d.payment?.upiId ? `<div>UPI: ${esc(d.payment.upiId)}</div>` : '';
  const bank = d.payment?.accountNo ? `<div>Bank: ${esc(d.payment.bankName)} · A/c ${esc(d.payment.accountNo)} · IFSC ${esc(d.payment.ifsc)}</div>` : '';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(s.invoiceNo)}</title><style>
@page { size: ${paper.css}; margin: ${thermal ? Math.min(m.top, 3) : m.top}mm ${thermal ? Math.min(m.right, 3) : m.right}mm ${thermal ? Math.min(m.bottom, 3) : m.bottom}mm ${thermal ? Math.min(m.left, 3) : m.left}mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: "${esc(font)}", "Segoe UI", Arial, sans-serif; font-size: ${fs}pt; color: #111; line-height: 1.35; }
@media screen { html { background: #e5e7eb; } .page { ${paper.widthMm ? `width: ${paper.widthMm}mm;` : ''} margin: 12px auto; background: #fff; padding: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm; box-shadow: 0 1px 6px rgba(0,0,0,.25); position: relative; } }
@media print { .page { width: auto; padding: 0; position: relative; } }
.head { display: flex; gap: 10px; align-items: center; justify-content: ${thermal ? 'center' : 'flex-start'}; ${thermal ? 'text-align: center; flex-direction: column;' : ''} }
.logo { max-height: ${thermal ? 40 : 70}px; max-width: ${thermal ? 120 : 160}px; object-fit: contain; }
h1 { font-size: ${fs + 6}pt; margin: 0 0 2px; } .title { text-align: center; font-weight: 700; letter-spacing: .08em; margin: 8px 0; font-size: ${fs + 2}pt; }
.muted, .sub { color: #555; } .sub { font-size: ${Math.max(fs - 2, 6)}pt; }
.meta { display: flex; justify-content: space-between; gap: 12px; margin: 6px 0; ${thermal ? 'flex-direction: column;' : ''} }
.box { border: 1px solid #999; padding: 6px 8px; flex: 1; }
table { width: 100%; border-collapse: collapse; margin: 8px 0; }
th, td { padding: 3px 5px; text-align: left; vertical-align: top; border-bottom: 1px solid #ccc; }
thead th { border-top: 1px solid #333; border-bottom: 1px solid #333; background: #f3f4f6; }
.r { text-align: right; } .totals { margin-left: auto; width: ${thermal ? '100%' : '55%'}; } .totals td { border: 0; padding: 2px 5px; }
.grand td { border-top: 1px solid #333; border-bottom: 1px solid #333; font-weight: 700; font-size: ${fs + 2}pt; }
.words { margin: 6px 0; font-style: italic; } .foot { display: flex; justify-content: space-between; gap: 12px; margin-top: 14px; align-items: flex-end; ${thermal ? 'flex-direction: column; align-items: stretch;' : ''} }
.sign { max-height: 60px; } .sign-space { height: 44px; } .right { text-align: right; } small { color: #555; }
.watermark { position: absolute; top: 40%; left: 10%; right: 10%; text-align: center; font-size: 64pt; font-weight: 700; color: rgba(200,0,0,.18); transform: rotate(-25deg); pointer-events: none; }
</style></head><body><div class="page">
${cancelled ? '<div class="watermark">CANCELLED</div>' : ''}
<div class="head">${logo}<div><h1>${esc(d.shop.shopName)}</h1>
<div>${nl(d.shop.address)}</div>
<div>GSTIN: ${esc(d.shop.gstin)}</div>
<div class="muted">${[d.shop.mobile && `Mobile: ${esc(d.shop.mobile)}`, d.shop.phone && `Phone: ${esc(d.shop.phone)}`, d.shop.email && esc(d.shop.email)].filter(Boolean).join(' · ')}</div>
${t.header ? `<div>${nl(t.header)}</div>` : ''}</div></div>
<div class="title">${esc(t.title ?? 'TAX INVOICE')}</div>
<div class="meta"><div class="box"><div><strong>Invoice no:</strong> ${esc(s.invoiceNo)}</div><div><strong>Date:</strong> ${dmy(s.date)}</div>${pos ? `<div><strong>Place of supply:</strong> ${esc(pos)}</div>` : ''}</div>
${t.showCustomerDetails !== false ? `<div class="box"><div class="muted">Bill to</div><div><strong>${esc(b.name ?? 'Walk-in customer')}</strong></div>${b.address ? `<div>${nl(b.address)}</div>` : ''}${b.gstin ? `<div>GSTIN: ${esc(b.gstin)}</div>` : ''}${b.mobile ? `<div>Mobile: ${esc(b.mobile)}</div>` : ''}</div>` : ''}</div>
<table><thead><tr>${cols.map((c) => `<th class="${c.right ? 'r' : ''}">${c.label}</th>`).join('')}</tr></thead>
<tbody>${d.items.map((i, n) => `<tr>${cols.map((c) => `<td class="${c.right ? 'r' : ''}">${c.cell(i, n)}</td>`).join('')}</tr>`).join('')}</tbody></table>
${t.showGstBreakup !== false ? `<table><thead><tr><th>GST rate</th><th class="r">Taxable</th>${taxHead}</tr></thead><tbody>${[...byRate].sort((a, b2) => a[0] - b2[0]).map(([r, v]) => `<tr><td>${rate(r)}</td><td class="r">${inr(v.taxable)}</td>${s.interState ? `<td class="r">${inr(v.igst)}</td>` : `<td class="r">${inr(v.cgst)}</td><td class="r">${inr(v.sgst)}</td>`}</tr>`).join('')}</tbody></table>` : ''}
<table class="totals"><tbody>
<tr><td>Subtotal</td><td class="r">${inr(s.subtotal)}</td></tr>
${s.discount ? `<tr><td>Discount</td><td class="r">- ${inr(s.discount)}</td></tr>` : ''}
<tr><td>Taxable amount</td><td class="r">${inr(s.taxable)}</td></tr>
${s.interState ? `<tr><td>IGST</td><td class="r">${inr(s.igst)}</td></tr>` : `<tr><td>CGST</td><td class="r">${inr(s.cgst)}</td></tr><tr><td>SGST</td><td class="r">${inr(s.sgst)}</td></tr>`}
${s.roundOff ? `<tr><td>Round off</td><td class="r">${s.roundOff > 0 ? '' : '-'} ${inr(Math.abs(s.roundOff))}</td></tr>` : ''}
<tr class="grand"><td>Total</td><td class="r">₹ ${inr(s.grandTotal)}</td></tr>
<tr><td>Received${s.payments?.length ? ` (${s.payments.map((p) => MODE[p.mode] ?? p.mode).join(', ')})` : ''}</td><td class="r">${inr(s.paid)}</td></tr>
${s.balance ? `<tr><td><strong>Balance due</strong></td><td class="r"><strong>${inr(s.balance)}</strong></td></tr>` : ''}
</tbody></table>
<div class="words">${esc(rupeesInWords(s.grandTotal))}</div>
${s.remarks ? `<div><small>${nl(s.remarks)}</small></div>` : ''}
${upi || bank ? `<div><small>${upi}${bank}</small></div>` : ''}
${t.terms ? `<div style="margin-top:8px"><strong>Terms and conditions</strong><div><small>${nl(t.terms)}</small></div></div>` : ''}
<div class="foot"><div>${t.footer ? nl(t.footer) : ''}</div><div class="right"><div>For ${esc(d.shop.shopName)}</div>${sign}<div>${esc(t.signatoryText ?? 'Authorised Signatory')}</div></div></div>
</div></body></html>`;
}
