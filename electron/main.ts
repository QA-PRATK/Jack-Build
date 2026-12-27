import { app, BrowserWindow, dialog } from 'electron';
import path from 'path';
import type { Server } from 'http';
import { startMongo, stopMongo } from './mongod';
import { registerPrinting } from './printing';

let apiServer: Server | undefined;
let mainWindow: BrowserWindow | undefined;

async function boot() {
  const dataDir = app.getPath('userData');
  process.env.APP_DATA_DIR = dataDir;

  // In development, `npm run dev` runs the database and API separately.
  if (process.env.EXTERNAL_BACKEND !== '1') {
    const { startApiServer } = await import('../server/app');
    const mongoUri = await startMongo(path.join(dataDir, 'db'));
    apiServer = await startApiServer(mongoUri, 4848);
  }

  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1100, minHeight: 700,
    title: 'Shop Billing', backgroundColor: '#101923',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  mainWindow = win;
  registerPrinting(() => mainWindow);

  if (app.isPackaged) win.loadFile(path.join(__dirname, '../../dist/index.html'));
  else win.loadURL('http://127.0.0.1:5173');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.whenReady().then(() =>
    boot().catch((err) => {
      dialog.showErrorBox('Shop Billing could not start', String(err?.message ?? err));
      app.quit();
    }),
  );
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  apiServer?.close();
  stopMongo();
});
