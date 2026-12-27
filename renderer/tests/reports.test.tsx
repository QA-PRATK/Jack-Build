// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMock, respond } from './helpers';

vi.mock('../api/client', async () => ({ api: (await import('./helpers')).apiMock, errorMessage: (e: any) => e?.response?.data?.message ?? 'Something went wrong.' }));
const printMock = vi.hoisted(() => ({ printReport: vi.fn(), saveReportPdf: vi.fn(), saveBytes: vi.fn() }));
vi.mock('../lib/print', () => printMock);
import ReportsPage from '../pages/reports/ReportsPage';

const cols = [
  { key: 'period', label: 'Month', type: 'text' }, { key: 'count', label: 'Invoices', type: 'int', sum: true },
  { key: 'total', label: 'Total', type: 'money', sum: true }, { key: 'paid', label: 'Received', type: 'money', sum: true },
];
const monthly = { id: 'sales-monthly', title: 'Monthly sales', columns: cols, rows: [{ period: 'Apr 2026', count: 1, total: 315000, paid: 150000 }, { period: 'May 2026', count: 1, total: 189000, paid: 189000 }], totals: { count: 2, total: 504000, paid: 339000 }, notes: ['Cancelled invoices are left out.'] };

const open = async (path = '/reports/sales-monthly') => {
  render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/reports/:id" element={<ReportsPage />} /></Routes></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Monthly sales' });
};

beforeEach(() => {
  Object.values(printMock).forEach((m) => m.mockReset());
  apiMock.get.mockReset();
  respond({ '/auth/shop': { shopName: 'Demo Garments', gstin: '24ABCDE1234F1Z5' }, '/reports/sales-monthly': monthly, '/reports/customer-ledger': { ...monthly, id: 'customer-ledger', title: 'Customer ledger', rows: [], totals: {} } });
});
afterEach(cleanup);

describe('reports screen', () => {
  it('shows the rows, formatted money, the totals row and notes', async () => {
    await open();
    await screen.findByText('Apr 2026');
    expect(screen.getByText('₹3,150.00')).toBeTruthy();
    const foot = document.querySelector('tfoot')!;
    expect(within(foot as HTMLElement).getByText('₹5,040.00')).toBeTruthy();
    expect(within(foot as HTMLElement).getByText('Total')).toBeTruthy();
    expect(screen.getByText('2 rows')).toBeTruthy();
    expect(screen.getByText('Cancelled invoices are left out.')).toBeTruthy();
  });

  it('asks the server again, with the search text, as you type', async () => {
    const user = userEvent.setup();
    await open();
    await user.type(screen.getByLabelText('Search in report'), 'may');
    await waitFor(() => expect(apiMock.get.mock.calls.some(([u, c]) => u === '/reports/sales-monthly' && c?.params?.q === 'may')).toBe(true));
  });

  it('sends the chosen dates', async () => {
    await open();
    const from = screen.getByLabelText('From') as HTMLInputElement;
    const user = userEvent.setup();
    await user.clear(from); await user.type(from, '2026-04-01');
    await waitFor(() => expect(apiMock.get.mock.calls.some(([u, c]) => u === '/reports/sales-monthly' && c?.params?.from === '2026-04-01')).toBe(true));
  });

  it('exports to Excel with the same filters, and prints a page with the shop name and totals', async () => {
    const user = userEvent.setup();
    await open();
    await screen.findByText('Apr 2026');
    apiMock.get.mockImplementation((url: string) => url.endsWith('/xlsx') ? Promise.resolve({ data: new ArrayBuffer(8) }) : Promise.resolve({ data: monthly }));
    printMock.saveBytes.mockResolvedValue('C:/x/sales-monthly.xlsx');
    await user.click(screen.getByRole('button', { name: 'Excel' }));
    await waitFor(() => expect(printMock.saveBytes).toHaveBeenCalled());
    expect(apiMock.get.mock.calls.some(([u, c]) => u === '/reports/sales-monthly/xlsx' && c?.responseType === 'arraybuffer')).toBe(true);
    expect(printMock.saveBytes.mock.calls[0].slice(1)).toEqual(['sales-monthly', 'xlsx', expect.stringContaining('spreadsheetml')]);

    await user.click(screen.getByRole('button', { name: 'Print' }));
    await waitFor(() => expect(printMock.printReport).toHaveBeenCalled());
    const html = printMock.printReport.mock.calls[0][0] as string;
    expect(html).toContain('Demo Garments');
    expect(html).toContain('Monthly sales');
    expect(html).toContain('₹5,040.00');
    expect(printMock.printReport.mock.calls[0][1]).toBe(false);   // 4 columns: portrait
  });

  it('shows an empty state with the search words, and server errors', async () => {
    const user = userEvent.setup();
    await open();
    respond({ '/auth/shop': { shopName: 'S', gstin: 'G' }, '/reports/sales-monthly': { ...monthly, rows: [], totals: {} } });
    await user.type(screen.getByLabelText('Search in report'), 'zzz');
    expect(await screen.findByText(/Nothing matches/)).toBeTruthy();
    apiMock.get.mockRejectedValue({ response: { data: { message: 'Choose a customer' } } });
    await user.type(screen.getByLabelText('Search in report'), 'q');
    expect((await screen.findByRole('alert')).textContent).toBe('Choose a customer');
  });

  it('asks you to choose a customer before showing a ledger', async () => {
    render(<MemoryRouter initialEntries={['/reports/customer-ledger']}><Routes><Route path="/reports/:id" element={<ReportsPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText(/Choose a customer to see their account/)).toBeTruthy();
    expect(apiMock.get.mock.calls.some(([u]) => u === '/reports/customer-ledger')).toBe(false);   // no pointless request
  });
});
