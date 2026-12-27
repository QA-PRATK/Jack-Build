import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { Server } from 'http';
import { connectDb, getDbStatus } from './config/db';
import { errorHandler } from './middleware/error';
import auditRoutes from './modules/audit/routes';
import usersRoutes from './modules/users/routes';
import authRoutes from './modules/auth/routes';
import inventoryRoutes from './modules/inventory/routes';
import { partyRouter } from './modules/parties/routes';
import paymentRoutes from './modules/payments/routes';
import returnRoutes from './modules/returns/routes';
import { dashboardRoutes, reportRoutes } from './modules/reports/routes';
import salesRoutes from './modules/sales/routes';
import { settingsRoutes, templateRoutes } from './modules/templates/routes';
import productRoutes from './modules/products/routes';
import purchaseRoutes from './modules/purchases/routes';

export function createApp() {
  const app = express();
  app.use(helmet({ crossOriginResourcePolicy: false }));
  app.use(cors({ origin: true })); // API is bound to 127.0.0.1 and every route except login/register needs a JWT
  app.use(express.json({ limit: '5mb' })); // room for logo/signature images in later phases

  app.get('/api/health', (_req, res) => res.json({ db: getDbStatus() }));
  app.use('/api/auth', authRoutes);
  app.use('/api/sellers', partyRouter('seller'));
  app.use('/api/buyers', partyRouter('buyer'));
  app.use('/api/products', productRoutes);
  app.use('/api/purchases', purchaseRoutes);
  app.use('/api/inventory', inventoryRoutes);
  app.use('/api/sales', salesRoutes);
  app.use('/api/templates', templateRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/returns', returnRoutes);
  app.use('/api/users', usersRoutes);
  app.use('/api/audit', auditRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/dashboard', dashboardRoutes);

  app.use(errorHandler);
  return app;
}

export async function startApiServer(mongoUri: string, port = 4848): Promise<Server> {
  await connectDb(mongoUri);
  const app = createApp();
  return new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => resolve(server));
  });
}
