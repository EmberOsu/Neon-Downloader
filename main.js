'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { DownloadEngine } = require('./src/main/engine');
const { AUDIO_FORMATS, VIDEO_FORMATS } = require('./src/downloader');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let win = null;
let engine = null;

function storePath(name) { return path.join(app.getPath('userData'), name); }

function loadJson(name, fallback) {
  try { return { ...fallback, ...JSON.parse(fs.readFileSync(storePath(name), 'utf8')) }; }
  catch { return fallback; }
}
function saveJson(name, data) {
  try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(storePath(name), JSON.stringify(data, null, 2), 'utf8'); } catch {}
}

function defaultSettings() {
  return {
    outputDir: path.join(app.getPath('downloads'), 'Neon Downloader'),
    mediaKind: 'audio',          // 'audio' | 'video'
    audioFormatId: 'mp3-320',
    videoFormatId: 'mp4-1080',
    maxConcurrent: 2,            // parallele Downloads (1–3)
    concurrentFragments: 4,      // parallele Fragmente pro Download (1–8)
    embedMetadata: true,
    embedThumbnail: true,
    sponsorBlock: false,
    playlistSubfolder: true,
    cookiesFile: '',
    checkToolsOnStart: true,
    theme: 'dark',
  };
}

const HISTORY_EXTS = ['.mp3', '.m4a', '.opus', '.ogg', '.flac', '.wav', '.mp4', '.mkv', '.webm', '.mov'];

// yt-dlp sanitizes illegal filename chars to fullwidth forms (e.g. '?' -> '？').
const normName = (s) => String(s || '').replace(/？/g, '?').replace(/／/g, '/').replace(/＼/g, '\\').replace(/＊/g, '*').replace(/｜/g, '|').replace(/＜/g, '<').replace(/＞/g, '>').replace(/：/g, ':');

// Repair entries saved before outputFile detection was reliable: locate the
// file by exact title in the entry's output directory (incl. playlist subfolder).
function repairHistoryEntry(h) {
  if (!h || !h.title || !h.outputDir || (h.outputFile && fs.existsSync(h.outputFile))) return h;
  const roots = [h.outputDir];
  if (h.playlistTitle) roots.push(path.join(h.outputDir, h.playlistTitle));
  for (const root of roots) {
    let entries; try { entries = fs.readdirSync(root); } catch { continue; }
    const found = entries.find(n => HISTORY_EXTS.includes(path.extname(n).toLowerCase()) && normName(path.basename(n, path.extname(n))) === normName(h.title));
    if (found) { const full = path.join(root, found); if (fs.existsSync(full)) return { ...h, outputFile: full }; }
  }
  return h;
}

function historyGet() {
  try {
    const raw = JSON.parse(fs.readFileSync(storePath('history.json'), 'utf8'));
    const list = raw.map(repairHistoryEntry);
    if (list.some((h, i) => h.outputFile !== raw[i]?.outputFile)) saveJson('history.json', list);
    return list;
  } catch { return []; }
}

function persistHistory(entry) {
  let list = [];
  try { list = JSON.parse(fs.readFileSync(storePath('history.json'), 'utf8')); } catch {}
  const key = entry.outputFile || entry.url;
  const filtered = list.filter(h => (h.outputFile || h.url) !== key);
  filtered.unshift({ ...entry, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` });
  saveJson('history.json', filtered.slice(0, 300));
}

function send(channel, payload) {
  // Engine reports completed downloads via this channel → persist directly.
  if (channel === 'history:add') { persistHistory(payload); return; }
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 960, minHeight: 640,
    frame: false, backgroundColor: '#0b0e14', title: 'Neon Downloader',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));
  win.webContents.on('did-fail-load', (_e, code, desc) => console.error('did-fail-load', code, desc));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!win) createWindow(); });

app.whenReady().then(() => {
  engine = new DownloadEngine({
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    userDataPath: app.getPath('userData'),
    jsRuntimePath: process.execPath, // Electron binary doubles as Node (ELECTRON_RUN_AS_NODE=1)
    send,
  });
  engine.maxConcurrent = loadJson('settings.json', defaultSettings()).maxConcurrent || 2;
  createWindow();
  registerIpc();
});

function registerIpc() {
  ipcMain.handle('app:info', () => ({ name: 'Neon Downloader', version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
  ipcMain.handle('formats:list', () => ({ audio: AUDIO_FORMATS, video: VIDEO_FORMATS }));

  ipcMain.handle('settings:get', () => loadJson('settings.json', defaultSettings()));
  ipcMain.handle('settings:set', (_e, patch) => {
    const next = { ...loadJson('settings.json', defaultSettings()), ...(patch || {}) };
    saveJson('settings.json', next);
    if (engine) engine.maxConcurrent = next.maxConcurrent || 2;
    return next;
  });

  ipcMain.handle('dialog:pick-dir', async (_e, initial) => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: initial || undefined, title: 'Zielordner wählen' });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('dialog:pick-file', async (_e, filters) => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], title: 'Datei wählen', filters: filters || [{ name: 'Alle Dateien', extensions: ['*'] }] });
    return r.canceled ? null : r.filePaths[0];
  });
  ipcMain.handle('clipboard:read', () => { try { return clipboard.readText() || ''; } catch { return ''; } });
  ipcMain.handle('shell:open-path', (_e, p) => { if (p && typeof p === 'string') shell.openPath(p); });
  ipcMain.handle('shell:show-item', (_e, p) => { if (p && typeof p === 'string' && fs.existsSync(p)) shell.showItemInFolder(p); });
  ipcMain.handle('shell:open-external', (_e, url) => { if (typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url); });

  ipcMain.handle('tools:status', () => engine.toolStatus());
  ipcMain.handle('tools:install-ytdlp', async () => {
    await engine.installYtDlp((pct, received, total) => send('tools:progress', { percent: pct, received, total }));
    return engine.toolStatus();
  });

  ipcMain.handle('preview:fetch', (_e, { url, mode }) => engine.fetchPreview(url, mode));
  ipcMain.handle('download:enqueue', (_e, payload) => {
    const settings = loadJson('settings.json', defaultSettings());
    const job = engine.enqueue({ ...payload, settings, outputDir: settings.outputDir });
    return job.id;
  });
  ipcMain.handle('download:cancel', (_e, id) => engine.cancel(id));
  ipcMain.handle('download:remove', (_e, id) => engine.remove(id));
  ipcMain.handle('download:clear-finished', () => engine.clearFinished());
  ipcMain.handle('download:list', () => engine.snapshot());

  ipcMain.handle('history:get', () => historyGet());
  ipcMain.handle('history:add', (_e, entry) => { persistHistory(entry); return historyGet(); });
  ipcMain.handle('history:remove', (_e, id) => {
    try {
      const list = JSON.parse(fs.readFileSync(storePath('history.json'), 'utf8')).filter(h => h.id !== id);
      saveJson('history.json', list); return list;
    } catch { return []; }
  });
  ipcMain.handle('history:clear', () => { saveJson('history.json', []); return []; });

}

ipcMain.on('window:minimize', () => win?.minimize());
ipcMain.on('window:maximize', () => { if (win) (win.isMaximized() ? win.unmaximize() : win.maximize()); });
ipcMain.on('window:close', () => win?.close());
