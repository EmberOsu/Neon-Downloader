'use strict';
/* E2E smoke: real yt-dlp downloads via DownloadEngine. Run: node scripts/e2e-smoke.js */
const fs = require('fs');
const os = require('node:os');
const path = require('node:path');
const { DownloadEngine } = require('../src/main/engine');

const ROOT = path.resolve(__dirname, '..');
const outDir = path.join(os.tmpdir(), `neon-e2e-${Date.now()}`);
fs.mkdirSync(outDir, { recursive: true });
const history = [];
const engine = new DownloadEngine({
  appPath: ROOT, resourcesPath: ROOT, userDataPath: path.join(outDir, 'userData'),
  send: (ch, payload) => { if (ch === 'history:add') history.push(payload); },
  jsRuntimePath: process.execPath, // node.exe as JS runtime for PO tokens
});
const settings = { outputDir: outDir, embedMetadata: true, embedThumbnail: true, sponsorBlock: false, playlistSubfolder: true, concurrentFragments: 4 };
const VIDEO = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'; // "Me at the zoo", 19 s
let failures = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`); if (!cond) failures++; };
async function waitFor(jobId, timeoutMs = 240000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const j = engine.jobs.get(jobId);
    if (!j) return null;
    if (['done', 'error', 'cancelled'].includes(j.status)) return j;
    await new Promise(r => setTimeout(r, 500));
  }
  return engine.jobs.get(jobId);
}
async function run() {
  console.log('Output:', outDir);
  const tools = await engine.toolStatus();
  ok('tools yt-dlp', tools.ytDlp.ok, tools.ytDlp.version || tools.ytDlp.path);
  ok('tools ffmpeg', tools.ffmpeg.ok, tools.ffmpeg.version || tools.ffmpeg.path);

  // invalid preview must throw a friendly error
  try { await engine.fetchPreview('https://example.com/x', 'auto'); ok('preview invalid URL throws', false); }
  catch (e) { ok('preview invalid URL throws', /gültige YouTube-URL/.test(e.message), e.message); }

  const prev = await engine.fetchPreview(VIDEO, 'auto');
  ok('preview video', prev.kind === 'video' && !!prev.video.id, prev.video.title);

  const doDownload = async (name, mediaKind, formatId, expectedExt, extra = {}) => {
    const job = engine.enqueue({ url: VIDEO, kind: 'video', mediaKind, formatId, settings, title: prev.video.title, thumb: prev.video.thumbnail, ...extra });
    const fin = await waitFor(job.id);
    ok(`${name} -> done`, fin && fin.status === 'done', fin ? fin.error || '' : 'no job');
    ok(`${name} outputFile set`, !!(fin && fin.outputFile && fs.existsSync(fin.outputFile)), fin && fin.outputFile ? path.basename(fin.outputFile) : '');
    ok(`${name} extension .${expectedExt}`, !!(fin && fin.outputFile && path.extname(fin.outputFile).toLowerCase() === '.' + expectedExt), fin && fin.outputFile ? path.extname(fin.outputFile) : '');
    return fin;
  };
  await doDownload('mp3-320', 'audio', 'mp3-320', 'mp3');
  await doDownload('wav (no thumbnail)', 'audio', 'wav', 'wav');
  await doDownload('m4a-256', 'audio', 'm4a-256', 'm4a');
  await doDownload('flac', 'audio', 'flac', 'flac');
  await doDownload('opus', 'audio', 'opus', 'opus');
  await doDownload('mp4-360', 'video', 'mp4-360', 'mp4');
  ok('history events recorded', history.length >= 4, `${history.length} entries`);

  // cancel while downloading
  const cj = engine.enqueue({ url: VIDEO, kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', settings, title: prev.video.title });
  await new Promise(r => setTimeout(r, 800));
  engine.cancel(cj.id);
  const cfin = await waitFor(cj.id, 30000);
  ok('cancel active job', cfin && cfin.status === 'cancelled', cfin && cfin.status);

  // playlist preview (flat) — best effort: network/403 may block this without cookies
  try {
    const pl = await engine.fetchPreview('https://www.youtube.com/playlist?list=PLrAXtmLZrZgVsVuJDviE2sN7oT6J4z8M', 'auto');
    ok('playlist preview', pl.kind === 'playlist' && pl.entries.length > 0, `${pl.count} entries`);
    if (pl.entries.length) {
      const pj = engine.enqueue({ url: 'https://www.youtube.com/playlist?list=PLrAXtmLZrZgVsVuJDviE2sN7oT6J4z8M', kind: 'playlist', mediaKind: 'audio', formatId: 'mp3-320', settings, playlistItems: [pl.entries[0].index], playlistTitle: pl.title, title: pl.title });
      const pfin = await waitFor(pj.id, 300000);
      ok('playlist single item download', pfin && pfin.status === 'done', pfin ? pfin.error || '' : 'no job');
    }
  } catch (e) { console.log('SKIP  playlist preview/download —', e.message.slice(0, 160)); }

  console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL E2E CHECKS PASSED');
  process.exit(failures ? 1 : 0);
}
run().catch(e => { console.error('E2E CRASH', e); process.exit(2); });
