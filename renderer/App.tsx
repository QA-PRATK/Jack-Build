import { Navigate, Route, Routes } from 'react-router-dom';
import Layout, { MODULES } from './components/Layout';
import Dashboard from './pages/Dashboard';
import Login from './pages/Login';
import InventoryPage from './pages/inventory/InventoryPage';
import Planned from './pages/Planned';
import Settings from './pages/Settings';
import TemplatesPage from './pages/templates/TemplatesPage';
import BillingPage from './pages/sales/BillingPage';
import SalesPage from './pages/sales/SalesPage';
import SaleView from './pages/sales/SaleView';
import PaymentsPage from './pages/payments/PaymentsPage';
import ReturnEditor from './pages/returns/ReturnEditor';
import ReturnsPage from './pages/returns/ReturnsPage';
import ReportsPage from './pages/reports/ReportsPage';
import Account from './pages/Account';
import Activity from './pages/admin/Activity';
import Backup from './pages/admin/Backup';
import Users from './pages/admin/Users';
import PartyPage from './pages/parties/PartyPage';
import ProductsPage from './pages/products/ProductsPage';
import PurchaseEditor from './pages/purchases/PurchaseEditor';
import PurchasesPage from './pages/purchases/PurchasesPage';
import PurchaseView from './pages/purchases/PurchaseView';
import Register from './pages/Register';
import ShopSettings from './pages/ShopSettings';
import { useAuth } from './store/auth';

export default function App() {
  const token = useAuth((s) => s.token);
  if (!token) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/reports/:id" element={<ReportsPage />} />
        <Route path="/shop" element={<ShopSettings />} />
        <Route path="/buyers" element={<PartyPage kind="buyer" />} />
        <Route path="/sellers" element={<PartyPage kind="seller" />} />
        <Route path="/products" element={<ProductsPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/account" element={<Account />} />
        <Route path="/users" element={<Users />} />
        <Route path="/backup" element={<Backup />} />
        <Route path="/activity" element={<Activity />} />
        <Route path="/templates" element={<TemplatesPage />} />
        <Route path="/payments" element={<PaymentsPage />} />
        <Route path="/returns" element={<ReturnsPage />} />
        <Route path="/returns/new" element={<ReturnEditor />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route path="/sales/new" element={<BillingPage />} />
        <Route path="/sales/:id" element={<SaleView />} />
        <Route path="/purchases" element={<PurchasesPage />} />
        <Route path="/purchases/new" element={<PurchaseEditor />} />
        <Route path="/purchases/:id" element={<PurchaseView />} />
        <Route path="/purchases/:id/edit" element={<PurchaseEditor />} />
        {MODULES.filter((m) => m.phase > 3 && !m.done).map((m) => <Route key={m.path} path={m.path} element={<Planned />} />)}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
