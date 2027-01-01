'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const d = require('../src/downloader');

test('detectUrlKind: any valid http(s) URL is downloadable', () => {
  assert.equal(d.detectUrlKind('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'video');
  assert.equal(d.detectUrlKind('https://youtu.be/dQw4w9WgXcQ'), 'video');
  assert.equal(d.detectUrlKind('https://www.youtube.com/playlist?list=PLabc123'), 'video'); // playlist decided by yt-dlp preview
  assert.equal(d.detectUrlKind('https://vimeo.com/123456'), 'video');
  assert.equal(d.detectUrlKind('http://soundcloud.com/artist/track'), 'video');
  assert.equal(d.detectUrlKind('ftp://example.com/x'), 'unknown');
  assert.equal(d.detectUrlKind('https://'), 'unknown');
  assert.equal(d.detectUrlKind(''), 'unknown');
  assert.equal(d.detectUrlKind('keine url'), 'unknown');
});

test('resolveKind honors mode, auto defers to yt-dlp', () => {
  assert.equal(d.resolveKind('https://www.youtube.com/playlist?list=PL1', 'auto'), 'auto');
  assert.equal(d.resolveKind('https://www.youtube.com/playlist?list=PL1', 'video'), 'video');
  assert.equal(d.resolveKind('https://youtu.be/abc', 'playlist'), 'playlist');
  assert.equal(d.resolveKind('https://vimeo.com/123', 'auto'), 'auto');
});

test('preview args: playlist uses flat-playlist (fast for 1000+)', () => {
  const args = d.buildPreviewArgs('https://www.youtube.com/playlist?list=PL1', 'playlist');
  assert.ok(args.includes('--flat-playlist'));
  assert.ok(args.includes('--dump-single-json'));
  assert.equal(args.at(-1), 'https://www.youtube.com/playlist?list=PL1');
  const v = d.buildPreviewArgs('https://youtu.be/abc', 'video');
  assert.ok(!v.includes('--flat-playlist'));
});

test('preview args: auto uses flat-playlist without --no-playlist (yt-dlp decides)', () => {
  const args = d.buildPreviewArgs('https://vimeo.com/123456', 'auto');
  assert.ok(args.includes('--flat-playlist'));
  assert.ok(!args.includes('--no-playlist'));
  assert.equal(args.at(-1), 'https://vimeo.com/123456');
});

test('audio download args embed metadata/thumbnail, convert to mp3 320', () => {
  const args = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', outputDir: 'C:\\dl' });
  assert.deepEqual(args.slice(args.indexOf('-x'), args.indexOf('-x') + 5), ['-x', '--audio-format', 'mp3', '--audio-quality', '0']);
  assert.ok(args.includes('--embed-metadata'));
  assert.ok(args.includes('--embed-thumbnail'));
  assert.ok(!args.includes('--write-info-json')); // only the media file, no .info.json sidecar
  assert.ok(args.includes('--parse-metadata')); // artist <- uploader
  assert.equal(args.at(-1), 'https://youtu.be/abc');
});

test('thumbnail embedding omitted for wav/webm (yt-dlp postprocessing error)', () => {
  const wav = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'audio', formatId: 'wav', outputDir: 'C:\\dl' });
  assert.ok(!wav.includes('--embed-thumbnail'));
  assert.ok(wav.includes('--embed-metadata')); // metadata still embedded
  const webm = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'video', formatId: 'webm-1080', outputDir: 'C:\\dl' });
  assert.ok(!webm.includes('--embed-thumbnail'));
  const mp4 = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'video', formatId: 'mp4-1080', outputDir: 'C:\\dl' });
  assert.ok(mp4.includes('--embed-thumbnail'));
  assert.equal(d.supportsThumbnailEmbed('audio', 'flac'), true);
  assert.equal(d.supportsThumbnailEmbed('audio', 'wav'), false);
});

