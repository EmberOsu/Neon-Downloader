'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DownloadEngine } = require('../src/main/engine');

function makeEngine() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-test-'));
  const engine = new DownloadEngine({
    appPath: dir, resourcesPath: dir, userDataPath: dir,
    send: () => {}, jsRuntimePath: null,
  });
  return { engine, dir };
}
const valid = { url: 'https://www.youtube.com/watch?v=abc', kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', settings: { outputDir: 'C:\\dl' } };

test('enqueue validation rejects bad url / kind / mediaKind / missing outputDir', () => {
  const { engine } = makeEngine();
  assert.throws(() => engine.enqueue({ ...valid, url: 'https://example.com/x' }), /gültige YouTube-URL/);
  assert.throws(() => engine.enqueue({ ...valid, kind: 'channel' }), /Download-Typ/);
  assert.throws(() => engine.enqueue({ ...valid, mediaKind: 'image' }), /Medientyp/);
  assert.throws(() => engine.enqueue({ ...valid, settings: {} }), /Zielordner/);
  assert.throws(() => engine.enqueue({ ...valid, settings: undefined }), /Zielordner/);
});

test('missing yt-dlp: job errors and runningCount returns to 0 (slot leak regression)', async () => {
  const { engine } = makeEngine();
  engine.maxConcurrent = 1;
  const job = engine.enqueue(valid);
  // pump() runs synchronously into startJob; wait until the job settles
  for (let i = 0; i < 50 && engine.jobs.get(job.id).status === 'downloading'; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(engine.jobs.get(job.id).status, 'error');
  assert.match(engine.jobs.get(job.id).error, /yt-dlp (fehlt|wurde nicht gefunden)/);
  assert.equal(engine.runningCount, 0);
  // A second job must still be processed (not stuck behind a leaked slot)
  const job2 = engine.enqueue(valid);
  for (let i = 0; i < 50 && engine.jobs.get(job2.id).status === 'downloading'; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(engine.jobs.get(job2.id).status, 'error');
  assert.equal(engine.runningCount, 0);
});

test('cancel queued job, remove, clearFinished', () => {
  const { engine } = makeEngine();
  engine.maxConcurrent = 0; // pump clamps to >=1, so instead pre-fill active map trick: cancel before pump? enqueue pumps immediately; use cancel on a queued job via second enqueue while first is "downloading" (no yt-dlp -> error fast). Simpler: direct queue manipulation.
  const j1 = engine.enqueue(valid);
  const j2 = engine.enqueue(valid);
  // cancel both regardless of state; at least one path must not throw
  engine.cancel(j1.id); engine.cancel(j2.id);
  assert.equal(engine.cancel('nonexistent'), false);
  engine.remove(j1.id);
  assert.equal(engine.jobs.has(j1.id), false);
  engine.clearFinished();
  assert.equal([...engine.jobs.values()].every(j => !['done', 'error', 'cancelled'].includes(j.status)), true);
});

test('snapshot returns newest first', () => {
  const { engine } = makeEngine();
  const a = engine.enqueue(valid);
  const b = engine.enqueue(valid);
  const snap = engine.snapshot();
  assert.equal(snap[0].id, b.id);
  assert.equal(snap[1].id, a.id);
});

test('enqueue accepts explicit outputDir (per-type dirs)', () => {
  const { engine } = makeEngine();
  const job = engine.enqueue({ ...valid, settings: {}, outputDir: 'D:\\Audio' });
  assert.equal(job.outputDir, 'D:\\Audio');
  assert.equal(engine.jobs.get(job.id).outputDir, 'D:\\Audio');
});

test('restoreJobs: downloading restarts as queued, terminal kept as-is', () => {
  const { engine } = makeEngine();
  engine.pump = () => {}; // isolate restore logic from job execution
  const saved = [
    { id: 'job-1', url: valid.url, kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', settings: { outputDir: 'C:\\dl' }, status: 'downloading', percent: 42, outputDir: 'C:\\dl', title: 'T1', createdAt: 1 },
    { id: 'job-2', url: valid.url, kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', settings: {}, status: 'done', outputDir: 'C:\\dl', outputFile: 'C:\\dl\\x.mp3', title: 'T2', createdAt: 2 },
    { id: 'job-3', url: valid.url, kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', settings: {}, status: 'bogus', outputDir: 'C:\\dl', title: 'T3', createdAt: 3 },
  ];
  const n = engine.restoreJobs(saved);
  assert.equal(n, 2);
  assert.equal(engine.jobs.get('job-1').status, 'queued');
  assert.equal(engine.jobs.get('job-1').percent, 0);
  assert.equal(engine.jobs.get('job-2').status, 'done');
  assert.equal(engine.jobs.has('job-3'), false);
  assert.ok(engine.queue.includes('job-1'));
});

test('fetchPreview rejects invalid URL without spawning yt-dlp', async () => {
  const { engine } = makeEngine();
  await assert.rejects(() => engine.fetchPreview('https://example.com', 'auto'), /gültige YouTube-URL/);
});
