// End-to-end check of the COMPILED app (what Electron runs), without Electron:
//   npm run build:node && MONGOD_BIN=/path/to/mongod npm run smoke
// It starts the locked-down local database, the API with its app key, and drives a real day of trading through HTTP.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const dist = path.join(__dirname, '..', 'dist-node');
const bin = process.env.MONGOD_BIN;
if (!bin) { console.log('Set MONGOD_BIN to a mongod binary to run the smoke test.'); process.exit(2); }

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-smoke-'));
  process.env.APP_DATA_DIR = dir;
  const { startLocalMongo } = require(path.join(dist, 'server/db/localMongo.js'));
  const { startApiServer } = require(path.join(dist, 'server/app.js'));
  const { renderInvoiceHtml } = require(path.join(dist, 'shared/invoice.js'));
  const db = await startLocalMongo({ binary: bin, dbPath: path.join(dir, 'db'), dataDir: dir, port: 27052 });
  const server = await startApiServer(db.uri, 4975, { apiKey: 'smoke-key', scheduler: false });
  const api = 'http://127.0.0.1:4975/api';
  let token;
  const call = async (method, p, body, raw) => {
    const res = await fetch(api + p, { method, headers: { 'x-app-key': 'smoke-key', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (raw) return res;
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(data)}`);
    return data;
  };
  const step = (m) => console.log('  ok  ' + m);
  try {
    assert.equal((await fetch(api + '/health')).status, 403); step('API refuses requests without the app key');
    assert.equal((await call('GET', '/health')).db, 'connected'); step('database connected through its generated password');
    await call('POST', '/auth/register', { ownerName: 'Smoke Owner', shopCode: '4321', shopName: 'Smoke Garments', gstin: '24ABCDE1234F1Z5', address: '1 Test Road, Surat', mobile: '9876543210', email: 'smoke@shop.test', password: 'Smoke1234', confirmPassword: 'Smoke1234' });
    token = (await call('POST', '/auth/login', { email: 'smoke@shop.test', password: 'Smoke1234' })).token; step('registered and signed in');
    const buyer = await call('POST', '/buyers', { shopName: 'Smoke Buyer', gstin: '27PQRST5678L1Z2', creditLimit: 5000000, openingBalance: 0, mobile: '9898000003' });
    const seller = await call('POST', '/sellers', { shopName: 'Smoke Supplier', creditLimit: 0, openingBalance: 0 });
    const product = await call('POST', '/products', { productNo: 'SM-1', name: 'Smoke Shirt', unit: 'PCS', hsn: '6205', gstRateBp: 500, purchasePrice: 40000, sellingPrice: 100000, minStockMilli: 0, openingStockMilli: 0, brand: '', category: 'Shirts', color: '', size: '', description: '' });
    await call('POST', '/purchases', { sellerId: seller._id, date: '2026-04-01', priceMode: 'exclusive', paid: 0, items: [{ productId: product._id, qtyMilli: 10000, unitPrice: 40000, gstRateBp: 500 }] });
    const sale = await call('POST', '/sales', { buyerId: buyer._id, date: '2026-04-10', priceMode: 'exclusive', items: [{ productId: product._id, qtyMilli: 3000, unitPrice: 100000, discount: 0 }], payments: [{ mode: 'upi', amount: 100000 }] });
    assert.equal(sale.interState, true); assert.ok(sale.igst > 0); step(`invoice ${sale.invoiceNo} billed with IGST (customer in another state)`);
    const bundle = await call('GET', `/sales/${sale._id}/invoice`);
    const html = renderInvoiceHtml(bundle);
    assert.ok(html.includes(sale.invoiceNo) && html.includes('Smoke Garments') && html.includes('IGST')); step('invoice page drawn from the compiled renderer');
    const rep = await call('GET', '/reports/sales-monthly');
    assert.equal(rep.rows[0].total, sale.grandTotal); step('monthly sales report agrees with the invoice');
    const x = await call('GET', '/reports/sales-monthly/xlsx', undefined, true);
    assert.equal(Buffer.from(await x.arrayBuffer()).subarray(0, 2).toString(), 'PK'); step('Excel export produced a real workbook');
    const before = (await call('GET', '/inventory/summary')).unitsMilli;
    const backup = await call('POST', '/backups', { password: 'Smoke-backup-1' });
    assert.equal(backup.encrypted, true); step('password-protected backup made');
    await call('POST', '/sales', { date: '2026-04-11', priceMode: 'exclusive', items: [{ productId: product._id, qtyMilli: 1000, unitPrice: 100000, discount: 0 }], payments: [{ mode: 'cash', amount: 105000 }] });
    assert.notEqual((await call('GET', '/inventory/summary')).unitsMilli, before);
    await call('POST', `/backups/${backup.name}/restore`, { password: 'Smoke-backup-1', confirmShopCode: '4321' });
    assert.equal((await call('GET', '/inventory/summary')).unitsMilli, before);
    assert.equal((await call('GET', '/inventory/integrity')).ok, true); step('restore brought the shop back exactly, stock ledger consistent');
    console.log('SMOKE OK');
  } finally {
    await new Promise((r) => server.close(r));
    await require('mongoose').disconnect();
    await db.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => { console.error('SMOKE FAILED:', e.message); process.exit(1); });
