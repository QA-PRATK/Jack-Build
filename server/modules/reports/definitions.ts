import mongoose from 'mongoose';
import { creditStatus } from '../../../shared/credit';
import { istEnd, istStart } from '../../../shared/dates';
import type { Col, ReportResult } from '../../../shared/reports';
import { stateName } from '../../../shared/states';
import { AppError } from '../../middleware/error';
import { Buyer, CustomerPayment, Product, Purchase, PurchaseItem, Sale, SalesItem, SalesReturn, Seller, StockTransaction, SupplierPayment } from '../../models';
import * as parties from '../parties/service';

const IST = 'Asia/Kolkata';
export const ROW_LIMIT = 5000;
const oid = (s: string) => new mongoose.Types.ObjectId(s);
export interface Params { from?: string; to?: string; partyId?: string }
export type Body = Pick<ReportResult, 'columns' | 'rows'> & Partial<Pick<ReportResult, 'subtitle' | 'notes' | 'truncated'>>;

const dateMatch = (p: Params, field = 'date') =>
  p.from || p.to ? { [field]: { ...(p.from ? { $gte: istStart(p.from) } : {}), ...(p.to ? { $lte: istEnd(p.to) } : {}) } } : {};
const MODE: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', other: 'Other' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const money = (key: string, label: string, sum = true): Col => ({ key, label, type: 'money', sum });
const qty = (key: string, label: string, sum = true): Col => ({ key, label, type: 'qty', sum });
const int = (key: string, label: string, sum = true): Col => ({ key, label, type: 'int', sum });
const text = (key: string, label: string): Col => ({ key, label, type: 'text' });
const date = (key: string, label: string): Col => ({ key, label, type: 'date' });
const cap = <T>(rows: T[]) => ({ rows: rows.slice(0, ROW_LIMIT), truncated: rows.length > ROW_LIMIT });

// ---------- shared aggregation pieces ----------
/** Cost of what was actually kept: (quantity sold - quantity returned) x cost price at the time of sale. */
const costOf = { $round: [{ $divide: [{ $multiply: [{ $subtract: ['$i.qtyMilli', '$i.returnedQtyMilli'] }, { $ifNull: ['$i.costPrice', 0] }] }, 1000] }, 0] };
const returnedGst = { $add: ['$i.returnedCgst', '$i.returnedSgst', '$i.returnedIgst'] };
const itemGst = { $add: ['$i.cgst', '$i.sgst', '$i.igst'] };

const withItems = (collection: string, foreign: string) => [
  { $lookup: { from: collection, localField: '_id', foreignField: foreign, as: 'i' } },
  { $unwind: '$i' },
];

/** Net sales and estimated profit for a period. Used by the P&L report and the dashboard. */
export async function profitFor(shopId: string, p: Params) {
  const [r] = await Sale.aggregate([
    { $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } },
    ...withItems(SalesItem.collection.name, 'saleId'),
    { $group: {
      _id: null,
      revenue: { $sum: { $subtract: ['$i.taxable', '$i.returnedTaxable'] } },
      cogs: { $sum: costOf },
      discount: { $sum: '$i.discount' },
      gst: { $sum: { $subtract: [itemGst, returnedGst] } },
    } },
  ]);
  const revenue = r?.revenue ?? 0, cogs = r?.cogs ?? 0;
  return { revenue, cogs, profit: revenue - cogs, discount: r?.discount ?? 0, gst: r?.gst ?? 0 };
}

// ---------- sales and purchases by period ----------
type Period = 'day' | 'week' | 'month' | 'year';
const periodId = (period: Period): any => {
  if (period === 'year') return { $let: { vars: { p: { $dateToParts: { date: '$date', timezone: IST } } }, in: { $cond: [{ $gte: ['$$p.month', 4] }, '$$p.year', { $subtract: ['$$p.year', 1] }] } } };
  const format = period === 'day' ? '%Y-%m-%d' : period === 'week' ? '%G-W%V' : '%Y-%m';
  return { $dateToString: { format, date: '$date', timezone: IST } };
};
const periodLabel = (period: Period, id: string | number) => {
  if (period === 'year') return `${id}-${String(Number(id) + 1).slice(2)}`;
  if (period === 'month') { const [y, m] = String(id).split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; }
  if (period === 'day') return String(id).split('-').reverse().join('/');
  return String(id);
};
const PERIOD_NAME: Record<Period, string> = { day: 'Date', week: 'Week', month: 'Month', year: 'Financial year' };

