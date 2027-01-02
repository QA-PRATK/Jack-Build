import { BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'fs';
import os from 'os';
import path from 'path';

const PAPERS = ['A4', 'A5', 'THERMAL_58', 'THERMAL_80'] as const;
type Paper = (typeof PAPERS)[number];
const MAX_HTML = 6 * 1024 * 1024;

const printSize = (p: Paper) => (p === 'A4' || p === 'A5' ? p : { width: (p === 'THERMAL_58' ? 58 : 80) * 1000, height: 297_000 }); // microns
const pdfSize = (p: Paper) => (p === 'A4' || p === 'A5' ? p : { width: (p === 'THERMAL_58' ? 58 : 80) / 25.4, height: 297 / 25.4 }); // inches

function check(html: unknown, paper: unknown): { html: string; paper: Paper } {
  if (typeof html !== 'string' || html.length === 0 || html.length > MAX_HTML) throw new Error('Invalid invoice');
  if (!PAPERS.includes(paper as Paper)) throw new Error('Invalid paper size');
  return { html, paper: paper as Paper };
}

/** Draws the invoice in a hidden, script-free window, which is then printed or saved. */
async function withInvoice<T>(html: string, fn: (win: BrowserWindow) => Promise<T>): Promise<T> {
  const file = path.join(os.tmpdir(), `shopbilling-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
  fs.writeFileSync(file, html, 'utf8');
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false, contextIsolation: true } });
  try {
    await win.loadFile(file);
    return await fn(win);
  } finally {
    win.destroy();
    fs.unlink(file, () => undefined);
  }
}

export function registerPrinting(getMainWindow: () => BrowserWindow | undefined) {
  ipcMain.handle('print:list', async () => {
    const win = getMainWindow();
    if (!win) return [];
    const printers = await win.webContents.getPrintersAsync();
    return printers.map((p) => ({ name: p.name, displayName: p.displayName, isDefault: p.isDefault }));
  });

  // With a printer name the invoice goes straight to that printer; without one the Windows print dialog opens.
  ipcMain.handle('print:html', async (_e, html: unknown, paper: unknown, deviceName?: unknown, landscape?: unknown) => {
    const v = check(html, paper);
    const printer = typeof deviceName === 'string' && deviceName ? deviceName : undefined;
    return withInvoice(v.html, (win) => new Promise<{ ok: boolean; reason?: string }>((resolve) => {
      win.webContents.print({ silent: !!printer, deviceName: printer, printBackground: true, landscape: landscape === true, pageSize: printSize(v.paper) as any }, (success, reason) => resolve({ ok: success, reason }));
    }));
  });

  ipcMain.handle('print:pdf', async (_e, html: unknown, paper: unknown, suggestedName?: unknown, landscape?: unknown) => {
    const v = check(html, paper);
    const name = (typeof suggestedName === 'string' ? suggestedName : 'invoice').replace(/[^\w.-]+/g, '_').slice(0, 80) || 'invoice';
    const data = await withInvoice(v.html, (win) => win.webContents.printToPDF({ printBackground: true, landscape: landscape === true, pageSize: pdfSize(v.paper) as any, preferCSSPageSize: v.paper === 'A4' || v.paper === 'A5' }));
    const win = getMainWindow();
    const target = { title: 'Save invoice as PDF', defaultPath: `${name}.pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] };
    const picked = win ? await dialog.showSaveDialog(win, target) : await dialog.showSaveDialog(target);
    if (picked.canceled || !picked.filePath) return { saved: false };
    fs.writeFileSync(picked.filePath, data);
    return { saved: true, path: picked.filePath };
  });

  // Saves a file the app made (an Excel report, for example) wherever the person chooses.
  ipcMain.handle('file:save', async (_e, data: unknown, suggestedName: unknown, ext: unknown) => {
    if (!(data instanceof Uint8Array) || data.byteLength === 0 || data.byteLength > 1024 * 1024 * 1024) throw new Error('Invalid file');
    if (ext !== 'xlsx' && ext !== 'pdf' && ext !== 'sbbackup') throw new Error('Invalid file type');
    const base = (typeof suggestedName === 'string' ? suggestedName : 'report').replace(/[^\w.-]+/g, '_').replace(/\.(xlsx|pdf|sbbackup)$/i, '').slice(0, 80) || 'report';
    const win = getMainWindow();
    const target = { title: 'Save file', defaultPath: `${base}.${ext}`, filters: [{ name: ext === 'xlsx' ? 'Excel workbook' : ext === 'pdf' ? 'PDF' : 'Shop Billing backup', extensions: [ext] }] };
    const picked = win ? await dialog.showSaveDialog(win, target) : await dialog.showSaveDialog(target);
    if (picked.canceled || !picked.filePath) return { saved: false };
    fs.writeFileSync(picked.filePath, Buffer.from(data));
    return { saved: true, path: picked.filePath };
  });
}
