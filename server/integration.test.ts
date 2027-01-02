/**
 * End-to-end tests against a REAL MongoDB replica set (needed for transactions).
 * Skipped unless MONGO_URI is set, e.g.:
 *   MONGO_URI="mongodb://127.0.0.1:27018/?replicaSet=rs0" npm test
 * Each run uses its own throw-away database and drops it at the end.
 */
import mongoose from 'mongoose';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const BASE = process.env.MONGO_URI;
const PORT = 4961;
const api = `http://127.0.0.1:${PORT}/api`;

async function call(method: string, path: string, token?: string, body?: unknown) {
  const res = await fetch(api + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

const shopInput = (code: string, email: string) => ({
  ownerName: 'Owner ' + code, shopCode: code, shopName: 'Shop ' + code, gstin: '24ABCDE1234F1Z5', address: '12 Market Road, Surat',
  mobile: '9876543210', email, password: 'Secret123', confirmPassword: 'Secret123',
});
const party = (over: object = {}) => ({ shopName: 'Local Store', mobile: '9898000003', creditLimit: 10000000, openingBalance: 0, ...over });
const product = (over: object = {}) => ({
  productNo: 'sh-001', name: 'Cotton Shirt', brand: 'Urban', color: 'Blue', size: 'M', unit: 'PCS', hsn: '6205',
  gstRateBp: 500, purchasePrice: 45000, sellingPrice: 79900, minStockMilli: 10000, openingStockMilli: 25000, ...over,
});

describe.skipIf(!BASE)('API integration (real MongoDB)', () => {
  let server: Server;
  let dbName: string;
  let A = '', B = '';

  beforeAll(async () => {
    dbName = `shopbilling_test_${Date.now()}`;
    process.env.APP_DATA_DIR = `/tmp/${dbName}`;
    const uri = BASE!.replace(/\/(\?|$)/, `/${dbName}$1`);
    const { startApiServer } = await import('./app');
    server = await startApiServer(uri, PORT, { scheduler: false, rateLimit: false });

    expect((await call('POST', '/auth/register', undefined, shopInput('1001', 'a@shop.test'))).status).toBe(201);
    expect((await call('POST', '/auth/register', undefined, shopInput('1002', 'b@shop.test'))).status).toBe(201);
    A = (await call('POST', '/auth/login', undefined, { email: 'a@shop.test', password: 'Secret123' })).body.token;
    B = (await call('POST', '/auth/login', undefined, { email: 'b@shop.test', password: 'Secret123' })).body.token;
    // make sure unique indexes exist before the duplicate checks below
    for (const m of Object.values(mongoose.models)) await m.init();
  }, 60000);

  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await new Promise((r) => server?.close(r));
    await mongoose.disconnect();
  });

  describe('auth', () => {
    it('rejects a duplicate shop ID and duplicate email', async () => {
      expect((await call('POST', '/auth/register', undefined, shopInput('1001', 'new@shop.test'))).status).toBe(409);
      expect((await call('POST', '/auth/register', undefined, shopInput('1003', 'a@shop.test'))).status).toBe(409);
    });
    it('validates registration fields', async () => {
      const r = await call('POST', '/auth/register', undefined, { ...shopInput('12', 'x@shop.test'), gstin: 'BAD' });
      expect(r.status).toBe(400);
      expect(r.body.fields.shopCode).toBeTruthy();
      expect(r.body.fields.gstin).toBeTruthy();
    });
    it('rejects wrong passwords, locks after 5 attempts, and blocks anonymous access', async () => {
      await call('POST', '/auth/register', undefined, shopInput('1004', 'lock@shop.test'));
      for (let i = 0; i < 5; i++) expect((await call('POST', '/auth/login', undefined, { email: 'lock@shop.test', password: 'wrong' })).status).toBe(401);
      expect((await call('POST', '/auth/login', undefined, { email: 'lock@shop.test', password: 'Secret123' })).status).toBe(423);
      expect((await call('GET', '/buyers')).status).toBe(401);
    });
    it('keeps the shop ID and GST number fixed on update', async () => {
      const before = (await call('GET', '/auth/shop', A)).body;
      const r = await call('PUT', '/auth/shop', A, { shopName: 'Renamed', address: '99 New Road, Surat', mobile: '9876543210', email: 'a@shop.test', shopCode: '9999', gstin: '27ABCDE1234F1Z5' });
      expect(r.body.shopName).toBe('Renamed');
      expect(r.body.shopCode).toBe(before.shopCode);
      expect(r.body.gstin).toBe(before.gstin);
    });
  });

  describe('customers and suppliers', () => {
    let buyerId = '';
    it('assigns the next free 4-digit ID and ignores IDs already in use', async () => {
      const first = await call('POST', '/buyers', A, party());
      expect(first.status).toBe(201);
      buyerId = first.body._id;
      expect(first.body.code).toMatch(/^\d{4}$/);
      const second = await call('POST', '/buyers', A, party({ shopName: 'Second Store' }));
      expect(Number(second.body.code)).toBe(Number(first.body.code) + 1);
      expect((await call('POST', '/buyers', A, party({ code: first.body.code }))).status).toBe(409);
    });
    it('searches by name, ID, mobile and GST number', async () => {
      await call('POST', '/buyers', A, party({ shopName: 'GST Trader', gstin: '27PQRST5678L1Z2', mobile: '9811111111' }));
      for (const q of ['GST Trad', '9811111', '27PQRST']) {
        const r = await call('GET', `/buyers?q=${encodeURIComponent(q)}`, A);
        expect(r.body.items.map((x: any) => x.shopName)).toContain('GST Trader');
      }
      const byCode = await call('GET', `/buyers?q=${(await call('GET', `/buyers/${buyerId}`, A)).body.code}`, A);
      expect(byCode.body.total).toBeGreaterThanOrEqual(1);
    });
    it("never shows or touches another shop's records", async () => {
      expect((await call('GET', '/buyers', B)).body.total).toBe(0);
      expect((await call('GET', `/buyers/${buyerId}`, B)).status).toBe(404);
      expect((await call('PUT', `/buyers/${buyerId}`, B, party({ shopName: 'Hijack' }))).status).toBe(404);
      expect((await call('DELETE', `/buyers/${buyerId}`, B)).status).toBe(404);
      // the same 4-digit ID is fine in a different shop
      expect((await call('POST', '/buyers', B, party({ code: '1001' }))).status).toBe(201);
    });
    it('flags credit usage and keeps outstanding in step with the opening balance', async () => {
      const near = await call('POST', '/buyers', A, party({ shopName: 'Near Limit', creditLimit: 100000, openingBalance: 85000 }));
      expect(near.body.outstanding).toBe(85000);
      expect(near.body.creditStatus).toBe('near');
      const over = await call('PUT', `/buyers/${near.body._id}`, A, party({ shopName: 'Near Limit', creditLimit: 100000, openingBalance: 120000 }));
      expect(over.body.outstanding).toBe(120000);
      expect(over.body.creditStatus).toBe('exceeded');
    });
    it('builds a ledger and refuses to delete a customer who has transactions', async () => {
      const { Sale, CustomerPayment, Shop } = await import('./models');
      const shop: any = await Shop.findOne({ shopCode: '1001' });
      const c = (await call('POST', '/buyers', A, party({ shopName: 'Ledger Customer', openingBalance: 10000 }))).body;

      // an empty customer can be deleted
      const tmp = (await call('POST', '/buyers', A, party({ shopName: 'Temp' }))).body;
      expect((await call('DELETE', `/buyers/${tmp._id}`, A)).status).toBe(200);

      await Sale.create({ shopId: shop._id, invoiceNo: 'INV/T/1', date: new Date('2026-04-02'), buyerId: c._id, grandTotal: 118000, paidAtBilling: 18000, paid: 18000, balance: 100000 });
      await Sale.create({ shopId: shop._id, invoiceNo: 'INV/T/2', date: new Date('2026-04-03'), buyerId: c._id, grandTotal: 50000, paid: 0, balance: 50000, status: 'cancelled' });
      await CustomerPayment.create({ shopId: shop._id, receiptNo: 'T-RCP-1', buyerId: c._id, date: new Date('2026-04-05'), amount: 40000, mode: 'upi' });

      const l = (await call('GET', `/buyers/${c._id}/ledger`, A)).body;
      expect(l.openingBalance).toBe(10000);
      expect(l.closingBalance).toBe(10000 + 118000 - 18000 - 40000);
      expect(l.entries.find((e: any) => e.ref === 'INV/T/2').charge).toBe(0);
      expect((await call('GET', `/buyers/${c._id}/documents`, A)).body).toHaveLength(2);
      expect((await call('GET', `/buyers/${c._id}/payments`, A)).body).toHaveLength(1);

      const del = await call('DELETE', `/buyers/${c._id}`, A);
      expect(del.status).toBe(409);
      expect((await call('PATCH', `/buyers/${c._id}/active`, A, { isActive: false })).body.isActive).toBe(false);
      expect((await call('GET', '/buyers?status=active&q=Ledger', A)).body.total).toBe(0);
      expect((await call('GET', '/buyers?status=inactive&q=Ledger', A)).body.total).toBe(1);
    });
    it('manages suppliers the same way', async () => {
      const s = await call('POST', '/sellers', A, party({ shopName: 'Textile Traders', gstin: '24PQRST5678L1Z2' }));
      expect(s.status).toBe(201);
      expect(s.body.stateCode).toBe('24');
      expect((await call('GET', `/sellers/${s.body._id}/ledger`, A)).body.entries).toEqual([]);
    });
    it('lets staff read but not change records', async () => {
      const { Owner, Shop } = await import('./models');
      const bcrypt = (await import('bcryptjs')).default;
      const shop: any = await Shop.findOne({ shopCode: '1001' });
      await Owner.create({ shopId: shop._id, name: 'Staff', email: 'staff@shop.test', mobile: '9876543211', passwordHash: await bcrypt.hash('Secret123', 4), role: 'staff' });
      const t = (await call('POST', '/auth/login', undefined, { email: 'staff@shop.test', password: 'Secret123' })).body.token;
      expect((await call('GET', '/buyers', t)).status).toBe(200);
      expect((await call('POST', '/buyers', t, party())).status).toBe(403);
      expect((await call('POST', '/products', t, product())).status).toBe(403);
    });
  });

  describe('products and stock', () => {
    let p: any;
    it('creates a product with opening stock and a matching stock ledger entry', async () => {
      const r = await call('POST', '/products', A, product());
      expect(r.status).toBe(201);
      p = r.body;
      expect(p.productNo).toBe('SH-001');
      expect(p.stockMilli).toBe(25000);
      const h = (await call('GET', `/products/${p._id}/stock-history`, A)).body;
      expect(h).toHaveLength(1);
      expect(h[0]).toMatchObject({ type: 'opening', qtyMilli: 25000, balanceAfterMilli: 25000 });
    });
    it('blocks duplicate product numbers for the same color and size, but allows other variants', async () => {
      expect((await call('POST', '/products', A, product())).status).toBe(409);
      expect((await call('POST', '/products', A, product({ color: 'White', openingStockMilli: 0 }))).status).toBe(201);
      expect((await call('POST', '/products', B, product())).status).toBe(201); // other shop
    });
    it('records price history and never lets an edit change stock', async () => {
      const r = await call('PUT', `/products/${p._id}`, A, product({ sellingPrice: 89900, openingStockMilli: 999000 }));
      expect(r.body.priceHistory).toHaveLength(2);
      expect(r.body.stockMilli).toBe(25000);
      const same = await call('PUT', `/products/${p._id}`, A, product({ sellingPrice: 89900 }));
      expect(same.body.priceHistory).toHaveLength(2); // unchanged prices add nothing
    });
    it('reports low stock and searches by color', async () => {
      const low = await call('POST', '/products', A, product({ productNo: 'JN-010', name: 'Jeans', color: 'Black', openingStockMilli: 4000 }));
      expect(low.body.lowStock).toBe(true);
      const list = await call('GET', '/products?lowStock=true', A);
      // the White shirt variant (0 in stock, minimum 10) is low too; the 20-in-stock Blue one is not
      expect(list.body.items.map((x: any) => `${x.productNo}/${x.color}`)).toEqual(['JN-010/Black', 'SH-001/White']);
      expect((await call('GET', '/products/meta', A)).body.lowStockCount).toBe(2);
      expect((await call('GET', '/products?q=black', A)).body.total).toBe(1);
    });
    it('applyStock refuses to oversell, and a failed transaction rolls everything back', async () => {
      const { withTransaction } = await import('./config/db');
      const { applyStock } = await import('./modules/inventory/stock');
      const { Product, StockTransaction, Shop } = await import('./models');
      const shop: any = await Shop.findOne({ shopCode: '1001' });
      const before: any = await Product.findById(p._id).lean();

      await expect(withTransaction(async (s) => {
        await applyStock(s, String(shop._id), p._id, -5000, 'sale');          // fine: 25 → 20
        await applyStock(s, String(shop._id), p._id, -999000, 'sale');        // fails: not enough stock
      })).rejects.toThrow('Not enough stock');

      const after: any = await Product.findById(p._id).lean();
      expect(after.stockMilli).toBe(before.stockMilli);                       // first deduction was rolled back
      expect(await StockTransaction.countDocuments({ productId: p._id, type: 'sale' })).toBe(0);

      await withTransaction((s) => applyStock(s, String(shop._id), p._id, -5000, 'sale'));
      expect(((await Product.findById(p._id).lean()) as any).stockMilli).toBe(20000);
      await expect(withTransaction((s) => applyStock(s, String(B), p._id, -1000, 'sale'))).rejects.toThrow(); // wrong shop
    });
  });

  describe('purchases', () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    let S1: any, S2: any, P1: any, P2: any, P3: any;
    const line = (p: any, qtyMilli: number, unitPrice: number, gstRateBp = p.gstRateBp) => ({ productId: p._id, qtyMilli, unitPrice, gstRateBp });
    const buy = (over: object = {}, token = A) => call('POST', '/purchases', token, {
      sellerId: S1._id, date: today, priceMode: 'exclusive', paid: 0, items: [line(P1, 10000, 45000)], ...over,
    });
    const stockOf = async (p: any) => (await call('GET', `/products/${p._id}`, A)).body.stockMilli;
    const owed = async (s: any) => (await call('GET', `/sellers/${s._id}`, A)).body.outstanding;

    beforeAll(async () => {
      S1 = (await call('POST', '/sellers', A, party({ shopName: 'Intra Supplier', gstin: '24PQRST5678L1Z2', openingBalance: 100000, creditLimit: 5000000 }))).body;
      S2 = (await call('POST', '/sellers', A, party({ shopName: 'Inter Supplier', gstin: '27PQRST5678L1Z2' }))).body;
      P1 = (await call('POST', '/products', A, product({ productNo: 'PU-1', color: '', size: '', gstRateBp: 500, openingStockMilli: 0, minStockMilli: 0 }))).body;
      P2 = (await call('POST', '/products', A, product({ productNo: 'PU-2', color: '', size: '', gstRateBp: 1200, openingStockMilli: 0, minStockMilli: 0 }))).body;
      P3 = (await call('POST', '/products', A, product({ productNo: 'PU-3', color: '', size: '', gstRateBp: 1800, openingStockMilli: 0, minStockMilli: 0 }))).body;
    });

    it('receives goods: correct GST split, stock, supplier balance, running entry numbers', async () => {
      const { calcDocument } = await import('../shared/gst');
      const items = [line(P1, 10000, 45000), line(P2, 5500, 90001)];
      const r = await buy({ items, paid: 500000, paymentMode: 'upi', supplierInvoiceNo: 'SUP-77' });
      expect(r.status).toBe(201);
      const expected = calcDocument(items.map((i) => ({ qtyMilli: i.qtyMilli, unitPrice: i.unitPrice, discount: 0, gstRateBp: i.gstRateBp, inclusive: false })), false).totals;

      expect(r.body).toMatchObject({ interState: false, cgst: expected.cgst, sgst: expected.sgst, igst: 0, grandTotal: expected.grandTotal, paymentStatus: 'partial' });
      expect(r.body.cgst + r.body.sgst).toBe(expected.gst);
      expect(r.body.taxable + expected.gst + r.body.roundOff).toBe(r.body.grandTotal);
      expect(r.body.grandTotal % 100).toBe(0);
      expect(r.body.balance).toBe(expected.grandTotal - 500000);
      expect(r.body.items).toHaveLength(2);
      expect(r.body.entryNo).toMatch(/^PUR\/\d{4}-\d{2}\/\d{5}$/);

      expect(await stockOf(P1)).toBe(10000);
      expect(await stockOf(P2)).toBe(5500);
      expect(await owed(S1)).toBe(100000 + r.body.balance);

      // supplier ledger agrees with the stored outstanding
      const ledger = (await call('GET', `/sellers/${S1._id}/ledger`, A)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);

      const next = await buy({ items: [line(P3, 1000, 10000)], supplierInvoiceNo: 'SUP-78' });
      expect(Number(next.body.entryNo.split('/')[2])).toBe(Number(r.body.entryNo.split('/')[2]) + 1);
    });

    it('uses IGST for a supplier in another state, and handles GST-inclusive prices', async () => {
      const r = await buy({ sellerId: S2._id, items: [line(P3, 1000, 118000, 1800)], priceMode: 'inclusive', paid: 118000, paymentMode: 'cash' });
      expect(r.body).toMatchObject({ interState: true, cgst: 0, sgst: 0, igst: 18000, taxable: 100000, grandTotal: 118000, paymentStatus: 'paid', balance: 0 });
    });

    it('rejects bad input without changing anything, and does not waste an entry number', async () => {
      const stock0 = await stockOf(P1), owed0 = await owed(S1);
      const bad = [
        await buy({ items: [line(P1, 0, 45000)] }),
        await buy({ items: [] }),
        await buy({ paid: 999999999, paymentMode: 'cash' }),
        await buy({ paid: 100 }), // no payment mode
        await buy({ sellerId: '0'.repeat(24) }),
        await buy({ items: [line(P1, 1000, 45000), { productId: '0'.repeat(24), qtyMilli: 1000, unitPrice: 100, gstRateBp: 500 }] }), // 2nd line fails after 1st would apply
      ];
      expect(bad.map((x) => x.status)).toEqual([400, 400, 400, 400, 404, 404]);
      expect(await stockOf(P1)).toBe(stock0);
      expect(await owed(S1)).toBe(owed0);
      const a = await buy({ supplierInvoiceNo: 'SEQ-1' }), b = await buy({ supplierInvoiceNo: 'SEQ-2' });
      expect(Number(b.body.entryNo.split('/')[2])).toBe(Number(a.body.entryNo.split('/')[2]) + 1);
    });

    it('refuses inactive products and inactive suppliers', async () => {
      const dead = (await call('POST', '/products', A, product({ productNo: 'PU-DEAD', color: '', size: '', openingStockMilli: 0 }))).body;
      await call('PATCH', `/products/${dead._id}/active`, A, { isActive: false });
      expect((await buy({ items: [line(dead, 1000, 100)] })).status).toBe(409);
      const s = (await call('POST', '/sellers', A, party({ shopName: 'Dormant' }))).body;
      await call('PATCH', `/sellers/${s._id}/active`, A, { isActive: false });
      expect((await buy({ sellerId: s._id })).status).toBe(409);
    });

    it("blocks a repeated supplier invoice number, but frees it once the entry is cancelled", async () => {
      const first = await buy({ supplierInvoiceNo: 'DUP-1' });
      expect((await buy({ supplierInvoiceNo: 'DUP-1' })).status).toBe(409);
      expect((await buy({ sellerId: S2._id, supplierInvoiceNo: 'DUP-1' })).status).toBe(201); // different supplier
      expect((await call('POST', `/purchases/${first.body._id}/cancel`, A, { reason: 'Entered twice' })).status).toBe(200);
      expect((await buy({ supplierInvoiceNo: 'DUP-1' })).status).toBe(201);
    });

    it('edits a purchase: stock and balance follow, number stays, history is kept', async () => {
      const r = (await buy({ items: [line(P1, 10000, 45000)], paid: 0 })).body;
      const stockBefore = await stockOf(P1), owedBefore = await owed(S1);
      const e = await call('PUT', `/purchases/${r._id}`, A, { sellerId: S1._id, date: today, priceMode: 'exclusive', paid: 20000, paymentMode: 'cash', items: [line(P1, 4000, 45000)] });
      expect(e.status).toBe(200);
      expect(e.body.entryNo).toBe(r.entryNo);
      expect(e.body.items).toHaveLength(1);
      expect(await stockOf(P1)).toBe(stockBefore - 6000);
      expect(await owed(S1)).toBe(owedBefore - r.balance + e.body.balance);
      const history = (await call('GET', `/products/${P1._id}/stock-history`, A)).body;
      expect(history.some((h: any) => h.type === 'adjustment' && /Edit of/.test(h.note))).toBe(true);
      const { AuditLog } = await import('./models');
      expect(await AuditLog.countDocuments({ action: 'UPDATE_PURCHASE', entityId: r._id })).toBe(1);
    });

    it('cancels a purchase and reverses stock and the supplier balance', async () => {
      const r = (await buy({ items: [line(P2, 3000, 50000)], paid: 10000, paymentMode: 'cash' })).body;
      const stock = await stockOf(P2), due = await owed(S1);
      const c = await call('POST', `/purchases/${r._id}/cancel`, A, { reason: 'Wrong supplier' });
      expect(c.body).toMatchObject({ status: 'cancelled', cancelReason: 'Wrong supplier' });
      expect(await stockOf(P2)).toBe(stock - 3000);
      expect(await owed(S1)).toBe(due - r.balance);
      expect((await call('POST', `/purchases/${r._id}/cancel`, A, { reason: 'again' })).status).toBe(409);
      expect((await call('PUT', `/purchases/${r._id}`, A, { sellerId: S1._id, date: today, items: [line(P2, 1000, 1)] })).status).toBe(409);
      expect((await call('POST', `/purchases/${r._id}/cancel`, A, { reason: 'x' })).status).toBe(400); // reason too short
    });

    it('will not cancel or shrink a purchase whose goods were already sold', async () => {
      const { withTransaction } = await import('./config/db');
      const { applyStock } = await import('./modules/inventory/stock');
      const { Shop } = await import('./models');
      const shop: any = await Shop.findOne({ shopCode: '1001' });
      const r = (await buy({ items: [line(P3, 10000, 10000)] })).body;
      await withTransaction((s) => applyStock(s, String(shop._id), P3._id, -8000, 'sale'));
      const stock = await stockOf(P3), due = await owed(S1);

      const c = await call('POST', `/purchases/${r._id}/cancel`, A, { reason: 'Mistake' });
      expect(c.status).toBe(409);
      expect(c.body.message).toMatch(/Not enough stock/);
      expect((await call('PUT', `/purchases/${r._id}`, A, { sellerId: S1._id, date: today, items: [line(P3, 1000, 10000)] })).status).toBe(409);
      expect(await stockOf(P3)).toBe(stock);           // nothing half-applied
      expect(await owed(S1)).toBe(due);
      expect((await call('GET', `/purchases/${r._id}`, A)).body.status).toBe('active');
    });

    it('will not cancel while a payment is recorded against it', async () => {
      const { SupplierPayment, Shop } = await import('./models');
      const shop: any = await Shop.findOne({ shopCode: '1001' });
      const r = (await buy()).body;
      await SupplierPayment.create({ shopId: shop._id, receiptNo: 'T-PAY-1', sellerId: S1._id, purchaseId: r._id, date: new Date(), amount: 1000, mode: 'cash' });
      expect((await call('POST', `/purchases/${r._id}/cancel`, A, { reason: 'Mistake' })).status).toBe(409);
    });

    it('lists and filters purchases, with totals that leave cancelled ones out', async () => {
      const all = (await call('GET', '/purchases?status=all&limit=100', A)).body;
      const active = (await call('GET', '/purchases?limit=100', A)).body;
      expect(all.total).toBeGreaterThan(active.total);
      expect(active.totals.grandTotal).toBe(active.items.reduce((a: number, x: any) => a + x.grandTotal, 0));
      expect(active.items[0].seller.shopName).toBeTruthy();
      const forS2 = (await call('GET', `/purchases?sellerId=${S2._id}`, A)).body;
      expect(forS2.items.every((x: any) => x.sellerId === S2._id)).toBe(true);
      expect(forS2.totals.grandTotal).toBe(forS2.items.reduce((a: number, x: any) => a + x.grandTotal, 0));   // totals respect the supplier filter
      expect((await call('GET', '/purchases?q=Inter%20Supplier', A)).body.total).toBeGreaterThan(0);
      expect((await call('GET', '/purchases?q=SUP-77', A)).body.total).toBe(1);
      expect((await call('GET', '/purchases?paymentStatus=paid', A)).body.items.every((x: any) => x.paymentStatus === 'paid')).toBe(true);
      expect((await call('GET', `/purchases?from=${today}&to=${today}`, A)).body.total).toBe(active.total);
      expect((await call('GET', '/purchases?from=2020-01-01&to=2020-01-31', A)).body.total).toBe(0);
    });

    it("keeps shops apart and enforces roles", async () => {
      const r = (await buy()).body;
      expect((await call('GET', `/purchases/${r._id}`, B)).status).toBe(404);
      expect((await call('POST', `/purchases/${r._id}/cancel`, B, { reason: 'Hijack attempt' })).status).toBe(404);
      expect((await buy({}, B)).status).toBe(404); // shop B cannot use shop A's supplier
      expect((await call('GET', '/purchases', B)).body.total).toBe(0);
      const staff = (await call('POST', '/auth/login', undefined, { email: 'staff@shop.test', password: 'Secret123' })).body.token;
      expect((await call('GET', '/purchases', staff)).status).toBe(403);
      expect((await buy({}, staff)).status).toBe(403);
    });
  });

  describe('inventory', () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    let C = '';
    const prod: Record<string, any> = {};
    const mk = async (key: string, over: object) => { const r = await call('POST', '/products', C, product({ color: '', size: '', brand: '', category: '', minStockMilli: 0, ...over })); expect(r.status).toBe(201); prod[key] = r.body; };
    const adj = (key: string, kind: string, qtyMilli: number, reason = 'Because', token = C) => call('POST', '/inventory/adjustments', token, { productId: prod[key]._id, kind, qtyMilli, reason });
    const stockOf = async (key: string) => (await call('GET', `/products/${prod[key]._id}`, C)).body.stockMilli;

    beforeAll(async () => {
      expect((await call('POST', '/auth/register', undefined, shopInput('1005', 'c@shop.test'))).status).toBe(201);
      C = (await call('POST', '/auth/login', undefined, { email: 'c@shop.test', password: 'Secret123' })).body.token;
      await mk('x1', { productNo: 'X1', name: 'Blue Shirt', brand: 'Urban', color: 'Blue', category: 'Shirts', purchasePrice: 10000, sellingPrice: 20000, openingStockMilli: 10000, minStockMilli: 5000 });
      await mk('x2', { productNo: 'X2', name: 'Red Shirt', brand: 'Urban', color: 'Red', category: 'Shirts', purchasePrice: 5050, sellingPrice: 9998, openingStockMilli: 2500, minStockMilli: 5000 });
      await mk('x3', { productNo: 'X3', name: 'Blue Jeans', brand: 'Denimo', color: 'Blue', category: 'Jeans', purchasePrice: 30000, sellingPrice: 50000, openingStockMilli: 0 });
      await mk('x4', { productNo: 'X4', name: 'Retired', brand: 'Urban', purchasePrice: 99900, sellingPrice: 99900, openingStockMilli: 7000 });
      await mk('x5', { productNo: 'X5', name: 'Loose Item', purchasePrice: 1000, sellingPrice: 2000, openingStockMilli: 1000 });
      await call('PATCH', `/products/${prod.x4._id}/active`, C, { isActive: false });
    });

    it('summarises active stock: units, value at cost and at selling price, low and out of stock', async () => {
      const s = (await call('GET', '/inventory/summary', C)).body;
      expect(s).toEqual({ products: 4, unitsMilli: 13500, costValue: 113625, saleValue: 226995, lowStock: 1, outOfStock: 1 });
    });

    it('groups stock by brand, color and category, and drills down to the products', async () => {
      const brands = (await call('GET', '/inventory/stock?groupBy=brand', C)).body.items;
      expect(brands).toEqual([
        { name: '', products: 1, stockMilli: 1000, value: 1000, lowStock: 0 },
        { name: 'Denimo', products: 1, stockMilli: 0, value: 0, lowStock: 0 },
        { name: 'Urban', products: 2, stockMilli: 12500, value: 112625, lowStock: 1 },
      ]);
      const colors = (await call('GET', '/inventory/stock?groupBy=color', C)).body.items.map((g: any) => [g.name, g.products]);
      expect(colors).toEqual([['', 1], ['Blue', 2], ['Red', 1]]);
      const cats = (await call('GET', '/inventory/stock?groupBy=category', C)).body.items.map((g: any) => g.name);
      expect(cats).toEqual(['', 'Jeans', 'Shirts']);
      expect((await call('GET', '/inventory/stock?brand=Urban', C)).body.items.map((p: any) => p.productNo)).toEqual(['X1', 'X2']);
      expect((await call('GET', '/inventory/stock?brand=', C)).body.items.map((p: any) => p.productNo)).toEqual(['X5']); // "no brand" group
      expect((await call('GET', '/inventory/stock?color=Blue&category=Jeans', C)).body.items.map((p: any) => p.productNo)).toEqual(['X3']);
    });

    it('lists product stock with value, low/out filters, search and sorting', async () => {
      const all = (await call('GET', '/inventory/stock', C)).body;
      expect(all.items.map((p: any) => p.productNo)).toEqual(['X1', 'X2', 'X3', 'X5']); // inactive X4 left out
      expect(all.items.find((p: any) => p.productNo === 'X2')).toMatchObject({ value: 12625, lowStock: true });
      expect((await call('GET', '/inventory/stock?stock=low', C)).body.items.map((p: any) => p.productNo)).toEqual(['X2']);
      expect((await call('GET', '/inventory/stock?stock=out', C)).body.items.map((p: any) => p.productNo)).toEqual(['X3']);
      expect((await call('GET', '/inventory/stock?sort=stock', C)).body.items[0].productNo).toBe('X3');
      expect((await call('GET', '/inventory/stock?q=jeans', C)).body.total).toBe(1);
      expect((await call('GET', '/inventory/stock?status=all', C)).body.total).toBe(5);
    });

    it('adjusts stock up, down, as damaged, and by physical count, always with a reason', async () => {
      expect((await adj('x1', 'increase', 2000, 'Found in store room')).body).toMatchObject({ before: 10000, stockMilli: 12000 });
      expect((await adj('x1', 'decrease', 3000, 'Sample given away')).body.stockMilli).toBe(9000);
      expect((await adj('x1', 'damage', 1000, 'Water damage')).body.stockMilli).toBe(8000);
      expect((await adj('x1', 'count', 7500, 'Monthly count')).body).toMatchObject({ before: 8000, stockMilli: 7500 });
      expect((await adj('x1', 'count', 9000, 'Recount')).body.stockMilli).toBe(9000);
      expect(await stockOf('x1')).toBe(9000);
    });

    it('rejects bad adjustments and changes nothing', async () => {
      expect((await adj('x1', 'decrease', 500000, 'Too many')).status).toBe(409);
      expect((await adj('x1', 'count', 9000, 'Same as recorded')).status).toBe(400);
      expect((await adj('x1', 'increase', 1000, '')).status).toBe(400);
      expect((await adj('x1', 'increase', 0, 'Zero')).status).toBe(400);
      expect((await call('POST', '/inventory/adjustments', C, { productId: '0'.repeat(24), kind: 'increase', qtyMilli: 1000, reason: 'Ghost' })).status).toBe(404);
      expect(await stockOf('x1')).toBe(9000);
    });

    it('keeps adjustments inside the shop and the role', async () => {
      expect((await adj('x1', 'increase', 1000, 'Hijack', A)).status).toBe(404);          // another shop's token
      const staff = (await call('POST', '/auth/login', undefined, { email: 'staff@shop.test', password: 'Secret123' })).body.token;
      expect((await call('GET', '/inventory/summary', staff)).status).toBe(200);        // staff may look
      expect((await call('POST', '/inventory/adjustments', staff, { productId: prod.x1._id, kind: 'increase', qtyMilli: 1000, reason: 'Nope' })).status).toBe(403);
      expect((await call('GET', '/inventory/stock', A)).body.items.some((p: any) => p.productNo === 'X1')).toBe(false);
      expect(await stockOf('x1')).toBe(9000);
    });

    it('shows stock movement history with totals per type, filters and date ranges', async () => {
      const m = (await call('GET', `/inventory/movements?productId=${prod.x1._id}`, C)).body;
      expect(m.total).toBe(6);                                           // opening + 5 adjustments
      expect(m.items[0].product.productNo).toBe('X1');
      expect(m.items[0]).toMatchObject({ type: 'adjustment', qtyMilli: 1500, balanceAfterMilli: 9000 });
      expect(m.items.map((x: any) => x.type)).toContain('damage');
      expect(m.totalsByType).toMatchObject({ opening: { qtyMilli: 10000, count: 1 }, damage: { qtyMilli: -1000, count: 1 }, adjustment: { qtyMilli: 0, count: 4 } });
      expect((await call('GET', `/inventory/movements?productId=${prod.x1._id}&type=damage`, C)).body.total).toBe(1);
      expect((await call('GET', `/inventory/movements?from=${today}&to=${today}`, C)).body.total).toBe(9); // 4 opening entries (X3 starts empty) + 5 adjustments on X1
      expect((await call('GET', '/inventory/movements?from=2020-01-01&to=2020-01-31', C)).body.total).toBe(0);
      expect((await call('GET', `/inventory/movements?productId=${prod.x1._id}`, A)).body.total).toBe(0);   // other shop sees nothing
      expect((await call('GET', '/inventory/movements?type=bogus', C)).status).toBe(400);
    });

    it('verifies that every product balance equals its stock history, and catches tampering', async () => {
      expect((await call('GET', '/inventory/integrity', C)).body).toMatchObject({ ok: true, mismatches: [] });
      expect((await call('GET', '/inventory/integrity', A)).body).toMatchObject({ ok: true, mismatches: [] }); // after all purchases/edits/cancels above

      const { Product } = await import('./models');
      await Product.updateOne({ _id: prod.x2._id }, { $inc: { stockMilli: 5 } });   // bypasses the stock service on purpose
      const bad = (await call('GET', '/inventory/integrity', C)).body;
      expect(bad.ok).toBe(false);
      expect(bad.mismatches).toEqual([expect.objectContaining({ productNo: 'X2', recorded: 2505, fromHistory: 2500 })]);
    });
  });


  describe('sales billing', () => {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    let BU1: any, BU2: any, BU3: any, Q1: any, Q2: any, Q3: any, staffToken = '';
    const item = (p: any, qtyMilli: number, unitPrice: number, discount = 0) => ({ productId: p._id, qtyMilli, unitPrice, discount });
    const sell = (over: object = {}, token = A) => call('POST', '/sales', token, {
      buyerId: BU1._id, date: today, priceMode: 'exclusive', items: [item(Q1, 2000, 79900)], payments: [], ...over,
    });
    const stockOf = async (p: any) => (await call('GET', `/products/${p._id}`, A)).body.stockMilli;
    const owes = async (b: any) => (await call('GET', `/buyers/${b._id}`, A)).body.outstanding;
    const seq = (no: string) => Number(no.split('/')[2]);

    beforeAll(async () => {
      BU1 = (await call('POST', '/buyers', A, party({ shopName: 'Sales Buyer Intra', gstin: '24PQRST5678L1Z2', creditLimit: 100000000 }))).body;
      BU2 = (await call('POST', '/buyers', A, party({ shopName: 'Sales Buyer Inter', gstin: '27PQRST5678L1Z2' }))).body;
      BU3 = (await call('POST', '/buyers', A, party({ shopName: 'Sales Buyer Unregistered' }))).body;
      const mk = async (no: string, rate: number, stock: number) => (await call('POST', '/products', A, product({ productNo: no, color: '', size: '', gstRateBp: rate, openingStockMilli: stock, minStockMilli: 0 }))).body;
      Q1 = await mk('SA-1', 500, 60000); Q2 = await mk('SA-2', 1200, 20000); Q3 = await mk('SA-3', 1800, 3000);
      staffToken = (await call('POST', '/auth/login', undefined, { email: 'staff@shop.test', password: 'Secret123' })).body.token;
    });

    it('bills a credit sale: GST per line, discount, split payments, stock, customer balance, numbering', async () => {
      const { calcDocument } = await import('../shared/gst');
      const items = [item(Q1, 2000, 79900, 1000), item(Q2, 1500, 120000)];
      const r = await sell({ items, payments: [{ mode: 'cash', amount: 50000 }, { mode: 'upi', amount: 70000, ref: 'UPI123' }] });
      expect(r.status).toBe(201);
      const exp = calcDocument([{ qtyMilli: 2000, unitPrice: 79900, discount: 1000, gstRateBp: 500, inclusive: false }, { qtyMilli: 1500, unitPrice: 120000, discount: 0, gstRateBp: 1200, inclusive: false }], false).totals;
      expect(r.body).toMatchObject({ interState: false, placeOfSupply: '24', discount: 1000, taxable: exp.taxable, cgst: exp.cgst, sgst: exp.sgst, igst: 0, grandTotal: exp.grandTotal, paid: 120000, paidAtBilling: 120000, balance: exp.grandTotal - 120000, paymentStatus: 'partial' });
      expect(r.body.taxable + r.body.cgst + r.body.sgst + r.body.roundOff).toBe(r.body.grandTotal);
      expect(r.body.grandTotal % 100).toBe(0);
      expect(r.body.invoiceNo).toMatch(/^INV\/\d{4}-\d{2}\/\d{5}$/);
      expect(r.body.payments.map((p: any) => p.mode)).toEqual(['cash', 'upi']);
      expect(r.body.items[0]).toMatchObject({ productNo: 'SA-1', gstRateBp: 500, discount: 1000 });
      expect(await stockOf(Q1)).toBe(58000);
      expect(await stockOf(Q2)).toBe(18500);
      expect(await owes(BU1)).toBe(r.body.balance);
      const ledger = (await call('GET', `/buyers/${BU1._id}/ledger`, A)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);
      const next = await sell();
      expect(seq(next.body.invoiceNo)).toBe(seq(r.body.invoiceNo) + 1);
    });

    it('chooses CGST+SGST or IGST from the place of supply', async () => {
      const inter = await sell({ buyerId: BU2._id });
      expect(inter.body).toMatchObject({ interState: true, cgst: 0, sgst: 0, placeOfSupply: '27' });
      expect(inter.body.igst).toBeGreaterThan(0);
      const unregInter = await sell({ buyerId: BU3._id, placeOfSupply: '27' });
      expect(unregInter.body.interState).toBe(true);
      const unregLocal = await sell({ buyerId: BU3._id });
      expect(unregLocal.body).toMatchObject({ interState: false, igst: 0 });
      expect(unregLocal.body.cgst).toBeGreaterThan(0);
    });

    it('handles GST-inclusive prices', async () => {
      const r = await sell({ priceMode: 'inclusive', items: [item(Q3, 1000, 118000)], payments: [{ mode: 'cash', amount: 118000 }] });
      expect(r.body).toMatchObject({ taxable: 100000, cgst: 9000, sgst: 9000, grandTotal: 118000, balance: 0, paymentStatus: 'paid' });
    });

    it('sells to a walk-in only when paid in full', async () => {
      const ok = await sell({ buyerId: undefined, payments: [{ mode: 'cash', amount: 167800 }] });
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({ grandTotal: 167800, paymentStatus: 'paid' });
      expect(ok.body.buyerSnapshot.name).toBe('Walk-in customer');
      expect((await sell({ buyerId: undefined, payments: [{ mode: 'cash', amount: 100000 }] })).status).toBe(400);
      expect((await sell({ buyerId: undefined })).status).toBe(400);
    });

    it('rejects bad input without changing anything', async () => {
      const stock0 = await stockOf(Q1), owes0 = await owes(BU1);
      const bad = [
        await sell({ payments: [{ mode: 'cash', amount: 999999999 }] }),
        await sell({ items: [item(Q1, 1000, 100, 200)] }),            // discount more than the amount
        await sell({ items: [item(Q1, 0, 100)] }),
        await sell({ items: [] }),
        await sell({ buyerId: '0'.repeat(24) }),
        await sell({ items: [item({ _id: '0'.repeat(24) }, 1000, 100)] }),
      ];
      expect(bad.map((x) => x.status)).toEqual([400, 400, 400, 400, 404, 404]);
      expect((await sell({}, B)).status).toBe(404);                       // shop B cannot bill shop A's customer
      expect((await sell({ buyerId: undefined, items: [item(Q1, 1000, 100)], payments: [{ mode: 'cash', amount: 105 }] }, B)).status).toBe(404); // nor use its products
      expect(await stockOf(Q1)).toBe(stock0);
      expect(await owes(BU1)).toBe(owes0);
      const dead = (await call('POST', '/buyers', A, party({ shopName: 'Dormant Buyer' }))).body;
      await call('PATCH', `/buyers/${dead._id}/active`, A, { isActive: false });
      expect((await sell({ buyerId: dead._id })).status).toBe(409);
    });

    it('stops overselling, lets only an owner or manager override, and rolls back a half-done invoice', async () => {
      const short = await sell({ items: [item(Q3, 99000, 100)] });
      expect(short.status).toBe(409);
      expect(short.body.message).toMatch(/SA-3/);
      expect((await sell({ items: [item(Q3, 99000, 100)], stockOverride: true }, staffToken)).status).toBe(403);

      const q1Before = await stockOf(Q1);
      const last = await sell();
      const half = await sell({ items: [item(Q1, 1000, 100), item(Q3, 99000, 100)] });   // 2nd line fails after the 1st would apply
      expect(half.status).toBe(409);
      expect(await stockOf(Q1)).toBe(q1Before - 2000);                                    // only `last` changed it
      const after = await sell();
      expect(seq(after.body.invoiceNo)).toBe(seq(last.body.invoiceNo) + 1);               // the failed attempt used no number

      const stockQ3 = await stockOf(Q3);
      const over = await sell({ items: [item(Q3, stockQ3 + 2000, 100)], stockOverride: true });
      expect(over.status).toBe(201);
      expect(over.body.stockOverride).toBe(true);
      expect(await stockOf(Q3)).toBe(-2000);
      await call('POST', '/inventory/adjustments', A, { productId: Q3._id, kind: 'count', qtyMilli: 3000, reason: 'Recount after override' });
    });

    it('cancels an invoice and puts stock and the customer balance back', async () => {
      const r = (await sell({ items: [item(Q2, 1000, 120000)], payments: [{ mode: 'cash', amount: 20000 }] })).body;
      const stock = await stockOf(Q2), owed = await owes(BU1);
      expect((await call('POST', `/sales/${r._id}/cancel`, staffToken, { reason: 'Customer changed mind' })).status).toBe(403);
      expect((await call('POST', `/sales/${r._id}/cancel`, A, { reason: 'x' })).status).toBe(400);
      const c = await call('POST', `/sales/${r._id}/cancel`, A, { reason: 'Customer changed mind' });
      expect(c.body).toMatchObject({ status: 'cancelled', cancelReason: 'Customer changed mind' });
      expect(await stockOf(Q2)).toBe(stock + 1000);
      expect(await owes(BU1)).toBe(owed - r.balance);
      expect((await call('POST', `/sales/${r._id}/cancel`, A, { reason: 'Again please' })).status).toBe(409);
      const ledger = (await call('GET', `/buyers/${BU1._id}/ledger`, A)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);
    });

    it('will not cancel while payments or returns are recorded against the invoice', async () => {
      const { CustomerPayment, SalesReturn, Shop } = await import('./models');
      const shop: any = await Shop.findOne({ shopCode: '1001' });
      const a = (await sell()).body;
      await CustomerPayment.create({ shopId: shop._id, receiptNo: 'BLK-1', buyerId: BU1._id, date: new Date(), amount: 1000, mode: 'cash', allocations: [{ docId: a._id, amount: 1000 }] });
      expect((await call('POST', `/sales/${a._id}/cancel`, A, { reason: 'Try anyway' })).status).toBe(409);
      const b = (await sell()).body;
      await SalesReturn.create({ shopId: shop._id, returnNo: 'BLK-R1', saleId: b._id, buyerId: BU1._id, date: new Date() });
      expect((await call('POST', `/sales/${b._id}/cancel`, A, { reason: 'Try anyway' })).status).toBe(409);
    });

    it('warns when a credit sale takes the customer over their limit, without blocking it', async () => {
      const tight = (await call('POST', '/buyers', A, party({ shopName: 'Tight Credit', creditLimit: 100000 }))).body;
      const r = await sell({ buyerId: tight._id });
      expect(r.status).toBe(201);
      expect(r.body.buyerCreditStatus).toBe('exceeded');
    });

    it('lists, filters and totals invoices, per shop', async () => {
      const all = (await call('GET', '/sales?status=all&limit=100', A)).body;
      const active = (await call('GET', '/sales?limit=100', A)).body;
      expect(all.total).toBeGreaterThan(active.total);
      expect(active.totals.grandTotal).toBe(active.items.reduce((a: number, x: any) => a + x.grandTotal, 0));
      expect((await call('GET', `/sales?q=${encodeURIComponent('Sales Buyer Inter')}`, A)).body.total).toBeGreaterThan(0);
      expect((await call('GET', `/sales?q=${active.items[0].invoiceNo.split('/')[2]}`, A)).body.total).toBeGreaterThan(0);
      expect((await call('GET', '/sales?paymentStatus=paid', A)).body.items.every((x: any) => x.paymentStatus === 'paid')).toBe(true);
      const forBu2 = (await call('GET', `/sales?buyerId=${BU2._id}`, A)).body;
      expect(forBu2.items.every((x: any) => x.buyerId === BU2._id)).toBe(true);
      expect(forBu2.totals.grandTotal).toBe(forBu2.items.reduce((a: number, x: any) => a + x.grandTotal, 0));   // totals respect the customer filter
      expect((await call('GET', '/sales?from=2020-01-01&to=2020-01-31', A)).body.total).toBe(0);
      expect((await call('GET', '/sales', B)).body.total).toBe(0);
      expect((await call('GET', `/sales/${active.items[0]._id}`, B)).status).toBe(404);
    });
  });

  describe('payments', () => {
    let PB: any, PS: any, PP: any, staffToken = '';
    const mkSale = async (date: string, price: number, extra: object = {}) =>
      (await call('POST', '/sales', A, { buyerId: PB._id, date, priceMode: 'exclusive', items: [{ productId: PP._id, qtyMilli: 1000, unitPrice: price, discount: 0 }], payments: [], ...extra })).body;
    const mkPurchase = async (price: number) =>
      (await call('POST', '/purchases', A, { sellerId: PS._id, date: '2026-04-01', priceMode: 'exclusive', paid: 0, items: [{ productId: PP._id, qtyMilli: 1000, unitPrice: price, gstRateBp: 0 }] })).body;
    const receive = (body: object, token = A) => call('POST', '/payments/customers', token, { date: '2026-05-01', mode: 'cash', ...body });
    const pay = (body: object, token = A) => call('POST', '/payments/suppliers', token, { date: '2026-05-01', mode: 'bank', ...body });
    const sale = async (id: string) => (await call('GET', `/sales/${id}`, A)).body;
    const owes = async (b: any) => (await call('GET', `/buyers/${b._id}`, A)).body.outstanding;
    let I1: any, I2: any, I3: any, firstPayment: any, advance: any;

    beforeAll(async () => {
      PB = (await call('POST', '/buyers', A, party({ shopName: 'Payment Buyer' }))).body;
      PS = (await call('POST', '/sellers', A, party({ shopName: 'Payment Supplier' }))).body;
      PP = (await call('POST', '/products', A, product({ productNo: 'PAY-1', color: '', size: '', gstRateBp: 0, openingStockMilli: 100000, minStockMilli: 0 }))).body;
      I1 = await mkSale('2026-04-01', 100000); I2 = await mkSale('2026-04-02', 200000); I3 = await mkSale('2026-04-03', 300000);
      staffToken = (await call('POST', '/auth/login', undefined, { email: 'staff@shop.test', password: 'Secret123' })).body.token;
    });

    it('applies a payment to the oldest unpaid invoices first', async () => {
      expect(await owes(PB)).toBe(600000);
      const r = await receive({ partyId: PB._id, amount: 150000 });
      firstPayment = r.body;
      expect(r.status).toBe(201);
      expect(r.body.receiptNo).toMatch(/^RCP\/\d{4}-\d{2}\/\d{5}$/);
      expect(r.body.allocations.map((a: any) => [a.docNo, a.amount])).toEqual([[I1.invoiceNo, 100000], [I2.invoiceNo, 50000]]);
      expect(r.body.onAccount).toBe(0);
      expect(await sale(I1._id)).toMatchObject({ paid: 100000, balance: 0, paymentStatus: 'paid', paidAtBilling: 0 });
      expect(await sale(I2._id)).toMatchObject({ paid: 50000, balance: 150000, paymentStatus: 'partial' });
      expect(await owes(PB)).toBe(450000);
    });

    it('pays one chosen invoice, and refuses overpaying or paying a settled or foreign one', async () => {
      const ok = await receive({ partyId: PB._id, amount: 100000, docId: I3._id, mode: 'upi', reference: 'UTR123' });
      expect(ok.body.allocations).toHaveLength(1);
      expect(await sale(I3._id)).toMatchObject({ paid: 100000, balance: 200000 });
      expect((await receive({ partyId: PB._id, amount: 999999, docId: I3._id })).status).toBe(400);
      expect((await receive({ partyId: PB._id, amount: 100, docId: I1._id })).status).toBe(409);
      const other = (await call('POST', '/buyers', A, party({ shopName: 'Someone Else' }))).body;
      expect((await receive({ partyId: other._id, amount: 100, docId: I3._id })).status).toBe(404);
      expect((await receive({ partyId: PB._id, amount: 0 })).status).toBe(400);
      expect(await owes(PB)).toBe(350000);
    });

    it('keeps any extra as an advance on the account', async () => {
      advance = (await receive({ partyId: PB._id, amount: 400000 })).body;
      expect(advance.allocations.map((a: any) => a.amount)).toEqual([150000, 200000]);
      expect(advance.onAccount).toBe(50000);
      expect(await owes(PB)).toBe(-50000);
      expect((await sale(I3._id)).paymentStatus).toBe('paid');
      const ledger = (await call('GET', `/buyers/${PB._id}/ledger`, A)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);
    });

    it('cancels a payment and puts the invoices and balance back', async () => {
      expect((await call('POST', `/payments/customers/${advance._id}/cancel`, staffToken, { reason: 'Cheque bounced' })).status).toBe(403);
      expect((await call('POST', `/payments/customers/${advance._id}/cancel`, A, { reason: 'x' })).status).toBe(400);
      const c = await call('POST', `/payments/customers/${advance._id}/cancel`, A, { reason: 'Cheque bounced' });
      expect(c.body.status).toBe('cancelled');
      expect(await sale(I2._id)).toMatchObject({ balance: 150000, paymentStatus: 'partial' });
      expect(await sale(I3._id)).toMatchObject({ balance: 200000, paymentStatus: 'partial' });
      expect(await owes(PB)).toBe(350000);
      expect((await call('POST', `/payments/customers/${advance._id}/cancel`, A, { reason: 'Again please' })).status).toBe(409);
      const ledger = (await call('GET', `/buyers/${PB._id}/ledger`, A)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);
      // the payment can no longer be cancelled out from under an invoice: cancelling a paid invoice is blocked
      expect((await call('POST', `/sales/${I1._id}/cancel`, A, { reason: 'Mistake here' })).status).toBe(409);
    });

    it('lists payments with filters and shows unpaid invoices oldest first', async () => {
      const all = (await call('GET', `/payments/customers?partyId=${PB._id}&status=all`, A)).body;
      const active = (await call('GET', `/payments/customers?partyId=${PB._id}`, A)).body;
      expect(all.total).toBe(active.total + 1);
      expect(active.totals.amount).toBe(250000);
      expect(active.items[0].party.shopName).toBe('Payment Buyer');
      expect((await call('GET', `/payments/customers?partyId=${PB._id}&mode=upi`, A)).body.total).toBe(1);
      expect((await call('GET', '/payments/customers?from=2020-01-01&to=2020-01-31', A)).body.total).toBe(0);
      const open = (await call('GET', `/payments/customers/open/${PB._id}`, A)).body;
      expect(open.documents.map((d: any) => d.docNo)).toEqual([I2.invoiceNo, I3.invoiceNo]);
      expect(open.party.outstanding).toBe(350000);
    });

    it('pays suppliers the same way, and protects purchases that have payments', async () => {
      const P1 = await mkPurchase(50000), P2 = await mkPurchase(80000);
      const r = await pay({ partyId: PS._id, amount: 100000 });
      expect(r.status).toBe(201);
      expect(r.body.receiptNo).toMatch(/^PAY\//);
      expect(r.body.allocations.map((a: any) => a.amount)).toEqual([50000, 50000]);
      expect((await call('GET', `/purchases/${P1._id}`, A)).body).toMatchObject({ paid: 50000, balance: 0, paymentStatus: 'paid', paidAtEntry: 0 });
      expect((await call('GET', `/purchases/${P2._id}`, A)).body).toMatchObject({ balance: 30000, paymentStatus: 'partial' });
      expect((await call('GET', `/sellers/${PS._id}`, A)).body.outstanding).toBe(30000);
      expect((await call('POST', `/purchases/${P1._id}/cancel`, A, { reason: 'Wrong entry' })).status).toBe(409);
      expect((await call('POST', `/payments/suppliers/${r.body._id}/cancel`, A, { reason: 'Wrong amount paid' })).status).toBe(200);
      expect((await call('GET', `/sellers/${PS._id}`, A)).body.outstanding).toBe(130000);
      expect((await call('POST', `/purchases/${P1._id}/cancel`, A, { reason: 'Wrong entry' })).status).toBe(200);
      const ledger = (await call('GET', `/sellers/${PS._id}/ledger`, A)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);
    });

    it('keeps shops apart and limits who can take payments', async () => {
      expect((await receive({ partyId: PB._id, amount: 100 }, B)).status).toBe(404);
      expect((await call('GET', '/payments/customers', B)).body.total).toBe(0);
      expect((await call('GET', `/payments/customers/${firstPayment._id}`, B)).status).toBe(404);
      expect((await receive({ partyId: PB._id, amount: 100 }, staffToken)).status).toBe(403);
    });
  });

  describe('returns', () => {
    let RB: any, RS: any, PR: any, staffToken = '';
    const sellOne = (over: object = {}) => call('POST', '/sales', A, { buyerId: RB._id, date: '2026-05-02', priceMode: 'exclusive', items: [{ productId: PR._id, qtyMilli: 3000, unitPrice: 10000, discount: 0 }], payments: [], ...over });
    const returnSale = (docId: string, items: any[], over: object = {}, token = A) => call('POST', '/returns/sales', token, { docId, date: '2026-05-03', items, reason: 'Customer returned goods', refundAmount: 0, ...over });
    const returnPurchase = (docId: string, items: any[], over: object = {}, token = A) => call('POST', '/returns/purchases', token, { docId, date: '2026-05-03', items, reason: 'Faulty goods', refundAmount: 0, ...over });
    const owes = async (b: any) => (await call('GET', `/buyers/${b._id}`, A)).body.outstanding;
    const stockOf = async (p: any) => (await call('GET', `/products/${p._id}`, A)).body.stockMilli;
    const getSale = async (id: string) => (await call('GET', `/sales/${id}`, A)).body;

    beforeAll(async () => {
      RB = (await call('POST', '/buyers', A, party({ shopName: 'Return Buyer' }))).body;
      RS = (await call('POST', '/sellers', A, party({ shopName: 'Return Supplier' }))).body;
      PR = (await call('POST', '/products', A, product({ productNo: 'RET-1', color: '', size: '', gstRateBp: 1200, openingStockMilli: 100000, minStockMilli: 0 }))).body;
      staffToken = (await call('POST', '/auth/login', undefined, { email: 'staff@shop.test', password: 'Secret123' })).body.token;
    });

    it('returns part of an invoice: stock back, balance down, GST taken back in proportion', async () => {
      const s = (await sellOne({ payments: [{ mode: 'cash', amount: 10000 }] })).body;          // 3 × ₹100 + 12% = ₹336, paid ₹100
      expect(s).toMatchObject({ grandTotal: 33600, balance: 23600 });
      const stock = await stockOf(PR), owed = await owes(RB);
      const r = await returnSale(s._id, [{ itemId: s.items[0]._id, qtyMilli: 1000 }]);
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ taxable: 10000, cgst: 600, sgst: 600, gstAdjustment: 1200, totalValue: 11200, adjustedToDoc: 11200, cash: 0, creditOnAccount: 0 });
      expect(r.body.returnNo).toMatch(/^SRN\/\d{4}-\d{2}\/\d{5}$/);
      expect(await stockOf(PR)).toBe(stock + 1000);
      expect(await getSale(s._id)).toMatchObject({ balance: 12400, returnedTotal: 11200, paymentStatus: 'partial' });
      expect((await getSale(s._id)).items[0].returnedQtyMilli).toBe(1000);
      expect(await owes(RB)).toBe(owed - 11200);

      // return the rest: the balance runs out, so ₹100 goes back to the customer in cash
      const rest = await returnSale(s._id, [{ itemId: s.items[0]._id, qtyMilli: 2000 }], { refundAmount: 10000, refundMode: 'cash' });
      expect(rest.body).toMatchObject({ totalValue: 22400, adjustedToDoc: 12400, cash: 10000, creditOnAccount: 0 });
      expect(await getSale(s._id)).toMatchObject({ balance: 0, returnedTotal: 33600 });
      expect(await owes(RB)).toBe(owed - 11200 - 12400);
      expect((await returnSale(s._id, [{ itemId: s.items[0]._id, qtyMilli: 1 }])).status).toBe(400);   // nothing left to return
      const ledger = (await call('GET', `/buyers/${RB._id}/ledger`, A)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);
    });

    it('many small returns add up to exactly the original GST', async () => {
      const s = (await sellOne({ items: [{ productId: PR._id, qtyMilli: 3000, unitPrice: 3333, discount: 0 }] })).body;
      for (let i = 0; i < 3; i++) expect((await returnSale(s._id, [{ itemId: s.items[0]._id, qtyMilli: 1000 }])).status).toBe(201);
      const it = (await getSale(s._id)).items[0];
      expect(it).toMatchObject({ returnedQtyMilli: 3000, returnedTaxable: it.taxable, returnedCgst: it.cgst, returnedSgst: it.sgst });
    });

    it('keeps the unrefunded part as credit on the customer account, and checks refund rules', async () => {
      const s = (await sellOne({ payments: [{ mode: 'cash', amount: 33600 }] })).body;          // fully paid
      const line = [{ itemId: s.items[0]._id, qtyMilli: 1000 }];
      expect((await returnSale(s._id, line, { refundAmount: 20000, refundMode: 'cash' })).status).toBe(400);   // more than the credit
      expect((await returnSale(s._id, line, { refundAmount: 5000 })).status).toBe(400);                         // no refund mode
      const owed = await owes(RB);
      const r = await returnSale(s._id, line, { refundAmount: 5000, refundMode: 'upi' });
      expect(r.body).toMatchObject({ totalValue: 11200, adjustedToDoc: 0, cash: 5000, creditOnAccount: 6200 });
      expect(await owes(RB)).toBe(owed - 6200);
      const byDoc = (await call('GET', `/returns/sales?docId=${s._id}`, A)).body;
      expect(byDoc.items[0].docNo).toBe(s.invoiceNo);
      expect(byDoc.totals.value).toBe(11200);
    });

    it('needs a full cash refund when there is no customer account', async () => {
      const s = (await sellOne({ buyerId: undefined, payments: [{ mode: 'cash', amount: 33600 }] })).body;
      const line = [{ itemId: s.items[0]._id, qtyMilli: 1000 }];
      expect((await returnSale(s._id, line)).status).toBe(400);
      expect((await returnSale(s._id, line, { refundAmount: 11200, refundMode: 'cash' })).status).toBe(201);
    });

    it('cancels a return, but not once the returned goods have been sold again', async () => {
      const p = (await call('POST', '/products', A, product({ productNo: 'RET-2', color: '', size: '', gstRateBp: 0, openingStockMilli: 1000, minStockMilli: 0 }))).body;
      const one = (props: object = {}) => sellOne({ items: [{ productId: p._id, qtyMilli: 1000, unitPrice: 10000, discount: 0 }], ...props });
      const s = (await one()).body;                                                     // stock 1000 → 0
      const ret = (await returnSale(s._id, [{ itemId: s.items[0]._id, qtyMilli: 1000 }])).body;   // → 1000
      expect(await getSale(s._id)).toMatchObject({ balance: 0 });
      expect((await call('POST', `/sales/${s._id}/cancel`, A, { reason: 'Cancel invoice' })).status).toBe(409);   // return still active
      const resold = (await one()).body;                                                // stock 1000 → 0
      const blocked = await call('POST', `/returns/sales/${ret._id}/cancel`, A, { reason: 'Undo the return' });
      expect(blocked.status).toBe(409);
      expect((await getSale(s._id)).balance).toBe(0);                                   // nothing half-undone
      await call('POST', `/sales/${resold._id}/cancel`, A, { reason: 'Put the goods back' });   // stock back to 1000

      const owed = await owes(RB);
      const c = await call('POST', `/returns/sales/${ret._id}/cancel`, A, { reason: 'Undo the return' });
      expect(c.body.status).toBe('cancelled');
      expect(await getSale(s._id)).toMatchObject({ balance: 10000, returnedTotal: 0 });
      expect((await getSale(s._id)).items[0].returnedQtyMilli).toBe(0);
      expect(await owes(RB)).toBe(owed + 10000);
      expect(await stockOf(p)).toBe(0);
      expect((await call('POST', `/returns/sales/${ret._id}/cancel`, A, { reason: 'Again please' })).status).toBe(409);
      const ledger = (await call('GET', `/buyers/${RB._id}/ledger`, A)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);
    });

    it('returns goods to a supplier: stock out, what you owe goes down', async () => {
      const p = (await call('POST', '/purchases', A, { sellerId: RS._id, date: '2026-05-01', priceMode: 'exclusive', paid: 20000, paymentMode: 'cash', items: [{ productId: PR._id, qtyMilli: 10000, unitPrice: 5000, gstRateBp: 1200 }] })).body;
      expect(p).toMatchObject({ grandTotal: 56000, balance: 36000 });
      const stock = await stockOf(PR), owed = (await call('GET', `/sellers/${RS._id}`, A)).body.outstanding;
      const r = await returnPurchase(p._id, [{ itemId: p.items[0]._id, qtyMilli: 4000 }]);
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ taxable: 20000, gstAdjustment: 2400, totalValue: 22400, adjustedToDoc: 22400 });
      expect(r.body.returnNo).toMatch(/^PRN\//);
      expect(await stockOf(PR)).toBe(stock - 4000);
      expect((await call('GET', `/purchases/${p._id}`, A)).body).toMatchObject({ balance: 13600, returnedTotal: 22400 });
      expect((await call('GET', `/sellers/${RS._id}`, A)).body.outstanding).toBe(owed - 22400);
      expect((await returnPurchase(p._id, [{ itemId: p.items[0]._id, qtyMilli: 7000 }])).status).toBe(400);     // only 6 left to return
      expect((await call('POST', `/purchases/${p._id}/cancel`, A, { reason: 'Wrong entry' })).status).toBe(409);   // return exists
      expect((await call('PUT', `/purchases/${p._id}`, A, { sellerId: RS._id, date: '2026-05-01', items: [{ productId: PR._id, qtyMilli: 1000, unitPrice: 100, gstRateBp: 0 }] })).status).toBe(409);
      const ledger = (await call('GET', `/sellers/${RS._id}/ledger`, A)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);

      expect((await call('POST', `/returns/purchases/${r.body._id}/cancel`, A, { reason: 'Supplier refused it' })).body.status).toBe('cancelled');
      expect(await stockOf(PR)).toBe(stock);
      expect((await call('GET', `/purchases/${p._id}`, A)).body).toMatchObject({ balance: 36000, returnedTotal: 0 });
    });

    it('will not return goods to a supplier that are no longer in stock', async () => {
      const q = (await call('POST', '/products', A, product({ productNo: 'RET-3', color: '', size: '', gstRateBp: 0, openingStockMilli: 0, minStockMilli: 0 }))).body;
      const p = (await call('POST', '/purchases', A, { sellerId: RS._id, date: '2026-05-01', priceMode: 'exclusive', paid: 0, items: [{ productId: q._id, qtyMilli: 5000, unitPrice: 1000, gstRateBp: 0 }] })).body;
      await sellOne({ items: [{ productId: q._id, qtyMilli: 4000, unitPrice: 2000, discount: 0 }] });   // only 1 left
      const r = await returnPurchase(p._id, [{ itemId: p.items[0]._id, qtyMilli: 2000 }]);
      expect(r.status).toBe(409);
      expect(await stockOf(q)).toBe(1000);
      expect((await call('GET', `/purchases/${p._id}`, A)).body.returnedTotal).toBe(0);
    });

    it('keeps shops apart and limits returns to owners and managers', async () => {
      const s = (await sellOne()).body;
      expect((await returnSale(s._id, [{ itemId: s.items[0]._id, qtyMilli: 1000 }], {}, B)).status).toBe(404);
      expect((await returnSale(s._id, [{ itemId: s.items[0]._id, qtyMilli: 1000 }], {}, staffToken)).status).toBe(403);
      expect((await call('GET', '/returns/sales', B)).body.total).toBe(0);
      const cancelled = (await sellOne()).body;
      await call('POST', `/sales/${cancelled._id}/cancel`, A, { reason: 'Mistake made' });
      expect((await returnSale(cancelled._id, [{ itemId: cancelled.items[0]._id, qtyMilli: 1000 }])).status).toBe(409);
    });
  });

  describe('invoice templates, settings and printing data', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    let T: any, staffToken = '', saleId = '';
    const tpl = (over: object = {}) => ({ name: 'Thermal 80', paperSize: 'THERMAL_80', title: 'RECEIPT', fontSize: 9, columns: { hsn: false }, logo: PNG, ...over });

    beforeAll(async () => {
      staffToken = (await call('POST', '/auth/login', undefined, { email: 'staff@shop.test', password: 'Secret123' })).body.token;
      const b = (await call('POST', '/buyers', A, party({ shopName: 'Template Buyer', gstin: '24PQRST5678L1Z2', address: '5 High Street, Surat' }))).body;
      const p = (await call('POST', '/products', A, product({ productNo: 'TPL-1', color: 'Green', size: '', gstRateBp: 500, openingStockMilli: 50000, minStockMilli: 0 }))).body;
      saleId = (await call('POST', '/sales', A, { buyerId: b._id, date: '2026-05-04', priceMode: 'exclusive', items: [{ productId: p._id, qtyMilli: 2000, unitPrice: 50000, discount: 0 }], payments: [{ mode: 'upi', amount: 50000 }] })).body._id;
    });

    it('starts with a default template and manages several', async () => {
      const list = (await call('GET', '/templates', A)).body;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ name: 'Default A4', isDefault: true, paperSize: 'A4' });
      const r = await call('POST', '/templates', A, tpl());
      expect(r.status).toBe(201);
      T = r.body;
      expect(T).toMatchObject({ isDefault: false, paperSize: 'THERMAL_80', title: 'RECEIPT' });
      expect(T.columns.hsn).toBe(false);
      expect((await call('POST', '/templates', A, tpl())).status).toBe(409);                           // same name
      expect((await call('POST', '/templates', A, tpl({ name: 'Bad logo', logo: 'http://evil.example/x.png' }))).status).toBe(400);
      expect((await call('POST', '/templates', A, tpl({ name: 'Bad logo 2', logo: 'data:text/html;base64,AAAA' }))).status).toBe(400);
      expect((await call('POST', '/templates', A, tpl({ name: 'Tiny', fontSize: 2 }))).status).toBe(400);
      expect((await call('POST', '/templates', A, tpl({ name: 'Unknown col', columns: { secret: true } }))).status).toBe(400);
    });

    it('edits a template and switches the default', async () => {
      const u = await call('PUT', `/templates/${T._id}`, A, tpl({ title: 'CASH MEMO', footer: 'Thank you!', columns: { hsn: false, discount: false } }));
      expect(u.body).toMatchObject({ title: 'CASH MEMO', footer: 'Thank you!' });
      expect(u.body.columns).toMatchObject({ hsn: false, discount: false });
      const list = (await call('POST', `/templates/${T._id}/default`, A, {})).body;
      expect(list.filter((x: any) => x.isDefault)).toHaveLength(1);
      expect(list[0]._id).toBe(T._id);
      expect((await call('DELETE', `/templates/${T._id}`, A)).status).toBe(409);                       // default cannot be deleted
      const spare = (await call('POST', '/templates', A, tpl({ name: 'Spare' }))).body;
      expect((await call('DELETE', `/templates/${spare._id}`, A)).status).toBe(200);
      expect((await call('GET', '/templates', A)).body.map((x: any) => x.name).sort()).toEqual(['Default A4', 'Thermal 80']);
    });

    it('keeps templates inside the shop and the role', async () => {
      expect((await call('GET', '/templates', B)).body).toHaveLength(1);
      expect((await call('GET', `/templates/${T._id}`, B)).status).toBe(404);
      expect((await call('PUT', `/templates/${T._id}`, B, tpl())).status).toBe(404);
      expect((await call('GET', '/templates', staffToken)).status).toBe(200);
      expect((await call('POST', '/templates', staffToken, tpl({ name: 'Nope' }))).status).toBe(403);
    });

    it('gives everything needed to draw, print or reprint an invoice', async () => {
      const r = (await call('GET', `/sales/${saleId}/invoice`, A)).body;
      expect(r.shop.gstin).toBe('24ABCDE1234F1Z5');
      expect(r.items).toHaveLength(1);
      const { renderInvoiceHtml } = await import('../shared/invoice');
      // a reprint keeps the template the invoice was billed with, even after the default changed
      expect(r.template.name).toBe('Default A4');
      expect(renderInvoiceHtml(r)).toContain('size: A4');
      expect(renderInvoiceHtml(r)).toContain(r.sale.invoiceNo);
      expect(renderInvoiceHtml(r)).toContain('Template Buyer');
      // ...unless another template is chosen for the reprint
      const chosen = (await call('GET', `/sales/${saleId}/invoice?templateId=${T._id}`, A)).body;
      expect(chosen.template._id).toBe(T._id);
      expect(renderInvoiceHtml(chosen)).toContain('size: 80mm auto');
      expect(renderInvoiceHtml(chosen)).toContain('CASH MEMO');
      expect((await call('GET', `/sales/${saleId}/invoice`, B)).status).toBe(404);
      await call('POST', `/sales/${saleId}/cancel`, A, { reason: 'Reprint check' });
      expect(renderInvoiceHtml((await call('GET', `/sales/${saleId}/invoice`, A)).body)).toContain('CANCELLED');
    });

    it('reads and updates shop settings, and applies the invoice number format', async () => {
      const s = (await call('GET', '/settings', A)).body;
      expect(s).toMatchObject({ currency: '₹', timezone: 'Asia/Kolkata', invoiceNoFormat: 'INV/{FY}/{SEQ}', allowNegativeStock: false });
      const body = (over: object = {}) => ({
        priceMode: 'inclusive', allowNegativeStock: false, invoiceNoFormat: 'SHOP-{FY}-{SEQ}', purchaseNoFormat: s.purchaseNoFormat, receiptNoFormat: s.receiptNoFormat,
        voucherNoFormat: s.voucherNoFormat, salesReturnNoFormat: s.salesReturnNoFormat, purchaseReturnNoFormat: s.purchaseReturnNoFormat,
        printer: { name: 'Front Desk', paperSize: 'THERMAL_80' }, payment: { upiId: 'demo@upi', bankName: '', accountNo: '', ifsc: '' }, ...over,
      });
      expect((await call('PUT', '/settings', A, body({ invoiceNoFormat: 'NO-SEQUENCE' }))).status).toBe(400);
      expect((await call('PUT', '/settings', staffToken, body())).status).toBe(403);
      const u = await call('PUT', '/settings', A, body());
      expect(u.body).toMatchObject({ priceMode: 'inclusive', invoiceNoFormat: 'SHOP-{FY}-{SEQ}' });
      expect(u.body.printer).toMatchObject({ name: 'Front Desk', paperSize: 'THERMAL_80' });
      expect((await call('GET', '/settings', B)).body.invoiceNoFormat).toBe('INV/{FY}/{SEQ}');       // another shop is unaffected

      const buyer = (await call('GET', '/buyers?q=Template', A)).body.items[0];
      const p = (await call('GET', '/products?q=TPL-1', A)).body.items[0];
      const sale = await call('POST', '/sales', A, { buyerId: buyer._id, date: '2026-05-04', priceMode: 'exclusive', items: [{ productId: p._id, qtyMilli: 1000, unitPrice: 100, discount: 0 }], payments: [] });
      expect(sale.body.invoiceNo).toMatch(/^SHOP-\d{4}-\d{2}-\d{5}$/);
      // the sequence is shared, so switching the format back continues where it left off
      await call('PUT', '/settings', A, body({ invoiceNoFormat: 'INV/{FY}/{SEQ}', priceMode: 'exclusive', printer: { name: '', paperSize: 'A4' } }));
      expect((await call('GET', '/settings', A)).body.invoiceNoFormat).toBe('INV/{FY}/{SEQ}');
    });

    it('lets an owner allow selling below zero stock in settings', async () => {
      const p = (await call('POST', '/products', A, product({ productNo: 'NEG-1', color: '', size: '', gstRateBp: 0, openingStockMilli: 1000, minStockMilli: 0 }))).body;
      const s = (await call('GET', '/settings', A)).body;
      const put = (allowNegativeStock: boolean) => call('PUT', '/settings', A, { priceMode: 'exclusive', allowNegativeStock, invoiceNoFormat: s.invoiceNoFormat, purchaseNoFormat: s.purchaseNoFormat, receiptNoFormat: s.receiptNoFormat, voucherNoFormat: s.voucherNoFormat, salesReturnNoFormat: s.salesReturnNoFormat, purchaseReturnNoFormat: s.purchaseReturnNoFormat, printer: { name: '', paperSize: 'A4' }, payment: {} });
      const sellMore = () => call('POST', '/sales', A, { date: '2026-05-04', priceMode: 'exclusive', items: [{ productId: p._id, qtyMilli: 3000, unitPrice: 100, discount: 0 }], payments: [{ mode: 'cash', amount: 300 }] });
      expect((await sellMore()).status).toBe(409);
      await put(true);
      expect((await sellMore()).status).toBe(201);
      expect((await call('GET', `/products/${p._id}`, A)).body.stockMilli).toBe(-2000);
      await put(false);
      expect((await sellMore()).status).toBe(409);
    });
  });

  describe('reports and dashboard', () => {
    let D = '', SD: any, BD: any, X: any;
    const rep = (id: string, qs = '', token = () => D) => call('GET', `/reports/${id}${qs ? `?${qs}` : ''}`, token());
    const rows = async (id: string, qs = '') => (await rep(id, qs)).body.rows as any[];
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const sale = (body: object) => call('POST', '/sales', D, { priceMode: 'exclusive', payments: [], ...body });
    const item = (qtyMilli: number, unitPrice = 100000, discount = 0) => ({ productId: X._id, qtyMilli, unitPrice, discount });
    const download = async (path: string) => {
      const res = await fetch(api + path, { headers: { Authorization: `Bearer ${D}` } });
      return { status: res.status, type: res.headers.get('content-type'), buf: Buffer.from(await res.arrayBuffer()) };
    };

    beforeAll(async () => {
      await call('POST', '/auth/register', undefined, shopInput('1006', 'd@shop.test'));
      D = (await call('POST', '/auth/login', undefined, { email: 'd@shop.test', password: 'Secret123' })).body.token;
      SD = (await call('POST', '/sellers', D, party({ shopName: 'Report Supplier', gstin: '24PQRST5678L1Z2' }))).body;
      BD = (await call('POST', '/buyers', D, party({ shopName: 'Report Buyer', gstin: '24PQRST5678L1Z2', creditLimit: 100000000 }))).body;
      X = (await call('POST', '/products', D, product({ productNo: 'RPT-1', name: 'Report Shirt', category: 'Shirts', color: '', size: '', gstRateBp: 500, purchasePrice: 40000, sellingPrice: 100000, openingStockMilli: 0, minStockMilli: 0 }))).body;

      await call('POST', '/purchases', D, { sellerId: SD._id, date: '2026-04-01', priceMode: 'exclusive', paid: 300000, paymentMode: 'cash', items: [{ productId: X._id, qtyMilli: 20000, unitPrice: 40000, gstRateBp: 500 }] });
      const s1 = (await sale({ buyerId: BD._id, date: '2026-04-10', items: [item(3000)], payments: [{ mode: 'upi', amount: 100000 }] })).body;
      await sale({ date: '2026-05-15', items: [item(2000, 100000, 20000)], payments: [{ mode: 'cash', amount: 189000 }] });
      const s3 = (await sale({ date: '2026-05-16', items: [item(1000)], payments: [{ mode: 'cash', amount: 105000 }] })).body;
      await call('POST', `/sales/${s3._id}/cancel`, A.length ? D : D, { reason: 'Entered by mistake' });
      await call('POST', '/returns/sales', D, { docId: s1._id, date: '2026-05-18', items: [{ itemId: s1.items[0]._id, qtyMilli: 1000 }], reason: 'Customer returned one', refundAmount: 0 });
      await call('POST', '/payments/customers', D, { partyId: BD._id, date: '2026-05-20', amount: 50000, mode: 'cash', docId: s1._id });
      await call('POST', '/payments/suppliers', D, { partyId: SD._id, date: '2026-05-21', amount: 100000, mode: 'bank' });
    });

    it('lists the available reports and rejects bad requests', async () => {
      const catalog = (await call('GET', '/reports', D)).body;
      expect(catalog.length).toBeGreaterThanOrEqual(23);
      expect((await rep('nope')).status).toBe(404);
      expect((await rep('sales-daily', 'from=04-2026')).status).toBe(400);
      expect((await rep('customer-ledger')).status).toBe(400);               // a ledger needs someone chosen
      expect((await call('GET', '/reports/sales-daily', A.length ? (await call('POST', '/auth/login', undefined, { email: 'staff@shop.test', password: 'Secret123' })).body.token : '')).status).toBe(403);
      expect((await call('GET', '/reports/sales-daily')).status).toBe(401);
    });

    it('sales by day, week, month and financial year', async () => {
      const m = (await rep('sales-monthly')).body;
      expect(m.rows.map((r: any) => r.period)).toEqual(['Apr 2026', 'May 2026']);
      expect(m.rows[0]).toMatchObject({ count: 1, taxable: 300000, gst: 15000, total: 315000, returned: 105000, net: 210000, paid: 150000, balance: 60000 });
      expect(m.rows[1]).toMatchObject({ count: 1, discount: 20000, taxable: 180000, total: 189000, net: 189000 });   // the cancelled invoice is left out
      expect(m.totals).toMatchObject({ count: 2, total: 504000, taxable: 480000, gst: 24000 });
      expect((await rows('sales-daily')).map((r) => r.period)).toEqual(['10/04/2026', '15/05/2026']);
      expect((await rows('sales-weekly')).every((r) => /^2026-W\d\d$/.test(r.period))).toBe(true);
      const y = await rows('sales-yearly');
      expect(y).toHaveLength(1);
      expect(y[0]).toMatchObject({ period: '2026-27', count: 2 });
      expect((await rows('sales-monthly', 'from=2026-05-01')).map((r) => r.period)).toEqual(['May 2026']);
      expect(await rows('sales-monthly', 'from=2030-01-01&to=2030-12-31')).toEqual([]);
    });

    it('sales by product and customer, with search', async () => {
      const p = await rows('sales-by-product');
      expect(p).toHaveLength(1);
      expect(p[0]).toMatchObject({ product: 'RPT-1', qty: 5000, returnedQty: 1000, netQty: 4000, sales: 380000, cost: 160000, profit: 220000 });
      const c = (await rep('sales-by-customer')).body;
      expect(c.rows.map((r: any) => r.name).sort()).toEqual(['Report Buyer', 'Walk-in customer']);
      expect(c.rows.find((r: any) => r.name === 'Report Buyer')).toMatchObject({ count: 1, total: 315000, returned: 105000, balance: 60000 });
      const found = (await rep('sales-by-customer', 'q=WALK')).body;
      expect(found.rows.map((r: any) => r.name)).toEqual(['Walk-in customer']);
      expect(found.totals.total).toBe(189000);                                    // totals follow the search
    });

    it('GST reports agree with the invoices and returns', async () => {
      const g = (await rep('gst-sales')).body;
      expect(g.rows.map((r: any) => r.invoice).length).toBe(2);
      expect(g.rows[0]).toMatchObject({ customer: 'Report Buyer', cgst: 7500, sgst: 7500, igst: 0, gst: 15000, gstBack: 5000, netGst: 10000 });
      expect(g.totals).toMatchObject({ taxable: 480000, gst: 24000, gstBack: 5000, netGst: 19000 });
      const r = await rows('gst-by-rate');
      expect(r).toEqual([{ rate: '5%', taxable: 380000, cgst: 9500, sgst: 9500, igst: 0, gst: 19000 }]);
    });

    it('invoice history keeps cancelled invoices out of the totals', async () => {
      const h = (await rep('invoice-history')).body;
      expect(h.rows).toHaveLength(3);
      expect(h.rows.filter((r: any) => r.status === 'Cancelled')).toHaveLength(1);
      expect(h.totals.total).toBe(504000);
    });

    it('purchase reports', async () => {
      const m = await rows('purchase-monthly');
      expect(m).toHaveLength(1);
      expect(m[0]).toMatchObject({ period: 'Apr 2026', count: 1, taxable: 800000, gst: 40000, total: 840000, paid: 400000, balance: 440000 });
      expect((await rows('purchase-daily'))[0].period).toBe('01/04/2026');
      expect((await rows('purchase-by-supplier'))[0]).toMatchObject({ name: 'Report Supplier', total: 840000, balance: 440000 });
      expect((await rows('purchase-by-product'))[0]).toMatchObject({ product: 'RPT-1', qty: 20000, netQty: 20000, taxable: 800000, gst: 40000 });
    });

    it('inventory reports', async () => {
      const cur = await rows('stock-current');
      expect(cur).toHaveLength(1);
      expect(cur[0]).toMatchObject({ stock: 16000, value: 640000, sellValue: 1600000, status: 'OK' });
      expect(await rows('stock-low')).toEqual([]);
      const mv = (await rep('stock-movement')).body;
      expect(mv.rows).toHaveLength(6);
      expect(mv.rows.reduce((a: number, r: any) => a + r.change, 0)).toBe(16000);
      expect((await rows('stock-movement', 'from=2026-04-01&to=2026-04-30')).map((r) => r.type).sort()).toEqual(['Purchase received', 'Sold']);
      expect(await rows('stock-valuation')).toEqual([{ category: 'Shirts', products: 1, units: 16000, cost: 640000, sell: 1600000, margin: 960000 }]);
    });

    it('outstanding, collection and payment history', async () => {
      const cust = (await rep('outstanding-customers')).body;
      expect(cust.rows).toHaveLength(1);
      expect(cust.rows[0]).toMatchObject({ name: 'Report Buyer', amount: 60000, status: 'Within limit' });
      expect(new Date(cust.rows[0].since).toISOString().slice(0, 10)).toBe('2026-04-09');   // 10 April 00:00 IST
      expect((await rep('outstanding-suppliers')).body.rows[0]).toMatchObject({ name: 'Report Supplier', amount: 440000 });
      const col = (await rep('payment-collection')).body;
      expect(col.rows).toEqual([{ mode: 'Cash', atBilling: 189000, later: 50000, total: 239000 }, { mode: 'UPI', atBilling: 100000, later: 0, total: 100000 }]);
      expect(col.totals.total).toBe(339000);
      const hist = (await rep('payment-history')).body;
      expect(hist.rows).toHaveLength(2);
      expect(hist.totals).toMatchObject({ received: 50000, paid: 100000 });
    });

    it('estimated profit and loss', async () => {
      const r = (await rep('profit-loss')).body.rows;
      const by = (label: RegExp) => r.find((x: any) => label.test(x.item));
      expect(by(/^Sales/).amount).toBe(380000);
      expect(by(/cost of goods/).amount).toBe(-160000);
      expect(by(/gross profit/).amount).toBe(220000);
      expect(by(/gross profit/).note).toBe('57.9% of sales');
      expect(by(/Discounts/).amount).toBe(20000);
      expect(by(/GST collected/).amount).toBe(19000);
      expect(by(/^Purchases/).amount).toBe(800000);
      expect(by(/GST paid/).amount).toBe(40000);
      expect((await rows('profit-loss', 'from=2030-01-01&to=2030-01-31')).find((x) => /gross profit/.test(x.item)).amount).toBe(0);
    });

    it('ledgers start from an opening balance and end at the stored balance', async () => {
      const c = (await rep('customer-ledger', `partyId=${BD._id}`)).body;
      expect(c.subtitle).toContain('Report Buyer');
      expect(c.rows[0]).toMatchObject({ entry: 'Opening balance', balance: 0 });
      expect(c.rows.map((r: any) => r.entry.split(' ')[0] + (r.entry.includes('billing') ? ' billing' : ''))).toEqual(['Opening', 'Invoice', 'Paid billing', 'Sales', 'Payment']);
      expect(c.rows[c.rows.length - 1].balance).toBe(60000);
      expect(c.totals).toMatchObject({ added: 315000, settled: 255000 });
      expect((await call('GET', `/buyers/${BD._id}`, D)).body.outstanding).toBe(60000);
      // with a start date, earlier entries are folded into the opening balance
      const may = (await rep('customer-ledger', `partyId=${BD._id}&from=2026-05-01`)).body.rows;
      expect(may[0]).toMatchObject({ entry: 'Opening balance', balance: 215000 });
      expect(may).toHaveLength(3);
      const s = (await rep('supplier-ledger', `partyId=${SD._id}`)).body;
      expect(s.rows[s.rows.length - 1].balance).toBe(440000);
      expect((await rep('customer-ledger', `partyId=${SD._id}`)).status).toBe(404);   // a supplier is not a customer
    });

    it('exports a real Excel file that matches the screen', async () => {
      const res = await download('/reports/sales-monthly/xlsx?from=2026-04-01&to=2026-05-31');
      expect(res.status).toBe(200);
      expect(res.type).toContain('spreadsheetml');
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.buf);
      const ws = wb.worksheets[0];
      expect(ws.name).toBe('Monthly sales');
      expect(ws.getRow(1).getCell(1).value).toBe('Shop 1006');
      const header = ws.getRow(5);
      const cols = (header.values as any[]).slice(1);
      expect(cols.slice(0, 2)).toEqual(['Month', 'Invoices']);
      const col = (name: string) => cols.indexOf(name) + 1;
      const apr = ws.getRow(6), may = ws.getRow(7), total = ws.getRow(8);
      expect(apr.getCell(1).value).toBe('Apr 2026');
      expect(apr.getCell(col('Total')).value).toBe(3150);              // rupees, as a number
      expect(apr.getCell(col('Total')).numFmt).toBe('#,##0.00');
      expect(may.getCell(col('Total')).value).toBe(1890);
      expect(total.getCell(1).value).toBe('Total');
      expect((total.getCell(col('Total')).value as any).formula).toBe(`SUM(${ws.getColumn(col('Total')).letter}6:${ws.getColumn(col('Total')).letter}7)`);
      expect((total.getCell(col('Total')).value as any).result).toBe(5040);
      expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 5 });
      // the file honours the search box too
      const wb2 = new ExcelJS.Workbook();
      await wb2.xlsx.load((await download('/reports/sales-by-customer/xlsx?q=walk')).buf);
      const names: string[] = []; wb2.worksheets[0].eachRow((r) => { const v = r.getCell(1).value; if (typeof v === 'string') names.push(v); });
      expect(names).toContain('Walk-in customer');
      expect(names).not.toContain('Report Buyer');
      expect((await download('/reports/nope/xlsx')).status).toBe(404);
    });

    it('builds the dashboard figures', async () => {
      // today's activity: one sale (₹1,050 incl. GST, cost ₹400) and one unpaid purchase of 5 units
      await sale({ date: today, items: [item(1000)], payments: [{ mode: 'cash', amount: 105000 }] });
      await call('POST', '/purchases', D, { sellerId: SD._id, date: today, priceMode: 'exclusive', paid: 0, items: [{ productId: X._id, qtyMilli: 5000, unitPrice: 40000, gstRateBp: 500 }] });
      await call('POST', '/products', D, product({ productNo: 'LOW-1', color: '', size: '', openingStockMilli: 1000, minStockMilli: 5000 }));

      const d = (await call('GET', '/dashboard?from=2026-04-01&to=2026-05-31', D)).body;
      expect(d.day.sales).toMatchObject({ count: 1, total: 105000, net: 105000 });
      expect(d.day.purchases.total).toBe(210000);
      expect(d.day.profit).toMatchObject({ revenue: 100000, cogs: 40000, profit: 60000 });
      expect(d.period.sales).toMatchObject({ count: 2, total: 504000, returned: 105000, net: 399000 });
      expect(d.period.purchases.total).toBe(840000);
      expect(d.period.profit).toMatchObject({ revenue: 380000, profit: 220000 });
      expect(d.totals).toMatchObject({ customers: 1, suppliers: 1, products: 2, customerOutstanding: 60000, supplierOutstanding: 650000, lowStock: 1 });
      expect(d.totals.inventoryValue).toBe(20000 * 40000 / 1000 + 1000 * 45000 / 1000);   // 20 shirts at ₹400, plus 1 LOW-1 at ₹450
      expect(d.lowStock.map((x: any) => x.productNo)).toEqual(['LOW-1']);
      expect(d.monthlySales).toHaveLength(12);
      expect(d.monthlySales[11]).toMatchObject({ key: '2026-05', total: 189000, count: 1 });
      expect(d.monthlySales[10]).toMatchObject({ key: '2026-04', total: 210000 });
      expect(d.monthlySales[0].total).toBe(0);
      expect(d.monthlyPurchases[10]).toMatchObject({ key: '2026-04', total: 840000 });
      expect(d.recentInvoices.length).toBeLessThanOrEqual(6);
      expect(d.recentInvoices[0]).toMatchObject({ customer: 'Walk-in customer', total: 105000 });
      expect(d.recentPurchases[0].supplier).toBe('Report Supplier');
      expect(d.payments).toMatchObject({ receivedAtBilling: 289000, receivedLater: 50000, received: 339000, paid: 400000 });
      expect(d.payments.byMode).toEqual([{ mode: 'cash', received: 239000, paid: 300000 }, { mode: 'upi', received: 100000, paid: 0 }, { mode: 'bank', received: 0, paid: 100000 }]);
    });

    it('keeps reports and the dashboard inside the shop', async () => {
      expect(await rows('sales-monthly', '')).not.toEqual([]);
      expect((await call('GET', '/reports/sales-monthly', B)).body.rows).toEqual([]);
      expect((await call('GET', '/reports/stock-current', B)).body.rows.every((r: any) => r.product !== 'RPT-1')).toBe(true);
      expect((await call('GET', `/reports/customer-ledger?partyId=${BD._id}`, B)).status).toBe(404);
      const d = (await call('GET', '/dashboard', B)).body;
      expect(d.day.sales.total).toBe(0);
      expect(d.totals.customerOutstanding).toBe(0);
    });
  });

  describe('accounts, roles and sessions', () => {
    let G = '', mgr: any, cashier: any;
    const signIn = (email: string, password = 'Secret123') => call('POST', '/auth/login', undefined, { email, password });
    const user = (over: object = {}) => ({ name: 'New Person', email: 'new@g.test', mobile: '9811111111', role: 'staff', password: 'Secret123', ...over });
    const edit = (u: any, over: object = {}, token = G) => call('PUT', `/users/${u._id}`, token, { name: u.name, email: u.email, mobile: u.mobile, role: u.role, isActive: u.isActive, ...over });
    let managerToken = '', cashierToken = '', ownerId = '';

    beforeAll(async () => {
      await call('POST', '/auth/register', undefined, shopInput('1008', 'g@shop.test'));
      G = (await signIn('g@shop.test')).body.token;
      ownerId = (await call('GET', '/auth/me', G)).body._id;
    });

    it('lets the owner add people, without ever exposing password hashes', async () => {
      mgr = (await call('POST', '/users', G, user({ name: 'Mina Manager', email: 'mina@g.test', role: 'manager' }))).body;
      cashier = (await call('POST', '/users', G, user({ name: 'Chandu Cashier', email: 'chandu@g.test', role: 'staff' }))).body;
      expect(mgr).toMatchObject({ role: 'manager', isActive: true });
      expect(mgr.passwordHash).toBeUndefined();
      const list = (await call('GET', '/users', G)).body;
      expect(list).toHaveLength(3);
      expect(JSON.stringify(list)).not.toMatch(/passwordHash|\$2[aby]\$/);
      expect((await call('POST', '/users', G, user({ email: 'MINA@g.test' }))).status).toBe(409);
      expect((await call('POST', '/users', G, user({ email: 'a@shop.test' }))).status).toBe(409);
      expect((await call('POST', '/users', G, user({ email: 'weak@g.test', password: 'abc' }))).status).toBe(400);
      expect((await call('POST', '/users', G, user({ email: 'bad@g.test', mobile: '123' }))).status).toBe(400);
      managerToken = (await signIn('mina@g.test')).body.token;
      cashierToken = (await signIn('chandu@g.test')).body.token;
    });

    it('keeps user management and the activity log for owners only', async () => {
      for (const t of [managerToken, cashierToken]) {
        expect((await call('GET', '/users', t)).status).toBe(403);
        expect((await call('POST', '/users', t, user({ email: 'x@g.test' }))).status).toBe(403);
        expect((await call('GET', '/audit', t)).status).toBe(403);
      }
      expect((await call('GET', '/users')).status).toBe(401);
    });

    it('ends an open session when the role changes, so the new role needs a fresh sign-in', async () => {
      expect((await call('GET', '/payments/customers', cashierToken)).status).toBe(403);
      expect((await edit(cashier, { role: 'manager' })).status).toBe(200);
      expect((await call('GET', '/payments/customers', cashierToken)).status).toBe(401);
      cashierToken = (await signIn('chandu@g.test')).body.token;
      expect((await call('GET', '/payments/customers', cashierToken)).status).toBe(200);
      cashier = (await edit(cashier, { role: 'staff' })).body;
      cashierToken = (await signIn('chandu@g.test')).body.token;
      expect((await call('GET', '/payments/customers', cashierToken)).status).toBe(403);
    });

    it('ends access at once when someone is deactivated, and restores it when reactivated', async () => {
      expect((await call('GET', '/products', cashierToken)).status).toBe(200);
      cashier = (await edit(cashier, { isActive: false })).body;
      expect((await call('GET', '/products', cashierToken)).status).toBe(401);
      expect((await signIn('chandu@g.test')).status).toBe(401);
      cashier = (await edit(cashier, { isActive: true })).body;
      cashierToken = (await signIn('chandu@g.test')).body.token;
      expect((await call('GET', '/products', cashierToken)).status).toBe(200);
    });

    it('protects your own account and the last owner', async () => {
      const first = { _id: ownerId, name: 'Owner 1008', email: 'g@shop.test', mobile: '9876543210', role: 'owner', isActive: true };
      expect((await edit(first, { role: 'manager' })).status).toBe(409);
      expect((await edit(first, { isActive: false })).status).toBe(409);
      const co = (await call('POST', '/users', G, user({ name: 'Co Owner', email: 'co@g.test', role: 'owner' }))).body;
      const coToken = (await signIn('co@g.test')).body.token;
      expect((await edit(first, { role: 'manager' }, coToken)).status).toBe(200);
      expect((await edit(co, { role: 'manager' }, coToken)).status).toBe(409);
      expect((await edit({ ...first, role: 'manager' }, { role: 'owner' }, coToken)).status).toBe(200);
      G = (await signIn('g@shop.test')).body.token;
      expect((await edit(co, { isActive: false })).status).toBe(200);
    });

    it('lets the owner reset a password, which also unlocks the account and ends its sessions', async () => {
      for (let i = 0; i < 5; i++) await signIn('mina@g.test', 'wrong-password');
      expect((await signIn('mina@g.test')).status).toBe(423);
      expect((await call('POST', `/users/${mgr._id}/password`, G, { password: 'weak' })).status).toBe(400);
      expect((await call('POST', `/users/${mgr._id}/password`, G, { password: 'Fresh1234' })).status).toBe(200);
      expect((await call('GET', '/products', managerToken)).status).toBe(401);
      expect((await signIn('mina@g.test')).status).toBe(401);
      const again = await signIn('mina@g.test', 'Fresh1234');
      expect(again.status).toBe(200);
      managerToken = again.body.token;
    });

    it('lets anyone change their own password, and keeps that session signed in', async () => {
      const change = (body: object, token = managerToken) => call('POST', '/auth/change-password', token, body);
      expect((await change({ currentPassword: 'nope', newPassword: 'Another123' })).status).toBe(400);
      expect((await change({ currentPassword: 'Fresh1234', newPassword: 'short' })).status).toBe(400);
      expect((await change({ currentPassword: 'Fresh1234', newPassword: 'Fresh1234' })).status).toBe(400);
      const ok = await change({ currentPassword: 'Fresh1234', newPassword: 'Another123' });
      expect(ok.status).toBe(200);
      expect((await call('GET', '/products', managerToken)).status).toBe(401);
      expect((await call('GET', '/products', ok.body.token)).status).toBe(200);
      expect((await signIn('mina@g.test', 'Fresh1234')).status).toBe(401);
      expect((await signIn('mina@g.test', 'Another123')).status).toBe(200);
    });

    it("keeps each shop's people apart", async () => {
      expect((await call('GET', '/users', B)).body.map((u: any) => u.email)).toEqual(['b@shop.test']);
      expect((await edit(mgr, { isActive: false }, B)).status).toBe(404);
      expect((await call('POST', `/users/${mgr._id}/password`, B, { password: 'Hijack1234' })).status).toBe(404);
      expect((await signIn('mina@g.test', 'Another123')).status).toBe(200);
    });

    it('records who did what in an activity log only the owner can read', async () => {
      const log = (await call('GET', '/audit?limit=100', G)).body;
      const acts = log.items.map((x: any) => x.action);
      for (const a of ['REGISTER', 'LOGIN', 'CREATE_USER', 'UPDATE_USER', 'RESET_PASSWORD', 'CHANGE_PASSWORD']) expect(acts, a).toContain(a);
      expect(log.items[0].at).toBeTruthy();
      expect(log.items.find((x: any) => x.action === 'CREATE_USER').user).toBe('Owner 1008');
      expect(log.actions).toContain('CREATE_USER');
      expect(JSON.stringify(log)).not.toMatch(/\$2[aby]\$|Fresh1234|Another123/);
      const only = (await call('GET', '/audit?action=RESET_PASSWORD', G)).body;
      expect(only.items.every((x: any) => x.action === 'RESET_PASSWORD')).toBe(true);
      expect((await call('GET', '/audit?from=2020-01-01&to=2020-01-31', G)).body.total).toBe(0);
      expect((await call('GET', '/audit', B)).body.items.some((x: any) => x.action === 'CREATE_USER')).toBe(false);
    });
  });

  describe('backup and restore', () => {
    let E = '', EID = '', BE: any, SE: any, PE1: any, PE2: any, staffToken = '';
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const backups = () => call('GET', '/backups', E);
    const make = (body: object = {}) => call('POST', '/backups', E, body);
    const restore = (name: string, body: object = {}, token = E) => call('POST', `/backups/${name}/restore`, token, { confirmShopCode: '1007', ...body });
    const bytesOf = async (name: string, token = E) => Buffer.from(await (await fetch(`${api}/backups/${name}/download`, { headers: { Authorization: `Bearer ${token}` } })).arrayBuffer());
    const upload = async (bytes: Buffer, headers: Record<string, string> = {}, token = E, path = '/backups/upload/restore') => {
      const res = await fetch(api + path, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', ...headers }, body: bytes });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : undefined };
    };
    const sale = (body: object = {}) => call('POST', '/sales', E, { buyerId: BE._id, date: today, priceMode: 'exclusive', payments: [], items: [{ productId: PE1._id, qtyMilli: 1000, unitPrice: 100000, discount: 0 }], ...body });

    /** Everything a shop owner would notice if a restore went wrong. */
    const snap = async () => {
      const list = async (path: string) => (await call('GET', path, E)).body;
      const products = (await list('/products?status=all&limit=100')).items;
      return {
        buyers: (await list('/buyers?status=all&limit=100')).items.map((b: any) => [b.shopName, b.isActive, b.outstanding]),
        sellers: (await list('/sellers?status=all&limit=100')).items.map((b: any) => [b.shopName, b.outstanding]),
        stock: products.map((p: any) => [p.productNo, p.stockMilli]),
        sales: (await list('/sales?status=all&limit=100')).items.map((x: any) => [x.invoiceNo, x.status, x.grandTotal, x.balance, x.returnedTotal]),
        purchases: (await list('/purchases?status=all&limit=100')).items.map((x: any) => [x.entryNo, x.status, x.grandTotal, x.balance]),
        payments: (await list('/payments/customers?status=all')).items.length + (await list('/payments/suppliers?status=all')).items.length,
        returns: (await list('/returns/sales?status=all')).items.length,
        templates: (await list('/templates')).map((t: any) => t.name).sort(),
        upi: (await list('/settings')).payment?.upiId ?? '',
      };
    };
    const putUpi = async (upiId: string) => {
      const c = (await call('GET', '/settings', E)).body;
      return call('PUT', '/settings', E, { priceMode: c.priceMode, allowNegativeStock: c.allowNegativeStock, invoiceNoFormat: c.invoiceNoFormat, purchaseNoFormat: c.purchaseNoFormat, receiptNoFormat: c.receiptNoFormat, voucherNoFormat: c.voucherNoFormat, salesReturnNoFormat: c.salesReturnNoFormat, purchaseReturnNoFormat: c.purchaseReturnNoFormat, printer: { name: '', paperSize: 'A4' }, payment: { upiId } });
    };

    beforeAll(async () => {
      await call('POST', '/auth/register', undefined, shopInput('1007', 'e@shop.test'));
      E = (await call('POST', '/auth/login', undefined, { email: 'e@shop.test', password: 'Secret123' })).body.token;
      EID = (await call('GET', '/auth/shop', E)).body._id;
      staffToken = (await call('POST', '/auth/login', undefined, { email: 'staff@shop.test', password: 'Secret123' })).body.token;
      BE = (await call('POST', '/buyers', E, party({ shopName: 'Backup Buyer', gstin: '24PQRST5678L1Z2', creditLimit: 100000000 }))).body;
      SE = (await call('POST', '/sellers', E, party({ shopName: 'Backup Supplier', gstin: '24PQRST5678L1Z2' }))).body;
      const mk = async (no: string, rate: number, cost: number, price: number) => (await call('POST', '/products', E, product({ productNo: no, color: '', size: '', gstRateBp: rate, purchasePrice: cost, sellingPrice: price, openingStockMilli: 0, minStockMilli: 0 }))).body;
      PE1 = await mk('BK-1', 500, 40000, 100000); PE2 = await mk('BK-2', 1200, 20000, 50000);
      await call('POST', '/purchases', E, { sellerId: SE._id, date: '2026-04-01', priceMode: 'exclusive', paid: 400000, paymentMode: 'bank', items: [{ productId: PE1._id, qtyMilli: 30000, unitPrice: 40000, gstRateBp: 500 }] });
      await call('POST', '/purchases', E, { sellerId: SE._id, date: '2026-04-02', priceMode: 'exclusive', paid: 0, items: [{ productId: PE2._id, qtyMilli: 10000, unitPrice: 20000, gstRateBp: 1200 }] });
      const s1 = (await sale({ date: '2026-04-10', items: [{ productId: PE1._id, qtyMilli: 4000, unitPrice: 100000, discount: 0 }], payments: [{ mode: 'upi', amount: 100000 }] })).body;
      await sale({ buyerId: undefined, date: '2026-04-11', items: [{ productId: PE2._id, qtyMilli: 1000, unitPrice: 50000, discount: 0 }], payments: [{ mode: 'cash', amount: 56000 }] });
      await call('POST', '/payments/customers', E, { partyId: BE._id, date: '2026-04-12', amount: 50000, mode: 'cash', docId: s1._id });
      await call('POST', '/returns/sales', E, { docId: s1._id, date: '2026-04-13', items: [{ itemId: s1.items[0]._id, qtyMilli: 1000 }], reason: 'One returned', refundAmount: 0 });
      await call('POST', '/payments/suppliers', E, { partyId: SE._id, date: '2026-04-14', amount: 100000, mode: 'bank' });
      await call('POST', '/templates', E, { name: 'Backup test design', paperSize: 'A5', title: 'BILL' });
      await putUpi('shop@upi');
    });

    it('makes a manual backup that is listed, downloadable, and a valid checksummed file', async () => {
      const r = await make();
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ kind: 'manual', encrypted: false });
      expect(r.body.name).toMatch(/^1007_\d{8}-\d{6}(-[0-9a-f]{3})?_manual\.sbbackup$/);
      expect(r.body.size).toBeGreaterThan(200);
      const list = (await backups()).body;
      expect(list.items.map((x: any) => x.name)).toContain(r.body.name);
      expect(list.settings).toMatchObject({ autoEnabled: true, intervalHours: 24, keepLast: 10 });

      const bytes = await bytesOf(r.body.name);
      expect(bytes.subarray(0, 4).toString()).toBe('SBBK');
      expect(bytes[5]).toBe(0);
      const zlib = await import('zlib'), crypto = await import('crypto');
      const lines = zlib.gunzipSync(bytes.subarray(8)).toString('utf8').trim().split('\n');
      const header = JSON.parse(lines[0]), end = JSON.parse(lines[lines.length - 1]);
      expect(header).toMatchObject({ t: 'header', format: 'shopbilling-backup', shopCode: '1007', kind: 'manual' });
      expect(header.counts).toMatchObject({ buyers: 1, sellers: 1, products: 2, sales: 2, purchases: 2, salesreturns: 1, shops: 1 });
      expect(end.docs).toBe(lines.length - 2);
      expect(end.docs).toBe(Object.values(header.counts).reduce((a: number, b: any) => a + b, 0));
      expect(crypto.createHash('sha256').update(lines.slice(0, -1).map((l) => l + '\n').join('')).digest('hex')).toBe(end.sha256);
    });

    it('puts the shop back exactly as it was, undoing everything done since, and can itself be undone', async () => {
      const before = await snap();
      const aBefore = (await call('GET', '/sales?status=all&limit=100', A)).body.total;
      const saved = (await make()).body;

      const later = (await sale()).body;
      await call('POST', `/sales/${(await call('GET', '/sales?q=Walk-in', E)).body.items[0]._id}/cancel`, E, { reason: 'Cancelled after backup' });
      await call('PATCH', `/buyers/${BE._id}/active`, E, { isActive: false });
      await putUpi('changed@upi');
      await call('POST', '/products', E, product({ productNo: 'BK-NEW', color: '', size: '', openingStockMilli: 0 }));
      const after = await snap();
      expect(after).not.toEqual(before);

      expect((await restore(saved.name, { confirmShopCode: '9999' })).status).toBe(400);
      expect((await restore(saved.name, { confirmShopCode: '' })).status).toBe(400);
      expect(await snap()).toEqual(after);

      const r = await restore(saved.name);
      expect(r.status).toBe(200);
      expect(r.body.restored).toBeGreaterThan(30);
      expect(r.body.safetyCopy).toMatch(/_pre-restore\.sbbackup$/);
      expect(await snap()).toEqual(before);
      expect((await call('GET', '/inventory/integrity', E)).body.ok).toBe(true);
      const ledger = (await call('GET', `/buyers/${BE._id}/ledger`, E)).body;
      expect(ledger.closingBalance).toBe(ledger.recordedOutstanding);
      expect((await call('GET', '/sales?status=all&limit=100', A)).body.total).toBe(aBefore);

      expect((await restore(r.body.safetyCopy)).status).toBe(200);
      expect(await snap()).toEqual(after);
      expect((await restore(saved.name)).status).toBe(200);
      expect(await snap()).toEqual(before);

      await call('PATCH', `/buyers/${BE._id}/active`, E, { isActive: true });
      const next = (await sale()).body;
      expect(next.invoiceNo).toBe(later.invoiceNo);
      expect((await call('GET', '/auth/me', E)).status).toBe(200);
    });

    it('can protect a backup with a password, and will not open it without that password', async () => {
      const r = (await make({ password: 'Backup-pass-1' })).body;
      expect(r.encrypted).toBe(true);
      const bytes = await bytesOf(r.name);
      expect(bytes[5]).toBe(1);
      expect(bytes.includes(Buffer.from('Backup Buyer'))).toBe(false);
      expect((await call('POST', '/backups', E, { password: 'short' })).status).toBe(400);
      const none = await restore(r.name);
      expect(none.status).toBe(400);
      expect(none.body.code).toBe('PASSWORD_REQUIRED');
      const wrong = await restore(r.name, { password: 'Wrong-password-1' });
      expect(wrong.status).toBe(400);
      expect(wrong.body.message).toMatch(/password is wrong/);
      expect((await restore(r.name, { password: 'Backup-pass-1' })).status).toBe(200);
      expect((await backups()).body.items.find((x: any) => x.name === r.name).encrypted).toBe(true);
    });

    it('refuses damaged, cut-short and foreign files, and leaves the data alone', async () => {
      const good = await bytesOf((await make()).body.name);
      const enc = await bytesOf((await make({ password: 'Backup-pass-1' })).body.name);
      const before = await snap();
      const h = { 'x-confirm-shop-code': '1007' };
      const flipped = Buffer.from(good); flipped[Math.floor(good.length / 2)] ^= 0xff;
      const encFlipped = Buffer.from(enc); encFlipped[Math.floor(enc.length / 2)] ^= 0xff;
      const tries = [
        await upload(flipped, h), await upload(good.subarray(0, Math.floor(good.length / 2)), h), await upload(Buffer.from('hello, this is not a backup'), h),
        await upload(encFlipped, { ...h, 'x-backup-password': 'Backup-pass-1' }), await upload(Buffer.alloc(0), h),
      ];
      expect(tries.map((t) => t.status)).toEqual([400, 400, 400, 400, 400]);
      expect(tries[2].body.message).toMatch(/not a Shop Billing backup/);
      expect(tries[3].body.message).toMatch(/password is wrong, or the file is damaged/);
      expect(tries[4].body.message).toMatch(/No file/);
      expect(await snap()).toEqual(before);
      expect((await upload(good, h)).status).toBe(200);
      expect(await snap()).toEqual(before);
      expect((await upload(good, { 'x-confirm-shop-code': '5555' })).status).toBe(400);
    });

    it("rejects a backup that carries another shop's records", async () => {
      const aId = (await call('GET', '/auth/shop', A)).body._id;
      const aBuyers = (await call('GET', '/buyers?status=all&limit=100', A)).body.total;
      const { writeBackupFile } = await import('./modules/backup/format');
      const ObjectId = (await import('mongoose')).default.Types.ObjectId;
      const fsm = await import('fs');
      const header = { t: 'header', format: 'shopbilling-backup', version: 1, createdAt: new Date(), appVersion: 'x', kind: 'manual', shopId: EID, shopCode: '1007', shopName: 'Shop 1007', counts: {} };
      const craft = async (docs: any[]) => {
        const file = `/tmp/${dbName}-crafted-${Math.random().toString(36).slice(2)}.sbbackup`;
        await writeBackupFile(file, (async function* () { yield header; for (const d of docs) yield { t: 'doc', c: d.c, d: d.d }; })());
        const bytes = fsm.readFileSync(file); fsm.rmSync(file);
        return bytes;
      };
      const before = await snap();
      const planted = { c: 'buyers', d: { _id: new ObjectId(), shopId: new ObjectId(aId), code: '9999', shopName: 'Planted Buyer' } };
      const hijack = { c: 'shops', d: { _id: new ObjectId(aId), shopCode: '1001', shopName: 'Hijacked' } };
      const counter = { c: 'counters', d: { _id: `${aId}:sale:2026-27`, seq: 1 } };
      const unknown = { c: 'system.users', d: { _id: new ObjectId(), shopId: new ObjectId(EID) } };
      for (const bad of [planted, hijack, counter, unknown]) {
        const r = await upload(await craft([bad]), { 'x-confirm-shop-code': '1007' });
        expect(r.status, JSON.stringify(bad.c)).toBe(400);
        expect(r.body.message).toMatch(/do not belong to its shop/);
      }
      expect((await call('GET', '/buyers?status=all&limit=100', A)).body.total).toBe(aBuyers);
      expect((await call('GET', '/buyers?q=Planted', A)).body.total).toBe(0);
      expect((await call('GET', '/auth/shop', A)).body.shopName).not.toBe('Hijacked');
      expect(await snap()).toEqual(before);
    });

    it('keeps backups private to their shop and to the owner', async () => {
      const name = (await backups()).body.items.find((x: any) => !x.encrypted).name;
      expect((await call('GET', '/backups', B)).body.items).toEqual([]);
      expect((await call('DELETE', `/backups/${name}`, B)).status).toBe(404);
      expect((await call('POST', `/backups/${name}/restore`, B, { confirmShopCode: '1002' })).status).toBe(404);
      expect((await fetch(`${api}/backups/${name}/download`, { headers: { Authorization: `Bearer ${B}` } })).status).toBe(404);
      const r = await upload(await bytesOf(name), { 'x-confirm-shop-code': '1002' }, B);
      expect(r.status).toBe(409);
      expect(r.body.message).toMatch(/belongs to shop 1007/);
      for (const bad of ['..%2F..%2Fsecret.txt', '1007_20260101-000000_manual.sbbackup.partial', '1002_20260101-000000_manual.sbbackup', 'not-a-backup']) {
        expect((await fetch(`${api}/backups/${bad}/download`, { headers: { Authorization: `Bearer ${E}` } })).status, bad).toBe(404);
      }
      for (const t of [staffToken, undefined]) {
        expect((await call('GET', '/backups', t)).status).toBe(t ? 403 : 401);
        expect((await call('POST', '/backups', t, {})).status).toBe(t ? 403 : 401);
      }
    });

    it('makes automatic backups when due, keeps only the newest few, and obeys the settings', async () => {
      const { runDueBackups } = await import('./modules/backup/service');
      const fs = await import('fs'), path = await import('path');
      const mine = (names: string[]) => names.filter((n) => n.startsWith('1007_'));
      const autos = async () => (await backups()).body.items.filter((x: any) => x.kind === 'auto');
      const age = (hours: number) => { const t = new Date(Date.now() - hours * 3_600_000); for (const f of fs.readdirSync(`${process.env.APP_DATA_DIR}/backups/1007`)) if (f.includes('_auto')) fs.utimesSync(path.join(process.env.APP_DATA_DIR!, 'backups/1007', f), t, t); };

      expect((await call('PUT', '/backups/settings', E, { autoEnabled: true, intervalHours: 0, keepLast: 2 })).status).toBe(400);
      expect((await call('PUT', '/backups/settings', E, { autoEnabled: true, intervalHours: 1000, keepLast: 2 })).status).toBe(400);
      expect((await call('PUT', '/backups/settings', E, { autoEnabled: true, intervalHours: 1, keepLast: 2 })).status).toBe(200);

      expect(mine(await runDueBackups())).toHaveLength(1);
      expect(mine(await runDueBackups())).toHaveLength(0);
      age(2); expect(mine(await runDueBackups())).toHaveLength(1);
      age(3); expect(mine(await runDueBackups())).toHaveLength(1);
      expect(await autos()).toHaveLength(2);
      expect((await backups()).body.items.filter((x: any) => x.kind === 'manual').length).toBeGreaterThan(0);

      await call('PUT', '/backups/settings', E, { autoEnabled: false, intervalHours: 1, keepLast: 2 });
      age(10); expect(mine(await runDueBackups())).toHaveLength(0);
      const first = (await autos())[0].name;
      expect((await call('DELETE', `/backups/${first}`, E)).status).toBe(200);
      expect((await autos()).map((x: any) => x.name)).not.toContain(first);
      expect((await call('DELETE', `/backups/${first}`, E)).status).toBe(404);
    });

    it('rebuilds the shop on a computer that has lost it, from a backup file', async () => {
      const saved = (await make()).body;
      const bytes = await bytesOf(saved.name);
      const before = await snap();

      const M = await import('./models'); const { Counter } = await import('./utils/numbering');
      for (const m of [M.Owner, M.Seller, M.Buyer, M.Product, M.Purchase, M.PurchaseItem, M.Sale, M.SalesItem, M.CustomerPayment, M.SupplierPayment, M.SalesReturn, M.PurchaseReturn, M.StockTransaction, M.InvoiceTemplate, M.ShopSettings, M.AuditLog] as any[]) await m.deleteMany({ shopId: EID });
      await M.Shop.deleteOne({ _id: EID }); await Counter.deleteMany({ _id: { $regex: `^${EID}:` } });
      expect((await call('POST', '/auth/login', undefined, { email: 'e@shop.test', password: 'Secret123' })).status).toBe(401);
      expect((await call('GET', '/auth/me', E)).status).toBe(401);

      const bad = await fetch(api + '/restore-new', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: Buffer.from('garbage') });
      expect(bad.status).toBe(400);
      const res = await fetch(api + '/restore-new', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
      const body = await res.json();
      expect(res.status).toBe(201);
      expect(body).toMatchObject({ shopCode: '1007', shopName: 'Shop 1007', owners: ['e@shop.test'] });

      E = (await call('POST', '/auth/login', undefined, { email: 'e@shop.test', password: 'Secret123' })).body.token;
      expect(await snap()).toEqual(before);
      expect((await call('GET', '/inventory/integrity', E)).body.ok).toBe(true);
      const again = await fetch(api + '/restore-new', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
      expect(again.status).toBe(409);
      expect((await again.json()).message).toMatch(/already exists/);
      expect(await snap()).toEqual(before);
    });
  });

  describe('protecting the local service', () => {
    const servers: any[] = [];
    afterAll(async () => { await Promise.all(servers.map((sv) => new Promise((r) => sv.close(r)))); });
    const serve = async (port: number, options: object) => {
      const { createApp } = await import('./app');
      const sv = createApp(options).listen(port, '127.0.0.1');
      servers.push(sv);
      await new Promise((r) => sv.once('listening', r));
      return `http://127.0.0.1:${port}/api`;
    };

    it("answers only requests that carry the app's own key", async () => {
      const base = await serve(4962, { apiKey: 'the-secret-key', rateLimit: false });
      expect((await fetch(`${base}/health`)).status).toBe(403);
      expect((await fetch(`${base}/health`, { headers: { 'x-app-key': 'a-wrong-key-xx' } })).status).toBe(403);
      expect((await fetch(`${base}/health`, { headers: { 'x-app-key': 'the-secret-key' } })).status).toBe(200);
      const login = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@shop.test', password: 'Secret123' }) });
      expect(login.status).toBe(403);
      const withKey = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-app-key': 'the-secret-key' }, body: JSON.stringify({ email: 'a@shop.test', password: 'Secret123' }) });
      expect(withKey.status).toBe(200);
      const preflight = await fetch(`${base}/sales`, { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-app-key,authorization' } });
      expect(preflight.status).toBeLessThan(300);
    });

    it('slows down repeated sign-in attempts', async () => {
      const base = await serve(4963, { rateLimit: { max: 3, windowMs: 60_000 } });
      const attempt = () => fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'nobody@shop.test', password: 'Whatever1' }) });
      expect([(await attempt()).status, (await attempt()).status, (await attempt()).status]).toEqual([401, 401, 401]);
      const blocked = await attempt();
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
      expect((await blocked.json()).message).toMatch(/Too many attempts/);
      expect((await fetch(`${base}/health`)).status).toBe(200);
    });
  });

  describe('whole-shop consistency after everything above', () => {
    it('every product balance in every shop still equals the sum of its stock history', async () => {
      for (const token of [A, B]) {
        const r = (await call('GET', '/inventory/integrity', token)).body;
        expect(r.mismatches).toEqual([]);
        expect(r.ok).toBe(true);
      }
      expect((await call('GET', '/inventory/integrity', A)).body.checked).toBeGreaterThan(10);   // a meaningful number of products went through every flow
    });

    it('audit log recorded the important actions', async () => {
      const { AuditLog } = await import('./models');
      const actions = new Set((await AuditLog.distinct('action')) as string[]);
      for (const a of ['CREATE_SALE', 'CANCEL_SALE', 'CREATE_PURCHASE', 'UPDATE_PURCHASE', 'CANCEL_PURCHASE', 'CREATE_CUSTOMER_PAYMENT', 'CANCEL_CUSTOMER_PAYMENT',
        'CREATE_SUPPLIER_PAYMENT', 'CREATE_SALES_RETURN', 'CANCEL_SALES_RETURN', 'CREATE_PURCHASE_RETURN', 'STOCK_ADJUSTMENT', 'UPDATE_SETTINGS', 'SET_DEFAULT_TEMPLATE']) {
        expect(actions.has(a), a).toBe(true);
      }
    });
  });
});
