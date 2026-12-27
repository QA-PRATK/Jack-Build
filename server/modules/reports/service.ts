import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import { istDay, istEnd, istStart } from '../../../shared/dates';
import { REPORTS, ReportResult, computeTotals, filterRows, periodText } from '../../../shared/reports';
import { AppError } from '../../middleware/error';
import { Buyer, CustomerPayment, Product, Purchase, Sale, Seller, Shop, SupplierPayment } from '../../models';
import { BUILDERS, Params, ROW_LIMIT, profitFor } from './definitions';

const oid = (s: string) => new mongoose.Types.ObjectId(s);

export async function run(shopId: string, id: string, params: Params, q?: string): Promise<ReportResult> {
  const def = REPORTS.find((r) => r.id === id);
  const build = BUILDERS[id];
  if (!def || !build) throw new AppError(404, 'Report not found');
  const body = await build(shopId, params);
  const rows = filterRows(body.columns, body.rows, q);
  return { id, title: def.title, subtitle: body.subtitle, columns: body.columns, rows, totals: computeTotals(body.columns, rows), notes: body.notes, truncated: body.truncated };
}

const sheetName = (t: string) => t.replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31);
const FORMAT = { money: '#,##0.00', qty: '#,##0.###', int: '#,##0', date: 'dd/mm/yyyy' } as const;

