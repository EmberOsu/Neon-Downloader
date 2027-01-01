'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, net, Tray, Menu, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { spawn } = require('child_process');
const { DownloadEngine } = require('./src/main/engine');
const { AUDIO_FORMATS, VIDEO_FORMATS, parseUrlList, parseDeepLinkUrl, DEFAULT_OUTPUT_TEMPLATE, DEFAULT_PLAYLIST_OUTPUT_TEMPLATE } = require('./src/downloader');
const { LATEST_RELEASE_URL, isNewerVersion, pickInstallerAsset } = require('./src/update');

// Assets are unpacked from app.asar (build.asarUnpack) so native APIs that
// read files from disk (window/Tray icons) find real files, not archive paths.
function assetPath(name) {
  const p = path.join(__dirname, 'assets', name);
  return p.includes('app.asar') ? p.replace('app.asar', 'app.asar.unpacked') : p;
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

// Register the custom protocol so other apps / browser bookmarks can hand
// URLs to Neon Downloader: neon-downloader://download?url=<encoded URL>
try {
  if (app.isPackaged) app.setAsDefaultProtocolClient('neon-downloader');
  else app.setAsDefaultProtocolClient('neon-downloader', process.execPath, [path.resolve(process.argv[1] || '.')]);
} catch {}

function handleDeepLink(arg) {
  const url = parseDeepLinkUrl(arg);
  if (!url) return;
  log(`Deep Link empfangen: ${url.slice(0, 120)}`);
  if (win && !win.isDestroyed() && win.webContents.isLoadingMainFrame() === false) {
    showWindow();
    win.webContents.send('url:external', { url });
  } else {
    pendingDeepLinkUrl = url;
  }
}

let win = null;
let engine = null;
let pendingUpdate = null; // latest GitHub release info with an installer asset
let pendingDeepLinkUrl = null; // neon-downloader:// URL received before the window was ready
let clipboardTimer = null;
let lastClipboardText = null;
let lastClipboardSentUrl = null;

function storePath(name) { return path.join(app.getPath('userData'), name); }

function loadJson(name, fallback) {
  try { return { ...fallback, ...JSON.parse(fs.readFileSync(storePath(name), 'utf8')) }; }
  catch { return fallback; }
}
function saveJson(name, data) {
  try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(storePath(name), JSON.stringify(data, null, 2), 'utf8'); } catch {}
}

// Existing installs keep their single outputDir for both kinds.
function migrateSettings(s) {
  const d = defaultSettings();
  const out = { ...d, ...s };
  if (!s.audioOutputDir && s.outputDir) out.audioOutputDir = s.outputDir;
  if (!s.videoOutputDir && s.outputDir) out.videoOutputDir = s.outputDir;
  return out;
}

