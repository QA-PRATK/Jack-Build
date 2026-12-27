export interface ReturnableLine {
  qtyMilli: number; taxable: number; cgst: number; sgst: number; igst: number;
  returnedQtyMilli?: number; returnedTaxable?: number; returnedCgst?: number; returnedSgst?: number; returnedIgst?: number;
}
export interface ReturnValue { taxable: number; cgst: number; sgst: number; igst: number; gst: number; total: number }

export const remainingQty = (l: ReturnableLine) => l.qtyMilli - (l.returnedQtyMilli ?? 0);

/**
 * Value of returning `qty` of an invoice line, in proportion to what was charged.
 * Returning everything that is left gives exactly what is left, so many partial returns never add up
 * to more (or less) than the line's original taxable value and GST.
 */
export function returnLineValue(l: ReturnableLine, qty: number): ReturnValue {
  const remaining = remainingQty(l);
  if (!Number.isInteger(qty) || qty <= 0 || qty > remaining) throw new Error('Return quantity is more than what was sold');
  const part = (total: number, returned = 0) => (qty === remaining ? total - returned : Math.min(Math.round((total * qty) / l.qtyMilli), total - returned));
  const taxable = part(l.taxable, l.returnedTaxable);
  const cgst = part(l.cgst, l.returnedCgst);
  const sgst = part(l.sgst, l.returnedSgst);
  const igst = part(l.igst, l.returnedIgst);
  const gst = cgst + sgst + igst;
  return { taxable, cgst, sgst, igst, gst, total: taxable + gst };
}

/** How a credit note value is shared between the original invoice's unpaid balance and cash going back. */
export function splitCredit(totalValue: number, docBalance: number) {
  const adjustedToDoc = Math.min(totalValue, Math.max(docBalance, 0));
  return { adjustedToDoc, remainder: totalValue - adjustedToDoc };
}