/** The report as an .xlsx file: values are real numbers and dates, and totals are formulas, so it can be filtered and re-summed in Excel. */
export async function toXlsx(shopId: string, r: ReportResult, params: Params): Promise<Buffer> {
  const shop = await Shop.findById(shopId, { shopName: 1, gstin: 1 }).lean();
  const wb = new ExcelJS.Workbook();
  wb.creator = shop?.shopName ?? 'Shop Billing';
  wb.created = new Date();
  const ws = wb.addWorksheet(sheetName(r.title));
  const period = periodText(params.from, params.to);

  ws.addRow([shop?.shopName ?? '']).font = { bold: true, size: 14 };
  ws.addRow([r.title]).font = { bold: true, size: 12 };
  const sub = [r.subtitle, period].filter(Boolean).join('  ·  ');
  if (sub) ws.addRow([sub]);
  ws.addRow([]);

  const headerRow = ws.addRow(r.columns.map((c) => c.label));
  headerRow.font = { bold: true };
  headerRow.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } }; cell.border = { bottom: { style: 'thin' } }; });
  const headerNo = headerRow.number;

  for (const row of r.rows) {
    const added = ws.addRow(r.columns.map((c) => {
      const v = row[c.key];
      if (v === null || v === undefined || v === '') return null;
      if (c.type === 'money') return v / 100;
      if (c.type === 'qty') return v / 1000;
      if (c.type === 'date') return new Date(v);
      return v;
    }));
    r.columns.forEach((c, i) => { if (c.type !== 'text') added.getCell(i + 1).numFmt = FORMAT[c.type]; });
  }

  if (r.rows.length && r.columns.some((c) => c.sum)) {
    const first = headerNo + 1, last = headerNo + r.rows.length;
    const total = ws.addRow(r.columns.map((c, i) => {
      if (!c.sum) return i === 0 ? 'Total' : null;
      const col = ws.getColumn(i + 1).letter;
      const result = c.type === 'money' ? r.totals[c.key] / 100 : c.type === 'qty' ? r.totals[c.key] / 1000 : r.totals[c.key];
      return { formula: `SUM(${col}${first}:${col}${last})`, result };
    }));
    total.font = { bold: true };
    total.eachCell((cell, n) => { cell.border = { top: { style: 'thin' } }; const t = r.columns[n - 1]?.type; if (t && t !== 'text' && t !== 'date') cell.numFmt = FORMAT[t as 'money']; });
  }
  (r.notes ?? []).forEach((n, i) => { if (i === 0) ws.addRow([]); ws.addRow([n]).font = { italic: true, color: { argb: 'FF555555' } }; });
  if (r.truncated) ws.addRow([`Only the first ${ROW_LIMIT} rows are included. Narrow the dates to see the rest.`]);

  r.columns.forEach((c, i) => {
    const longest = Math.max(c.label.length, ...r.rows.slice(0, 200).map((row) => (c.type === 'text' ? String(row[c.key] ?? '').length : 14)));
    ws.getColumn(i + 1).width = Math.min(Math.max(longest + 2, 11), 42);
  });
  ws.views = [{ state: 'frozen', ySplit: headerNo }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------- dashboard ----------
async function docTotals(M: any, shopId: string, p: Params) {
  const [r] = await M.aggregate([{ $match: { shopId: oid(shopId), status: 'active', ...(p.from || p.to ? { date: { ...(p.from ? { $gte: istStart(p.from) } : {}), ...(p.to ? { $lte: istEnd(p.to) } : {}) } } : {}) } },
    { $group: { _id: null, count: { $sum: 1 }, total: { $sum: '$grandTotal' }, returned: { $sum: '$returnedTotal' }, balance: { $sum: '$balance' } } }]);
  return { count: r?.count ?? 0, total: r?.total ?? 0, returned: r?.returned ?? 0, net: (r?.total ?? 0) - (r?.returned ?? 0), balance: r?.balance ?? 0 };
}

const lastMonths = (to: string, n = 12) => {
  let [y, m] = to.split('-').map(Number);
  const out: { key: string; label: string }[] = [];
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (let i = 0; i < n; i++) { out.unshift({ key: `${y}-${String(m).padStart(2, '0')}`, label: `${names[m - 1]} ${String(y).slice(2)}` }); m -= 1; if (m === 0) { m = 12; y -= 1; } }
  return out;
};

async function monthly(M: any, shopId: string, months: { key: string }[], to: string) {
  const rows = await M.aggregate([
    { $match: { shopId: oid(shopId), status: 'active', date: { $gte: istStart(`${months[0].key}-01`), $lte: istEnd(to) } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$date', timezone: 'Asia/Kolkata' } }, total: { $sum: { $subtract: ['$grandTotal', '$returnedTotal'] } }, count: { $sum: 1 } } },
  ]);
  const by = new Map(rows.map((r: any) => [r._id, r]));
  return months.map((m: any) => ({ ...m, total: (by.get(m.key) as any)?.total ?? 0, count: (by.get(m.key) as any)?.count ?? 0 }));
}

export async function dashboard(shopId: string, p: Params) {
  const today = istDay();
  const to = p.to ?? today;
  const from = p.from ?? istDay(new Date(Date.now() - 29 * 86_400_000));
  const range = { from, to }, day = { from: today, to: today };
  const months = lastMonths(to);
  const sid = oid(shopId);

  const [salesToday, purchasesToday, profitToday, salesRange, purchasesRange, profitRange, customers, suppliers, products, inventory, custOwed, suppOwed, lowCount, lowList,
    recentSales, recentPurchases, salesByMonth, purchasesByMonth, atBilling, receivedLater, paidAtEntry, paidLater] = await Promise.all([
    docTotals(Sale, shopId, day), docTotals(Purchase, shopId, day), profitFor(shopId, day), docTotals(Sale, shopId, range), docTotals(Purchase, shopId, range), profitFor(shopId, range),
    Buyer.countDocuments({ shopId, isActive: true }), Seller.countDocuments({ shopId, isActive: true }), Product.countDocuments({ shopId, isActive: true }),
    Product.aggregate([{ $match: { shopId: sid, isActive: true } }, { $group: { _id: null, v: { $sum: { $round: [{ $divide: [{ $multiply: ['$stockMilli', '$purchasePrice'] }, 1000] }, 0] } } } }]),
    Buyer.aggregate([{ $match: { shopId: sid, outstanding: { $gt: 0 } } }, { $group: { _id: null, v: { $sum: '$outstanding' } } }]),
    Seller.aggregate([{ $match: { shopId: sid, outstanding: { $gt: 0 } } }, { $group: { _id: null, v: { $sum: '$outstanding' } } }]),
    Product.countDocuments({ shopId, isActive: true, minStockMilli: { $gt: 0 }, $expr: { $lte: ['$stockMilli', '$minStockMilli'] } }),
    Product.find({ shopId, isActive: true, minStockMilli: { $gt: 0 }, $expr: { $lte: ['$stockMilli', '$minStockMilli'] } }).sort({ stockMilli: 1 }).limit(8).select('productNo name color size unit stockMilli minStockMilli').lean(),
    Sale.find({ shopId }).sort({ date: -1, _id: -1 }).limit(6).select('invoiceNo date buyerSnapshot grandTotal paymentStatus status').lean(),
    Purchase.find({ shopId }).sort({ date: -1, _id: -1 }).limit(6).select('entryNo date sellerId grandTotal paymentStatus status').lean(),
    monthly(Sale, shopId, months, to), monthly(Purchase, shopId, months, to),
    Sale.aggregate([{ $match: { shopId: sid, status: 'active', date: { $gte: istStart(from), $lte: istEnd(to) } } }, { $unwind: '$payments' }, { $group: { _id: '$payments.mode', v: { $sum: '$payments.amount' } } }]),
    CustomerPayment.aggregate([{ $match: { shopId: sid, status: 'active', date: { $gte: istStart(from), $lte: istEnd(to) } } }, { $group: { _id: '$mode', v: { $sum: '$amount' } } }]),
    Purchase.aggregate([{ $match: { shopId: sid, status: 'active', paidAtEntry: { $gt: 0 }, date: { $gte: istStart(from), $lte: istEnd(to) } } }, { $group: { _id: '$paymentMode', v: { $sum: '$paidAtEntry' } } }]),
    SupplierPayment.aggregate([{ $match: { shopId: sid, status: 'active', date: { $gte: istStart(from), $lte: istEnd(to) } } }, { $group: { _id: '$mode', v: { $sum: '$amount' } } }]),
  ]);

  const sellers = await Seller.find({ shopId, _id: { $in: recentPurchases.map((x: any) => x.sellerId) } }, { shopName: 1 }).lean();
  const sellerName = new Map(sellers.map((s: any) => [String(s._id), s.shopName]));
  const sum = (rows: any[]) => rows.reduce((a, r) => a + r.v, 0);
  const modes = ['cash', 'upi', 'bank', 'cheque', 'other'];
  const pick = (rows: any[], m: string) => rows.find((r) => r._id === m)?.v ?? 0;

  return {
    range, today,
    day: { sales: salesToday, purchases: purchasesToday, profit: profitToday },
    period: { sales: salesRange, purchases: purchasesRange, profit: profitRange },
    totals: { customers, suppliers, products, inventoryValue: inventory[0]?.v ?? 0, customerOutstanding: custOwed[0]?.v ?? 0, supplierOutstanding: suppOwed[0]?.v ?? 0, lowStock: lowCount },
    lowStock: lowList,
    recentInvoices: recentSales.map((s: any) => ({ _id: s._id, invoiceNo: s.invoiceNo, date: s.date, customer: s.buyerSnapshot?.name ?? 'Walk-in customer', total: s.grandTotal, status: s.status === 'cancelled' ? 'cancelled' : s.paymentStatus })),
    recentPurchases: recentPurchases.map((s: any) => ({ _id: s._id, entryNo: s.entryNo, date: s.date, supplier: sellerName.get(String(s.sellerId)) ?? '', total: s.grandTotal, status: s.status === 'cancelled' ? 'cancelled' : s.paymentStatus })),
    monthlySales: salesByMonth, monthlyPurchases: purchasesByMonth,
    payments: {
      received: sum(atBilling) + sum(receivedLater), receivedAtBilling: sum(atBilling), receivedLater: sum(receivedLater),
      paid: sum(paidAtEntry) + sum(paidLater),
      byMode: modes.map((m) => ({ mode: m, received: pick(atBilling, m) + pick(receivedLater, m), paid: pick(paidAtEntry, m) + pick(paidLater, m) })).filter((m) => m.received || m.paid),
    },
  };
}
