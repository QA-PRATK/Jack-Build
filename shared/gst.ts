import { lineAmount, percentOf } from './money';

export interface LineInput {
  qtyMilli: number;   // quantity in thousandths
  unitPrice: number;  // paise (GST-inclusive when `inclusive` is true)
  discount: number;   // paise, whole-line discount
  gstRateBp: number;  // 1800 = 18%
  inclusive: boolean;
}

export interface LineResult {
  gross: number;      // qty × price, before discount
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  gst: number;
  total: number;
}

/** Calculates one invoice line. The result always satisfies taxable + gst === total. */
export function calcLine(l: LineInput, interState: boolean): LineResult {
  const gross = lineAmount(l.qtyMilli, l.unitPrice);
  const net = gross - l.discount;
  let taxable: number;
  let gst: number;

  if (l.inclusive) {
    taxable = Math.round((net * 10000) / (10000 + l.gstRateBp));
    gst = net - taxable; // guarantees total === net
  } else {
    taxable = net;
    gst = percentOf(taxable, l.gstRateBp);
  }

  const total = taxable + gst;
  if (interState) return { gross, taxable, cgst: 0, sgst: 0, igst: gst, gst, total };
  const cgst = Math.floor(gst / 2);
  const sgst = gst - cgst; // no paisa lost
  return { gross, taxable, cgst, sgst, igst: 0, gst, total };
}

export interface DocTotals {
  subtotal: number; discount: number; taxable: number;
  cgst: number; sgst: number; igst: number; gst: number;
  roundOff: number; grandTotal: number;
}

/** Sums line results and applies rupee round-off. */
export function calcDocument(lines: LineInput[], interState: boolean): { lines: LineResult[]; totals: DocTotals } {
  const results = lines.map((l) => calcLine(l, interState));
  const sum = (f: (r: LineResult) => number) => results.reduce((a, r) => a + f(r), 0);
  const total = sum((r) => r.total);
  const rounded = Math.round(total / 100) * 100;
  return {
    lines: results,
    totals: {
      subtotal: sum((r) => r.gross),
      discount: lines.reduce((a, l) => a + l.discount, 0),
      taxable: sum((r) => r.taxable),
      cgst: sum((r) => r.cgst), sgst: sum((r) => r.sgst), igst: sum((r) => r.igst), gst: sum((r) => r.gst),
      roundOff: rounded - total,
      grandTotal: rounded,
    },
  };
}

/** Inter-state when the first two digits (state code) of the GSTINs differ. */
export const isInterState = (shopGstin: string, buyerGstin?: string | null): boolean =>
  !!buyerGstin && buyerGstin.length >= 2 && shopGstin.slice(0, 2) !== buyerGstin.slice(0, 2);

/**
 * Place of supply for a sale: the buyer's GSTIN state if they have one, otherwise the state chosen on the
 * invoice, otherwise the shop's own state (a normal local retail sale).
 */
export const placeOfSupply = (shopStateCode: string, buyerGstin?: string | null, chosenState?: string | null): string =>
  (buyerGstin && buyerGstin.length >= 2 ? buyerGstin.slice(0, 2) : chosenState) || shopStateCode;
