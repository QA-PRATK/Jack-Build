// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiMock, respond } from './helpers';

vi.mock('../api/client', async () => ({ api: (await import('./helpers')).apiMock, errorMessage: (e: any) => e?.response?.data?.message ?? 'Something went wrong.' }));
const printMock = vi.hoisted(() => ({ saveBytes: vi.fn(), printReport: vi.fn(), saveReportPdf: vi.fn() }));
vi.mock('../lib/print', () => printMock);
import Layout from '../components/Layout';
import Account from '../pages/Account';
import Activity from '../pages/admin/Activity';
import Backup from '../pages/admin/Backup';
import Users from '../pages/admin/Users';
import Login from '../pages/Login';
import { useAuth } from '../store/auth';

const owner = { id: 'u1', name: 'Olive Owner', email: 'olive@shop.test', role: 'owner' };
beforeEach(() => { apiMock.get.mockReset(); apiMock.post.mockReset(); apiMock.put.mockReset(); apiMock.delete.mockReset(); Object.values(printMock).forEach((m) => m.mockReset()); useAuth.setState({ token: 't', owner }); });
afterEach(cleanup);

const users = [
  { _id: 'u1', name: 'Olive Owner', email: 'olive@shop.test', mobile: '9876543210', role: 'owner', isActive: true, lastLoginAt: '2026-12-01T10:00:00Z' },
  { _id: 'u2', name: 'Mina Manager', email: 'mina@shop.test', mobile: '9811111111', role: 'manager', isActive: true },
  { _id: 'u3', name: 'Locked Larry', email: 'larry@shop.test', mobile: '9822222222', role: 'staff', isActive: true, lockedUntil: new Date(Date.now() + 600000).toISOString() },
];

describe('users screen', () => {
  const open = async () => { respond({ '/users': users }); render(<MemoryRouter><Users /></MemoryRouter>); await screen.findByText('Mina Manager'); return userEvent.setup(); };

  it('lists people with their role and status, and will not let you deactivate yourself', async () => {
    await open();
    expect(screen.getByText('(you)')).toBeTruthy();
    expect(screen.getByText('Locked')).toBeTruthy();
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).queryByRole('button', { name: 'Deactivate' })).toBeNull();            // your own row
    expect(within(rows[2]).getByRole('button', { name: 'Deactivate' })).toBeTruthy();
    expect(screen.getByText(/What each role can do/)).toBeTruthy();
  });

  it('adds a user and shows what the server says is wrong with a field', async () => {
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Add a user' }));
    await user.type(screen.getByLabelText('Name'), 'Chandu');
    await user.type(screen.getByLabelText('Email (used to sign in)'), 'chandu@shop.test');
    await user.type(screen.getByLabelText('Mobile number'), '9833333333');
    await user.type(screen.getByLabelText(/^Password/), 'weak');
    apiMock.post.mockRejectedValueOnce({ response: { data: { message: 'Please correct the highlighted fields', fields: { password: 'Use at least 8 characters' } } } });
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(await screen.findByText('Use at least 8 characters')).toBeTruthy();
    await user.clear(screen.getByLabelText(/^Password/)); await user.type(screen.getByLabelText(/^Password/), 'Strong1234');
    apiMock.post.mockResolvedValueOnce({ data: {} });
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    await waitFor(() => expect(apiMock.post).toHaveBeenLastCalledWith('/users', { name: 'Chandu', email: 'chandu@shop.test', mobile: '9833333333', role: 'staff', password: 'Strong1234' }));
  });

  it('deactivates someone only after confirming, and sets a new password', async () => {
    const user = await open();
    await user.click(within(screen.getAllByRole('row')[2]).getByRole('button', { name: 'Deactivate' }));
    expect(await screen.findByText(/signed out at once/)).toBeTruthy();
    expect(apiMock.put).not.toHaveBeenCalled();
    apiMock.put.mockResolvedValue({ data: {} });
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(apiMock.put).toHaveBeenCalledWith('/users/u2', { name: 'Mina Manager', email: 'mina@shop.test', mobile: '9811111111', role: 'manager', isActive: false }));

    await user.click(within(screen.getAllByRole('row')[3]).getByRole('button', { name: 'New password' }));
    const setBtn = screen.getByRole('button', { name: 'Set password' }) as HTMLButtonElement;
    expect(setBtn.disabled).toBe(true);
    await user.type(screen.getByRole('textbox', { name: /^New password/ }), 'Fresh1234');
    apiMock.post.mockResolvedValue({ data: { ok: true } });
    await user.click(setBtn);
    await waitFor(() => expect(apiMock.post).toHaveBeenCalledWith('/users/u3/password', { password: 'Fresh1234' }));
  });
});