async function byPeriod(kind: 'sales' | 'purchases', shopId: string, p: Params, period: Period): Promise<Body> {
  const M: any = kind === 'sales' ? Sale : Purchase;
  const rows = await M.aggregate([
    { $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } },
    { $group: { _id: periodId(period), count: { $sum: 1 }, discount: { $sum: '$discount' }, taxable: { $sum: '$taxable' }, gst: { $sum: { $add: ['$cgst', '$sgst', '$igst'] } },
      total: { $sum: '$grandTotal' }, returned: { $sum: '$returnedTotal' }, paid: { $sum: '$paid' }, balance: { $sum: '$balance' } } },
    { $sort: { _id: 1 } },
  ]);
  const sales = kind === 'sales';
  return {
    columns: [text('period', PERIOD_NAME[period]), int('count', sales ? 'Invoices' : 'Entries'), ...(sales ? [money('discount', 'Discount')] : []), money('taxable', 'Taxable value'), money('gst', 'GST'),
      money('total', 'Total'), money('returned', 'Returned'), money('net', 'Net total'), money('paid', sales ? 'Received' : 'Paid'), money('balance', sales ? 'Still to receive' : 'Still to pay')],
    rows: rows.map((r: any) => ({ period: periodLabel(period, r._id), count: r.count, discount: r.discount, taxable: r.taxable, gst: r.gst, total: r.total, returned: r.returned, net: r.total - r.returned, paid: r.paid, balance: r.balance })),
  };
}

async function salesByProduct(shopId: string, p: Params): Promise<Body> {
  const rows = await Sale.aggregate([
    { $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } },
    ...withItems(SalesItem.collection.name, 'saleId'),
    { $group: { _id: '$i.productId', productNo: { $first: '$i.productNo' }, name: { $first: '$i.name' }, color: { $first: '$i.color' }, size: { $first: '$i.size' },
      qty: { $sum: '$i.qtyMilli' }, returnedQty: { $sum: '$i.returnedQtyMilli' }, taxable: { $sum: { $subtract: ['$i.taxable', '$i.returnedTaxable'] } }, cost: { $sum: costOf } } },
    { $sort: { taxable: -1 } },
  ]);
  return {
    columns: [text('product', 'Product'), text('name', 'Name'), qty('qty', 'Sold'), qty('returnedQty', 'Returned'), qty('netQty', 'Net quantity'), money('sales', 'Net sales (excl. GST)'), money('cost', 'Estimated cost'), money('profit', 'Estimated profit')],
    rows: rows.map((r: any) => ({ product: [r.productNo, r.color, r.size].filter(Boolean).join(' · '), name: r.name, qty: r.qty, returnedQty: r.returnedQty, netQty: r.qty - r.returnedQty, sales: r.taxable, cost: r.cost, profit: r.taxable - r.cost })),
    notes: ['Cost is the purchase price saved on the product when each item was sold, so profit is an estimate.'],
  };
}

async function salesByCustomer(shopId: string, p: Params): Promise<Body> {
  const rows = await Sale.aggregate([
    { $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } },
    { $group: { _id: '$buyerId', name: { $last: '$buyerSnapshot.name' }, count: { $sum: 1 }, total: { $sum: '$grandTotal' }, returned: { $sum: '$returnedTotal' }, paid: { $sum: '$paid' }, balance: { $sum: '$balance' } } },
    { $sort: { total: -1 } },
  ]);
  return {
    columns: [text('name', 'Customer'), int('count', 'Invoices'), money('total', 'Total'), money('returned', 'Returned'), money('net', 'Net total'), money('paid', 'Received'), money('balance', 'Still to receive')],
    rows: rows.map((r: any) => ({ name: r.name ?? 'Walk-in customer', count: r.count, total: r.total, returned: r.returned, net: r.total - r.returned, paid: r.paid, balance: r.balance })),
  };
}

