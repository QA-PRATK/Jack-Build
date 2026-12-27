export {};

declare global {
  interface Window {
    /** Provided by the Electron preload script. Missing when the UI is opened in a plain browser. */
    desktop?: {
      platform: string;
      listPrinters(): Promise<{ name: string; displayName: string; isDefault: boolean }[]>;
      printHtml(html: string, paper: string, deviceName?: string, landscape?: boolean): Promise<{ ok: boolean; reason?: string }>;
      savePdf(html: string, paper: string, suggestedName?: string, landscape?: boolean): Promise<{ saved: boolean; path?: string }>;
      saveFile(data: Uint8Array, suggestedName: string, ext: 'xlsx' | 'pdf'): Promise<{ saved: boolean; path?: string }>;
    };
  }
}
