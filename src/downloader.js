'use strict';
/**
 * Pure download logic – no Electron / no fs dependencies.
 * Format selection, yt-dlp argument building and stdout progress parsing.
 * Unit-tested in tests/downloader.test.js.
 */

const AUDIO_FORMATS = [
  { id: 'mp3-320',  label: 'MP3 · 320 kbps',  format: 'mp3',  quality: '0', icon: '♪' },
  { id: 'm4a-256',  label: 'M4A · 256 kbps',  format: 'm4a',  quality: '0', icon: '♪' },
  { id: 'opus',     label: 'Opus · beste',    format: 'opus', quality: '0', icon: '♪' },
  { id: 'flac',     label: 'FLAC · verlustfrei', format: 'flac', quality: '0', icon: '♪' },
  { id: 'wav',      label: 'WAV · verlustfrei',  format: 'wav',  quality: '0', icon: '♪' },
];

const VIDEO_FORMATS = [
  { id: 'mp4-best', label: 'MP4 · Beste Qualität', container: 'mp4', maxHeight: 0, icon: '▶' },
  { id: 'mp4-1080', label: 'MP4 · 1080p', container: 'mp4', maxHeight: 1080, icon: '▶' },
  { id: 'mp4-720',  label: 'MP4 · 720p',  container: 'mp4', maxHeight: 720,  icon: '▶' },
  { id: 'mp4-480',  label: 'MP4 · 480p',  container: 'mp4', maxHeight: 480,  icon: '▶' },
  { id: 'mp4-360',  label: 'MP4 · 360p',  container: 'mp4', maxHeight: 360,  icon: '▶' },
  { id: 'webm-1080',label: 'WebM · 1080p', container: 'webm', maxHeight: 1080, icon: '▶' },
  { id: 'webm-best',label: 'WebM · Beste Qualität', container: 'webm', maxHeight: 0, icon: '▶' },
];

function getAudioFormat(id) { return AUDIO_FORMATS.find(f => f.id === id) || AUDIO_FORMATS[0]; }
function getVideoFormat(id) { return VIDEO_FORMATS.find(f => f.id === id) || VIDEO_FORMATS[0]; }

/**
 * Detect the URL kind. Any valid http(s) URL is a downloadable media URL;
 * whether it is a single video or a playlist is decided by yt-dlp during
 * the preview (see buildPreviewArgs / engine.fetchPreview), not by the URL.
 * Returns 'video' | 'unknown'.
 */
function detectUrlKind(url) {
  return isValidUrl(url) ? 'video' : 'unknown';
}

function isValidUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const u = new URL(url.trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
  } catch { return false; }
}

// ---------- Batch URL list ----------
// Split free-form text (textarea or imported file) into URLs.
// One URL per line; a URL embedded in surrounding text is extracted.
// Duplicates are removed, order is preserved. Lines starting with '#' are
// treated as comments and skipped.
function parseUrlList(text) {
  const urls = [], invalid = [];
  const seenU = new Set(), seenI = new Set();
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/https?:\/\/[^\s<>"')\]]+/i);
    if (!m) {
      if (!seenI.has(line)) { seenI.add(line); invalid.push(line); }
      continue;
    }
    const url = m[0].replace(/[.,;]+$/, '');
    if (isValidUrl(url)) { if (!seenU.has(url)) { seenU.add(url); urls.push(url); } }
    else if (!seenI.has(url)) { seenI.add(url); invalid.push(url); }
  }
  return { urls, invalid };
}

// ---------- Output filename templates ----------
const DEFAULT_OUTPUT_TEMPLATE = '%(title)s.%(ext)s';
const DEFAULT_PLAYLIST_OUTPUT_TEMPLATE = '%(playlist_title)s/%(title)s.%(ext)s';