test('playlist download: subfolder + playlist-items + album/track metadata', () => {
  const args = d.buildDownloadArgs({
    url: 'https://www.youtube.com/playlist?list=PL1', kind: 'playlist', mediaKind: 'audio',
    formatId: 'm4a-256', outputDir: 'C:\\dl', playlistItems: [1, 3, 1000], playlistTitle: 'Meine Liste',
  });
  assert.ok(args.includes('--playlist-items'));
  assert.equal(args[args.indexOf('--playlist-items') + 1], '1,3,1000');
  // Clean filename: playlist subfolder + title only, no "01 - " prefix.
  assert.ok(args.some(a => a === '%(playlist_title)s/%(title)s.%(ext)s'));
  assert.ok(!args.some(a => a.includes('%(playlist_index)02d')));
  // Track number stays as embedded metadata only.
  assert.ok(args.some(a => a === '%(playlist_index)s:%(track_number)s'));
  assert.ok(args.includes('--ignore-errors'));
});

test('video format selectors cap height', () => {
  assert.match(d.formatSelector('video', 'mp4-720'), /height<=720/);
  assert.match(d.formatSelector('video', 'webm-best'), /ext=webm/);
  // All audio formats prefer m4a (140) – webm/opus (251) often 403s without auth.
  assert.equal(d.formatSelector('audio', 'm4a-256'), 'bestaudio[ext=m4a]/bestaudio/best');
  assert.equal(d.formatSelector('audio', 'mp3-320'), 'bestaudio[ext=m4a]/bestaudio/best');
  assert.equal(d.formatSelector('audio', 'opus'), 'bestaudio[ext=m4a]/bestaudio/best');
  // 403 fallback adds a web/ios player-client extraction
  const fb = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', outputDir: 'C:\\dl', playerClientFallback: true });
  assert.ok(fb.includes('--extractor-args'));
  assert.ok(fb.includes('youtube:player_client=web,ios'));
  const normal = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', outputDir: 'C:\\dl' });
  assert.ok(!normal.includes('--extractor-args'));
});

test('js-runtime flag (PO-token / 403 fix)', () => {
  const withJs = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', outputDir: 'C:\\dl', jsRuntimePath: 'C:\\electron.exe' });
  assert.ok(withJs.includes('--js-runtimes'));
  assert.ok(withJs.includes('node:C:\\electron.exe'));
  const without = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', outputDir: 'C:\\dl' });
  assert.ok(!without.includes('--js-runtimes'));
  assert.ok(d.buildPreviewArgs('https://youtu.be/abc', 'video', 'C:\\electron.exe').includes('--js-runtimes'));
  assert.ok(!d.buildPreviewArgs('https://youtu.be/abc', 'video').includes('--js-runtimes'));
});

test('progress / playlist / destination parsing', () => {
  assert.deepEqual(d.parseProgressLine('[download]  45.3% of  12.34MiB at  3.45MiB/s ETA 00:03'), { percent: 45.3, size: '12.34MiB', speed: '3.45MiB/s', eta: '00:03' });
  assert.equal(d.parseProgressLine('[download] Downloading video …'), null);
  assert.deepEqual(d.parsePlaylistLine('[playlist] Downloading video 12 of 1000'), { index: 12, total: 1000 });
  assert.equal(d.parseDestination('[download] Destination: C:\\dl\\Song.webm'), 'C:\\dl\\Song.webm');
  // Final converted file (ExtractAudio/Metadata) must win over the intermediate .webm
  assert.equal(d.parseDestination('[ExtractAudio] Destination: C:\\dl\\Song.mp3'), 'C:\\dl\\Song.mp3');
  assert.equal(d.parseDestination('[Metadata] Adding metadata to "C:\\dl\\Song.mp3"'), 'C:\\dl\\Song.mp3');
  assert.equal(d.parseDestination('[EmbedThumbnail] ffmpeg: Adding thumbnail to "C:\\dl\\Song.mp3"'), 'C:\\dl\\Song.mp3');
  assert.equal(d.parseDestination('Merging formats into "C:\\dl\\Vid.mp4"'), 'C:\\dl\\Vid.mp4');
  assert.ok(d.isPostProcessing('[ffmpeg] Destination: x.mp3'));
});

