import { describe, it, expect } from 'vitest';
import { calcLine, calcDocument, isInterState } from './gst';

const base = { qtyMilli: 1000, discount: 0 };

describe('GST', () => {
  it('exclusive 18%: ₹1000 → ₹1180 (CGST+SGST)', () => {
    const r = calcLine({ ...base, unitPrice: 100000, gstRateBp: 1800, inclusive: false }, false);
    expect(r).toMatchObject({ taxable: 100000, cgst: 9000, sgst: 9000, igst: 0, total: 118000 });
  });
  it('inclusive 18%: ₹1180 → taxable ₹1000', () => {
    const r = calcLine({ ...base, unitPrice: 118000, gstRateBp: 1800, inclusive: true }, false);
    expect(r.taxable).toBe(100000);
    expect(r.total).toBe(118000);
  });
  it('inter-state puts all GST in IGST', () => {
    const r = calcLine({ ...base, unitPrice: 100000, gstRateBp: 1200, inclusive: false }, true);
    expect(r).toMatchObject({ cgst: 0, sgst: 0, igst: 12000, total: 112000 });
  });
  it('odd paisa GST splits without loss', () => {
    const r = calcLine({ ...base, unitPrice: 10101, gstRateBp: 500, inclusive: false }, false);
    expect(r.cgst + r.sgst).toBe(505);
  });
  it('applies discount before tax', () => {
    const r = calcLine({ qtyMilli: 2000, unitPrice: 50000, discount: 10000, gstRateBp: 1800, inclusive: false }, false);
    expect(r.taxable).toBe(90000);
    expect(r.gst).toBe(16200);
  });
  it('document totals round off to whole rupees and reconcile', () => {
    const { totals } = calcDocument([
      { qtyMilli: 3000, unitPrice: 3333, discount: 0, gstRateBp: 1800, inclusive: false },
      { qtyMilli: 1000, unitPrice: 1999, discount: 0, gstRateBp: 500, inclusive: false },
    ], false);
    expect(totals.grandTotal % 100).toBe(0);
    expect(totals.taxable + totals.gst + totals.roundOff).toBe(totals.grandTotal);
    expect(totals.cgst + totals.sgst).toBe(totals.gst);
  });
  it('detects inter-state from GSTIN state codes', () => {
    expect(isInterState('24ABCDE1234F1Z5', '27PQRST5678L1Z2')).toBe(true);
    expect(isInterState('24ABCDE1234F1Z5', '24PQRST5678L1Z2')).toBe(false);
    expect(isInterState('24ABCDE1234F1Z5', undefined)).toBe(false);
  });
});