/* ---------- Debug log (userData/debug.log) ---------- */
function debugLogPath() { return storePath('debug.log'); }
function log(msg) {
  try {
    const p = debugLogPath();
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    try { if (fs.statSync(p).size > 2 * 1024 * 1024) { const tail = fs.readFileSync(p, 'utf8').slice(-512 * 1024); fs.writeFileSync(p, tail, 'utf8'); } } catch {}
    fs.appendFileSync(p, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
  } catch {}
}

function defaultSettings() {
  return {
    outputDir: path.join(app.getPath('downloads'), 'Neon Downloader'),
    audioOutputDir: path.join(app.getPath('music'), 'Neon Downloader'),
    videoOutputDir: path.join(app.getPath('videos'), 'Neon Downloader'),
    notifications: true,
    autostart: false,
    minimizeToTray: false,
    startMinimized: false,
    mediaKind: 'audio',          // 'audio' | 'video'
    audioFormatId: 'mp3-320',
    videoFormatId: 'mp4-1080',
    maxConcurrent: 2,            // parallele Downloads (1–3)
    concurrentFragments: 4,      // parallele Fragmente pro Download (1–8)
    embedMetadata: true,
    embedThumbnail: true,
    sponsorBlock: false,
    subtitles: false,
    subtitleLangs: 'de,en',
    subtitleFormat: 'vtt',
    embedSubtitles: false,
    playlistSubfolder: true,
    cookiesFile: '',
    checkToolsOnStart: true,
    theme: 'dark',
    outputTemplate: DEFAULT_OUTPUT_TEMPLATE,
    playlistOutputTemplate: DEFAULT_PLAYLIST_OUTPUT_TEMPLATE,
    clipboardWatch: true,
  };
}

const HISTORY_EXTS = ['.mp3', '.m4a', '.opus', '.ogg', '.flac', '.wav', '.mp4', '.mkv', '.webm', '.mov'];

// yt-dlp sanitizes illegal filename chars to fullwidth forms (e.g. '?' -> '？').
const normName = (s) => String(s || '').replace(/？/g, '?').replace(/／/g, '/').replace(/＼/g, '\\').replace(/＊/g, '*').replace(/｜/g, '|').replace(/＜/g, '<').replace(/＞/g, '>').replace(/：/g, ':');

// Repair entries saved before outputFile detection was reliable: locate the
// file by exact title in the entry's output directory (incl. playlist subfolder).
function repairHistoryEntry(h) {
  if (!h || h.status === 'error') return h; // failed downloads have no file to repair
  if (!h.title || !h.outputDir || (h.outputFile && fs.existsSync(h.outputFile))) return h;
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
  const isError = entry.status === 'error';
  // A failed retry must not hide an earlier successful download of the
  // same URL (its file still exists). Only dedupe errors against errors.
  if (isError && list.some(h => h.url === entry.url && h.status !== 'error')) return;
  const key = isError ? `error:${entry.url}` : (entry.outputFile || entry.url);
  const sameKey = (h) => (h.status === 'error' ? `error:${h.url}` : (h.outputFile || h.url)) === key;
  const previous = list.find(sameKey);
  const filtered = list.filter(h => !sameKey(h));
  // Keep the favorite flag when an entry is replaced (e.g. re-download).
  filtered.unshift({ ...entry, favorite: entry.favorite ?? !!previous?.favorite, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` });
  saveJson('history.json', filtered.slice(0, 300));
}

function send(channel, payload) {
  if (channel === 'history:add') { persistHistory(payload); return; }
  if (channel === 'download:changed') { try { saveJson('queue.json', payload); } catch {} refreshTrayMenu(); }
  if (channel === 'job:done') {
    lastTrayResult = `Zuletzt: Fertig – ${payload.title || 'Unbekannt'}`;
    log(`Download fertig: ${payload.title}${payload.outputFile ? ' → ' + payload.outputFile : ''}`);
    notify('Download fertig', payload.title || 'Unbekannt');
    refreshTrayMenu();
    return; // internal only
  }
  if (channel === 'job:error') {
    lastTrayResult = `Zuletzt: Fehler – ${payload.title || 'Unbekannt'}`;
    log(`Download fehlgeschlagen: ${payload.title} – ${payload.error}`);
    notify('Download fehlgeschlagen', `${payload.title || ''} – ${String(payload.error || '').slice(0, 140)}`);
    // Keep failed downloads visible in history so they can be retried.
    persistHistory({ ...payload, status: 'error', finishedAt: payload.finishedAt || Date.now(), outputFile: null });
    refreshTrayMenu();
    return; // internal only
  }
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function notify(title, body) {
  try {
    if (loadJson('settings.json', defaultSettings()).notifications === false) return;
    if (Notification.isSupported()) new Notification({ title, body, silent: false }).show();
  } catch {}
}

let tray = null;
let isQuitting = false;
let lastTrayResult = 'Keine Downloads in dieser Sitzung.';
function showWindow() { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } }
// Status menu: current queue counts (disabled info entries) + last result.
// Only built while a tray exists (minimize-to-tray / start-minimized).
function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  try {
    const jobs = engine ? engine.snapshot() : [];
    const active = jobs.filter(j => j.status === 'downloading').length;
    const queued = jobs.filter(j => j.status === 'queued').length;
    const done = jobs.filter(j => j.status === 'done').length;
    const errors = jobs.filter(j => j.status === 'error').length;
    tray.setToolTip(active || queued ? `Neon Downloader – ${active} aktiv, ${queued} in Warteschlange` : 'Neon Downloader');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Anzeigen', click: showWindow },
      { type: 'separator' },
      { label: active ? `${active} Download${active === 1 ? '' : 's'} aktiv` : 'Keine aktiven Downloads', enabled: false },
      { label: queued ? `${queued} in der Warteschlange` : 'Warteschlange leer', enabled: false },
      { label: done ? `${done} abgeschlossen` : 'Keine abgeschlossenen Downloads', enabled: false },
      ...(errors ? [{ label: `${errors} mit Fehler`, enabled: false }] : []),
      { label: lastTrayResult, enabled: false },
      { type: 'separator' },
      { label: 'Beenden', click: () => { isQuitting = true; app.quit(); } },
    ]));
  } catch {}
}
function syncTray() {
  const s = loadJson('settings.json', defaultSettings());
  const want = !!(s.minimizeToTray || s.startMinimized);
  if (want && !tray) {
    try {
      tray = new Tray(assetPath('icon.png'));
      tray.on('click', showWindow);
      refreshTrayMenu();
    } catch { tray = null; }
  } else if (!want && tray) { tray.destroy(); tray = null; }
}

function createWindow() {
  const startSettings = loadJson('settings.json', defaultSettings());
  const startMinimized = startSettings.startMinimized === true;
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 960, minHeight: 640,
    frame: false, backgroundColor: startSettings.theme === 'light' ? '#eef2f7' : '#0b0e14', title: 'Neon Downloader', show: !startMinimized,
    icon: assetPath('icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.on('close', (e) => {
    if (!isQuitting && loadJson('settings.json', defaultSettings()).minimizeToTray) { e.preventDefault(); win.hide(); }
  });
  win.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));
  win.webContents.on('did-fail-load', (_e, code, desc) => { console.error('did-fail-load', code, desc); log(`did-fail-load ${code} ${desc}`); });
  win.webContents.once('did-finish-load', () => {
    if (pendingDeepLinkUrl) { const url = pendingDeepLinkUrl; pendingDeepLinkUrl = null; win.webContents.send('url:external', { url }); }
  });
}

// Poll the clipboard for media URLs and forward new ones to the renderer.
// The renderer decides whether to act (e.g. it skips auto-loading while the
// URL input itself is being edited).
function startClipboardWatch() {
  if (clipboardTimer) return;
  clipboardTimer = setInterval(() => {
    try {
      if (!win || win.isDestroyed()) return;
      if (loadJson('settings.json', defaultSettings()).clipboardWatch === false) return;
      const text = clipboard.readText() || '';
      if (text === lastClipboardText) return;
      lastClipboardText = text;
      const { urls } = parseUrlList(text);
      const fresh = urls.find(u => u !== lastClipboardSentUrl);
      if (fresh) { lastClipboardSentUrl = fresh; win.webContents.send('clipboard:url', { url: fresh }); }
      else if (!text.trim()) lastClipboardSentUrl = null;
    } catch {}
  }, 2000);
}

/* ---------- Updates (GitHub Releases) ---------- */
function fetchJson(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': `Neon-Downloader/${app.getVersion()}`, Accept: 'application/vnd.github+json' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 3) { res.resume(); return resolve(fetchJson(res.headers.location, redirects + 1)); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`GitHub antwortete mit HTTP ${res.statusCode}`)); }
      let data = '';
      res.on('data', d => { data += d; });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { reject(new Error('Antwort von GitHub nicht lesbar')); } });
    });
    req.setTimeout(15000, () => req.destroy(new Error('Zeitüberschreitung bei der Update-Prüfung')));
    req.on('error', reject);
  });
}

// electron-builder's portable target sets PORTABLE_EXECUTABLE_DIR (and
// PORTABLE_EXECUTABLE_FILE) while the app runs. Installed builds do not.
function isPortable() {
  return Boolean(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE);
}

async function checkForUpdate() {
  const release = await fetchJson(LATEST_RELEASE_URL);
  const latestVersion = String(release.tag_name || '').replace(/^v/i, '');
  const asset = pickInstallerAsset(release.assets, isPortable());
  const available = isNewerVersion(latestVersion, app.getVersion()) && !!asset;
  const info = { currentVersion: app.getVersion(), latestVersion, available, portable: isPortable(), assetName: asset?.name || null, assetSize: asset?.size || null, releaseUrl: release.html_url || null, publishedAt: release.published_at || null };
  pendingUpdate = available ? { ...info, downloadUrl: asset.browser_download_url } : null;
  return info;
}

function downloadUpdate(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    const doGet = (u, redirects = 0) => {
      const req = https.get(u, { headers: { 'User-Agent': `Neon-Downloader/${app.getVersion()}` } }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 5) { res.resume(); return doGet(res.headers.location, redirects + 1); }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Download fehlgeschlagen (HTTP ${res.statusCode})`)); }
        const total = parseInt(res.headers['content-length'] || '0', 10);
        const file = fs.createWriteStream(dest);
        let received = 0;
        res.on('data', d => { received += d.length; if (onProgress && total) onProgress(Math.round((received / total) * 100), received, total); });
        res.pipe(file);
        file.on('finish', () => file.close(() => resolve(dest)));
        file.on('error', reject);
      });
      req.setTimeout(120000, () => req.destroy(new Error('Download-Zeitüberschreitung')));
      req.on('error', reject);
    };
    doGet(url);
  });
}

