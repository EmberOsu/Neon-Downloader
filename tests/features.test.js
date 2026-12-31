'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const d = require('../src/downloader');
const { DownloadEngine } = require('../src/main/engine');

test('parseUrlList: multiline, dedup, embedded URL, comments, invalid lines', () => {
  const text = [
    '# Kommentar',
    'https://www.youtube.com/watch?v=abc',
    'https://youtu.be/def',
    'https://www.youtube.com/watch?v=abc', // duplicate
    'Siehe https://www.youtube.com/watch?v=ghi. Ende', // embedded, trailing dot
    '',
    'https://vimeo.com/123',
    'keine url hier',
    'https://music.youtube.com/playlist?list=PL1',
  ].join('\n');
  const { urls, invalid } = d.parseUrlList(text);
  assert.deepEqual(urls, [
    'https://www.youtube.com/watch?v=abc',
    'https://youtu.be/def',
    'https://www.youtube.com/watch?v=ghi',
    'https://vimeo.com/123',
    'https://music.youtube.com/playlist?list=PL1',
  ]);
  assert.deepEqual(invalid, ['keine url hier']);
  assert.deepEqual(d.parseUrlList(''), { urls: [], invalid: [] });
  assert.deepEqual(d.parseUrlList(null), { urls: [], invalid: [] });
});

test('sanitizeOutputTemplate: defaults, repairs, rejects dangerous input', () => {
  assert.equal(d.sanitizeOutputTemplate(''), d.DEFAULT_OUTPUT_TEMPLATE);
  assert.equal(d.sanitizeOutputTemplate(null), d.DEFAULT_OUTPUT_TEMPLATE);
  assert.equal(d.sanitizeOutputTemplate('plain-name'), d.DEFAULT_OUTPUT_TEMPLATE); // no placeholder
  assert.equal(d.sanitizeOutputTemplate('../%(title)s.%(ext)s'), d.DEFAULT_OUTPUT_TEMPLATE); // .. segment
  assert.equal(d.sanitizeOutputTemplate('C:\\dl\\%(title)s.%(ext)s'), d.DEFAULT_OUTPUT_TEMPLATE); // drive prefix
  assert.equal(d.sanitizeOutputTemplate('%(title)s'), '%(title)s.%(ext)s'); // %(ext)s appended
  assert.equal(d.sanitizeOutputTemplate('%(title)s.'), '%(title)s.%(ext)s');
  assert.equal(d.sanitizeOutputTemplate('%(uploader)s - %(title)s.%(ext)s'), '%(uploader)s - %(title)s.%(ext)s');
  assert.equal(d.sanitizeOutputTemplate('bad', d.DEFAULT_PLAYLIST_OUTPUT_TEMPLATE), d.DEFAULT_PLAYLIST_OUTPUT_TEMPLATE);
});

test('parseDeepLinkUrl: canonical form, embedded fallback, rejection', () => {
  const yt = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  assert.equal(d.parseDeepLinkUrl(`neon-downloader://download?url=${encodeURIComponent(yt)}`), yt);
  assert.equal(d.parseDeepLinkUrl('neon-downloader://https://youtu.be/abc'), 'https://youtu.be/abc');
  assert.equal(d.parseDeepLinkUrl('neon-downloader://download?url=https://example.com/x'), 'https://example.com/x');
  assert.equal(d.parseDeepLinkUrl('neon-downloader://download?url=keine-url'), null);
  assert.equal(d.parseDeepLinkUrl('https://www.youtube.com/watch?v=abc'), null); // not a deep link
  assert.equal(d.parseDeepLinkUrl('neon-downloader://download'), null);
  assert.equal(d.parseDeepLinkUrl(42), null);
});

test('buildDownloadArgs uses custom templates (single + playlist subfolder)', () => {
  const single = d.buildDownloadArgs({
    url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'audio', formatId: 'mp3-320',
    outputDir: 'C:\\dl', settings: { outputTemplate: '%(uploader)s - %(title)s.%(ext)s' },
  });
  assert.ok(single.some(a => a === '%(uploader)s - %(title)s.%(ext)s'));
  const playlist = d.buildDownloadArgs({
    url: 'https://www.youtube.com/playlist?list=PL1', kind: 'playlist', mediaKind: 'audio',
    formatId: 'mp3-320', outputDir: 'C:\\dl', playlistTitle: 'Meine Liste',
    settings: { playlistOutputTemplate: '%(playlist_title)s/%(playlist_index)02d - %(title)s.%(ext)s' },
  });
  assert.equal(playlist.at(-1), 'https://www.youtube.com/playlist?list=PL1');
  assert.ok(playlist.some(a => a === '%(playlist_title)s/%(playlist_index)02d - %(title)s.%(ext)s'));
  // Playlist without subfolder falls back to the single template
  const flat = d.buildDownloadArgs({
    url: 'https://www.youtube.com/playlist?list=PL1', kind: 'playlist', mediaKind: 'video',
    formatId: 'mp4-720', outputDir: 'C:\\dl', playlistTitle: 'Meine Liste',
    settings: { playlistSubfolder: false, outputTemplate: '%(title)s.%(ext)s' },
  });
  assert.ok(flat.some(a => a === '%(title)s.%(ext)s'));
  assert.ok(!flat.some(a => a.includes('%(playlist_title)s/')));
  // Broken template falls back to the default
  const broken = d.buildDownloadArgs({
    url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'video', formatId: 'mp4-720',
    outputDir: 'C:\\dl', settings: { outputTemplate: 'kaputt' },
  });
  assert.ok(broken.some(a => a === d.DEFAULT_OUTPUT_TEMPLATE));
});

test('enqueueBatch: previews each URL, enqueues good ones, collects failures', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-batch-'));
  const engine = new DownloadEngine({ appPath: dir, resourcesPath: dir, userDataPath: dir, send: () => {}, jsRuntimePath: null });
  engine.pump = () => {}; // isolate from job execution
  engine.fetchPreview = async (url) => {
    if (url.includes('bad')) throw new Error('Keine Videoinformationen erhalten.');
    if (url.includes('list=PL1')) return { kind: 'playlist', title: 'Meine Liste', uploader: 'U', thumbnail: 'pl.jpg', count: 2, entries: [] };
    return { kind: 'video', video: { id: 'abc', title: 'Song', uploader: 'Artist', duration: 60, thumbnail: 'v.jpg' } };
  };
  const result = await engine.enqueueBatch({
    urls: ['https://youtu.be/abc', 'https://www.youtube.com/playlist?list=PL1', 'https://youtu.be/bad'],
    mode: 'auto', mediaKind: 'audio', formatId: 'mp3-320', settings: {}, outputDir: 'D:\\Audio',
  });
  assert.equal(result.added.length, 2);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].url, 'https://youtu.be/bad');
  const jobs = [...engine.jobs.values()];
  assert.equal(jobs.find(j => j.url.includes('youtu.be/abc')).title, 'Song');
  const plJob = jobs.find(j => j.kind === 'playlist');
  assert.equal(plJob.playlistTitle, 'Meine Liste');
  assert.equal(plJob.outputDir, 'D:\\Audio');
  await assert.rejects(() => engine.enqueueBatch({ urls: [], mediaKind: 'audio', formatId: 'mp3-320', outputDir: 'D:\\Audio' }), /Keine gültigen URLs/);
  await assert.rejects(() => engine.enqueueBatch({ urls: ['https://youtu.be/abc'], mediaKind: 'audio', formatId: 'mp3-320' }), /Zielordner/);
});
