import { contextBridge, ipcRenderer } from 'electron';

// Only what the UI needs. Printing runs in the main process, so the page never gets file or system access.
contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  apiKey: ipcRenderer.sendSync('app:key') as string,
  listPrinters: (): Promise<{ name: string; displayName: string; isDefault: boolean }[]> => ipcRenderer.invoke('print:list'),
  printHtml: (html: string, paper: string, deviceName?: string, landscape?: boolean): Promise<{ ok: boolean; reason?: string }> => ipcRenderer.invoke('print:html', html, paper, deviceName, landscape),
  savePdf: (html: string, paper: string, suggestedName?: string, landscape?: boolean): Promise<{ saved: boolean; path?: string }> => ipcRenderer.invoke('print:pdf', html, paper, suggestedName, landscape),
  saveFile: (data: Uint8Array, suggestedName: string, ext: 'xlsx' | 'pdf' | 'sbbackup'): Promise<{ saved: boolean; path?: string }> => ipcRenderer.invoke('file:save', data, suggestedName, ext),
});