app.on('before-quit', () => { isQuitting = true; if (clipboardTimer) { clearInterval(clipboardTimer); clipboardTimer = null; } });
app.on('second-instance', (_e, argv) => {
  const link = (argv || []).find(a => typeof a === 'string' && a.startsWith('neon-downloader://'));
  if (link) handleDeepLink(link); else showWindow();
});
app.on('open-url', (e, url) => { e.preventDefault(); handleDeepLink(url); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!win) createWindow(); });

app.whenReady().then(() => {
  const startSettings = migrateSettings(loadJson('settings.json', defaultSettings()));
  log(`App gestartet (v${app.getVersion()})`);
  try { app.setLoginItemSettings({ openAtLogin: !!startSettings.autostart }); } catch {}
  engine = new DownloadEngine({
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    userDataPath: app.getPath('userData'),
    jsRuntimePath: process.execPath, // Electron binary doubles as Node (ELECTRON_RUN_AS_NODE=1)
    send,
  });
  engine.maxConcurrent = startSettings.maxConcurrent || 2;
  try {
    const savedQueue = JSON.parse(fs.readFileSync(storePath('queue.json'), 'utf8'));
    const restored = engine.restoreJobs(savedQueue);
    if (restored) log(`Warteschlange wiederhergestellt: ${restored} Job(s)`);
  } catch {}
  createWindow();
  syncTray();
  registerIpc();
  startClipboardWatch();
  // Silent update check shortly after startup; renderer shows the badge.
  setTimeout(async () => {
    try { const info = await checkForUpdate(); if (info.available && win && !win.isDestroyed()) win.webContents.send('update:available', info); }
    catch { /* offline / GitHub unreachable – checked again manually in Settings */ }
  }, 3000);
});

