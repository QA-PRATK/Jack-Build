import { calcDocument } from './gst';
import type { InvoiceData } from './invoice';

/** Example invoice used for the live preview in the template designer. */
export function sampleInvoice(shop: { shopName: string; gstin: string; address: string; mobile?: string; phone?: string; email?: string }, interState = false): InvoiceData {
  const lines = [
    { productNo: 'SH-001', name: 'Cotton Shirt', brand: 'Urban', color: 'Blue', size: 'M', hsn: '6205', unit: 'PCS', qtyMilli: 2000, unitPrice: 79900, discount: 5000, gstRateBp: 500 },
    { productNo: 'JN-010', name: 'Slim Fit Jeans', brand: 'Denimo', color: 'Black', size: '32', hsn: '6203', unit: 'PCS', qtyMilli: 1000, unitPrice: 159900, discount: 0, gstRateBp: 1200 },
  ];
  const { lines: calc, totals } = calcDocument(lines.map((l) => ({ ...l, inclusive: false })), interState);
  return {
    shop,
    sale: {
      invoiceNo: 'INV/2026-27/00001', date: new Date(), interState, placeOfSupply: interState ? '27' : shop.gstin.slice(0, 2), ...totals,
      paid: 100000, balance: totals.grandTotal - 100000, payments: [{ mode: 'upi', amount: 100000 }],
      buyerSnapshot: { name: 'Local Retail Store', gstin: '24ABCDE5678G1Z3', address: 'Adajan, Surat', mobile: '9898000003' },
    },
    items: lines.map((l, i) => ({ ...l, taxable: calc[i].taxable, cgst: calc[i].cgst, sgst: calc[i].sgst, igst: calc[i].igst, total: calc[i].total })),
    payment: { upiId: 'shop@upi' },
  };
}
