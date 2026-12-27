export const STATUS_STYLE: Record<string, string> = {
  paid: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  partial: 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
  unpaid: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
  cancelled: 'bg-slate-200 text-slate-600 dark:bg-ink-600 dark:text-slate-300',
};
export const STATUS_LABEL: Record<string, string> = { paid: 'Paid', partial: 'Partly paid', unpaid: 'Unpaid', cancelled: 'Cancelled' };

export const PaymentBadge = ({ status }: { status: string }) => <span className={`badge ${STATUS_STYLE[status]}`}>{STATUS_LABEL[status] ?? status}</span>;

export const MODE_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', other: 'Other' };

export interface PurchaseRow {
  _id: string; entryNo: string; supplierInvoiceNo?: string; sellerId: string; seller?: { shopName: string; code: string };
  date: string; grandTotal: number; paid: number; balance: number; paymentStatus: 'paid' | 'partial' | 'unpaid'; status: 'active' | 'cancelled';
}