async function gstSales(shopId: string, p: Params): Promise<Body> {
  const sales = await Sale.find({ shopId, status: 'active', ...dateMatch(p) }).sort({ date: 1, _id: 1 }).limit(ROW_LIMIT + 1).lean();
  const back = await SalesReturn.aggregate([
    { $match: { shopId: oid(shopId), status: 'active', saleId: { $in: sales.map((s) => s._id) } } },
    { $group: { _id: '$saleId', gst: { $sum: '$gstAdjustment' }, taxable: { $sum: '$taxable' } } },
  ]);
  const byId = new Map(back.map((b: any) => [String(b._id), b]));
  const all = sales.map((s: any) => {
    const b: any = byId.get(String(s._id));
    const gst = s.cgst + s.sgst + s.igst;
    return { date: s.date, invoice: s.invoiceNo, customer: s.buyerSnapshot?.name ?? 'Walk-in customer', gstin: s.buyerSnapshot?.gstin ?? '', place: s.placeOfSupply ? stateName(s.placeOfSupply) : '',
      taxable: s.taxable, cgst: s.cgst, sgst: s.sgst, igst: s.igst, gst, gstBack: b?.gst ?? 0, netGst: gst - (b?.gst ?? 0), total: s.grandTotal };
  });
  return {
    columns: [date('date', 'Date'), text('invoice', 'Invoice'), text('customer', 'Customer'), text('gstin', 'GST number'), text('place', 'Place of supply'), money('taxable', 'Taxable value'), money('cgst', 'CGST'), money('sgst', 'SGST'), money('igst', 'IGST'), money('gst', 'Total GST'), money('gstBack', 'GST returned'), money('netGst', 'Net GST'), money('total', 'Invoice total')],
    ...cap(all),
  };
}

async function gstByRate(shopId: string, p: Params): Promise<Body> {
  const rows = await Sale.aggregate([
    { $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } },
    ...withItems(SalesItem.collection.name, 'saleId'),
    { $group: { _id: '$i.gstRateBp', taxable: { $sum: { $subtract: ['$i.taxable', '$i.returnedTaxable'] } }, cgst: { $sum: { $subtract: ['$i.cgst', '$i.returnedCgst'] } }, sgst: { $sum: { $subtract: ['$i.sgst', '$i.returnedSgst'] } }, igst: { $sum: { $subtract: ['$i.igst', '$i.returnedIgst'] } } } },
    { $sort: { _id: 1 } },
  ]);
  return {
    columns: [text('rate', 'GST rate'), money('taxable', 'Taxable value'), money('cgst', 'CGST'), money('sgst', 'SGST'), money('igst', 'IGST'), money('gst', 'Total GST')],
    rows: rows.map((r: any) => ({ rate: `${r._id / 100}%`, taxable: r.taxable, cgst: r.cgst, sgst: r.sgst, igst: r.igst, gst: r.cgst + r.sgst + r.igst })),
    notes: ['After sales returns on these invoices.'],
  };
}

async function invoiceHistory(shopId: string, p: Params): Promise<Body> {
  const sales = await Sale.find({ shopId, ...dateMatch(p) }).sort({ date: -1, _id: -1 }).limit(ROW_LIMIT + 1).lean();
  return {
    columns: [date('date', 'Date'), text('invoice', 'Invoice'), text('customer', 'Customer'), money('total', 'Total'), money('paid', 'Received'), money('balance', 'Balance'), text('payment', 'Payment'), text('status', 'Status')],
    ...cap(sales.map((s: any) => ({ date: s.date, invoice: s.invoiceNo, customer: s.buyerSnapshot?.name ?? 'Walk-in customer', total: s.status === 'cancelled' ? 0 : s.grandTotal, paid: s.status === 'cancelled' ? 0 : s.paid, balance: s.status === 'cancelled' ? 0 : s.balance,
      payment: s.status === 'cancelled' ? '' : { paid: 'Paid', partial: 'Partly paid', unpaid: 'Unpaid' }[s.paymentStatus as string], status: s.status === 'cancelled' ? 'Cancelled' : 'Active' }))),
    notes: ['Cancelled invoices are listed but not counted in the totals.'],
  };
}

