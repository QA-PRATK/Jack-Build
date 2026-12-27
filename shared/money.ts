/** Money = integer paise. Quantity = integer milli-units. Shared by server and UI. */
export function toPaise(value: number | string): number {
  const s = String(value).trim();
  if (/^-?\d+(\.\d{1,2})?$/.test(s)) {
    const neg = s.startsWith('-');
    const [whole, frac = ''] = s.replace('-', '').split('.');
    const p = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
    return neg ? -p : p;
  }
  return Math.round(Number(s) * 100);
}
export const toRupees = (paise: number): string => (paise / 100).toFixed(2);
export const toQtyMilli = (qty: number | string): number => Math.round(Number(qty) * 1000);
export const fromQtyMilli = (milli: number): number => milli / 1000;
export const formatINR = (paise: number): string =>
  '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const formatQty = (milli: number): string =>
  (milli / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 });

/** paise × rate (basis points, 1800 = 18%) → paise, rounded half-up. */
export const percentOf = (paise: number, rateBp: number): number => Math.round((paise * rateBp) / 10000);

/** qty (milli-units) × unit price (paise) → paise. */
export const lineAmount = (qtyMilli: number, unitPrice: number): number => Math.round((qtyMilli * unitPrice) / 1000);
