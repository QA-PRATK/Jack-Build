// Loads demo data: `npm run seed` (the dev database must be running). Uses the same services as the app.
import mongoose from 'mongoose';
import { connectDb } from '../server/config/db';
import { Buyer, Product, Seller, Shop } from '../server/models';
import { register } from '../server/modules/auth/service';
import * as parties from '../server/modules/parties/service';
import * as payments from '../server/modules/payments/service';
import * as products from '../server/modules/products/service';
import * as purchases from '../server/modules/purchases/service';
import * as sales from '../server/modules/sales/service';

import { toPaise, toQtyMilli } from '../shared/money';

async function main() {
  await connectDb(process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27018/shopbilling?replicaSet=rs0');
  if (await Shop.exists({ shopCode: '1001' })) {
    console.log('Demo shop 1001 already exists. Nothing to do.');
    return;
  }
  const { shopId, ownerId } = await register({
    ownerName: 'Demo Owner', shopCode: '1001', shopName: 'Demo Garments', clientName: 'Demo Owner',
    gstin: '24ABCDE1234F1Z5', address: '12 Market Road, Surat, Gujarat 395003',
    mobile: '9876543210', phone: '0261-2345678', email: 'demo@shop.test',
    password: 'Demo@1234', confirmPassword: 'Demo@1234',
  });
  const ctx = { shopId, uid: ownerId };

  const seller = (shopName: string, clientName: string, gstin: string, mobile: string, limit: number, opening = 0) =>
    parties.create('seller', ctx, { shopName, clientName, gstin, mobile, address: '', creditLimit: toPaise(limit), openingBalance: toPaise(opening) });
  const buyer = (shopName: string, clientName: string, gstin: string, mobile: string, limit: number, opening = 0) =>
    parties.create('buyer', ctx, { shopName, clientName, gstin, mobile, address: '', creditLimit: toPaise(limit), openingBalance: toPaise(opening) });

  await seller('Textile Traders', 'R. Shah', '24PQRST5678L1Z2', '9898000001', 200000);
  await seller('Mumbai Fabrics', 'A. Khan', '27PQRST5678L1Z2', '9898000002', 500000, 25000);
  await buyer('Local Retail Store', 'M. Patel', '24ABCDE5678G1Z3', '9898000003', 50000);
  await buyer('Pune Wholesale', 'S. Joshi', '27ABCDE5678G1Z6', '9898000004', 100000, 85000); // near its credit limit

  const item = (productNo: string, brand: string, name: string, category: string, color: string, size: string, hsn: string, gstRateBp: number, buy: number, sell: number, min: number, stock: number) =>
    products.create(ctx, {
      productNo, brand, name, category, color, size, unit: 'PCS', hsn, description: '', gstRateBp,
      purchasePrice: toPaise(buy), sellingPrice: toPaise(sell), minStockMilli: toQtyMilli(min), openingStockMilli: toQtyMilli(stock),
    });
  await item('SH-001', 'Urban', 'Cotton Shirt', 'Shirts', 'Blue', 'M', '6205', 500, 450, 799, 10, 40);
  await item('SH-001', 'Urban', 'Cotton Shirt', 'Shirts', 'White', 'M', '6205', 500, 450, 799, 10, 6); // low stock
  await item('JN-010', 'Denimo', 'Slim Fit Jeans', 'Jeans', 'Black', '32', '6203', 1200, 900, 1599, 5, 18);
  await item('TS-200', 'Urban', 'Round Neck T-Shirt', 'T-Shirts', 'Red', 'L', '6109', 500, 180, 349, 15, 60);

  // A few transactions so every screen has something to show
  const ctxOwner = { ...ctx, role: 'owner' };
  const day = (back: number) => new Date(Date.now() - back * 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10);
  const find = async (M: any, q: object) => (await M.findOne({ shopId, ...q }).lean())!._id.toString();
  const textile = await find(Seller, { code: '1001' });
  const jeans = await find(Product, { productNo: 'JN-010' });
  const blue = await find(Product, { productNo: 'SH-001', color: 'Blue' });
  const tee = await find(Product, { productNo: 'TS-200' });
  const local = await find(Buyer, { code: '1001' });

  await purchases.create(ctxOwner, { sellerId: textile, supplierInvoiceNo: 'TT/118', date: day(12), priceMode: 'exclusive', paid: toPaise(5000), paymentMode: 'bank', remarks: '',
    items: [{ productId: blue, qtyMilli: toQtyMilli(20), unitPrice: toPaise(450), gstRateBp: 500 }, { productId: jeans, qtyMilli: toQtyMilli(10), unitPrice: toPaise(900), gstRateBp: 1200 }] });
  const inv1 = await sales.create(ctxOwner, { buyerId: local, date: day(6), priceMode: 'exclusive',
    items: [{ productId: blue, qtyMilli: toQtyMilli(6), unitPrice: toPaise(799), discount: toPaise(100) }, { productId: tee, qtyMilli: toQtyMilli(4), unitPrice: toPaise(349), discount: 0 }],
    payments: [{ mode: 'upi', amount: toPaise(2000) }], stockOverride: false, remarks: '' });
  await sales.create(ctxOwner, { date: day(2), priceMode: 'exclusive', items: [{ productId: jeans, qtyMilli: toQtyMilli(1), unitPrice: toPaise(1599), discount: 0 }],
    payments: [{ mode: 'cash', amount: toPaise(1791) }], stockOverride: false, remarks: '' });
  await payments.create('customer', ctx, { partyId: local, date: day(1), amount: toPaise(1000), mode: 'cash', docId: String((inv1 as any)._id) });

  console.log('Seeded. Sign in with demo@shop.test / Demo@1234');
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => mongoose.disconnect());