async function purchasesBySupplier(shopId: string, p: Params): Promise<Body> {
  const rows = await Purchase.aggregate([
    { $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } },
    { $group: { _id: '$sellerId', count: { $sum: 1 }, taxable: { $sum: '$taxable' }, gst: { $sum: { $add: ['$cgst', '$sgst', '$igst'] } }, total: { $sum: '$grandTotal' }, returned: { $sum: '$returnedTotal' }, paid: { $sum: '$paid' }, balance: { $sum: '$balance' } } },
    { $sort: { total: -1 } },
  ]);
  const sellers = await Seller.find({ shopId, _id: { $in: rows.map((r: any) => r._id) } }, { shopName: 1 }).lean();
  const names = new Map(sellers.map((s: any) => [String(s._id), s.shopName]));
  return {
    columns: [text('name', 'Supplier'), int('count', 'Entries'), money('taxable', 'Taxable value'), money('gst', 'GST'), money('total', 'Total'), money('returned', 'Returned'), money('net', 'Net total'), money('paid', 'Paid'), money('balance', 'Still to pay')],
    rows: rows.map((r: any) => ({ name: names.get(String(r._id)) ?? '(deleted supplier)', count: r.count, taxable: r.taxable, gst: r.gst, total: r.total, returned: r.returned, net: r.total - r.returned, paid: r.paid, balance: r.balance })),
  };
}

async function purchasesByProduct(shopId: string, p: Params): Promise<Body> {
  const rows = await Purchase.aggregate([
    { $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } },
    ...withItems(PurchaseItem.collection.name, 'purchaseId'),
    { $group: { _id: '$i.productId', productNo: { $first: '$i.productNo' }, name: { $first: '$i.name' }, color: { $first: '$i.color' }, size: { $first: '$i.size' },
      qty: { $sum: '$i.qtyMilli' }, returnedQty: { $sum: '$i.returnedQtyMilli' }, taxable: { $sum: { $subtract: ['$i.taxable', '$i.returnedTaxable'] } }, gst: { $sum: { $subtract: [itemGst, returnedGst] } } } },
    { $sort: { taxable: -1 } },
  ]);
  return {
    columns: [text('product', 'Product'), text('name', 'Name'), qty('qty', 'Bought'), qty('returnedQty', 'Returned'), qty('netQty', 'Net quantity'), money('taxable', 'Net cost (excl. GST)'), money('gst', 'GST paid')],
    rows: rows.map((r: any) => ({ product: [r.productNo, r.color, r.size].filter(Boolean).join(' · '), name: r.name, qty: r.qty, returnedQty: r.returnedQty, netQty: r.qty - r.returnedQty, taxable: r.taxable, gst: r.gst })),
  };
}

// ---------- inventory ----------
const stockRow = (p: any) => ({ product: [p.productNo, p.color, p.size].filter(Boolean).join(' · '), name: p.name, brand: p.brand ?? '', category: p.category ?? '', stock: p.stockMilli, min: p.minStockMilli,
  cost: p.purchasePrice, value: Math.round((p.stockMilli * p.purchasePrice) / 1000), sellValue: Math.round((p.stockMilli * p.sellingPrice) / 1000),
  status: p.stockMilli <= 0 ? 'Out of stock' : p.minStockMilli > 0 && p.stockMilli <= p.minStockMilli ? 'Low stock' : 'OK' });
const stockColumns = (): Col[] => [text('product', 'Product'), text('name', 'Name'), text('brand', 'Brand'), text('category', 'Category'), qty('stock', 'In stock'), qty('min', 'Minimum', false), money('cost', 'Cost price'), money('value', 'Value at cost'), money('sellValue', 'Value at selling price'), text('status', 'Status')].map((c) => (c.key === 'cost' ? { ...c, sum: false } : c));

async function stockCurrent(shopId: string, low: boolean): Promise<Body> {
  const filter: any = { shopId, isActive: true };
  if (low) { filter.minStockMilli = { $gt: 0 }; filter.$expr = { $lte: ['$stockMilli', '$minStockMilli'] }; }
  const products = await Product.find(filter).sort({ productNo: 1, color: 1, size: 1 }).limit(ROW_LIMIT + 1).lean();
  return { columns: stockColumns(), ...cap(products.map(stockRow)) };
}

