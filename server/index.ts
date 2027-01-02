// Standalone API entry for development (`npm run dev:api`). In the packaged app, Electron starts the API itself.
import path from 'path';
import { startApiServer } from './app';

process.env.APP_DATA_DIR ??= path.join(process.cwd(), '.devdata');
const uri = process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27018/shopbilling?replicaSet=rs0';

startApiServer(uri, 4848, { apiKey: process.env.APP_API_KEY ?? 'dev-only-key' })
  .then(() => console.log('API ready on http://127.0.0.1:4848'))
  .catch((e) => { console.error('Failed to start API:', e.message); process.exit(1); });
