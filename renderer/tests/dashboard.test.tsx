// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMock, respond } from './helpers';

vi.mock('../api/client', async () => ({ api: (await import('./helpers')).apiMock, errorMessage: (e: any) => e?.response?.data?.message ?? 'Something went wrong.' }));
import Dashboard from '../pages/Dashboard';

const doc = (count: number, total: number, returned = 0) => ({ count, total, returned, net: total - returned, balance: 0 });
const payload = {
  range: { from: '2026-04-01', to: '2026-05-31' }, today: '2026-05-31',
  day: { sales: doc(1, 105000), purchases: doc(0, 0), profit: { revenue: 100000, cogs: 40000, profit: 60000, discount: 0, gst: 5000 } },
  period: { sales: doc(2, 504000, 105000), purchases: doc(1, 840000), profit: { revenue: 380000, cogs: 160000, profit: 220000, discount: 20000, gst: 19000 } },
  totals: { customers: 12, suppliers: 4, products: 80, inventoryValue: 64000000, customerOutstanding: 6000000, supplierOutstanding: 44000000, lowStock: 3 },
  lowStock: [{ _id: 'p1', productNo: 'LOW-1', name: 'Cotton Shirt', color: 'Blue', stockMilli: 1000, minStockMilli: 5000 }],
  recentInvoices: [{ _id: 'i1', invoiceNo: 'INV/2026-27/00007', date: '2026-05-31', customer: 'Local Store', total: 105000, status: 'paid' }],
  recentPurchases: [{ _id: 'u1', entryNo: 'PUR/2026-27/00001', date: '2026-04-01', supplier: 'Textile Traders', total: 840000, status: 'partial' }],
  monthlySales: Array.from({ length: 12 }, (_, i) => ({ key: `2025-${i}`, label: `M${i + 1}`, total: i === 11 ? 189000 : 0, count: 0 })),
  monthlyPurchases: Array.from({ length: 12 }, (_, i) => ({ key: `2025-${i}`, label: `M${i + 1}`, total: i === 10 ? 840000 : 0, count: 0 })),
  payments: { received: 339000, receivedAtBilling: 289000, receivedLater: 50000, paid: 400000, byMode: [{ mode: 'cash', received: 239000, paid: 300000 }, { mode: 'upi', received: 100000, paid: 0 }] },
};
afterEach(cleanup);
beforeEach(() => { apiMock.get.mockReset(); });

describe('dashboard', () => {
  it('shows today, the period, the totals, charts and recent activity', async () => {
    respond({ '/auth/shop': { shopName: 'Demo Garments', gstin: '24ABCDE1234F1Z5' }, '/dashboard': payload });
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const today = await screen.findByLabelText('Today');
    expect(within(today).getByText('₹1,050.00')).toBeTruthy();
    expect(within(today).getByText('₹600.00')).toBeTruthy();           // today's estimated profit
    const period = screen.getByLabelText(/2026|Apr|Selected/i, { selector: 'section' });
    expect(within(period).getByText('₹3,990.00')).toBeTruthy();         // sales after returns
    expect(within(period).getByText('₹2,200.00')).toBeTruthy();         // estimated profit
    expect(within(period).getByText(/57\.9%/)).toBeTruthy();
    expect(screen.getByText('₹6,40,000.00')).toBeTruthy();              // Indian digit grouping
    expect(screen.getAllByRole('img').length).toBe(2);                  // the two bar charts
    expect(screen.getByRole('img', { name: /Monthly sales/ }).getAttribute('aria-label')).toContain('M12 ₹1,890.00');
    expect(screen.getByText('INV/2026-27/00007')).toBeTruthy();
    expect(screen.getByText('Textile Traders')).toBeTruthy();
    expect(screen.getByText('LOW-1')).toBeTruthy();
    expect(screen.getByText('Total')).toBeTruthy();
  });

  it('asks for the new dates when a quick range is chosen', async () => {
    respond({ '/auth/shop': { shopName: 'S', gstin: 'G' }, '/dashboard': payload });
    const user = userEvent.setup();
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await screen.findByLabelText('Today');
    await user.click(screen.getByRole('button', { name: 'This month' }));
    const last = apiMock.get.mock.calls.filter(([u]) => u === '/dashboard').pop()!;
    expect(last[1].params.from).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it('shows a plain welcome, not figures, to a role without access', async () => {
    apiMock.get.mockImplementation((url: string) => url === '/dashboard' ? Promise.reject({ response: { status: 403, data: { message: 'no' } } }) : Promise.resolve({ data: { shopName: 'Demo Garments', gstin: 'G' } }));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText(/business overview is for the owner and managers/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New invoice' })).toBeTruthy();
  });
});
