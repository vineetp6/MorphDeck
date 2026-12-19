import path from 'node:path';
import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';
import { startServer, type RunningServer } from '../server/index.js';
import { htmlToPdf } from './htmlToPdf.js';
import { getOutputDir, saveBuffer, setOutputDir, type SettingsPaths } from './settings.js';

const HOST = '127.0.0.1';
const JOB_ID_RE = /^[A-Za-z0-9_-]+$/;

let server: RunningServer | undefined;
let mainWindow: BrowserWindow | undefined;
let stopping: Promise<void> | undefined;

function settingsPaths(): SettingsPaths {
  return { userData: app.getPath('userData'), downloads: app.getPath('downloads') };
}

function stopServer(): Promise<void> {
  stopping ??= (async () => {
    const s = server;
    server = undefined;
    if (s) await s.close().catch((e) => console.error('Failed to stop server:', e));
  })();
  return stopping;
}

function isAppUrl(url: string): boolean {
  if (!server) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && u.hostname === HOST && u.port === String(server.port);
  } catch {
    return false;
  }
}

function openExternalSafe(url: string): void {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'http:' || protocol === 'https:') void shell.openExternal(url);
  } catch {
    // ignore malformed URLs
  }
}

function registerIpc(): void {
  ipcMain.handle('morphdeck:get-output-dir', async () => {
    const res = await getOutputDir(settingsPaths());
    if (res.error) console.error(res.error);
    return res.dir;
  });

  ipcMain.handle('morphdeck:choose-output-dir', async () => {
    const opts: Electron.OpenDialogOptions = {
      title: 'Choose output folder',
      defaultPath: (await getOutputDir(settingsPaths())).dir,
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    const dir = res.filePaths[0];
    if (res.canceled || !dir) return null;
    try {
      await setOutputDir(settingsPaths(), dir);
    } catch (e) {
      throw new Error(`Folder is not writable: ${e instanceof Error ? e.message : String(e)}`);
    }
    return path.resolve(dir);
  });

  ipcMain.handle('morphdeck:save-to-output-dir', async (_e, jobId: unknown) => {
    if (typeof jobId !== 'string' || !JOB_ID_RE.test(jobId)) throw new Error('Invalid job id');
    if (!server) throw new Error('Server is not running');
    const { dir, error } = await getOutputDir(settingsPaths());
    if (error) console.error(error);
    const res = await fetch(`http://${HOST}:${server.port}/api/download/${encodeURIComponent(jobId)}`);
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const data = new Uint8Array(await res.arrayBuffer());
    return saveBuffer(dir, data, res.headers.get('content-disposition'));
  });

  ipcMain.handle('morphdeck:show-in-folder', (_e, filePath: unknown) => {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) throw new Error('Invalid path');
    shell.showItemInFolder(filePath);
  });
}

function createWindow(port: number): void {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 640,
    minHeight: 480,
    title: 'MorphDeck',
    icon: path.join(app.getAppPath(), 'assets', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = undefined;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openExternalSafe(url);
  });

  void win.loadURL(`http://${HOST}:${port}`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on('window-all-closed', () => {
    void stopServer().finally(() => app.quit());
  });
  app.on('before-quit', (event) => {
    if (!server) return;
    event.preventDefault();
    void stopServer().finally(() => app.quit());
  });

  void app.whenReady().then(async () => {
    try {
      server = await startServer({
        port: 0,
        htmlToPdf,
        staticDir: path.join(app.getAppPath(), 'dist', 'renderer'),
      });
    } catch (e) {
      dialog.showErrorBox(
        'MorphDeck could not start',
        `The local conversion service failed to start.\n\n${e instanceof Error ? e.message : String(e)}`,
      );
      app.exit(1);
      return;
    }
    registerIpc();
    console.log(`MorphDeck server listening on http://${HOST}:${server.port}`);
    createWindow(server.port);
  });
}