describe('backup screen', () => {
  const items = [
    { name: '1001_20261219-101500_manual.sbbackup', kind: 'manual', size: 2_400_000, createdAt: '2026-12-19T04:45:00Z', encrypted: true },
    { name: '1001_20261219-020000_auto.sbbackup', kind: 'auto', size: 90_000, createdAt: '2026-12-18T20:30:00Z', encrypted: false },
  ];
  const open = async () => {
    respond({ '/backups': { items, settings: { autoEnabled: true, intervalHours: 24, keepLast: 10 } }, '/auth/shop': { shopCode: '1001' } });
    render(<MemoryRouter><Backup /></MemoryRouter>);
    await screen.findByText('Made by you');
    return userEvent.setup();
  };

  it('lists backups with their kind, size and protection', async () => {
    await open();
    expect(screen.getByText('Automatic')).toBeTruthy();
    expect(screen.getByText('2.3 MB')).toBeTruthy();
    expect(screen.getByText('88 KB')).toBeTruthy();
    expect(screen.getAllByText('Password protected')).toHaveLength(1);
  });

  it('needs matching passwords before making a protected backup, then sends it', async () => {
    const user = await open();
    await user.click(screen.getByLabelText(/Protect this backup with a password/));
    const go = screen.getByRole('button', { name: 'Back up now' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    await user.type(screen.getByLabelText(/^Password/), 'Backup-pass-1');
    await user.type(screen.getByLabelText(/^Type it again/), 'Backup-pass-2');
    expect(await screen.findByText('The passwords do not match')).toBeTruthy();
    expect(go.disabled).toBe(true);
    await user.clear(screen.getByLabelText(/^Type it again/)); await user.type(screen.getByLabelText(/^Type it again/), 'Backup-pass-1');
    expect(go.disabled).toBe(false);
    apiMock.post.mockResolvedValue({ data: {} });
    await user.click(go);
    await waitFor(() => expect(apiMock.post).toHaveBeenCalledWith('/backups', { password: 'Backup-pass-1' }));
  });

  it('saves a copy through the Save dialog', async () => {
    const user = await open();
    apiMock.get.mockImplementation((url: string) => url.endsWith('/download') ? Promise.resolve({ data: new ArrayBuffer(4) }) : Promise.resolve({ data: {} }));
    printMock.saveBytes.mockResolvedValue('E:/usb/backup.sbbackup');
    await user.click(screen.getAllByRole('button', { name: 'Save a copy…' })[1]);
    await waitFor(() => expect(printMock.saveBytes).toHaveBeenCalled());
    expect(printMock.saveBytes.mock.calls[0].slice(1)).toEqual([items[1].name, 'sbbackup', 'application/octet-stream']);
  });

  it('will not restore until the shop ID is typed, and asks for the password of a protected backup', async () => {
    const user = await open();
    await user.click(screen.getAllByRole('button', { name: 'Restore' })[0]);
    expect(await screen.findByText(/This replaces everything in this shop/)).toBeTruthy();
    expect(screen.getByText(/safety copy of the current data/)).toBeTruthy();
    const go = screen.getByRole('button', { name: 'Replace data with this backup' }) as HTMLButtonElement;
    await user.type(screen.getByLabelText(/Type your shop ID \(1001\)/), '1002');
    expect(go.disabled).toBe(true);
    await user.clear(screen.getByLabelText(/Type your shop ID/)); await user.type(screen.getByLabelText(/Type your shop ID/), '1001');
    expect(go.disabled).toBe(true);                                                   // still needs the backup's password
    await user.type(screen.getByLabelText('Backup password'), 'Backup-pass-1');
    expect(go.disabled).toBe(false);
    apiMock.post.mockResolvedValue({ data: { restored: 118, safetyCopy: 'x' } });
    await user.click(go);
    await waitFor(() => expect(apiMock.post).toHaveBeenCalledWith(`/backups/${items[0].name}/restore`, { password: 'Backup-pass-1', confirmShopCode: '1001' }));
  });

  it('restores from a file on a USB drive, and asks for a password only when the file needs one', async () => {
    const user = await open();
    const file = new File(['bytes'], 'shop-backup.sbbackup');
    fireEvent.change(screen.getByLabelText('Backup file'), { target: { files: [file] } });
    await user.type(await screen.findByLabelText(/Type your shop ID/), '1001');
    apiMock.post.mockRejectedValueOnce({ response: { data: { message: 'This backup is protected by a password. Enter it to continue.', code: 'PASSWORD_REQUIRED' } } });
    await user.click(screen.getByRole('button', { name: 'Replace data with this backup' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/protected by a password/);
    await user.type(screen.getByLabelText('Backup password'), 'Open sesame 1');
    apiMock.post.mockResolvedValueOnce({ data: { restored: 40, safetyCopy: 'y' } });
    await user.click(screen.getByRole('button', { name: 'Replace data with this backup' }));
    await waitFor(() => expect(apiMock.post).toHaveBeenCalledTimes(2));
    const [url, body, config] = apiMock.post.mock.calls[1];
    expect(url).toBe('/backups/upload/restore');
    expect(body).toBe(file);
    expect(config.headers).toMatchObject({ 'x-confirm-shop-code': '1001', 'x-backup-password': encodeURIComponent('Open sesame 1') });
  });

  it('saves the automatic backup settings', async () => {
    const user = await open();
    await user.selectOptions(screen.getByLabelText('How often'), '6');
    apiMock.put.mockResolvedValue({ data: {} });
    await user.click(screen.getByRole('button', { name: 'Save automatic backup settings' }));
    await waitFor(() => expect(apiMock.put).toHaveBeenCalledWith('/backups/settings', { autoEnabled: true, intervalHours: 6, keepLast: 10 }));
  });
});

describe('restoring on a new computer', () => {
  it('rebuilds the shop from a file straight from the sign-in screen', async () => {
    const user = userEvent.setup();
    useAuth.setState({ token: undefined, owner: undefined });
    render(<MemoryRouter><Login /></MemoryRouter>);
    await user.click(screen.getByRole('button', { name: 'Restore from a backup file' }));
    const restore = screen.getByRole('button', { name: 'Restore shop' }) as HTMLButtonElement;
    expect(restore.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Backup file'), { target: { files: [new File(['b'], 'x.sbbackup')] } });
    apiMock.post.mockRejectedValueOnce({ response: { data: { message: 'This backup is protected by a password.', code: 'PASSWORD_REQUIRED' } } });
    await user.click(restore);
    await screen.findByText(/protected by a password/);
    await user.type(screen.getByLabelText('Backup password'), 'Backup-pass-1');
    apiMock.post.mockResolvedValueOnce({ data: { restored: 99, shopCode: '1001', shopName: 'Demo Garments', owners: ['olive@shop.test'] } });
    await user.click(screen.getByRole('button', { name: 'Restore shop' }));
    expect(await screen.findByText('Demo Garments')).toBeTruthy();
    expect(screen.getByText(/olive@shop.test/)).toBeTruthy();
    expect(apiMock.post.mock.calls[1][0]).toBe('/restore-new');
    expect(apiMock.post.mock.calls[1][2].headers['x-backup-password']).toBe('Backup-pass-1');
  });
});

describe('account and menu', () => {
  it('changes your password and keeps this window signed in with the fresh token', async () => {
    const user = userEvent.setup();
    render(<MemoryRouter><Account /></MemoryRouter>);
    const go = screen.getByRole('button', { name: 'Change password' }) as HTMLButtonElement;
    await user.type(screen.getByLabelText('Current password'), 'Old-pass-1');
    await user.type(screen.getByLabelText(/^New password/), 'weak');
    expect(await screen.findByText('Not strong enough yet')).toBeTruthy();
    expect(go.disabled).toBe(true);
    await user.clear(screen.getByLabelText(/^New password/)); await user.type(screen.getByLabelText(/^New password/), 'Newer-pass-2');
    await user.type(screen.getByLabelText(/^Type the new password again/), 'Newer-pass-3');
    expect(await screen.findByText('The passwords do not match')).toBeTruthy();
    await user.clear(screen.getByLabelText(/^Type the new password again/)); await user.type(screen.getByLabelText(/^Type the new password again/), 'Newer-pass-2');
    apiMock.post.mockResolvedValue({ data: { token: 'fresh-token' } });
    await user.click(go);
    await waitFor(() => expect(useAuth.getState().token).toBe('fresh-token'));
    expect(apiMock.post).toHaveBeenCalledWith('/auth/change-password', { currentPassword: 'Old-pass-1', newPassword: 'Newer-pass-2' });
  });

  const menu = async (role: string) => {
    useAuth.setState({ token: 't', owner: { ...owner, role } });
    respond({ '/auth/shop': { shopName: 'Demo' }, '/health': { db: 'connected' } });
    render(<MemoryRouter><Routes><Route element={<Layout />}><Route index element={<p>home</p>} /></Route></Routes></MemoryRouter>);
    await screen.findByText('home');
    return screen.getAllByRole('link').map((a) => a.textContent);
  };
  it('shows an owner everything, a manager no admin pages, and a cashier only billing and lookups', async () => {
    const o = await menu('owner'); cleanup();
    expect(o).toEqual(expect.arrayContaining(['Users', 'Backup and restore', 'Activity log', 'Settings', 'Purchases', 'Reports']));
    const m = await menu('manager'); cleanup();
    expect(m).toEqual(expect.arrayContaining(['Purchases', 'Payments', 'Reports', 'Sales billing']));
    for (const hidden of ['Users', 'Backup and restore', 'Activity log', 'Settings']) expect(m).not.toContain(hidden);
    const c = await menu('staff');
    expect(c).toEqual(expect.arrayContaining(['Dashboard', 'Sales billing', 'Products', 'Inventory', 'Customers']));
    for (const hidden of ['Purchases', 'Suppliers', 'Payments', 'Returns', 'Reports', 'Invoice design', 'Users', 'Backup and restore', 'Settings']) expect(c).not.toContain(hidden);
  });
});

describe('activity log', () => {
  it('shows who did what in plain words, without secrets', async () => {
    respond({ '/audit': { items: [{ _id: 'a1', at: '2026-12-19T05:00:00Z', user: 'Olive Owner', action: 'RESET_PASSWORD', entity: 'Owner', after: { email: 'mina@shop.test', passwordHash: '$2a$12$secret' } }], total: 1, pages: 1, page: 1, actions: ['RESET_PASSWORD', 'LOGIN'] } });
    render(<MemoryRouter><Activity /></MemoryRouter>);
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Reset password')).toBeTruthy();
    expect(within(table).getByText('Olive Owner')).toBeTruthy();
    expect(screen.getByText(/mina@shop.test/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('secret');
    await userEvent.setup().selectOptions(screen.getByLabelText('Action'), 'LOGIN');
    await waitFor(() => expect(apiMock.get.mock.calls.some(([u, c]) => u === '/audit' && c?.params?.action === 'LOGIN')).toBe(true));
  });
});