test('normalize playlist entry + video info', () => {
  const e = d.normalizePlaylistEntry({ id: 'abc', title: 'Song', duration: 213, uploader: 'Artist', thumbnails: [{ url: 't.jpg' }] }, 4);
  assert.deepEqual(e, { index: 5, id: 'abc', title: 'Song', url: 'https://www.youtube.com/watch?v=abc', duration: 213, uploader: 'Artist', thumbnail: 't.jpg' });
  assert.equal(d.normalizePlaylistEntry({ title: 'keine id' }, 0), null);
  const v = d.normalizeVideoInfo({ id: 'x', title: 'T', uploader: 'U', duration: 61, view_count: 2500, upload_date: '20240115', thumbnail: 'th.jpg' });
  assert.equal(v.duration, 61);
  assert.equal(d.formatDuration(61), '1:01');
  assert.equal(d.formatDuration(3661), '1:01:01');
  assert.equal(d.formatUploadDate('20240115'), '15.01.2024');
  assert.equal(d.formatCount(2500000), '2,5 Mio.');
});

test('sanitizeSubtitleLangs: normalize, dedup, drop invalid, allow all', () => {
  assert.deepEqual(d.sanitizeSubtitleLangs('de, EN, en-US, de'), ['de', 'en', 'en-us']);
  assert.deepEqual(d.sanitizeSubtitleLangs(['DE', 'pt-BR', 'xx!!', '', 'all']), ['de', 'pt-br', 'all']);
  assert.deepEqual(d.sanitizeSubtitleLangs('de;en us'), ['de', 'en', 'us']);
  assert.deepEqual(d.sanitizeSubtitleLangs(''), []);
  assert.deepEqual(d.sanitizeSubtitleLangs(null), []);
  assert.deepEqual(d.sanitizeSubtitleLangs(['a', 'deutsch-long']), []);
});

test('normalizeSubtitleFormat: only vtt/srt, webvtt alias, default vtt', () => {
  assert.equal(d.normalizeSubtitleFormat('SRT'), 'srt');
  assert.equal(d.normalizeSubtitleFormat('vtt'), 'vtt');
  assert.equal(d.normalizeSubtitleFormat('webvtt'), 'vtt');
  assert.equal(d.normalizeSubtitleFormat('ass'), 'vtt');
  assert.equal(d.normalizeSubtitleFormat(''), 'vtt');
});

test('subtitles: video writes sidecars, embed only mp4, audio ignored', () => {
  const mp4 = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'video', formatId: 'mp4-1080', outputDir: 'C:\\dl',
    settings: { subtitles: true, subtitleLangs: 'de,en', subtitleFormat: 'srt', embedSubtitles: true } });
  assert.ok(mp4.includes('--write-subs'));
  assert.equal(mp4[mp4.indexOf('--sub-langs') + 1], 'de,en');
  assert.equal(mp4[mp4.indexOf('--sub-format') + 1], 'srt');
  assert.ok(mp4.includes('--embed-subs'));
  const webm = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'video', formatId: 'webm-1080', outputDir: 'C:\\dl',
    settings: { subtitles: true, subtitleLangs: 'de', subtitleFormat: 'vtt', embedSubtitles: true } });
  assert.ok(webm.includes('--write-subs'));
  assert.ok(!webm.includes('--embed-subs'));
  const audio = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'audio', formatId: 'mp3-320', outputDir: 'C:\\dl',
    settings: { subtitles: true, subtitleLangs: 'de', embedSubtitles: true } });
  assert.ok(!audio.includes('--write-subs'));
  const off = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'video', formatId: 'mp4-1080', outputDir: 'C:\\dl' });
  assert.ok(!off.includes('--write-subs'));
  const badLangs = d.buildDownloadArgs({ url: 'https://youtu.be/abc', kind: 'video', mediaKind: 'video', formatId: 'mp4-1080', outputDir: 'C:\\dl',
    settings: { subtitles: true, subtitleLangs: '!!!' } });
  assert.ok(!badLangs.includes('--write-subs'));
});
