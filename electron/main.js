import { app, BrowserWindow, globalShortcut, ipcMain, Menu, Tray, nativeImage, dialog } from 'electron';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev     = !app.isPackaged;

let mainWindow = null;
let tray       = null;

// ─── Global Error Handler ─────────────────────────────────────────────────────
process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]', err);
  dialog.showErrorBox('Unerwarteter Fehler', `${err.message}\n\nDetails in der Konsole.`);
});

// ─── Hotkey Persistence ───────────────────────────────────────────────────────
const HOTKEYS_PATH = path.join(app.getPath('userData'), 'hotkeys.json');
const DEFAULT_HOTKEYS = { highlight: 'F9', cut: 'F10' };

function loadHotkeys() {
  try { return { ...DEFAULT_HOTKEYS, ...JSON.parse(fs.readFileSync(HOTKEYS_PATH, 'utf-8')) }; }
  catch { return { ...DEFAULT_HOTKEYS }; }
}

function saveHotkeys(hk) {
  try { fs.writeFileSync(HOTKEYS_PATH, JSON.stringify(hk), 'utf-8'); } catch {}
}

let currentHotkeys = loadHotkeys();

function registerHotkeys() {
  globalShortcut.unregisterAll();
  for (const [flagId, key] of Object.entries(currentHotkeys)) {
    if (!key) continue;
    try {
      const ok = globalShortcut.register(key, () => {
        mainWindow?.webContents.send('hotkey-timestamp', { category: flagId });
      });
      if (!ok) console.warn(`[Hotkey] "${key}" für Flag "${flagId}" bereits belegt`);
    } catch (e) {
      console.warn(`[Hotkey] Fehler bei "${key}": ${e.message}`);
    }
  }
}

// ─── Main Window ──────────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900, height: 680,
    minWidth: 700, minHeight: 500,
    frame: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0c0c0e', symbolColor: '#888', height: 32 },
    backgroundColor: '#0c0c0e',
    title: 'OBS Timestamps',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload:          path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration:  false,
    },
    show: false,
  });

  const showFallback = setTimeout(() => {
    if (mainWindow && !mainWindow.isVisible()) mainWindow.show();
  }, 10_000);

  mainWindow.once('ready-to-show', () => {
    clearTimeout(showFallback);
    mainWindow.show();
    if (isDev) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  let firstClose = true;
  mainWindow.on('close', (e) => {
    if (app.isQuiting) return;
    e.preventDefault();
    if (firstClose) {
      firstClose = false;
      mainWindow.webContents.send('close-request');
      ipcMain.once('close-response', (_, action) => {
        if (action === 'quit') { app.isQuiting = true; app.quit(); }
        else mainWindow.hide();
      });
    } else {
      mainWindow.hide();
    }
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.on('did-fail-load', (_, code, desc) => {
      console.log(`[Electron] Ladeversuch in 1.5s… (${code}: ${desc})`);
      setTimeout(() => mainWindow?.loadURL('http://localhost:5173'), 1500);
    });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../frontend/dist/index.html'));
  }
}

// ─── Tray ─────────────────────────────────────────────────────────────────────
function createTray() {
  tray = new Tray(path.join(__dirname, 'icon.ico'));
  tray.setToolTip('OBS Timestamps');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '🖥 Fenster öffnen', click: () => mainWindow?.show() },
    { type: 'separator' },
    { label: 'Beenden', click: () => { app.isQuiting = true; app.quit(); } },
  ]));
  tray.on('double-click', () => mainWindow?.show());
}

// ─── Single Instance Lock ─────────────────────────────────────────────────────
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); process.exit(0); }
app.on('second-instance', () => {
  if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); mainWindow.show(); }
});

// ─── IPC Handlers ─────────────────────────────────────────────────────────────
ipcMain.handle('save-file', async (_, { content, defaultName, filters }) => {
  const { filePath } = await dialog.showSaveDialog(mainWindow, {
    defaultPath: defaultName,
    filters: filters || [{ name: 'Text', extensions: ['txt'] }],
  });
  if (filePath) { fs.writeFileSync(filePath, content, 'utf-8'); return { success: true, filePath }; }
  return { success: false };
});

ipcMain.handle('get-version',  () => app.getVersion());
ipcMain.handle('get-hotkeys',  () => currentHotkeys);
ipcMain.handle('set-hotkeys',  (_, hk) => {
  currentHotkeys = hk;
  saveHotkeys(hk);
  registerHotkeys();
  return { ok: true };
});

ipcMain.on('update-marker-count', (_, count) => {
  tray?.setToolTip(count > 0 ? `OBS Timestamps · ${count} Marker` : 'OBS Timestamps');
});

// ─── Lifecycle ────────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  createWindow();
  createTray();
  registerHotkeys();
});

app.on('window-all-closed', () => { /* im Tray bleiben */ });
app.on('activate',          () => mainWindow?.show());
app.on('will-quit',         () => globalShortcut.unregisterAll());