async function stockMovement(shopId: string, p: Params): Promise<Body> {
  const txns = await StockTransaction.find({ shopId, ...dateMatch(p) }).sort({ date: -1, _id: -1 }).limit(ROW_LIMIT + 1).lean();
  const products = await Product.find({ shopId, _id: { $in: txns.map((t: any) => t.productId) } }, { productNo: 1, name: 1, color: 1 }).lean();
  const byId = new Map(products.map((x: any) => [String(x._id), x]));
  const label: Record<string, string> = { opening: 'Opening stock', purchase: 'Purchase received', sale: 'Sold', sales_return: 'Sales return', purchase_return: 'Purchase return', adjustment: 'Adjustment', damage: 'Damaged', sale_cancel: 'Invoice cancelled', purchase_cancel: 'Purchase cancelled' };
  return {
    columns: [date('date', 'Date'), text('product', 'Product'), text('name', 'Name'), text('type', 'Movement'), text('note', 'Note'), { ...qty('change', 'Change', false) }, qty('balance', 'Balance', false)],
    ...cap(txns.map((t: any) => { const x: any = byId.get(String(t.productId)); return { date: t.date, product: [x?.productNo, x?.color].filter(Boolean).join(' · '), name: x?.name ?? '', type: label[t.type] ?? t.type, note: t.note ?? '', change: t.qtyMilli, balance: t.balanceAfterMilli }; })),
  };
}

async function stockValuation(shopId: string): Promise<Body> {
  const rows = await Product.aggregate([
    { $match: { shopId: oid(shopId), isActive: true } },
    { $group: { _id: { $ifNull: ['$category', ''] }, products: { $sum: 1 }, units: { $sum: '$stockMilli' },
      cost: { $sum: { $round: [{ $divide: [{ $multiply: ['$stockMilli', '$purchasePrice'] }, 1000] }, 0] } }, sell: { $sum: { $round: [{ $divide: [{ $multiply: ['$stockMilli', '$sellingPrice'] }, 1000] }, 0] } } } },
    { $sort: { _id: 1 } },
  ]);
  return {
    columns: [text('category', 'Category'), int('products', 'Products'), qty('units', 'Units in stock'), money('cost', 'Value at cost'), money('sell', 'Value at selling price'), money('margin', 'Potential margin')],
    rows: rows.map((r: any) => ({ category: r._id || '(no category)', products: r.products, units: r.units, cost: r.cost, sell: r.sell, margin: r.sell - r.cost })),
  };
}

// ---------- money ----------
async function outstanding(kind: 'buyer' | 'seller', shopId: string): Promise<Body> {
  const customers = kind === 'buyer';
  const [parties_, oldest] = await Promise.all([
    (customers ? Buyer : Seller).find({ shopId, outstanding: { $ne: 0 } }).sort({ outstanding: -1 }).limit(ROW_LIMIT + 1).lean(),
    (customers ? Sale : Purchase).aggregate([{ $match: { shopId: oid(shopId), status: 'active', balance: { $gt: 0 } } }, { $group: { _id: customers ? '$buyerId' : '$sellerId', since: { $min: '$date' } } }]),
  ]);
  const since = new Map(oldest.map((o: any) => [String(o._id), o.since]));
  return {
    columns: [text('code', 'ID'), text('name', customers ? 'Customer' : 'Supplier'), text('mobile', 'Mobile'), money('limit', 'Credit limit', false), money('amount', customers ? 'Owes you' : 'You owe'), date('since', 'Oldest unpaid since'), text('status', 'Status')],
    ...cap(parties_.map((b: any) => ({ code: b.code, name: b.shopName, mobile: b.mobile ?? '', limit: b.creditLimit, amount: b.outstanding, since: since.get(String(b._id)) ?? null,
      status: b.outstanding < 0 ? 'Advance' : ({ none: '', ok: 'Within limit', near: 'Near limit', exceeded: 'Over limit' } as any)[creditStatus(b.creditLimit, b.outstanding)] }))),
    notes: ['A negative amount is an advance held for that account.'],
  };
}

