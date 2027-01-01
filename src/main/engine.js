'use strict';
/**
 * Engine: resolves yt-dlp / ffmpeg binaries, downloads yt-dlp on demand,
 * runs previews and queued downloads, streams progress to the renderer.
 * Kept Electron-free except for the injected `app` / `send` callbacks so
 * argument handling stays unit-testable via src/downloader.js.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const https = require('https');
const {
  buildPreviewArgs, buildDownloadArgs, parseProgressLine, parsePlaylistLine,
  parseDestination, isPostProcessing, normalizePlaylistEntry, normalizeVideoInfo,
  isValidUrl, resolveKind,
} = require('../downloader');
const { embedWavId3v2 } = require('./wav-tags');

const YTDLP_RELEASE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';

function resolveYtDlp({ appPath, resourcesPath, userDataPath }) {
  const candidates = [
    resourcesPath && path.join(resourcesPath, 'bin', 'yt-dlp.exe'),
    appPath && path.join(appPath, 'bin', 'yt-dlp.exe'),
    userDataPath && path.join(userDataPath, 'bin', 'yt-dlp.exe'),
  ].filter(Boolean);
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return 'yt-dlp'; // PATH fallback
}

function resolveFfmpeg({ appPath, resourcesPath, userDataPath, staticPath }) {
  const candidates = [
    resourcesPath && path.join(resourcesPath, 'bin', 'ffmpeg.exe'),
    appPath && path.join(appPath, 'bin', 'ffmpeg.exe'),
    staticPath,
  ].filter(Boolean);
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch {} }
  return 'ffmpeg'; // PATH fallback
}

function runCapture(bin, args, { timeoutMs = 90000, env } = {}) {
  return new Promise((resolve, reject) => {
    let stdout = '', stderr = '';
    let child;
    try { child = spawn(bin, args, { windowsHide: true, env: env || process.env }); }
    catch (e) { return reject(e); }
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`Zeitüberschreitung nach ${Math.round(timeoutMs / 1000)} s`)); }, timeoutMs);
    child.stdout.on('data', d => { stdout += d.toString('utf8'); });
    child.stderr.on('data', d => { stderr += d.toString('utf8'); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr.trim().split('\n').slice(-3).join(' ') || `yt-dlp beendete mit Code ${code}`));
    });
  });
}

function downloadFile(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    const dir = path.dirname(dest);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${dest}.download`;
    const file = fs.createWriteStream(tmp);
    const req = https.get(url, { headers: { 'User-Agent': 'Neon-Downloader/1.0' } }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        file.close(); try { fs.unlinkSync(tmp); } catch {}
        return downloadFile(res.headers.location, dest, onProgress).then(resolve, reject);
      }
      if (res.statusCode !== 200) { file.close(); try { fs.unlinkSync(tmp); } catch {} return reject(new Error(`Download fehlgeschlagen (HTTP ${res.statusCode})`)); }
      const total = parseInt(res.headers['content-length'] || '0', 10);
      let received = 0;
      res.on('data', chunk => {
        received += chunk.length;
        if (onProgress && total) onProgress(Math.round((received / total) * 100), received, total);
      });
      res.pipe(file);
      file.on('finish', () => file.close(() => { fs.renameSync(tmp, dest); resolve(dest); }));
    });
    req.on('error', err => { file.close(); try { fs.unlinkSync(tmp); } catch {} reject(err); });
    req.setTimeout(120000, () => req.destroy(new Error('Download-Zeitüberschreitung')));
  });
}

const FINAL_EXTS = new Set(['.mp3', '.m4a', '.opus', '.ogg', '.flac', '.wav', '.mp4', '.mkv', '.webm', '.mov']);

// yt-dlp sanitizes illegal filename chars to fullwidth forms (e.g. '?' -> '？').
const normName = (s) => String(s || '').replace(/？/g, '?').replace(/／/g, '/').replace(/＼/g, '\\').replace(/＊/g, '*').replace(/｜/g, '|').replace(/＜/g, '<').replace(/＞/g, '>').replace(/：/g, ':');

// Final file: trust a parsed destination, but fall back to scanning the
// output directory. yt-dlp deletes intermediates after conversion, so a
// stale currentFile (e.g. .webm) must not yield outputFile: null.
function resolveFinalFile(job) {
  if (job.currentFile && fs.existsSync(job.currentFile)) return job.currentFile;
  const roots = [job.outputDir];
  if (job.playlistTitle) roots.push(path.join(job.outputDir, job.playlistTitle));
  const since = (job.startedAt || 0) - 5000;
  let best = null;
  for (const root of roots) {
    let entries;
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isFile()) continue;
      const ext = path.extname(e.name).toLowerCase();
      if (!FINAL_EXTS.has(ext)) continue;
      const full = path.join(root, e.name);
      let st; try { st = fs.statSync(full); } catch { continue; }
      if (since && st.mtimeMs < since) continue;
      const score = job.title && normName(path.basename(e.name, ext)) === normName(job.title) ? 2 : 1;
      if (!best || score > best.score || (score === best.score && st.mtimeMs > best.mtimeMs)) best = { full, score, mtimeMs: st.mtimeMs };
    }
  }
  return best ? best.full : null;
}

class DownloadEngine {
  constructor({ appPath, resourcesPath, userDataPath, send, jsRuntimePath = null }) {
    this.jsRuntimePath = jsRuntimePath; // Electron binary: runs as Node with ELECTRON_RUN_AS_NODE=1
    this.appPath = appPath;
    this.resourcesPath = resourcesPath;
    this.userDataPath = userDataPath;
    this.send = send; // (channel, payload) => void
    this.jobs = new Map();          // id -> job record
    this.maxConcurrent = 2;
    this.active = new Map();        // id -> child process
    this.queue = [];                // pending job ids (FIFO)
    this.runningCount = 0;
    this.jobSeq = 0;
  }

  paths() {
    let staticFfmpeg = null;
    try { staticFfmpeg = require('ffmpeg-static'); } catch {}
    return {
      ytDlp: resolveYtDlp({ appPath: this.appPath, resourcesPath: this.resourcesPath, userDataPath: this.userDataPath }),
      ffmpeg: resolveFfmpeg({ appPath: this.appPath, resourcesPath: this.resourcesPath, userDataPath: this.userDataPath, staticPath: staticFfmpeg }),
    };
  }

  async toolStatus() {
    const { ytDlp, ffmpeg } = this.paths();
    const status = { ytDlp: { path: ytDlp, ok: false, version: null }, ffmpeg: { path: ffmpeg, ok: false, version: null } };
    try { status.ytDlp.version = (await runCapture(ytDlp, ['--version'], { timeoutMs: 15000 })).stdout.trim(); status.ytDlp.ok = true; } catch {}
    try { status.ffmpeg.version = ((await runCapture(ffmpeg, ['-version'], { timeoutMs: 15000 })).stdout.split('\n')[0] || '').trim(); status.ffmpeg.ok = true; } catch {}
    status.ytDlp.bundled = ytDlp !== 'yt-dlp' && fs.existsSync(ytDlp);
    status.ffmpeg.bundled = ffmpeg !== 'ffmpeg' && fs.existsSync(ffmpeg);
    return status;
  }

  async installYtDlp(onProgress) {
    const dest = path.join(this.userDataPath, 'bin', 'yt-dlp.exe');
    await downloadFile(YTDLP_RELEASE_URL, dest, onProgress);
    return dest;
  }

  async fetchPreview(url, mode) {
    if (!isValidUrl(url)) throw new Error('Bitte eine gültige URL eingeben.');
    const kind = resolveKind(url, mode); // 'video' | 'playlist' | 'auto'
    const timeoutMs = kind === 'video' ? 90000 : 180000;
    const { stdout } = await runCapture(this.paths().ytDlp, buildPreviewArgs(url, kind, this.jsRuntimePath), { timeoutMs, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    const info = JSON.parse(stdout);
    // In 'auto' mode yt-dlp decides: playlists come back with entries.
    const isPlaylist = kind === 'playlist'
      || (kind === 'auto' && (info._type === 'playlist' || (Array.isArray(info.entries) && info.entries.length > 0)));
    if (isPlaylist) {
      const entriesRaw = Array.isArray(info.entries) ? info.entries : [];
      const entries = entriesRaw.map((e, i) => normalizePlaylistEntry(e, i)).filter(Boolean);
      if (!entries.length) throw new Error('Keine Einträge in dieser Playlist gefunden.');
      return {
        kind: 'playlist',
        id: info.id || null,
        title: info.title || '(Ohne Titel)',
        uploader: info.uploader || info.channel || null,
        thumbnail: info.thumbnail || info.thumbnails?.slice(-1)[0]?.url || null,
        count: entries.length,
        entries,
      };
    }
    const video = normalizeVideoInfo(info);
    if (!video || !video.id) throw new Error('Keine Videoinformationen erhalten.');
    return { kind: 'video', video };
  }

  enqueue({ url, kind, mediaKind, formatId, settings, playlistItems, playlistTitle, title, thumb, outputDir: outputDirParam }) {
    const outputDir = outputDirParam || (settings && settings.outputDir);
    if (!isValidUrl(url)) throw new Error('Bitte eine gültige URL eingeben.');
    if (!['video', 'playlist'].includes(kind)) throw new Error('Unbekannter Download-Typ.');
    if (!['audio', 'video'].includes(mediaKind)) throw new Error('Unbekannter Medientyp.');
    if (!outputDir) throw new Error('Kein Zielordner festgelegt. Bitte in den Einstellungen einen Ordner wählen.');
    const id = `job-${Date.now()}-${++this.jobSeq}`;
    const job = {
      id, url, kind, mediaKind, formatId, settings: settings || {},
      playlistItems: playlistItems || null, playlistTitle: playlistTitle || null,
      title: title || url, thumb: thumb || null,
      status: 'queued', percent: 0, speed: null, eta: null, size: null,
      playlistIndex: null, playlistTotal: null, currentFile: null,
      error: null, createdAt: Date.now(), outputDir,
    };
    this.jobs.set(id, job);
    this.queue.push(id);
    this.send('download:changed', this.snapshot());
    this.pump();
    return job;
  }

  /** Enqueue many URLs at once. Each URL is previewed first so the job
   *  carries its real title/thumbnail; a failed preview only marks that
   *  URL as failed, the rest of the batch still goes through. */
  async enqueueBatch({ urls, mode = 'auto', mediaKind, formatId, settings, outputDir: outputDirParam }) {
    if (!Array.isArray(urls) || !urls.length) throw new Error('Keine gültigen URLs übergeben.');
    if (!['audio', 'video'].includes(mediaKind)) throw new Error('Unbekannter Medientyp.');
    const outputDir = outputDirParam || (settings && settings.outputDir);
    if (!outputDir) throw new Error('Kein Zielordner festgelegt. Bitte in den Einstellungen einen Ordner wählen.');
    const added = [], failed = [];
    for (const url of urls) {
      try {
        const preview = await this.fetchPreview(url, mode);
        const job = preview.kind === 'playlist'
          ? this.enqueue({ url, kind: 'playlist', mediaKind, formatId, settings, outputDir, playlistTitle: preview.title, title: preview.title, thumb: preview.thumbnail })
          : this.enqueue({ url, kind: 'video', mediaKind, formatId, settings, outputDir, title: preview.video.title, thumb: preview.video.thumbnail });
        added.push(job.id);
      } catch (err) {
        failed.push({ url, error: err.message });
      }
    }
    return { added, failed };
  }

  snapshot() {
    return [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  pump() {
    const maxConcurrent = Math.max(1, Math.min(3, this.maxConcurrent || 2));
    while (this.runningCount < maxConcurrent && this.queue.length) {
      const id = this.queue.shift();
      const job = this.jobs.get(id);
      if (!job || job.status !== 'queued') continue;
      this.startJob(job).catch(err => {
        job.status = 'error';
        job.error = err && err.code === 'ENOENT'
          ? 'yt-dlp wurde nicht gefunden. Bitte in den Einstellungen installieren.'
          : (err && err.message) || 'Unbekannter Fehler beim Starten.';
        this.send('download:changed', this.snapshot());
      });
    }
  }

  async startJob(job) {
    // Tool check BEFORE taking a slot: a throw here must not leak runningCount.
    const { ytDlp, ffmpeg } = this.paths();
    if (!fs.existsSync(ytDlp) && ytDlp !== 'yt-dlp') {
      throw new Error('yt-dlp fehlt. Bitte in den Einstellungen installieren.');
    }
    job.status = 'downloading'; job.startedAt = Date.now();
    this.runningCount++;
    this.send('download:changed', this.snapshot());
    try {
    const settings = { ...job.settings, ffmpegPath: ffmpeg !== 'ffmpeg' ? ffmpeg : '' };
    const runAttempt = (playerClientFallback) => new Promise((resolve, reject) => {
      const args = buildDownloadArgs({
        url: job.url, kind: job.kind, mediaKind: job.mediaKind, formatId: job.formatId,
        outputDir: job.outputDir, settings, playlistItems: job.playlistItems, playlistTitle: job.playlistTitle,
        playerClientFallback, jsRuntimePath: this.jsRuntimePath,
      });
      const child = spawn(ytDlp, args, { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
      this.active.set(job.id, child);
      let stdoutBuf = '', stderrTail = [];
      const handleLine = (line) => {
        const prog = parseProgressLine(line);
        if (prog) { job.percent = prog.percent; job.speed = prog.speed; job.eta = prog.eta; job.size = prog.size; }
        const pl = parsePlaylistLine(line);
        if (pl) { job.playlistIndex = pl.index; job.playlistTotal = pl.total; }
        const dest = parseDestination(line);
        if (dest) job.currentFile = dest;
        if (isPostProcessing(line)) job.percent = 100; // converting / merging
        this.send('download:progress', { id: job.id, percent: job.percent, speed: job.speed, eta: job.eta, size: job.size, playlistIndex: job.playlistIndex, playlistTotal: job.playlistTotal, currentFile: job.currentFile, status: job.status });
      };
      child.stdout.on('data', d => {
        stdoutBuf += d.toString('utf8');
        const lines = stdoutBuf.split(/\r?\n/); stdoutBuf = lines.pop();
        lines.forEach(handleLine);
      });
      child.stderr.on('data', d => {
        const lines = d.toString('utf8').split(/\r?\n/);
        lines.forEach(l => { if (l.trim()) stderrTail.push(l.trim()); if (stderrTail.length > 8) stderrTail.shift(); const dest = parseDestination(l); if (dest) job.currentFile = dest; });
      });
      child.on('error', err => { this.active.delete(job.id); reject(err); });
      child.on('close', code => { this.active.delete(job.id); if (stdoutBuf.trim()) handleLine(stdoutBuf); resolve({ code, stderrTail }); });
    });

      let { code, stderrTail } = await runAttempt(false);
      // HTTP 403: YouTube blocked the media URL from the default player
      // client. Retry once extracting via web/ios clients before failing.
      if (code !== 0 && job.status !== 'cancelled' && /403/.test(stderrTail.join(' '))) {
        job.percent = 0; job.currentFile = null;
        ({ code, stderrTail } = await runAttempt(true));
      }
      if (job.status === 'cancelled') return; // already reported
      if (code === 0) {
        job.status = 'done'; job.percent = 100; job.finishedAt = Date.now();
        job.outputFile = resolveFinalFile(job);
        // WAV tags live in RIFF INFO chunks, which Explorer does not show –
        // prepend an ID3v2 copy (the placement Explorer's WAV handler reads).
        // Best-effort; INFO chunks stay intact.
        if (job.mediaKind === 'audio' && job.outputFile && /\.wav$/i.test(job.outputFile) && job.settings?.embedMetadata !== false) {
          await embedWavId3v2(job.outputFile);
        }
        this.send('history:add', { jobId: job.id, title: job.title, thumb: job.thumb, url: job.url, kind: job.kind, mediaKind: job.mediaKind, formatId: job.formatId, outputDir: job.outputDir, outputFile: job.outputFile, finishedAt: job.finishedAt, playlistTitle: job.playlistTitle, status: 'done' });
        this.send('job:done', { id: job.id, title: job.title, outputFile: job.outputFile });
      } else {
        job.status = 'error';
        const raw = stderrTail.slice(-2).join(' ') || `yt-dlp beendete mit Code ${code}`;
        job.error = /403/.test(raw)
          ? 'YouTube hat den Download blockiert (403). Bitte erneut versuchen oder eine Cookies-Datei hinterlegen (Einstellungen → Erweitert).'
          : raw;
        job.finishedAt = Date.now();
        this.send('job:error', { id: job.id, jobId: job.id, title: job.title, thumb: job.thumb, url: job.url, kind: job.kind, mediaKind: job.mediaKind, formatId: job.formatId, outputDir: job.outputDir, playlistTitle: job.playlistTitle, error: job.error, finishedAt: job.finishedAt });
      }
    } finally {
      this.active.delete(job.id);
      this.runningCount = Math.max(0, this.runningCount - 1);
      this.send('download:changed', this.snapshot());
      this.pump();
    }
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return false;
    const qi = this.queue.indexOf(id);
    if (qi >= 0) { this.queue.splice(qi, 1); job.status = 'cancelled'; this.send('download:changed', this.snapshot()); return true; }
    const child = this.active.get(id);
    if (child) {
      job.status = 'cancelled';
      try { child.kill('SIGKILL'); } catch {}
      this.send('download:changed', this.snapshot());
      return true;
    }
    return false;
  }

  /** Restore jobs persisted in queue.json after an app restart.
   *  Queued/downloading jobs restart as queued; terminal jobs are shown as-is. */
  restoreJobs(saved) {
    if (!Array.isArray(saved)) return 0;
    let restored = 0;
    for (const s of saved) {
      if (!s || !s.id || !s.url || this.jobs.has(s.id)) continue;
      const job = { ...s, settings: s.settings || {} };
      if (['queued', 'downloading'].includes(job.status)) {
        job.status = 'queued'; job.percent = 0; job.speed = null; job.eta = null; job.size = null; job.currentFile = null; job.error = null;
        this.jobs.set(job.id, job); this.queue.push(job.id);
      } else if (['done', 'error', 'cancelled'].includes(job.status)) {
        this.jobs.set(job.id, job);
      } else { continue; }
      restored++;
    }
    if (restored) { this.send('download:changed', this.snapshot()); this.pump(); }
    return restored;
  }

  remove(id) { this.jobs.delete(id); this.send('download:changed', this.snapshot()); }
  clearFinished() {
    for (const [id, job] of [...this.jobs]) if (['done', 'error', 'cancelled'].includes(job.status)) this.jobs.delete(id);
    this.send('download:changed', this.snapshot());
  }
}

module.exports = { DownloadEngine, resolveYtDlp, resolveFfmpeg, downloadFile, YTDLP_RELEASE_URL };
