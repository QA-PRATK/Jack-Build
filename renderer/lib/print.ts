import { InvoiceData, renderInvoiceHtml } from '../../shared/invoice';
import { api } from '../api/client';

export type InvoiceBundle = InvoiceData & { template?: (InvoiceData['template'] & { _id?: string; name?: string; paperSize?: string }) | null };

export async function loadInvoice(saleId: string, templateId?: string): Promise<InvoiceBundle> {
  const { data } = await api.get(`/sales/${saleId}/invoice`, { params: { templateId: templateId || undefined } });
  return data;
}

const paperOf = (b: InvoiceBundle) => b.template?.paperSize ?? 'A4';

/** Outside Electron (e.g. a plain browser) fall back to the browser's own print dialog. */
function browserPrint(html: string) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.srcdoc = html;
  frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 60000); };
  document.body.appendChild(frame);
}

/** Prints straight to the printer chosen in Settings, or opens the print dialog if none is chosen. */
export async function printInvoice(bundle: InvoiceBundle): Promise<void> {
  const html = renderInvoiceHtml(bundle);
  if (!window.desktop) return browserPrint(html);
  const { data: settings } = await api.get('/settings');
  const result = await window.desktop.printHtml(html, paperOf(bundle), settings?.printer?.name || undefined);
  if (!result.ok && result.reason && result.reason !== 'cancelled') throw new Error(`Printing failed: ${result.reason}`);
}

/** Returns the saved file path, or undefined if the person cancelled. */
export async function saveInvoicePdf(bundle: InvoiceBundle): Promise<string | undefined> {
  const html = renderInvoiceHtml(bundle);
  if (!window.desktop) { browserPrint(html); return undefined; } // the browser's dialog offers "Save as PDF"
  const r = await window.desktop.savePdf(html, paperOf(bundle), bundle.sale.invoiceNo);
  return r.saved ? r.path : undefined;
}

// ---------- reports ----------
/** Prints a report page (A4; wide reports switch themselves to landscape). */
export async function printReport(html: string, landscape: boolean): Promise<void> {
  if (!window.desktop) return browserPrint(html);
  const { data: settings } = await api.get('/settings');
  const r = await window.desktop.printHtml(html, 'A4', settings?.printer?.name || undefined, landscape);
  if (!r.ok && r.reason && r.reason !== 'cancelled') throw new Error(`Printing failed: ${r.reason}`);
}

export async function saveReportPdf(html: string, name: string, landscape: boolean): Promise<string | undefined> {
  if (!window.desktop) { browserPrint(html); return undefined; }
  const r = await window.desktop.savePdf(html, 'A4', name, landscape);
  return r.saved ? r.path : undefined;
}

/** Saves downloaded bytes (such as an Excel file) with a Save dialog, or as a normal browser download. */
export async function saveBytes(bytes: ArrayBuffer, name: string, ext: 'xlsx' | 'pdf' | 'sbbackup', mime: string): Promise<string | undefined> {
  if (window.desktop) { const r = await window.desktop.saveFile(new Uint8Array(bytes), name, ext); return r.saved ? r.path : undefined; }
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = `${name}.${ext}`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return undefined;
}