// Validate a user-supplied yt-dlp -o template. Returns the (possibly
// repaired) template or the fallback when the input is unusable:
//  - must contain at least one %(...) placeholder
//  - must end with %(ext)s (appended when missing)
//  - no control chars, no '..' segments, no drive-letter prefix
function sanitizeOutputTemplate(template, fallback = DEFAULT_OUTPUT_TEMPLATE) {
  const t = String(template || '').trim();
  if (!t || /[\u0000-\u001f]/.test(t) || /^[a-zA-Z]:[\\/]/.test(t)) return fallback;
  if (!/%\([^)]+\)[a-zA-Z0-9]/.test(t)) return fallback; // no %(...) placeholder
  const segments = t.split(/[\\/]/);
  if (segments.some(seg => seg === '..')) return fallback;
  if (!/%\(ext\)s$/.test(t)) return t.endsWith('.') ? `${t}%(ext)s` : `${t}.%(ext)s`;
  return t;
}

// ---------- Deep link ----------
// Accepts `neon-downloader://download?url=<encoded URL>` (the form
// the app itself uses) and falls back to extracting an embedded http(s) URL.
// Returns the validated URL or null.
function parseDeepLinkUrl(arg) {
  if (typeof arg !== 'string' || !arg.startsWith('neon-downloader://')) return null;
  try {
    const u = new URL(arg);
    const param = u.searchParams.get('url');
    if (param && isValidUrl(param)) return param.trim();
  } catch {}
  const m = arg.match(/https?:\/\/[^\s<>"')\]]+/i);
  if (m) {
    const url = m[0].replace(/[.,;]+$/, '');
    if (isValidUrl(url)) return url;
  }
  return null;
}

/**
 * Resolve effective kind from user-selected mode: auto | video | playlist.
 * 'auto' is kept as-is: yt-dlp decides video vs. playlist during preview.
 */
function resolveKind(url, mode) {
  if (mode === 'playlist') return 'playlist';
  if (mode === 'video') return 'video';
  return 'auto';
}

/**
 * Build yt-dlp arguments to fetch metadata only.
 * For playlists: --flat-playlist keeps 1000+ entry extraction fast
 * (no per-video probing), entries carry id/title/duration/uploader/thumbnail.
 */
function buildPreviewArgs(url, kind, jsRuntimePath = null) {
  const jsArgs = jsRuntimePath ? ['--js-runtimes', `node:${jsRuntimePath}`] : [];
  const base = ['--no-warnings', '--skip-download', '--dump-single-json', '--no-playlist', '--socket-timeout', '30', ...jsArgs];
  if (kind === 'playlist' || kind === 'auto') {
    // flat-playlist already means: list only, no downloads. No --playlist-end (default = all).
    // In 'auto' mode we deliberately omit --no-playlist so yt-dlp itself decides
    // whether the URL is a single video or a playlist.
    return ['--no-warnings', '--skip-download', '--dump-single-json', '--flat-playlist', '--socket-timeout', '30', ...jsArgs, url];
  }
  return [...base, url];
}

/** Format selector string for a given media kind + format id. */
function formatSelector(mediaKind, formatId) {
  if (mediaKind === 'audio') {
    // Prefer m4a (itag 140): YouTube often rejects webm/opus (251) media URLs
    // with HTTP 403 without auth, while m4a downloads reliably. Fall back to
    // any best audio (webm) only when no m4a stream exists. Conversion to
    // mp3/flac/wav/opus then happens via ffmpeg from whichever source matched.
    return 'bestaudio[ext=m4a]/bestaudio/best';
  }
  const f = getVideoFormat(formatId);
  const cap = f.maxHeight > 0 ? `[height<=${f.maxHeight}]` : '';
  if (f.container === 'webm') {
    return `bv*[ext=webm]${cap}+ba[ext=webm]/b[ext=webm]${cap}/bv*${cap}+ba/b${cap}`;
  }
  return `bv*${cap}+ba/b${cap}/best`;
}

// yt-dlp EmbedThumbnail only supports: mp3, mkv/mka, ogg/opus/flac,
// m4a/mp4/m4v/mov. WAV and WebM fail postprocessing with an ERROR, so
// --embed-thumbnail must be omitted for those output containers.
function supportsThumbnailEmbed(mediaKind, formatId) {
  if (mediaKind === 'audio') return getAudioFormat(formatId).format !== 'wav';
  return getVideoFormat(formatId).container === 'mp4';
}

// ---------- Subtitles ----------
// Normalize a user-supplied language list ('de, en' / ['DE','en-US'] /
// 'de;en us') into a deduped array of valid yt-dlp --sub-langs codes.
// 'all' is allowed (all available languages). Invalid tokens are dropped.
const SUB_LANG_RE = /^(?:all|[a-z]{2,3}(?:-[a-z0-9]{1,8})*)$/i;
function sanitizeSubtitleLangs(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[,;\s]+/);
  const seen = new Set(); const out = [];
  for (const token of raw) {
    const lang = String(token || '').trim().toLowerCase();
    if (!lang || seen.has(lang) || !SUB_LANG_RE.test(lang)) continue;
    seen.add(lang); out.push(lang);
    if (out.length >= 20) break;
  }
  return out;
}
// Only VTT and SRT are offered. 'webvtt' is an alias for VTT;
// anything else falls back to VTT.
function normalizeSubtitleFormat(format) {
  const f = String(format || '').trim().toLowerCase();
  if (f === 'srt') return 'srt';
  return 'vtt';
}

/**
 * Build the full download argument list.
 * options: { mediaKind, formatId, outputDir, settings, playlistItems, playlistTitle }
 * settings: { embedMetadata, embedThumbnail, sponsorBlock,
 *             playlistSubfolder, concurrentFragments, cookiesFile, ffmpegPath,
 *             subtitles, subtitleLangs, subtitleFormat, embedSubtitles }
 */
function buildDownloadArgs({ url, kind, mediaKind, formatId, outputDir, settings = {}, playlistItems = null, playlistTitle = null, playerClientFallback = false, jsRuntimePath = null }) {
  const s = {
    embedMetadata: true, embedThumbnail: true,
    sponsorBlock: false, playlistSubfolder: true,
    subtitles: false, subtitleLangs: 'de,en', subtitleFormat: 'vtt', embedSubtitles: false,
    concurrentFragments: 4, cookiesFile: '', ffmpegPath: '',
    outputTemplate: DEFAULT_OUTPUT_TEMPLATE, playlistOutputTemplate: DEFAULT_PLAYLIST_OUTPUT_TEMPLATE,
    ...settings,
  };
  const singleTemplate = sanitizeOutputTemplate(s.outputTemplate);
  const playlistTemplate = sanitizeOutputTemplate(s.playlistOutputTemplate, DEFAULT_PLAYLIST_OUTPUT_TEMPLATE);
  const args = [
    '--no-warnings', '--newline', '--progress',
    '--retries', '10', '--fragment-retries', '10',
    '--socket-timeout', '30', '--continue',
    '--concurrent-fragments', String(Math.max(1, Math.min(8, s.concurrentFragments || 4))),
    '-f', formatSelector(mediaKind, formatId),
  ];

  // Metadata: complete embedding (title, artist/uploader, date, description,
  // genre, view count, chapters …). No --write-info-json: only the media file
  // itself should be written, no .info.json sidecar.
  if (s.embedMetadata) args.push('--embed-metadata', '--add-metadata');
  if (s.embedThumbnail && supportsThumbnailEmbed(mediaKind, formatId)) args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
  // Subtitles are a video-only concern: separate .vtt/.srt sidecar files
  // alongside the video. Embedding (--embed-subs) only works into MP4.
  if (s.subtitles && mediaKind === 'video') {
    const langs = sanitizeSubtitleLangs(s.subtitleLangs);
    if (langs.length) {
      args.push('--write-subs', '--sub-langs', langs.join(','), '--sub-format', normalizeSubtitleFormat(s.subtitleFormat));
      if (s.embedSubtitles && getVideoFormat(formatId).container === 'mp4') args.push('--embed-subs');
    }
  }
  if (s.sponsorBlock) args.push('--sponsorblock-remove', 'all');
  if (s.ffmpegPath) args.push('--ffmpeg-location', s.ffmpegPath);
  if (s.cookiesFile) args.push('--cookies', s.cookiesFile);

  if (mediaKind === 'audio') {
    const f = getAudioFormat(formatId);
    args.push('-x', '--audio-format', f.format, '--audio-quality', f.quality);
    // Always have a real artist field for taggers / music players.
    // --parse-metadata syntax is FROM:TO
    args.push('--parse-metadata', '%(uploader)s:%(artist)s');
    args.push('-P', outputDir, '-o', singleTemplate);
  } else {
    const f = getVideoFormat(formatId);
    args.push('--merge-output-format', f.container, '--embed-chapters');
    args.push('-P', outputDir, '-o', singleTemplate);
  }

  if (kind === 'playlist') {
    args.push('--ignore-errors'); // no --playlist-end: default = whole playlist
    if (Array.isArray(playlistItems) && playlistItems.length > 0) {
      args.push('--playlist-items', playlistItems.join(','));
    }
    if (s.playlistSubfolder && playlistTitle) {
      // Re-point -P/-o at a per-playlist folder. yt-dlp reads the last -P.
      // Clean filename: just the title. The track number lives only in the
      // embedded track_number metadata (Explorer column "Titelnummer").
      args.push('-P', outputDir, '-o', playlistTemplate);
      // Album = playlist title, track number = position inside the playlist.
      // --parse-metadata syntax is FROM:TO
      args.push('--parse-metadata', '%(playlist_title)s:%(album)s', '--parse-metadata', '%(playlist_index)s:%(track_number)s');
    }
  } else {
    args.push('--no-playlist');
  }

  // JS runtime (Electron's bundled Node via ELECTRON_RUN_AS_NODE) lets
  // yt-dlp solve PO-token challenges; without it YouTube returns HTTP 403
  // for the media URLs of many videos.
  if (jsRuntimePath) args.push('--js-runtimes', `node:${jsRuntimePath}`);
  if (playerClientFallback) {
    // Retry after HTTP 403: extract again via web/ios clients whose media
    // URLs are often still served when the default client is blocked.
    args.push('--extractor-args', 'youtube:player_client=web,ios');
  }
  args.push(url);
  return args;
}

// ---------- stdout parsing ----------

const PROGRESS_RE = /^\[download\]\s+([\d.]+)%\s+of\s+(.+?)\s+at\s+(.+?)\s+ETA\s+([^\r\n]+)/;
const PLAYLIST_RE = /^\[playlist\]\s+Downloading video (\d+) of (\d+)/;
const DESTINATION_RE = /^\[download\]\s+Destination:\s+(.+)$/;
const MERGE_RE = /^Merging formats into ['"](.+?)['"]/;
const FFDEST_RE = /^\[ffmpeg\]\s+Destination:\s+(.+)$/;
const EXTRACT_AUDIO_RE = /^\[ExtractAudio\]\s+Destination:\s+(.+)$/;
const METADATA_RE = /^\[Metadata\]\s+Adding metadata to ['"](.+?)['"]/;
const EMBED_THUMB_RE = /^\[EmbedThumbnail\].*?Adding thumbnail to ['"](.+?)['"]/;
const POST_RE = /^\[(postprocessing|ffmpeg)\]/;
const FILENAME_RE = /^\[download\]\s+(.+?):\s+[\d.]+%/;

function parseProgressLine(line) {
  const m = String(line || '').trim().match(PROGRESS_RE);
  if (!m) return null;
  const clean = v => { const t = String(v).trim(); return t && !t.toLowerCase().startsWith('unknown') ? t : null; };
  return { percent: parseFloat(m[1]), size: clean(m[2]), speed: clean(m[3]), eta: clean(m[4]) };
}

function parsePlaylistLine(line) {
  const m = String(line || '').trim().match(PLAYLIST_RE);
  if (!m) return null;
  return { index: parseInt(m[1], 10), total: parseInt(m[2], 10) };
}

function parseDestination(line) {
  const t = String(line || '').trim();
  // Final file wins: ExtractAudio/Metadata/EmbedThumbnail report the converted
  // file (e.g. .mp3), not the intermediate .webm from [download].
  let m = t.match(EXTRACT_AUDIO_RE) || t.match(METADATA_RE) || t.match(EMBED_THUMB_RE)
    || t.match(DESTINATION_RE) || t.match(FFDEST_RE) || t.match(MERGE_RE);
  if (m) return m[1].trim();
  // "[download] Title - Artist: 45.3%" → current file title (no path yet)
  m = t.match(FILENAME_RE);
  if (m) return m[1].trim();
  return null;
}

function isPostProcessing(line) { return POST_RE.test(String(line || '').trim()); }

/** Normalize a flat-playlist JSON entry into a UI-friendly shape. */
function normalizePlaylistEntry(entry, index) {
  if (!entry || typeof entry !== 'object') return null;
  const rawUrl = typeof entry.url === 'string' ? entry.url : '';
  const fullUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : null;
  let id = entry.id || null;
  if (!id && rawUrl) {
    id = rawUrl.includes('v=') ? rawUrl.split('v=')[1]?.split('&')[0] : null;
    if (!id) { const m = rawUrl.match(/youtu\.be\/([^/?#&]+)/); if (m) id = m[1]; }
  }
  if (!id && fullUrl) id = fullUrl; // generic extractors: the URL is the identity
  if (!id) return null;
  return {
    index: index + 1,
    id,
    title: entry.title || '(Ohne Titel)',
    url: fullUrl || `https://www.youtube.com/watch?v=${id}`,
    duration: typeof entry.duration === 'number' ? entry.duration : null,
    uploader: entry.uploader || entry.channel || null,
    thumbnail: entry.thumbnails?.slice(-1)[0]?.url || entry.thumbnail || null,
  };
}

/** Normalize single-video JSON into a UI-friendly shape. */
function normalizeVideoInfo(info) {
  if (!info || typeof info !== 'object') return null;
  return {
    id: info.id || null,
    title: info.title || '(Ohne Titel)',
    uploader: info.uploader || info.channel || null,
    duration: typeof info.duration === 'number' ? info.duration : null,
    viewCount: typeof info.view_count === 'number' ? info.view_count : null,
    uploadDate: info.upload_date || null, // YYYYMMDD
    description: info.description || null,
    thumbnail: info.thumbnail || info.thumbnails?.slice(-1)[0]?.url || null,
    channelUrl: info.channel_url || null,
    categories: Array.isArray(info.categories) ? info.categories : [],
    genres: Array.isArray(info.genres) ? info.genres : [],
    isPlaylist: !!info._type && info._type === 'playlist',
    playlistCount: Array.isArray(info.entries) ? info.entries.length : null,
  };
}

function formatDuration(sec) {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '—';
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
               : `${m}:${String(s).padStart(2, '0')}`;
}

function formatUploadDate(yyyymmdd) {
  if (!yyyymmdd || !/^\d{8}$/.test(String(yyyymmdd))) return null;
  const y = parseInt(yyyymmdd.slice(0, 4), 10), mo = parseInt(yyyymmdd.slice(4, 6), 10), d = parseInt(yyyymmdd.slice(6, 8), 10);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${String(d).padStart(2, '0')}.${String(mo).padStart(2, '0')}.${y}`;
}

function formatCount(n) {
  if (n == null || !Number.isFinite(n) || n < 0) return null;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')} Mio.`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace('.', ',')} Tsd.`;
  return String(n);
}

module.exports = {
  AUDIO_FORMATS, VIDEO_FORMATS, getAudioFormat, getVideoFormat,
  detectUrlKind, isValidUrl, resolveKind, parseUrlList,
  DEFAULT_OUTPUT_TEMPLATE, DEFAULT_PLAYLIST_OUTPUT_TEMPLATE, sanitizeOutputTemplate,
  parseDeepLinkUrl,
  buildPreviewArgs, formatSelector, buildDownloadArgs, supportsThumbnailEmbed,
  sanitizeSubtitleLangs, normalizeSubtitleFormat,
  parseProgressLine, parsePlaylistLine, parseDestination, isPostProcessing,
  normalizePlaylistEntry, normalizeVideoInfo,
  formatDuration, formatUploadDate, formatCount,
};
