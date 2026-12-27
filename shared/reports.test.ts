import { describe, expect, it } from 'vitest';
import { Col, REPORTS, computeTotals, filterRows, formatCell, periodText, reportHtml } from './reports';

const cols: Col[] = [
  { key: 'name', label: 'Customer', type: 'text' }, { key: 'count', label: 'Invoices', type: 'int', sum: true },
  { key: 'total', label: 'Total', type: 'money', sum: true }, { key: 'day', label: 'Date', type: 'date' },
];
const rows = [{ name: 'Alpha Store', count: 2, total: 118000, day: '2026-05-04T00:00:00+05:30' }, { name: 'Beta <b>Traders</b>', count: 1, total: 5000, day: '2026-05-05T00:00:00+05:30' }];

describe('report helpers', () => {
  it('totals only the columns marked to sum', () => expect(computeTotals(cols, rows)).toEqual({ count: 3, total: 123000 }));
  it('searches text columns, ignoring case', () => {
    expect(filterRows(cols, rows, 'alpha')).toHaveLength(1);
    expect(filterRows(cols, rows, 'BETA')).toHaveLength(1);
    expect(filterRows(cols, rows, '')).toHaveLength(2);
    expect(filterRows(cols, rows, 'nothing')).toHaveLength(0);
    expect(filterRows(cols, rows, '118000')).toHaveLength(0); // numbers are not searched
  });
  it('formats each column type', () => {
    expect(formatCell(cols[2], 118000)).toBe('₹1,180.00');
    expect(formatCell(cols[3], rows[0].day)).toBe('04/05/2026');
    expect(formatCell(cols[1], 12345)).toBe('12,345');
    expect(formatCell(cols[0], null)).toBe('');
  });
  it('writes the period', () => {
    expect(periodText('2026-04-01', '2026-05-31')).toBe('01/04/2026 to 31/05/2026');
    expect(periodText(undefined, undefined)).toBe('');
  });
  it('builds a printable page with totals and no injected markup', () => {
    const html = reportHtml({ id: 'x', title: 'Customer-wise sales', columns: cols, rows, totals: computeTotals(cols, rows) }, { shopName: 'Demo <Shop>', gstin: '24ABCDE1234F1Z5' }, '01/04/2026 to 31/05/2026');
    expect(html).toContain('Customer-wise sales');
    expect(html).toContain('₹1,230.00');
    expect(html).toContain('Demo &lt;Shop&gt;');
    expect(html).toContain('Beta &lt;b&gt;Traders&lt;/b&gt;');
    expect(html).not.toContain('<b>Traders');
    expect(html).toContain('portrait');
  });
  it('goes landscape for wide reports', () => {
    const many: Col[] = Array.from({ length: 9 }, (_, i) => ({ key: `c${i}`, label: `C${i}`, type: 'text' as const }));
    expect(reportHtml({ id: 'x', title: 'Wide', columns: many, rows: [], totals: {} }, { shopName: 'S' }, '')).toContain('landscape');
  });
  it('has a unique id for every report and a party type for the ledgers', () => {
    expect(new Set(REPORTS.map((r) => r.id)).size).toBe(REPORTS.length);
    expect(REPORTS.filter((r) => r.party).map((r) => r.id).sort()).toEqual(['customer-ledger', 'supplier-ledger']);
  });
});
