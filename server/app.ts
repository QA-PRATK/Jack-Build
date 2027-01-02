import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { Server } from 'http';
import { connectDb, getDbStatus } from './config/db';
import { errorHandler } from './middleware/error';
import { rateLimiter, requireAppKey } from './middleware/security';
import { backupRoutes, restoreNewRoute } from './modules/backup/routes';
import { startBackupScheduler } from './modules/backup/service';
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

export interface AppOptions {
  /** When set, every API request must carry this key in the x-app-key header. */
  apiKey?: string;
  /** Limits on sign-in, registration and restore-to-new-computer. Pass false to switch them off (tests). */
  rateLimit?: { max: number; windowMs: number } | false;
}

export function createApp(options: AppOptions = {}) {
  const app = express();
  app.use(helmet({ crossOriginResourcePolicy: false }));
  app.use(cors({ origin: true })); // API is bound to 127.0.0.1 and every route except login/register needs a JWT
  if (options.apiKey) app.use('/api', requireAppKey(options.apiKey));
  const limit = options.rateLimit === undefined ? { max: 30, windowMs: 60_000 } : options.rateLimit;
  if (limit) {
    for (const path of ['/api/auth/login', '/api/auth/register', '/api/auth/change-password']) app.use(path, rateLimiter(limit.max, limit.windowMs));
    app.use('/api/restore-new', rateLimiter(Math.max(3, Math.floor(limit.max / 6)), limit.windowMs));
  }
  app.use(express.json({ limit: '5mb' })); // room for logo and signature images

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
  app.use('/api/backups', backupRoutes);
  app.use('/api/restore-new', restoreNewRoute);
  app.use('/api/users', usersRoutes);
  app.use('/api/audit', auditRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/dashboard', dashboardRoutes);

  app.use(errorHandler);
  return app;
}

export interface StartOptions extends AppOptions {
  /** Check for due automatic backups while the app runs. Defaults to on. */
  scheduler?: boolean;
}

export async function startApiServer(mongoUri: string, port = 4848, options: StartOptions = {}): Promise<Server> {
  await connectDb(mongoUri);
  const app = createApp(options);
  return new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => {
      if (options.scheduler !== false) server.on('close', startBackupScheduler());
      resolve(server);
    });
  });
}
