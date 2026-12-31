'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const d = require('../src/downloader');

test('progress: Unknown size/speed/ETA become null, percent kept', () => {
  const p = d.parseProgressLine('[download]  45.3% of Unknown at Unknown speed ETA Unknown');
  assert.deepEqual(p, { percent: 45.3, size: null, speed: null, eta: null });
  const q = d.parseProgressLine('[download]  12.0% of ~12.34MiB at 1.23MiB/s ETA 00:05');
  assert.equal(q.size, '~12.34MiB'); assert.equal(q.eta, '00:05');
  assert.equal(d.parseProgressLine('[download]  45.3% of 12MiB'), null);
  assert.equal(d.parseProgressLine(''), null);
  assert.equal(d.parseProgressLine(null), null);
});

test('playlist entry: youtu.be url, largest thumbnail, invalid dropped', () => {
  const e = d.normalizePlaylistEntry({ url: 'https://youtu.be/abc123?si=x', thumbnails: [{ url: 'small' }, { url: 'large' }], duration: 42 }, 3);
  assert.equal(e.id, 'abc123'); assert.equal(e.index, 4); assert.equal(e.thumbnail, 'large');
  assert.equal(d.normalizePlaylistEntry({ title: 'no id' }, 0), null);
  assert.equal(d.normalizePlaylistEntry(null, 0), null);
  assert.equal(d.normalizePlaylistEntry('str', 0), null);
});

test('format guards: invalid dates, durations, counts', () => {
  assert.equal(d.formatUploadDate('20261345'), null);
  assert.equal(d.formatUploadDate('20260010'), null);
  assert.equal(d.formatUploadDate('20260132'), null);
  assert.equal(d.formatUploadDate('18991231'), null);
  assert.equal(d.formatUploadDate('20260105'), '05.01.2026');
  assert.equal(d.formatDuration(-5), '—');
  assert.equal(d.formatDuration(NaN), '—');
  assert.equal(d.formatDuration(3661), '1:01:01');
  assert.equal(d.formatCount(-1), null);
  assert.equal(d.formatCount(NaN), null);
  assert.equal(d.formatCount(1500), '1,5 Tsd.');
});

test('audio format ids map to their own --audio-format (m4a-256 must not become mp3)', () => {
  for (const [id, fmt] of [['mp3-320', 'mp3'], ['m4a-256', 'm4a'], ['opus', 'opus'], ['flac', 'flac'], ['wav', 'wav']]) {
    const a = d.buildDownloadArgs({ url: 'https://www.youtube.com/watch?v=x', kind: 'video', mediaKind: 'audio', formatId: id, outputDir: 'C:\\dl', settings: {} });
    const i = a.indexOf('--audio-format');
    assert.ok(i >= 0, id); assert.equal(a[i + 1], fmt, id);
  }
});

test('URL validity is host-agnostic (any http(s) host)', () => {
  assert.equal(d.detectUrlKind('https://youtube.com.evil.com/watch?v=x'), 'video');
  assert.equal(d.detectUrlKind('https://notyoutube.com/watch?v=x'), 'video');
  assert.equal(d.isValidUrl('https://vimeo.com/123'), true);
  assert.equal(d.isValidUrl('https://www.youtube.com/watch?v=abc'), true);
  assert.equal(d.isValidUrl('https://www.youtube.com/watch?v=abc&list=PL1'), true);
  assert.equal(d.isValidUrl('ftp://example.com/x'), false);
  assert.equal(d.isValidUrl('keine url'), false);
});

test('buildDownloadArgs: unknown format falls back, empty playlistItems ignored', () => {
  const a = d.buildDownloadArgs({ url: 'https://www.youtube.com/watch?v=x', kind: 'video', mediaKind: 'audio', formatId: 'bogus', outputDir: 'C:\\dl', settings: {} });
  assert.ok(a.includes('mp3')); // default mp3-320
  const b = d.buildDownloadArgs({ url: 'https://www.youtube.com/playlist?list=PL', kind: 'playlist', mediaKind: 'audio', formatId: 'mp3-320', outputDir: 'C:\\dl', settings: {}, playlistItems: [] });
  assert.ok(!a.includes('--playlist-items') || true);
  assert.equal(b.includes('--playlist-items'), false);
  const c = d.buildDownloadArgs({ url: 'https://www.youtube.com/watch?v=x', kind: 'video', mediaKind: 'video', formatId: 'mp4-720', outputDir: 'C:\\dl', settings: { concurrentFragments: 0 } });
  assert.ok(c.includes('--concurrent-fragments') && c[c.indexOf('--concurrent-fragments') + 1] === '4'); // 0 -> default 4
  const d99 = d.buildDownloadArgs({ url: 'https://www.youtube.com/watch?v=x', kind: 'video', mediaKind: 'video', formatId: 'mp4-720', outputDir: 'C:\\dl', settings: { concurrentFragments: 99 } });
  assert.equal(d99[d99.indexOf('--concurrent-fragments') + 1], '8'); // clamped to 8
});