async function paymentCollection(shopId: string, p: Params): Promise<Body> {
  const [atBilling, later] = await Promise.all([
    Sale.aggregate([{ $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } }, { $unwind: '$payments' }, { $group: { _id: '$payments.mode', amount: { $sum: '$payments.amount' } } }]),
    CustomerPayment.aggregate([{ $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } }, { $group: { _id: '$mode', amount: { $sum: '$amount' } } }]),
  ]);
  const a = new Map(atBilling.map((r: any) => [r._id, r.amount])), l = new Map(later.map((r: any) => [r._id, r.amount]));
  const rows = Object.keys(MODE).map((m) => ({ mode: MODE[m], atBilling: a.get(m) ?? 0, later: l.get(m) ?? 0, total: (a.get(m) ?? 0) + (l.get(m) ?? 0) })).filter((r) => r.total !== 0);
  return { columns: [text('mode', 'Payment mode'), money('atBilling', 'Received when billing'), money('later', 'Received later'), money('total', 'Total received')], rows };
}

async function paymentHistory(shopId: string, p: Params): Promise<Body> {
  const [cust, supp] = await Promise.all([CustomerPayment.find({ shopId, ...dateMatch(p) }).sort({ date: -1 }).limit(ROW_LIMIT).lean(), SupplierPayment.find({ shopId, ...dateMatch(p) }).sort({ date: -1 }).limit(ROW_LIMIT).lean()]);
  const [buyers, sellers] = await Promise.all([Buyer.find({ shopId, _id: { $in: cust.map((c: any) => c.buyerId) } }, { shopName: 1 }).lean(), Seller.find({ shopId, _id: { $in: supp.map((c: any) => c.sellerId) } }, { shopName: 1 }).lean()]);
  const names = new Map<string, string>([...buyers, ...sellers].map((x: any) => [String(x._id), x.shopName]));
  const all = [
    ...cust.map((c: any) => ({ date: c.date, receipt: c.receiptNo, type: 'Received', party: names.get(String(c.buyerId)) ?? '', mode: MODE[c.mode], received: c.status === 'active' ? c.amount : 0, paid: 0, reference: c.reference ?? '', status: c.status === 'active' ? 'Active' : 'Cancelled' })),
    ...supp.map((c: any) => ({ date: c.date, receipt: c.receiptNo, type: 'Paid', party: names.get(String(c.sellerId)) ?? '', mode: MODE[c.mode], received: 0, paid: c.status === 'active' ? c.amount : 0, reference: c.reference ?? '', status: c.status === 'active' ? 'Active' : 'Cancelled' })),
  ].sort((x, y) => +new Date(y.date) - +new Date(x.date));
  return {
    columns: [date('date', 'Date'), text('receipt', 'Receipt'), text('type', 'Type'), text('party', 'Customer / supplier'), text('mode', 'Mode'), money('received', 'Received'), money('paid', 'Paid out'), text('reference', 'Reference'), text('status', 'Status')],
    ...cap(all), notes: ['Cancelled payments are listed but not counted in the totals.'],
  };
}

async function profitLoss(shopId: string, p: Params): Promise<Body> {
  const [pl, buy] = await Promise.all([
    profitFor(shopId, p),
    Purchase.aggregate([{ $match: { shopId: oid(shopId), status: 'active', ...dateMatch(p) } }, ...withItems(PurchaseItem.collection.name, 'purchaseId'),
      { $group: { _id: null, taxable: { $sum: { $subtract: ['$i.taxable', '$i.returnedTaxable'] } }, gst: { $sum: { $subtract: [itemGst, returnedGst] } } } }]),
  ]);
  const margin = pl.revenue > 0 ? `${((pl.profit / pl.revenue) * 100).toFixed(1)}% of sales` : '';
  return {
    columns: [text('item', 'Item'), { key: 'amount', label: 'Amount', type: 'money' }, text('note', 'Note')],
    rows: [
      { item: 'Sales (excluding GST, after returns)', amount: pl.revenue, note: '' },
      { item: 'Less: estimated cost of goods sold', amount: -pl.cogs, note: 'Purchase price on each product when sold' },
      { item: 'Estimated gross profit', amount: pl.profit, note: margin },
      { item: 'Discounts given (already taken off sales)', amount: pl.discount, note: 'For information' },
      { item: 'GST collected on sales (after returns)', amount: pl.gst, note: 'For information. Not income' },
      { item: 'Purchases in the period (excluding GST, after returns)', amount: buy[0]?.taxable ?? 0, note: 'For information' },
      { item: 'GST paid on purchases (after returns)', amount: buy[0]?.gst ?? 0, note: 'For information' },
    ],
    notes: ['This is an estimate from the sales, the purchase prices saved on products, and returns. It leaves out rent, wages and other expenses.'],
  };
}

