export { formatINR, formatQty, toPaise, toRupees, toQtyMilli, fromQtyMilli } from '../../shared/money';
export const fmtDate = (d: string | Date) =>
  new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
