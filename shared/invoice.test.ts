import { describe, expect, it } from 'vitest';
import { renderInvoiceHtml } from './invoice';
import { sampleInvoice } from './invoiceSample';

const shop = { shopName: 'Demo Garments', gstin: '24ABCDE1234F1Z5', address: '12 Market Road, Surat', mobile: '9876543210' };

describe('invoice HTML', () => {
  it('shows the shop, invoice, totals, GST split and amount in words', () => {
    const d = sampleInvoice(shop);
    const html = renderInvoiceHtml(d);
    expect(html).toContain('Demo Garments');
    expect(html).toContain('INV/2026-27/00001');
    expect(html).toContain('CGST');
    expect(html).not.toContain('IGST');
    expect(html).toContain('TAX INVOICE');
    expect(html).toContain('Balance due');
    expect(html).toMatch(/Rupees .* Only/);
    expect(html).toContain('size: A4');
  });
  it('shows IGST for inter-state invoices', () => {
    const html = renderInvoiceHtml(sampleInvoice(shop, true));
    expect(html).toContain('IGST');
    expect(html).not.toContain('>SGST<');
  });
  it('never lets product or customer text inject markup', () => {
    const d = sampleInvoice(shop);
    d.items[0].name = '<script>alert(1)</script>';
    d.sale.buyerSnapshot = { name: '"><img src=x onerror=alert(1)>' };
    d.template = { logo: 'javascript:alert(1)', signatureImage: 'data:text/html;base64,AAAA' };
    const html = renderInvoiceHtml(d);
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('text/html;base64');
    expect(html).toContain('&lt;script&gt;');
  });
  it('follows the template: hidden columns, hidden sections, custom text, paper size', () => {
    const d = sampleInvoice(shop);
    d.template = { paperSize: 'A5', title: 'BILL OF SUPPLY', columns: { hsn: false, discount: false }, showGstBreakup: false, showCustomerDetails: false, showBrandColor: false, terms: 'No returns after 7 days', footer: 'Thank you', signatoryText: 'Manager' };
    const html = renderInvoiceHtml(d);
    expect(html).toContain('size: A5');
    expect(html).toContain('BILL OF SUPPLY');
    expect(html).not.toContain('>HSN</th>');
    expect(html).not.toContain('>Disc.</th>');
    expect(html).not.toContain('GST rate');
    expect(html).not.toContain('Bill to');
    expect(html).not.toContain('Urban');
    expect(html).toContain('No returns after 7 days');
    expect(html).toContain('Manager');
  });
  it('fits thermal paper: narrow page, only the essential columns', () => {
    const d = sampleInvoice(shop);
    d.template = { paperSize: 'THERMAL_80' };
    const html = renderInvoiceHtml(d);
    expect(html).toContain('size: 80mm auto');
    expect(html).toContain('>Description</th>');
    expect(html).not.toContain('>HSN</th>');
    expect(renderInvoiceHtml({ ...d, template: { paperSize: 'THERMAL_58' } })).toContain('size: 58mm auto');
  });
  it('marks cancelled invoices and walk-in customers', () => {
    const d = sampleInvoice(shop);
    d.sale.status = 'cancelled';
    d.sale.buyerSnapshot = undefined;
    const html = renderInvoiceHtml(d);
    expect(html).toContain('CANCELLED');
    expect(html).toContain('Walk-in customer');
  });
});