async function ledger(kind: 'buyer' | 'seller', shopId: string, p: Params): Promise<Body> {
  if (!p.partyId) throw new AppError(400, `Choose a ${kind === 'buyer' ? 'customer' : 'supplier'}`);
  const [L, party]: any[] = await Promise.all([parties.ledger(kind, shopId, p.partyId), (kind === 'buyer' ? Buyer : Seller).findOne({ _id: p.partyId, shopId }, { shopName: 1, code: 1 }).lean()]);
  const start = p.from ? istStart(p.from) : undefined, end = p.to ? istEnd(p.to) : undefined;
  const before = start ? L.entries.filter((e: any) => new Date(e.date) < start) : [];
  const opening = before.length ? before[before.length - 1].balance : L.openingBalance;
  const within = L.entries.filter((e: any) => (!start || new Date(e.date) >= start) && (!end || new Date(e.date) <= end));
  return {
    subtitle: `${kind === 'buyer' ? 'Customer' : 'Supplier'}: ${party?.shopName ?? ''} (ID ${party?.code ?? ''})`,
    columns: [date('date', 'Date'), text('entry', 'Entry'), text('note', 'Note'), money('added', kind === 'buyer' ? 'Billed / refunded' : 'Bought / refunded'), money('settled', 'Paid / returned'), { key: 'balance', label: 'Balance', type: 'money' }],
    rows: [{ date: null, entry: 'Opening balance', note: '', added: 0, settled: 0, balance: opening },
      ...within.map((e: any) => ({ date: e.date, entry: `${e.type}${e.ref ? ` ${e.ref}` : ''}`, note: e.note ?? '', added: e.charge, settled: e.settled, balance: e.balance }))],
    notes: [kind === 'buyer' ? 'Balance is what the customer owes you. A negative balance is an advance.' : 'Balance is what you owe the supplier. A negative balance is an advance.'],
  };
}

export const BUILDERS: Record<string, (shopId: string, p: Params) => Promise<Body>> = {
  'sales-daily': (s, p) => byPeriod('sales', s, p, 'day'), 'sales-weekly': (s, p) => byPeriod('sales', s, p, 'week'),
  'sales-monthly': (s, p) => byPeriod('sales', s, p, 'month'), 'sales-yearly': (s, p) => byPeriod('sales', s, p, 'year'),
  'sales-by-product': salesByProduct, 'sales-by-customer': salesByCustomer, 'gst-sales': gstSales, 'gst-by-rate': gstByRate, 'invoice-history': invoiceHistory,
  'purchase-daily': (s, p) => byPeriod('purchases', s, p, 'day'), 'purchase-monthly': (s, p) => byPeriod('purchases', s, p, 'month'),
  'purchase-by-supplier': purchasesBySupplier, 'purchase-by-product': purchasesByProduct,
  'stock-current': (s) => stockCurrent(s, false), 'stock-low': (s) => stockCurrent(s, true), 'stock-movement': stockMovement, 'stock-valuation': (s) => stockValuation(s),
  'outstanding-customers': (s) => outstanding('buyer', s), 'outstanding-suppliers': (s) => outstanding('seller', s),
  'payment-collection': paymentCollection, 'payment-history': paymentHistory, 'profit-loss': profitLoss,
  'customer-ledger': (s, p) => ledger('buyer', s, p), 'supplier-ledger': (s, p) => ledger('seller', s, p),
};
