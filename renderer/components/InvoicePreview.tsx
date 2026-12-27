import { renderInvoiceHtml, InvoiceData } from '../../shared/invoice';

/** Draws an invoice exactly as it will print. The invoice HTML has no scripts, and the frame is sandboxed. */
export function InvoicePreview({ data, height = 640 }: { data: InvoiceData; height?: number }) {
  return <iframe title="Invoice preview" sandbox="" srcDoc={renderInvoiceHtml(data)} className="w-full rounded-md border border-slate-300 bg-slate-200 dark:border-ink-600" style={{ height }} />;
}
