// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMock, respond } from './helpers';

vi.mock('../api/client', async () => ({ api: (await import('./helpers')).apiMock, errorMessage: (e: any) => e?.response?.data?.message ?? 'Something went wrong.' }));
import { RecordPaymentModal } from '../pages/payments/RecordPaymentModal';
import ReturnEditor from '../pages/returns/ReturnEditor';

beforeEach(() => { apiMock.get.mockReset(); apiMock.post.mockReset(); });
afterEach(cleanup);

describe('record payment', () => {
  const open = async (onDone = vi.fn()) => {
    respond({
      '/buyers': { items: [{ _id: 'b1', code: '1001', shopName: 'Local Store' }] },
      '/payments/customers/open/b1': { party: { outstanding: 300000 }, documents: [
        { _id: 'd1', docNo: 'INV-1', date: '2026-04-01', grandTotal: 100000, balance: 100000 }, { _id: 'd2', docNo: 'INV-2', date: '2026-04-02', grandTotal: 200000, balance: 200000 }] },
    });
    const user = userEvent.setup();
    render(<RecordPaymentModal side="customer" onClose={() => {}} onDone={onDone} />);
    await user.click(screen.getByLabelText('customer')); await user.type(screen.getByLabelText('customer'), 'Local');
    await user.click(await screen.findByRole('option', { name: /Local Store/ }));
    await screen.findByText(/owes you/);
    return user;
  };

  it('shows what a payment will settle before saving, oldest first', async () => {
    const user = await open();
    await user.type(screen.getByLabelText('Amount (₹)'), '1500');
    expect(await screen.findByText(/Settles/)).toBeTruthy();
    expect(screen.getByText('INV-1').closest('div')!.textContent).toContain('₹1,000.00');
    expect(screen.getByText('INV-2').closest('div')!.textContent).toMatch(/Part-pays.*₹500\.00/);
    expect(screen.queryByText(/kept as an advance/)).toBeNull();
  });

  it('warns when the amount is more than is due, and keeps the extra as an advance', async () => {
    const user = await open();
    await user.type(screen.getByLabelText('Amount (₹)'), '4000');
    expect((await screen.findByText(/will be kept as an advance/)).textContent).toContain('₹1,000.00');
  });

  it('will not allow more than the balance of one chosen invoice', async () => {
    const user = await open();
    await user.selectOptions(screen.getByDisplayValue(/Oldest unpaid/), 'd2');
    await user.type(screen.getByLabelText('Amount (₹)'), '2500');
    expect(await screen.findByText(/more than the balance of that invoice/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Record payment' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends the payment and reports success', async () => {
    const onDone = vi.fn();
    const user = await open(onDone);
    await user.type(screen.getByLabelText('Amount (₹)'), '1500');
    apiMock.post.mockResolvedValue({ data: { receiptNo: 'RCP/2026-27/00001' } });
    await user.click(screen.getByRole('button', { name: 'Record payment' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [url, body] = apiMock.post.mock.calls[0];
    expect(url).toBe('/payments/customers');
    expect(body).toMatchObject({ partyId: 'b1', amount: 150000, mode: 'cash', docId: undefined });
  });
});

describe('return screen', () => {
  const sale = {
    _id: 's1', invoiceNo: 'INV/2026-27/00009', date: '2026-05-02', grandTotal: 33600, balance: 23600, buyerId: 'b1', buyerSnapshot: { name: 'Return Buyer' },
    items: [{ _id: 'it1', productNo: 'RET-1', name: 'Cotton Shirt', color: 'Blue', qtyMilli: 3000, taxable: 30000, cgst: 1800, sgst: 1800, igst: 0, returnedQtyMilli: 0, returnedTaxable: 0, returnedCgst: 0, returnedSgst: 0, returnedIgst: 0 }],
  };
  const open = async () => {
    respond({ '/sales/s1': sale });
    render(<MemoryRouter initialEntries={['/returns/new?type=sales&doc=s1']}><Routes><Route path="/returns/new" element={<ReturnEditor />} /></Routes></MemoryRouter>);
    await screen.findByText(/Return Buyer/);
    return userEvent.setup();
  };

  it('shows the original invoice number in the locked box', async () => {
    await open();
    expect((screen.getByLabelText('Original invoice') as HTMLInputElement).value).toBe('INV/2026-27/00009');
  });

  it('works out the credit note: GST in proportion, set against the balance', async () => {
    const user = await open();
    await user.type(screen.getByLabelText('Return quantity RET-1'), '1');
    expect(await screen.findAllByText('₹112.00')).toBeTruthy();          // ₹100 + 12% GST
    expect(screen.getByText('GST taken back').parentElement!.textContent).toContain('₹12.00');
    expect(screen.getByText('Set against the unpaid balance').parentElement!.textContent).toContain('₹112.00');
    expect(screen.queryByText(/Refund paid to the customer/)).toBeNull();    // nothing left over to refund
  });

  it('offers a refund only for what the unpaid balance cannot absorb, and sends it', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'All' }));       // 3 units → ₹336, balance ₹236, ₹100 left
    expect(await screen.findByText(/Up to ₹100\.00/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Refund everything left' }));
    await user.type(screen.getByLabelText('Reason for the return'), 'Faulty stitching');
    apiMock.post.mockResolvedValue({ data: { returnNo: 'SRN/1' } });
    await user.click(screen.getByRole('button', { name: 'Save return' }));
    await waitFor(() => expect(apiMock.post).toHaveBeenCalled());
    const [url, body] = apiMock.post.mock.calls[0];
    expect(url).toBe('/returns/sales');
    expect(body).toMatchObject({ docId: 's1', reason: 'Faulty stitching', refundAmount: 10000, refundMode: 'cash', items: [{ itemId: 'it1', qtyMilli: 3000 }] });
  });

  it('refuses to return more than was sold', async () => {
    const user = await open();
    await user.type(screen.getByLabelText('Return quantity RET-1'), '4');
    expect(await screen.findByText('Only 3 left')).toBeTruthy();
    await user.type(screen.getByLabelText('Reason for the return'), 'Too many');
    await user.click(screen.getByRole('button', { name: 'Save return' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/more than what can still be returned/);
    expect(apiMock.post).not.toHaveBeenCalled();
  });
});
