import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../store/auth';
import { useTheme } from '../store/theme';
import { Toaster } from './Toaster';

export type Role = 'owner' | 'manager' | 'staff';
const ALL: Role[] = ['owner', 'manager', 'staff'];
const MGR: Role[] = ['owner', 'manager'];

/** What each role sees in the menu. The server enforces the same rules, so hiding a page is only a convenience. */
export const MODULES: { path: string; label: string; phase: number; done?: boolean; roles: Role[] }[] = [
  { path: '/', label: 'Dashboard', phase: 3, roles: ALL },
  { path: '/sales', label: 'Sales billing', phase: 8, done: true, roles: ALL },
  { path: '/purchases', label: 'Purchases', phase: 6, done: true, roles: MGR },
  { path: '/products', label: 'Products', phase: 5, done: true, roles: ALL },
  { path: '/inventory', label: 'Inventory', phase: 7, done: true, roles: ALL },
  { path: '/buyers', label: 'Customers', phase: 4, done: true, roles: ALL },
  { path: '/sellers', label: 'Suppliers', phase: 4, done: true, roles: MGR },
  { path: '/payments', label: 'Payments', phase: 10, done: true, roles: MGR },
  { path: '/returns', label: 'Returns', phase: 11, done: true, roles: MGR },
  { path: '/reports', label: 'Reports', phase: 12, done: true, roles: MGR },
  { path: '/templates', label: 'Invoice design', phase: 9, done: true, roles: MGR },
  { path: '/shop', label: 'Shop details', phase: 3, roles: ['owner'] },
  { path: '/settings', label: 'Settings', phase: 9, done: true, roles: ['owner'] },
  { path: '/users', label: 'Users', phase: 13, done: true, roles: ['owner'] },
  { path: '/backup', label: 'Backup and restore', phase: 13, done: true, roles: ['owner'] },
  { path: '/activity', label: 'Activity log', phase: 13, done: true, roles: ['owner'] },
];

function DbStatus() {
  const [status, setStatus] = useState<'connected' | 'connecting' | 'disconnected'>('connecting');
  useEffect(() => {
    const check = () => api.get('/health').then((r) => setStatus(r.data.db)).catch(() => setStatus('disconnected'));
    check();
    const id = setInterval(check, 10000);
    return () => clearInterval(id);
  }, []);
  const color = status === 'connected' ? 'bg-emerald-500' : status === 'connecting' ? 'bg-amber-500' : 'bg-red-500';
  const text = status === 'connected' ? 'Database connected' : status === 'connecting' ? 'Connecting…' : 'Database offline';
  return (
    <span className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400" title={text}>
      <span className={`h-2 w-2 rounded-full ${color}`} /> {text}
    </span>
  );
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(id); }, []);
  return (
    <time className="text-sm text-slate-600 dark:text-slate-300">
      {now.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}
      {', '}
      {now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}
    </time>
  );
}

export default function Layout() {
  const nav = useNavigate();
  const { owner, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const [shopName, setShopName] = useState('');
  useEffect(() => { api.get('/auth/shop').then((r) => setShopName(r.data.shopName)).catch(() => {}); }, []);

  const signOut = async () => {
    try { await api.post('/auth/logout'); } catch { /* signing out locally anyway */ }
    logout();
    nav('/login');
  };

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col bg-ink-800 text-slate-300">
        <div className="px-5 py-5 text-lg font-semibold text-white">{shopName || 'Shop Billing'}</div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">
          {MODULES.filter((m) => m.roles.includes((owner?.role ?? 'staff') as Role)).map((m) => (
            <NavLink key={m.path} to={m.path} end={m.path === '/'}
              className={({ isActive }) => `block rounded-md px-3 py-2 text-sm ${isActive ? 'bg-brand-600 text-white' : 'hover:bg-ink-700'}`}>
              {m.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3 dark:border-ink-700 dark:bg-ink-800">
          <Clock />
          <div className="flex items-center gap-4">
            <DbStatus />
            <button className="btn-ghost" onClick={toggle} aria-label="Switch colour theme">{theme === 'light' ? 'Dark mode' : 'Light mode'}</button>
            <NavLink to="/account" className="text-sm font-medium hover:underline" title="Your account">{owner?.name}</NavLink>
            <button className="btn-ghost" onClick={signOut}>Sign out</button>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto p-6"><Outlet /></main>
        <Toaster />
      </div>
    </div>
  );
}