function registerIpc() {
  ipcMain.handle('app:info', () => ({ name: 'Neon Downloader', version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
  ipcMain.handle('formats:list', () => ({ audio: AUDIO_FORMATS, video: VIDEO_FORMATS }));

  ipcMain.handle('settings:get', () => migrateSettings(loadJson('settings.json', defaultSettings())));
  ipcMain.handle('settings:set', (_e, patch) => {
    const next = migrateSettings({ ...loadJson('settings.json', defaultSettings()), ...(patch || {}) });
    saveJson('settings.json', next);
    if (engine) engine.maxConcurrent = next.maxConcurrent || 2;
    try { app.setLoginItemSettings({ openAtLogin: !!next.autostart }); } catch {}
    syncTray();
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
  ipcMain.handle('file:read-text', (_e, p) => {
    try {
      if (typeof p !== 'string' || !fs.existsSync(p)) return null;
      const st = fs.statSync(p);
      if (!st.isFile() || st.size > 1024 * 1024) return null; // 1 MB cap for URL lists
      return fs.readFileSync(p, 'utf8');
    } catch { return null; }
  });
  ipcMain.handle('shell:open-path', (_e, p) => { if (!p || typeof p !== 'string' || !fs.existsSync(p)) return 'Datei nicht gefunden.'; return shell.openPath(p); });
  ipcMain.handle('shell:show-item', (_e, p) => { if (p && typeof p === 'string' && fs.existsSync(p)) shell.showItemInFolder(p); });
  ipcMain.handle('shell:open-external', (_e, url) => { if (typeof url === 'string' && /^(https?:|neon-downloader:\/\/)/i.test(url)) shell.openExternal(url); });

  ipcMain.handle('update:check', () => checkForUpdate());
  ipcMain.handle('update:download', async () => {
    if (!pendingUpdate) await checkForUpdate();
    if (!pendingUpdate) throw new Error('Kein Update verfügbar.');
    const dir = path.join(app.getPath('userData'), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, path.basename(pendingUpdate.assetName));
    const tmp = `${dest}.download`;
    try { fs.unlinkSync(tmp); } catch {}
    await downloadUpdate(pendingUpdate.downloadUrl, tmp, (percent) => send('update:progress', { percent }));
    fs.renameSync(tmp, dest); // only complete installers reach the final name
    return dest;
  });
// Portable update: replace the running EXE with the downloaded portable
// build after this process exits, then relaunch it. A detached PowerShell
// helper does the swap, because the EXE file is locked while running.
function installPortableUpdate(filePath) {
  const targetPath = process.execPath;
  const scriptPath = path.join(path.dirname(filePath), 'portable-update.ps1');
  const psQuote = (v) => `'${String(v).replace(/'/g, "''")}'`;
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$TargetPath = ${psQuote(targetPath)}`,
    `$NewPath = ${psQuote(path.resolve(filePath))}`,
    `$SourcePid = ${process.pid}`,
    '# Wait until the running app exits (its EXE file is locked while it runs).',
    '$deadline = (Get-Date).AddSeconds(60)',
    'while ((Get-Date) -lt $deadline) {',
    '  if (-not (Get-Process -Id $SourcePid -ErrorAction SilentlyContinue)) { break }',
    '  Start-Sleep -Milliseconds 500',
    '}',
    '$copied = $false',
    'for ($i = 0; $i -lt 5 -and -not $copied; $i++) {',
    '  try { Copy-Item -LiteralPath $NewPath -Destination $TargetPath -Force; $copied = $true }',
    '  catch { Start-Sleep -Seconds 1 }',
    '}',
    'Start-Process -FilePath $TargetPath',
    'Start-Sleep -Seconds 2',
    'Remove-Item -LiteralPath $NewPath -Force -ErrorAction SilentlyContinue',
    'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
    '',
  ].join('\n');
  fs.writeFileSync(scriptPath, script, 'utf8');
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath], { detached: true, stdio: 'ignore' });
  child.unref();
  setTimeout(() => app.quit(), 600); // helper swaps the EXE after exit, then relaunches
  return true;
}

  ipcMain.handle('update:install', (_e, filePath) => {
    const updatesDir = path.resolve(path.join(app.getPath('userData'), 'updates'));
    if (typeof filePath !== 'string' || !fs.existsSync(filePath) || path.resolve(filePath).indexOf(updatesDir + path.sep) !== 0) throw new Error('Update-Datei ungültig.');
    if (isPortable()) return installPortableUpdate(filePath);
    const child = spawn(filePath, ['/S'], { detached: true, stdio: 'ignore' });
    child.unref();
    setTimeout(() => app.quit(), 600); // installer takes over and replaces this version
    return true;
  });

  ipcMain.handle('tools:status', () => engine.toolStatus());
  ipcMain.handle('tools:install-ytdlp', async () => {
    await engine.installYtDlp((pct, received, total) => send('tools:progress', { percent: pct, received, total }));
    return engine.toolStatus();
  });

  ipcMain.handle('preview:fetch', async (_e, { url, mode }) => {
    try { const r = await engine.fetchPreview(url, mode); log(`Vorschau geladen (${r.kind}): ${String(url).slice(0, 120)}`); return r; }
    catch (e) { log(`Vorschau fehlgeschlagen: ${String(url).slice(0, 120)} – ${e.message}`); throw e; }
  });
  ipcMain.handle('download:enqueue', (_e, payload) => {
    const settings = migrateSettings(loadJson('settings.json', defaultSettings()));
    const outputDir = payload.mediaKind === 'video'
      ? (settings.videoOutputDir || settings.outputDir)
      : (settings.audioOutputDir || settings.outputDir);
    const job = engine.enqueue({ ...payload, settings, outputDir });
    log(`Job hinzugefügt: ${job.kind}/${job.mediaKind}/${job.formatId} → ${job.outputDir}`);
    return job.id;
  });
  ipcMain.handle('download:enqueue-batch', async (_e, { urls, mode, mediaKind, formatId } = {}) => {
    const settings = migrateSettings(loadJson('settings.json', defaultSettings()));
    const outputDir = mediaKind === 'video'
      ? (settings.videoOutputDir || settings.outputDir)
      : (settings.audioOutputDir || settings.outputDir);
    const result = await engine.enqueueBatch({ urls, mode, mediaKind, formatId, settings, outputDir });
    log(`Batch: ${result.added.length} hinzugefügt, ${result.failed.length} fehlgeschlagen.`);
    return result;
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
  ipcMain.handle('history:favorite', (_e, id, favorite) => {
    try {
      const list = JSON.parse(fs.readFileSync(storePath('history.json'), 'utf8'));
      const entry = list.find(h => h.id === id);
      if (entry) entry.favorite = typeof favorite === 'boolean' ? favorite : !entry.favorite;
      saveJson('history.json', list); return list;
    } catch { return []; }
  });
  ipcMain.handle('util:parse-url-list', (_e, text) => parseUrlList(typeof text === 'string' ? text : ''));

  ipcMain.handle('stats:get', () => {
    let list = []; try { list = JSON.parse(fs.readFileSync(storePath('history.json'), 'utf8')); } catch {}
    let storageBytes = 0; const formatCounts = {}; let audio = 0, video = 0;
    const doneList = list.filter(h => h.status !== 'error'); // failed entries are not downloads
    for (const h of doneList) {
      if (h.mediaKind === 'video') video++; else audio++;
      if (h.formatId) formatCounts[h.formatId] = (formatCounts[h.formatId] || 0) + 1;
      if (h.outputFile) { try { storageBytes += fs.statSync(h.outputFile).size; } catch {} }
    }
    const favorites = Object.entries(formatCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([formatId, count]) => ({ formatId, count }));
    return { total: doneList.length, audio, video, storageBytes, favorites, capped: list.length >= 300 };
  });

  ipcMain.handle('debug:read', () => {
    try {
      const lines = fs.readFileSync(debugLogPath(), 'utf8').trim().split('\n').filter(Boolean).slice(-200);
      return { path: debugLogPath(), lines };
    } catch { return { path: debugLogPath(), lines: [] }; }
  });
  ipcMain.handle('debug:clear', () => { try { fs.writeFileSync(debugLogPath(), '', 'utf8'); } catch {} return true; });
  ipcMain.handle('debug:open', () => { const p = debugLogPath(); try { if (!fs.existsSync(p)) fs.writeFileSync(p, '', 'utf8'); } catch {} shell.showItemInFolder(p); return p; });

}

ipcMain.on('window:minimize', () => win?.minimize());
ipcMain.on('window:maximize', () => { if (win) (win.isMaximized() ? win.unmaximize() : win.maximize()); });
ipcMain.on('window:close', () => { if (win && !win.isDestroyed()) { if (loadJson('settings.json', defaultSettings()).minimizeToTray) win.hide(); else win.close(); } });
