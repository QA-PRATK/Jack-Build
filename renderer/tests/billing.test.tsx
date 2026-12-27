// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMock, respond } from './helpers';

vi.mock('../api/client', async () => ({ api: (await import('./helpers')).apiMock, errorMessage: (e: any) => e?.response?.data?.message ?? 'Something went wrong.' }));
import BillingPage from '../pages/sales/BillingPage';
import { useAuth } from '../store/auth';

const shop = { shopName: 'Demo Garments', gstin: '24ABCDE1234F1Z5', stateCode: '24' };
const shirt = { _id: 'p1', productNo: 'SH-001', name: 'Cotton Shirt', brand: 'Urban', color: 'Blue', size: 'M', unit: 'PCS', gstRateBp: 500, sellingPrice: 79900, stockMilli: 20000 };
const intra = { _id: 'b1', code: '1001', shopName: 'Local Store', gstin: '24PQRST5678L1Z2', creditLimit: 100000, outstanding: 0 };
const inter = { _id: 'b2', code: '1002', shopName: 'Pune Wholesale', gstin: '27PQRST5678L1Z2', creditLimit: 0, outstanding: 0 };

const setup = () => {
  respond({ '/auth/shop': shop, '/settings': { priceMode: 'exclusive', allowNegativeStock: false }, '/templates': [], '/products': { items: [shirt] }, '/buyers': { items: [intra, inter] } });
  return userEvent.setup();
};
const pickShirt = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByLabelText('Product 1'));
  await user.type(screen.getByLabelText('Product 1'), 'SH');
  await user.click(await screen.findByRole('option', { name: /SH-001/ }));
};
const open = async () => { render(<MemoryRouter><BillingPage /></MemoryRouter>); await screen.findByText('New invoice'); };

beforeEach(() => { apiMock.post.mockReset(); useAuth.setState({ token: 't', owner: { id: 'u', name: 'Owner', email: 'o@x.in', role: 'owner' } }); });
afterEach(cleanup);

describe('billing screen', () => {
  it('fills the price and works out GST, round-off and the total as you type', async () => {
    const user = setup(); await open(); await pickShirt(user);
    expect((screen.getByLabelText('Price 1') as HTMLInputElement).value).toBe('799.00');
    expect(await screen.findByText('₹838.95')).toBeTruthy();            // 799 + 5% GST on the row
    expect(screen.getAllByText('₹839.00').length).toBeGreaterThan(0);   // rounded to the rupee
    expect(screen.getByText('CGST')).toBeTruthy();
    expect(screen.getByText('SGST')).toBeTruthy();
    expect(screen.queryByText('IGST')).toBeNull();

    await user.clear(screen.getByLabelText('Quantity 1')); await user.type(screen.getByLabelText('Quantity 1'), '2');
    await user.type(screen.getByLabelText('Discount 1'), '100');
    // 2 × 799 − 100 = 1498; GST 74.90 → 1572.90 → rounds to 1573
    expect(await screen.findByText('₹1,572.90')).toBeTruthy();
    expect(screen.getAllByText('₹1,573.00').length).toBeGreaterThan(0);
  });

  it('saves a paid-in-full walk-in sale with the right payload', async () => {
    const user = setup(); await open(); await pickShirt(user);
    await user.click(screen.getByRole('button', { name: 'Paid in full (cash)' }));
    apiMock.post.mockResolvedValue({ data: { _id: 's1', invoiceNo: 'INV/2026-27/00001' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(apiMock.post).toHaveBeenCalled());
    const [url, body] = apiMock.post.mock.calls[0];
    expect(url).toBe('/sales');
    expect(body.buyerId).toBeUndefined();
    expect(body.items).toEqual([{ productId: 'p1', qtyMilli: 1000, unitPrice: 79900, discount: 0 }]);
    expect(body.payments).toEqual([{ mode: 'cash', amount: 83900, ref: undefined }]);
    expect(body.stockOverride).toBe(false);
  });

  it('will not save an unpaid walk-in sale, and says why', async () => {
    const user = setup(); await open(); await pickShirt(user);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/paid in full/);
    expect(apiMock.post).not.toHaveBeenCalled();
  });

  it('uses IGST for a customer in another state and shows the credit warning', async () => {
    const user = setup(); await open(); await pickShirt(user);
    await user.click(screen.getByLabelText('Customer')); await user.type(screen.getByLabelText('Customer'), 'Pune');
    await user.click(await screen.findByRole('option', { name: /Pune Wholesale/ }));
    expect(await screen.findByText('IGST')).toBeTruthy();
    expect(screen.queryByText('CGST')).toBeNull();
    expect(screen.getByText(/IGST applies/)).toBeTruthy();
  });

  it('warns before selling more than is in stock, and offers the override to an owner', async () => {
    const user = setup(); await open(); await pickShirt(user);
    await user.clear(screen.getByLabelText('Quantity 1')); await user.type(screen.getByLabelText('Quantity 1'), '25');
    expect((await screen.findByText(/Not enough stock/)).textContent).toMatch(/SH-001/);
    expect(screen.getByLabelText(/Sell anyway/)).toBeTruthy();
    // a customer is chosen so credit is allowed; without the override the save is refused
    await user.click(screen.getByLabelText('Customer')); await user.type(screen.getByLabelText('Customer'), 'Local');
    await user.click(await screen.findByRole('option', { name: /Local Store/ }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((a) => /Not enough stock/.test(a.textContent ?? ''))).toBe(true);
    expect(alerts.some((a) => /credit limit/.test(a.textContent ?? ''))).toBe(true);   // this credit sale is also over the customer's limit
    expect(apiMock.post).not.toHaveBeenCalled();
    apiMock.post.mockResolvedValue({ data: { _id: 's2', invoiceNo: 'INV/2' } });
    await user.click(screen.getByLabelText(/Sell anyway/));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(apiMock.post).toHaveBeenCalled());
    expect(apiMock.post.mock.calls[0][1]).toMatchObject({ buyerId: 'b1', stockOverride: true, payments: [] });
  });

  it('does not offer the override to a cashier', async () => {
    useAuth.setState({ token: 't', owner: { id: 'u', name: 'Cashier', email: 'c@x.in', role: 'staff' } });
    const user = setup(); await open(); await pickShirt(user);
    await user.clear(screen.getByLabelText('Quantity 1')); await user.type(screen.getByLabelText('Quantity 1'), '25');
    expect((await screen.findByText(/Not enough stock/)).textContent).toMatch(/Ask the owner or a manager/);
    expect(screen.queryByLabelText(/Sell anyway/)).toBeNull();
  });

  it('shows the server message when saving fails', async () => {
    const user = setup(); await open(); await pickShirt(user);
    await user.click(screen.getByRole('button', { name: 'Paid in full (cash)' }));
    apiMock.post.mockRejectedValue({ response: { data: { message: 'Not enough stock: SH-001' } } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not enough stock: SH-001');
  });
});
