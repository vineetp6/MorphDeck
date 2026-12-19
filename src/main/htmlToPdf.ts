import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, session } from 'electron';
import { getHtmlToPdf, type HtmlToPdfFn } from '../server/converters/pdf.js';

// Captured at import time, before startServer() injects this module's renderer,
// so it is the built-in pdfkit fallback.
const fallback: HtmlToPdfFn = getHtmlToPdf();

const RENDER_TIMEOUT_MS = 60_000;

async function renderWithChromium(html: string, pageSize: 'A4' | 'Letter'): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), 'morphdeck-pdf-'));
  const file = path.join(dir, 'input.html');
  const fileUrl = pathToFileURL(file).href;
  // Isolated in-memory session so the blocking filter never affects the app window.
  const ses = session.fromPartition(`morphdeck-pdf-${randomUUID()}`);
  let win: BrowserWindow | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    await writeFile(file, html, 'utf8');
    ses.webRequest.onBeforeRequest((details, callback) => {
      const url = details.url;
      callback({ cancel: !(url.startsWith('data:') || url.startsWith('about:') || url === fileUrl) });
    });
    win = new BrowserWindow({
      show: false,
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: false,
        webSecurity: true,
        images: true,
      },
    });
    const w = win;
    const work = (async () => {
      await w.loadURL(fileUrl);
      return w.webContents.printToPDF({ pageSize, printBackground: true });
    })();
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('printToPDF timed out')), RENDER_TIMEOUT_MS);
    });
    const data = await Promise.race([work, timeout]);
    if (data.length === 0) throw new Error('printToPDF returned no data');
    return Buffer.from(data);
  } finally {
    if (timer) clearTimeout(timer);
    if (win && !win.isDestroyed()) win.destroy();
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Electron-based HTML to PDF renderer; falls back to pdfkit on any failure. */
export const htmlToPdf: HtmlToPdfFn = async (html, opts) => {
  try {
    return await renderWithChromium(html, opts.pageSize);
  } catch (e) {
    console.error('Chromium HTML to PDF failed, using fallback:', e);
    return fallback(html, opts);
  }
};
