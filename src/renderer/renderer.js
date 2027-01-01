'use strict';
/* Neon Downloader – Renderer. All business logic lives in the main process. */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const state = {
  settings: null,
  formats: { audio: [], video: [] },
  mode: 'auto',
  mediaKind: 'audio',
  formatId: 'mp3-320',
  preview: null,        // { kind, video } | { kind:'playlist', ...entries }
  playlistSelected: new Set(), // entry ids
  jobs: [],
  history: [],
  historyQuery: '', historyFilter: 'all', historySort: 'newest',
  update: { checked: false, available: false, latestVersion: null, downloadedPath: null, downloading: false, notified: false, error: null, portable: false },
  previewLoading: false,
};

const fmtDur = (sec) => {
  if (sec == null || !Number.isFinite(sec)) return '—';
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const fmtDate = (v) => (!v || !/^\d{8}$/.test(String(v))) ? null : `${String(v).slice(6, 8)}.${String(v).slice(4, 6)}.${String(v).slice(0, 4)}`;
const fmtCount = (n) => n == null ? null : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} Mio. Aufrufe`
  : n >= 1e3 ? `${(n / 1e3).toFixed(1).replace('.', ',')} Tsd. Aufrufe` : `${n} Aufrufe`;
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const statusLabel = (s) => ({ queued: 'Wartet', downloading: 'Lädt', done: 'Fertig', error: 'Fehler', cancelled: 'Abgebrochen' }[s] || s);

function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type === 'info' ? '' : type}`;
  el.textContent = msg;
  $('#toastStack').appendChild(el);
  setTimeout(() => { el.classList.add('leaving'); setTimeout(() => el.remove(), 360); }, 4200);
}
function setBusy(busy) {
  $('#btnPreview').disabled = busy;
}
function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
}

/* ---------- Tabs ---------- */
$$('.tab').forEach(btn => btn.addEventListener('click', () => {
  $$('.tab').forEach(b => b.classList.toggle('active', b === btn));
  $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${btn.dataset.tab}`));
  if (btn.dataset.tab === 'history') refreshHistory();
  if (btn.dataset.tab === 'settings') { refreshTools(); refreshLog(); }
}));

/* ---------- Window controls ---------- */
$('#btnMin').addEventListener('click', () => window.neon.minimize());
$('#btnMax').addEventListener('click', () => window.neon.maximize());
$('#btnClose').addEventListener('click', () => window.neon.close());

/* ---------- Settings ---------- */
function updateTargetDisplays() {
  if (!state.settings) return;
  $('#targetDir').textContent = (state.mediaKind === 'video' ? state.settings.videoOutputDir : state.settings.audioOutputDir) || state.settings.outputDir || '—';
  $('#settingsDirAudio').textContent = state.settings.audioOutputDir || '—';
  $('#settingsDirVideo').textContent = state.settings.videoOutputDir || '—';
}
async function loadSettings() {
  state.settings = await window.neon.getSettings();
  updateTargetDisplays();
  state.mediaKind = state.settings.mediaKind || 'audio';
  state.formatId = state.mediaKind === 'audio' ? (state.settings.audioFormatId || 'mp3-320') : (state.settings.videoFormatId || 'mp4-1080');
  updateTargetDisplays();
  syncFormatButtons();
  syncPreviewOptions();
  // Settings view
  $('#setMediaKind').value = state.settings.mediaKind || 'audio';
  $('#setMaxConcurrent').value = String(state.settings.maxConcurrent || 2);
  $('#setFragments').value = String(state.settings.concurrentFragments || 4);
  $('#setEmbedMetadata').checked = !!state.settings.embedMetadata;
  $('#setEmbedThumbnail').checked = !!state.settings.embedThumbnail;
  $('#setSponsorBlock').checked = !!state.settings.sponsorBlock;
  $('#setPlaylistSubfolder').checked = !!state.settings.playlistSubfolder;
  $('#setCheckTools').checked = state.settings.checkToolsOnStart !== false;
  $('#setNotifications').checked = state.settings.notifications !== false;
  $('#setAutostart').checked = !!state.settings.autostart;
  $('#setMinimizeToTray').checked = !!state.settings.minimizeToTray;
  $('#setStartMinimized').checked = !!state.settings.startMinimized;
  $('#setClipboardWatch').checked = state.settings.clipboardWatch !== false;
  $('#setOutputTemplate').value = state.settings.outputTemplate || '%(title)s.%(ext)s';
  $('#setPlaylistTemplate').value = state.settings.playlistOutputTemplate || '%(playlist_title)s/%(title)s.%(ext)s';
  $('#cookiesPathLabel').textContent = state.settings.cookiesFile || 'Keine – für Altersfreigabe / Premium-Inhalte';
  $('#setTheme').value = state.settings.theme === 'light' ? 'light' : 'dark';
  applyTheme(state.settings.theme);
  $('#setSubtitles').checked = !!state.settings.subtitles;
  $('#setSubtitleLangs').value = state.settings.subtitleLangs || 'de,en';
  $('#setSubtitleFormat').value = state.settings.subtitleFormat === 'srt' ? 'srt' : 'vtt';
  $('#setEmbedSubtitles').checked = !!state.settings.embedSubtitles;
  fillFormatSelects();
}
async function saveSettings(patch) {
  state.settings = await window.neon.setSettings(patch);
  if (patch && patch.theme) applyTheme(patch.theme);
  updateTargetDisplays();
  syncPreviewOptions();
}
function syncPreviewOptions() {
  if (!state.settings) return;
  $('#optEmbedMetadata').checked = !!state.settings.embedMetadata;
  $('#optEmbedThumbnail').checked = !!state.settings.embedThumbnail;
  $('#optPlaylistSubfolder').checked = !!state.settings.playlistSubfolder;
  $('#optSponsorBlock').checked = !!state.settings.sponsorBlock;
  $('#optSubtitles').checked = !!state.settings.subtitles;
  $('#optSubtitleLangs').value = state.settings.subtitleLangs || 'de,en';
  $('#optSubtitleFormat').value = state.settings.subtitleFormat === 'srt' ? 'srt' : 'vtt';
  $('#optEmbedSubtitles').checked = !!state.settings.embedSubtitles;
  $('#subtitleRow').style.opacity = state.settings.subtitles ? '1' : '.45';
  $('#rowPlaylistSubfolder').style.opacity = state.preview?.kind === 'playlist' ? '1' : '.45';
}
function fillFormatSelects() {
  const fill = (sel, list, current) => {
    sel.innerHTML = list.map(f => `<option value="${f.id}" ${f.id === current ? 'selected' : ''}>${escapeHtml(f.label)}</option>`).join('');
  };
  fill($('#setAudioFormat'), state.formats.audio, state.settings?.audioFormatId || 'mp3-320');
  fill($('#setVideoFormat'), state.formats.video, state.settings?.videoFormatId || 'mp4-1080');
}

$('#btnPickDir').addEventListener('click', async () => {
  const kind = state.mediaKind === 'video' ? 'videoOutputDir' : 'audioOutputDir';
  const dir = await window.neon.pickDir(state.settings?.[kind]);
  if (dir) saveSettings({ [kind]: dir });
});
$('#btnSettingsDirAudio').addEventListener('click', async () => {
  const dir = await window.neon.pickDir(state.settings?.audioOutputDir);
  if (dir) saveSettings({ audioOutputDir: dir });
});
$('#btnSettingsDirVideo').addEventListener('click', async () => {
  const dir = await window.neon.pickDir(state.settings?.videoOutputDir);
  if (dir) saveSettings({ videoOutputDir: dir });
});
$('#btnPickCookies').addEventListener('click', async () => {
  const file = await window.neon.pickFile([{ name: 'Cookies (Netscape)', extensions: ['txt', 'cookies'] }]);
  if (file) { await saveSettings({ cookiesFile: file }); $('#cookiesPathLabel').textContent = file; }
});
$('#setMediaKind').addEventListener('change', e => { state.mediaKind = e.target.value; saveSettings({ mediaKind: state.mediaKind }); syncFormatButtons(); updateTargetDisplays(); });
$('#setNotifications').addEventListener('change', async e => { await saveSettings({ notifications: e.target.checked }); });
$('#setAutostart').addEventListener('change', async e => { await saveSettings({ autostart: e.target.checked }); });
$('#setMinimizeToTray').addEventListener('change', async e => { await saveSettings({ minimizeToTray: e.target.checked }); });
$('#setStartMinimized').addEventListener('change', async e => { await saveSettings({ startMinimized: e.target.checked }); });
$('#setAudioFormat').addEventListener('change', e => {
  if (state.settings) state.settings.audioFormatId = e.target.value;
  if (state.mediaKind === 'audio') { state.formatId = e.target.value; syncFormatButtons(true); }
  saveSettings({ audioFormatId: e.target.value });
});
$('#setVideoFormat').addEventListener('change', e => {
  if (state.settings) state.settings.videoFormatId = e.target.value;
  if (state.mediaKind === 'video') { state.formatId = e.target.value; syncFormatButtons(true); }
  saveSettings({ videoFormatId: e.target.value });
});
$('#setMaxConcurrent').addEventListener('change', e => saveSettings({ maxConcurrent: parseInt(e.target.value, 10) }));
$('#setFragments').addEventListener('change', e => saveSettings({ concurrentFragments: parseInt(e.target.value, 10) }));
$('#setEmbedMetadata').addEventListener('change', e => saveSettings({ embedMetadata: e.target.checked }));
$('#setEmbedThumbnail').addEventListener('change', e => saveSettings({ embedThumbnail: e.target.checked }));
$('#setSponsorBlock').addEventListener('change', e => saveSettings({ sponsorBlock: e.target.checked }));
$('#setPlaylistSubfolder').addEventListener('change', e => saveSettings({ playlistSubfolder: e.target.checked }));
$('#setCheckTools').addEventListener('change', e => saveSettings({ checkToolsOnStart: e.target.checked }));

/* ---------- Format picker ---------- */
function syncFormatButtons(preserveFormat = false) {
  $$('.media-kind button').forEach(b => b.classList.toggle('active', b.dataset.kind === state.mediaKind));
  if (preserveFormat) { renderFormatGrid(state.mediaKind === 'audio' ? state.formats.audio : state.formats.video, f => state.mediaKind === 'audio' ? `${f.format === 'mp3' ? '320 kbps' : f.format === 'flac' || f.format === 'wav' ? 'Verlustfrei' : 'Beste Qualität'} · Metadaten + Thumbnail` : `${f.container.toUpperCase()} · Kapitel + Metadaten eingebettet`); return; }
  if (state.mediaKind === 'audio') {
    state.formatId = state.settings?.audioFormatId || 'mp3-320';
    renderFormatGrid(state.formats.audio, f => `${f.format === 'mp3' ? '320 kbps' : f.format === 'flac' || f.format === 'wav' ? 'Verlustfrei' : 'Beste Qualität'} · Metadaten + Thumbnail`);
  } else {
    state.formatId = state.settings?.videoFormatId || 'mp4-1080';
    renderFormatGrid(state.formats.video, f => `${f.container.toUpperCase()} · Kapitel + Metadaten eingebettet`);
  }
}
function renderFormatGrid(list, hintFn) {
  const selected = list.find(f => f.id === state.formatId);
  $('#wavNote').hidden = !(state.mediaKind === 'audio' && selected && selected.format === 'wav');
  $('#formatGrid').innerHTML = list.map(f => `
    <button class="format-card ${f.id === state.formatId ? 'selected' : ''}" data-format="${f.id}" role="radio" aria-checked="${f.id === state.formatId}">
      <span class="f-icon">${f.icon}</span>
      <span><strong>${escapeHtml(f.label)}</strong><small>${escapeHtml(hintFn(f))}</small></span>
    </button>`).join('');
  $$('#formatGrid .format-card').forEach(card => card.addEventListener('click', () => {
    state.formatId = card.dataset.format;
    if (state.mediaKind === 'audio') saveSettings({ audioFormatId: state.formatId }); else saveSettings({ videoFormatId: state.formatId });
    syncFormatButtons(true); // preserve: state.settings is updated asynchronously
  }));
}
$$('.media-kind button').forEach(b => b.addEventListener('click', () => {
  state.mediaKind = b.dataset.kind;
  updateTargetDisplays();
  saveSettings({ mediaKind: state.mediaKind });
  syncFormatButtons();
}));

/* ---------- Filename templates ---------- */
const TEMPLATE_VARS = ['%(title)s', '%(uploader)s', '%(artist)s', '%(album)s', '%(playlist_title)s', '%(playlist_index)s', '%(upload_date)s', '%(resolution)s', '%(duration)s', '%(ext)s'];
(function buildTemplateChips() {
  const row = $('#templateChips');
  row.innerHTML = TEMPLATE_VARS.map(v => `<button type="button" class="chip" data-var="${v}">${escapeHtml(v)}</button>`).join('');
  row.querySelectorAll('.chip').forEach(chip => chip.addEventListener('click', () => {
    const target = [$('#setOutputTemplate'), $('#setPlaylistTemplate')].includes(document.activeElement) ? document.activeElement : $('#setOutputTemplate');
    const start = target.selectionStart ?? target.value.length, end = target.selectionEnd ?? target.value.length;
    target.value = target.value.slice(0, start) + chip.dataset.var + target.value.slice(end);
    target.focus();
    target.setSelectionRange(start + chip.dataset.var.length, start + chip.dataset.var.length);
  }));
})();
const TEMPLATE_PRESETS = {
  title: { single: '%(title)s.%(ext)s', playlist: '%(playlist_title)s/%(title)s.%(ext)s' },
  'artist-title': { single: '%(uploader)s - %(title)s.%(ext)s', playlist: '%(playlist_title)s/%(uploader)s - %(title)s.%(ext)s' },
  dated: { single: '%(upload_date>%Y-%m-%d)s - %(title)s.%(ext)s', playlist: '%(playlist_title)s/%(upload_date>%Y-%m-%d)s - %(title)s.%(ext)s' },
};
async function saveTemplates() {
  await saveSettings({ outputTemplate: $('#setOutputTemplate').value, playlistOutputTemplate: $('#setPlaylistTemplate').value });
  // Show the effective (sanitized) values the main process stored.
  $('#setOutputTemplate').value = state.settings.outputTemplate || '%(title)s.%(ext)s';
  $('#setPlaylistTemplate').value = state.settings.playlistOutputTemplate || '%(playlist_title)s/%(title)s.%(ext)s';
}
$('#setOutputTemplate').addEventListener('change', saveTemplates);
$('#setPlaylistTemplate').addEventListener('change', saveTemplates);
$$('[data-preset]').forEach(btn => btn.addEventListener('click', () => {
  const p = TEMPLATE_PRESETS[btn.dataset.preset];
  if (!p) return;
  $('#setOutputTemplate').value = p.single;
  $('#setPlaylistTemplate').value = p.playlist;
  saveTemplates();
}));
$('#setClipboardWatch').addEventListener('change', e => saveSettings({ clipboardWatch: e.target.checked }));
$('#btnTestDeepLink').addEventListener('click', () => {
  window.neon.openExternal('neon-downloader://download?url=' + encodeURIComponent('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
  toast('Deep Link geöffnet – die App sollte die Vorschau laden.', 'info');
});

/* ---------- Preview options (live into settings) ---------- */
$('#optEmbedMetadata').addEventListener('change', async e => { await saveSettings({ embedMetadata: e.target.checked }); });
$('#optEmbedThumbnail').addEventListener('change', async e => { await saveSettings({ embedThumbnail: e.target.checked }); });
$('#optPlaylistSubfolder').addEventListener('change', async e => { await saveSettings({ playlistSubfolder: e.target.checked }); });
$('#optSponsorBlock').addEventListener('change', async e => { await saveSettings({ sponsorBlock: e.target.checked }); });
$('#optSubtitles').addEventListener('change', async e => { await saveSettings({ subtitles: e.target.checked }); });
$('#optSubtitleLangs').addEventListener('change', async e => { await saveSettings({ subtitleLangs: e.target.value }); });
$('#optSubtitleFormat').addEventListener('change', async e => { await saveSettings({ subtitleFormat: e.target.value }); });
$('#optEmbedSubtitles').addEventListener('change', async e => { await saveSettings({ embedSubtitles: e.target.checked }); });
$('#setTheme').addEventListener('change', e => saveSettings({ theme: e.target.value }));
$('#setSubtitles').addEventListener('change', e => saveSettings({ subtitles: e.target.checked }));
$('#setSubtitleLangs').addEventListener('change', e => saveSettings({ subtitleLangs: e.target.value }));
$('#setSubtitleFormat').addEventListener('change', e => saveSettings({ subtitleFormat: e.target.value }));
$('#setEmbedSubtitles').addEventListener('change', e => saveSettings({ embedSubtitles: e.target.checked }));

/* ---------- URL / preview ---------- */
$$('.segmented[data-mode] button, .segmented button[data-mode]').forEach(b => b.addEventListener('click', () => {
  state.mode = b.dataset.mode;
  $$('button[data-mode]').forEach(x => x.classList.toggle('active', x === b));
}));
$('#btnPaste').addEventListener('click', async () => {
  const text = await window.neon.readClipboard();
  if (text) { $('#urlInput').value = text.trim(); $('#urlInput').focus(); }
  else toast('Zwischenablage ist leer.');
});
$('#urlInput').addEventListener('keydown', e => { if (e.key === 'Enter') loadPreview(); });
$('#btnPreview').addEventListener('click', loadPreview);

/* ---------- Batch (multiple URLs) ---------- */
const HTTP_URL_RE = /^https?:\/\/.+/i;
function extractBatchUrls(text) {
  const urls = [], seen = new Set();
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/https?:\/\/[^\s<>"')\]]+/i);
    if (!m) continue;
    const url = m[0].replace(/[.,;]+$/, '');
    if (HTTP_URL_RE.test(url) && !seen.has(url)) { seen.add(url); urls.push(url); }
  }
  return urls;
}
function updateBatchInfo() {
  const urls = extractBatchUrls($('#batchInput').value);
  $('#batchInfo').textContent = urls.length ? `${urls.length} gültige URL${urls.length === 1 ? '' : 's'}` : '';
  return urls;
}
$('#batchInput').addEventListener('input', updateBatchInfo);
$('#btnClearBatch').addEventListener('click', () => { $('#batchInput').value = ''; updateBatchInfo(); });
$('#btnImportUrls').addEventListener('click', async () => {
  const file = await window.neon.pickFile([{ name: 'Textdateien', extensions: ['txt', 'csv', 'log', 'md'] }]);
  if (!file) return;
  const content = await window.neon.readTextFile(file);
  if (content == null) { toast('Datei konnte nicht gelesen werden (max. 1 MB, nur Text).', 'error'); return; }
  const current = $('#batchInput').value.trim();
  $('#batchInput').value = current ? `${current}\n${content.trim()}` : content.trim();
  const n = updateBatchInfo().length;
  toast(`Datei importiert – ${n} gültige URL${n === 1 ? '' : 's'} im Feld.`, 'success');
});
let batchBusy = false;
$('#btnBatchDownload').addEventListener('click', async () => {
  if (batchBusy) return;
  const urls = updateBatchInfo();
  if (!urls.length) { toast('Bitte mindestens eine gültige URL eingeben.', 'error'); return; }
  batchBusy = true;
  try {
    const result = await window.neon.enqueueBatch({ urls, mode: state.mode, mediaKind: state.mediaKind, formatId: state.formatId });
    if (result.added.length) toast(`${result.added.length} Download${result.added.length === 1 ? '' : 's'} zur Warteschlange hinzugefügt.`, 'success');
    if (result.failed.length) {
      toast(`${result.failed.length} URL${result.failed.length === 1 ? '' : 's'} fehlgeschlagen: ${result.failed[0].error}`, 'error');
      $('#batchInput').value = result.failed.map(f => f.url).join('\n');
      updateBatchInfo();
    } else {
      $('#batchInput').value = '';
      updateBatchInfo();
    }
    await refreshJobs();
  } catch (err) {
    toast(`Batch fehlgeschlagen: ${err.message}`, 'error');
  } finally { batchBusy = false; }
});

/* ---------- External URLs (deep link + clipboard) ---------- */
function adoptExternalUrl(url, { fromClipboard = false } = {}) {
  if (!url) return;
  if (fromClipboard && (document.activeElement === $('#urlInput') || document.activeElement === $('#batchInput'))) return; // user is editing
  $$('.tab').find(b => b.dataset.tab === 'download')?.click();
  $('#urlInput').value = url;
  toast(fromClipboard ? 'URL aus der Zwischenablage übernommen.' : 'URL per Deep Link übernommen.');
  loadPreview();
}
window.neon.on('url:external', ({ url } = {}) => adoptExternalUrl(url));
window.neon.on('clipboard:url', ({ url } = {}) => adoptExternalUrl(url, { fromClipboard: true }));

/* ---------- Drag & Drop: URLs / Textdateien ---------- */
let dropDepth = 0;
function setDropOverlay(show) { $('#dropOverlay').hidden = !show; }
function hasDropPayload(e) {
  const types = e.dataTransfer?.types || [];
  return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/plain');
}
async function handleDroppedText(text) {
  const { urls } = await window.neon.parseUrlList(text || '');
  if (!urls.length) { toast('Keine gültigen URLs in der Ablage gefunden.', 'error'); return; }
  if (urls.length === 1) { adoptExternalUrl(urls[0]); return; }
  $('.tab').find(b => b.dataset.tab === 'download')?.click();
  const current = $('#batchInput').value.trim();
  $('#batchInput').value = current ? `${current}\n${urls.join('\n')}` : urls.join('\n');
  updateBatchInfo();
  toast(`${urls.length} URLs in die Batch-Liste übernommen.`, 'success');
}
['dragenter', 'dragover'].forEach(evt => document.addEventListener(evt, e => {
  if (!hasDropPayload(e)) return;
  e.preventDefault();
  if (evt === 'dragenter') { dropDepth++; setDropOverlay(true); }
}));
document.addEventListener('dragleave', e => {
  if (!hasDropPayload(e)) return;
  dropDepth = Math.max(0, dropDepth - 1);
  if (!dropDepth) setDropOverlay(false);
});
document.addEventListener('drop', async e => {
  dropDepth = 0; setDropOverlay(false);
  if (!hasDropPayload(e)) return;
  e.preventDefault();
  const dt = e.dataTransfer;
  const files = [...(dt.files || [])].filter(f => /\.(txt|csv|log|md)$/i.test(f.name || ''));
  if (files.length) {
    const texts = [];
    for (const f of files) {
      const p = window.neon.getPathForFile ? window.neon.getPathForFile(f) : null;
      if (!p) continue;
      const content = await window.neon.readTextFile(p);
      if (content) texts.push(content);
    }
    if (texts.length) await handleDroppedText(texts.join('\n'));
    else if (!dt.getData('text/uri-list') && !dt.getData('text/plain')) toast('Datei konnte nicht gelesen werden (nur Textdateien bis 1 MB).', 'error');
    return;
  }
  await handleDroppedText(dt.getData('text/uri-list') || dt.getData('text/plain'));
});
document.addEventListener('dragend', () => { dropDepth = 0; setDropOverlay(false); });

async function loadPreview() {
  const url = $('#urlInput').value.trim();
  if (!url) { toast('Bitte eine URL eingeben.', 'error'); return; }
  if (!HTTP_URL_RE.test(url)) {
    toast('Bitte eine gültige URL eingeben (http/https).', 'error'); return;
  }
  state.previewLoading = true; setBusy(true, 'Vorschau wird geladen …');
  $('#previewHint').textContent = 'Metadaten werden geladen …';
  try {
    const preview = await window.neon.fetchPreview(url, state.mode);
    state.preview = preview;
    showPreview(preview);
    $('#previewHint').textContent = preview.kind === 'playlist'
      ? `Playlist mit ${preview.count} Einträgen geladen.`
      : 'Bereit zum Herunterladen.';
  } catch (err) {
    toast(`Vorschau fehlgeschlagen: ${err.message}`, 'error');
    $('#previewHint').textContent = 'Fehler – URL prüfen oder Werkzeuge in den Einstellungen installieren.';
  } finally {
    state.previewLoading = false; setBusy(false);
  }
}

function showPreview(p) {
  $('#previewCard').hidden = false;
  $('#previewKind').textContent = p.kind === 'playlist' ? 'Playlist' : 'Video';
  $('#previewCount').hidden = p.kind !== 'playlist';
  if (p.kind === 'playlist') {
    $('#previewCount').textContent = `${p.count} Einträge`;
    $('#previewTitle').textContent = p.title;
    $('#previewSub').textContent = p.uploader ? `von ${p.uploader}` : '';
    $('#previewExtra').textContent = 'Wähle unten die gewünschten Titel aus – oder lade alles auf einmal.';
    const thumb = $('#previewThumb');
    if (p.thumbnail) { thumb.src = p.thumbnail; thumb.hidden = false; } else thumb.hidden = true;
    state.playlistSelected = new Set(p.entries.map(e => e.index)); // keyed by position: playlists can repeat the same video id
    renderPlaylistList();
    $('#playlistCard').hidden = false;
  } else {
    $('#playlistCard').hidden = true;
    const v = p.video;
    $('#previewTitle').textContent = v.title;
    const parts = [v.uploader, fmtDur(v.duration)].filter(Boolean);
    $('#previewSub').textContent = parts.join(' · ');
    const extra = [fmtDate(v.uploadDate), fmtCount(v.viewCount), v.genres?.length ? `Genre: ${v.genres.join(', ')}` : null,
      v.categories?.length ? v.categories.join(', ') : null].filter(Boolean);
    $('#previewExtra').textContent = extra.join(' · ');
    const thumb = $('#previewThumb');
    if (v.thumbnail) { thumb.src = v.thumbnail; thumb.hidden = false; } else thumb.hidden = true;
  }
  syncPreviewOptions();
  updateDownloadSummary();
}

/* ---------- Playlist list (chunked rendering for 1000+ entries) ---------- */
const PL_CHUNK = 200;
let plRenderCount = PL_CHUNK;

function filteredEntries() {
  const q = ($('#playlistFilter').value || '').trim().toLowerCase();
  if (!state.preview || state.preview.kind !== 'playlist') return [];
  if (!q) return state.preview.entries;
  return state.preview.entries.filter(e => e.title.toLowerCase().includes(q) || (e.uploader || '').toLowerCase().includes(q));
}
function renderPlaylistList() {
  const entries = filteredEntries();
  $('#playlistHeadCount').textContent = `– ${entries.length} von ${state.preview?.entries.length || 0} angezeigt`;
  const shown = entries.slice(0, plRenderCount);
  const list = $('#playlistList');
  list.innerHTML = shown.map(e => `
    <div class="pl-row ${state.playlistSelected.has(e.index) ? '' : 'unchecked'}" data-index="${e.index}">
      <input type="checkbox" ${state.playlistSelected.has(e.index) ? 'checked' : ''} aria-label="${escapeHtml(e.title)} auswählen">
      <span class="pl-idx">${e.index}.</span>
      ${e.thumbnail ? `<img src="${escapeHtml(e.thumbnail)}" alt="" loading="lazy">` : '<span class="q-thumb"></span>'}
      <span class="pl-main"><span class="pl-title">${escapeHtml(e.title)}</span><span class="pl-sub">${escapeHtml(e.uploader || 'YouTube')}</span></span>
      <span class="pl-dur">${fmtDur(e.duration)}</span>
    </div>`).join('') + (entries.length > shown.length
    ? `<div class="pl-row" style="justify-content:center;color:var(--muted);font-size:12.5px">… weitere ${entries.length - shown.length} Einträge – weiter scrollen zum Laden</div>` : '');
  list.querySelectorAll('.pl-row[data-index]').forEach(row => {
    const cb = row.querySelector('input[type="checkbox"]');
    cb.addEventListener('change', () => {
      const idx = Number(row.dataset.index);
      if (cb.checked) state.playlistSelected.add(idx); else state.playlistSelected.delete(idx);
      row.classList.toggle('unchecked', !cb.checked);
      updatePlaylistInfo(); updateDownloadSummary();
    });
  });
  updatePlaylistInfo();
}
function updatePlaylistInfo() {
  if (!state.preview || state.preview.kind !== 'playlist') return;
  $('#playlistSelectionInfo').textContent = `${state.playlistSelected.size} von ${state.preview.entries.length} Titeln ausgewählt.`;
}
$('#playlistList').addEventListener('scroll', e => {
  const el = e.target;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 120 && plRenderCount < filteredEntries().length) {
    plRenderCount += PL_CHUNK;
    renderPlaylistList();
  }
});
$('#playlistFilter').addEventListener('input', () => { plRenderCount = PL_CHUNK; renderPlaylistList(); });
$('#btnSelectAll').addEventListener('click', () => { state.playlistSelected = new Set(state.preview.entries.map(e => e.index)); plRenderCount = PL_CHUNK; renderPlaylistList(); updateDownloadSummary(); });
$('#btnSelectNone').addEventListener('click', () => { state.playlistSelected.clear(); plRenderCount = PL_CHUNK; renderPlaylistList(); updateDownloadSummary(); });
$('#btnSelectVisible').addEventListener('click', () => { filteredEntries().forEach(e => state.playlistSelected.add(e.index)); renderPlaylistList(); updateDownloadSummary(); });

/* ---------- Download ---------- */
function updateDownloadSummary() {
  const el = $('#downloadSummary');
  if (!state.preview) { el.textContent = ''; return; }
  if (state.preview.kind === 'playlist') {
    el.textContent = `${state.playlistSelected.size} Titel · ${state.mediaKind === 'audio' ? 'Audio' : 'Video'} · ${state.formatId}`;
  } else {
    el.textContent = `1 Video · ${state.mediaKind === 'audio' ? 'Audio' : 'Video'} · ${state.formatId}`;
  }
}
let enqueueBusy = false;
async function enqueueCurrent() {
  if (enqueueBusy) return; // guard against double-clicks enqueuing twice
  if (!state.preview) { toast('Zuerst eine Vorschau laden.', 'error'); return; }
  enqueueBusy = true;
  const payload = {
    url: $('#urlInput').value.trim(), kind: state.preview.kind,
    mediaKind: state.mediaKind, formatId: state.formatId,
    playlistTitle: state.preview.kind === 'playlist' ? state.preview.title : null,
    title: state.preview.kind === 'playlist' ? state.preview.title : state.preview.video.title,
    thumb: state.preview.kind === 'playlist' ? state.preview.thumbnail : state.preview.video.thumbnail,
  };
  if (state.preview.kind === 'playlist') {
    const selected = state.preview.entries.filter(e => state.playlistSelected.has(e.index));
    if (!selected.length) { toast('Keine Titel ausgewählt.', 'error'); return; }
    // yt-dlp expects 1-based playlist positions
    payload.playlistItems = selected.map(e => e.index);
  }
  try {
    const id = await window.neon.enqueue(payload);
    toast(state.preview.kind === 'playlist'
      ? `${payload.playlistItems.length} Titel zur Warteschlange hinzugefügt.`
      : 'Download zur Warteschlange hinzugefügt.', 'success');
    return id;
  } catch (err) {
    toast(`Download konnte nicht hinzugefügt werden: ${err.message}`, 'error');
    return null;
  } finally { enqueueBusy = false; }
}
$('#btnDownload').addEventListener('click', enqueueCurrent);
$('#btnQueue').addEventListener('click', enqueueCurrent);

/* ---------- Queue rendering ---------- */
function renderJobs() {
  const list = $('#queueList');
  $('#queueEmpty').hidden = state.jobs.length > 0;
  const active = state.jobs.filter(j => j.status === 'downloading').length;
  const done = state.jobs.filter(j => j.status === 'done').length;
  $('#queueCount').textContent = state.jobs.length ? `(${state.jobs.length})` : '';
  $('#queueSummary').textContent = state.jobs.length ? `${active} aktiv · ${done} fertig` : '';
  list.innerHTML = state.jobs.map(j => {
    const pct = Math.round(j.percent || 0);
    const meta = [
      j.kind === 'playlist' ? `Playlist${j.playlistTotal ? ` · ${j.playlistIndex || 0}/${j.playlistTotal}` : ''}` : 'Video',
      j.mediaKind === 'audio' ? 'Audio' : 'Video',
      j.formatId,
    ].join(' · ');
    const detail = j.status === 'downloading'
      ? (j.currentFile ? `Aktuell: ${escapeHtml(String(j.currentFile).split(/[\\/]/).pop())}` : (j.speed ? `${escapeHtml(j.speed)} · ETA ${escapeHtml(j.eta || '—')}${j.size ? ` · ${escapeHtml(j.size)}` : ''}` : 'Wird gestartet …'))
      : (j.status === 'done' ? 'Fertig – Metadaten eingebettet' : j.status === 'cancelled' ? 'Abgebrochen' : j.status === 'queued' ? 'Wartet auf freien Slot' : '');
    const isActive = j.status === 'downloading' || j.status === 'queued';
    return `<div class="q-item" data-id="${j.id}">
      <div class="q-top">
        ${j.thumb ? `<img class="q-thumb" src="${escapeHtml(j.thumb)}" alt="">` : ''}
        <div class="q-main">
          <div class="q-title">${escapeHtml(j.title)}</div>
          <div class="q-meta">${escapeHtml(meta)}</div>
          ${detail ? `<div class="q-meta">${detail}</div>` : ''}
        </div>
        <span class="q-status ${j.status}">${statusLabel(j.status)}</span>
        <div class="q-actions">
          ${j.status === 'done' && j.outputFile ? `<button class="icon-btn primary" data-act="open">▶ Öffnen</button><button class="icon-btn" data-act="show">📂 Ordner</button>` : ''}
          ${isActive ? `<button class="icon-btn" data-act="cancel">Abbrechen</button>` : ''}
          ${(j.status === 'error' || j.status === 'cancelled') ? `<button class="icon-btn" data-act="retry">↻ Erneut</button>` : ''}
          <button class="icon-btn icon-only" data-act="remove" aria-label="Entfernen">✕</button>
        </div>
      </div>
      ${j.status === 'downloading' ? `<div class="progress-track"><div class="progress-fill ${pct <= 0 ? 'indeterminate' : ''}" style="width:${pct}%"></div></div>
        <div class="q-progress-row"><span>${pct}%</span><span>${escapeHtml(j.speed || '')}${j.eta ? ` · ETA ${escapeHtml(j.eta)}` : ''}</span></div>` : ''}
      ${j.status === 'error' && j.error ? `<div class="q-error">${escapeHtml(j.error)}</div>` : ''}
      ${j.status === 'done' && j.outputFile ? `<div class="q-file">📄 ${escapeHtml(j.outputFile)}</div>` : ''}
    </div>`;
  }).join('');
  list.querySelectorAll('.q-item').forEach(item => {
    const job = state.jobs.find(x => x.id === item.dataset.id);
    item.querySelectorAll('[data-act]').forEach(btn => btn.addEventListener('click', async () => {
      const act = btn.dataset.act;
      if (act === 'cancel') await window.neon.cancelDownload(job.id);
      if (act === 'remove') await window.neon.removeDownload(job.id);
      if (act === 'open' && job.outputFile) window.neon.openPath(job.outputFile);
      if (act === 'show' && job.outputFile) window.neon.showItem(job.outputFile);
      if (act === 'retry') {
        const { id, ...rest } = job;
        await window.neon.enqueue({ ...rest, title: job.title, thumb: job.thumb });
        await window.neon.removeDownload(job.id);
      }
    }));
  });
}
$('#btnClearFinished').addEventListener('click', async () => { await window.neon.clearFinished(); refreshJobs(); });

async function refreshJobs() { state.jobs = await window.neon.listDownloads(); renderJobs(); }
window.neon.on('download:changed', () => refreshJobs());
window.neon.on('download:progress', (p) => {
  const job = state.jobs.find(j => j.id === p.id);
  if (job) Object.assign(job, p);
  // Patch only the progress bar in place to avoid full re-render churn.
  const item = document.querySelector(`.q-item[data-id="${p.id}"]`);
  if (item) {
    const fill = item.querySelector('.progress-fill');
    const pct = Math.round(p.percent || 0);
    if (fill) { fill.style.width = `${pct}%`; fill.classList.toggle('indeterminate', pct <= 0); }
    const row = item.querySelector('.q-progress-row');
    if (row) row.innerHTML = `<span>${pct}%</span><span>${escapeHtml(p.speed || '')}${p.eta ? ` · ETA ${escapeHtml(p.eta)}` : ''}</span>`;
  }
});

/* ---------- History ---------- */
function fmtBytes(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}
async function refreshStats() {
  try {
    const s = await window.neon.getStats();
    $('#statTotal').textContent = s.total;
    $('#statStorage').textContent = fmtBytes(s.storageBytes);
    $('#statSplit').textContent = `${s.audio} / ${s.video}`;
    $('#statFavorites').innerHTML = s.favorites.length ? s.favorites.map(f => `<span class="fav-chip">${escapeHtml(f.formatId)} (${f.count})</span>`).join('') : '<span class="fav-chip">–</span>';
    $('#statNote').textContent = s.capped ? 'Basierend auf der Historie (max. 300 Einträge).' : 'Basierend auf der Historie.';
  } catch {}
}
function renderHistoryList() {
  const list = (window.NeonHistory?.filterHistory || ((e) => e))(state.history, { query: state.historyQuery, filter: state.historyFilter, sort: state.historySort });
  $('#historyBadge').hidden = !state.history.length;
  $('#historyBadge').textContent = state.history.length;
  $('#historyResultCount').textContent = list.length !== state.history.length ? `${list.length} von ${state.history.length} Einträgen` : '';
  $('#historyEmpty').hidden = state.history.length > 0;
  $('#historyEmpty').textContent = state.history.length ? 'Keine Einträge für diese Suche / diesen Filter.' : 'Noch keine abgeschlossenen Downloads.';
  $('#historyList').innerHTML = list.map(h => {
    const isError = h.status === 'error';
    return `
    <div class="q-item ${isError ? 'history-error' : ''}" data-id="${escapeHtml(h.id || '')}">
      <div class="q-top">
        ${h.thumb ? `<img class="q-thumb" src="${escapeHtml(h.thumb)}" alt="">` : ''}
        <div class="q-main">
          <div class="q-title">${escapeHtml(h.title)}${isError ? ' <span class="q-status error">Fehler</span>' : ''}</div>
          <div class="q-meta">${h.kind === 'playlist' ? `Playlist: ${escapeHtml(h.playlistTitle || '')}` : 'Video'} · ${h.mediaKind === 'audio' ? 'Audio' : 'Video'} · ${escapeHtml(h.formatId || '')} · ${new Date(h.finishedAt || Date.now()).toLocaleString('de-DE')}</div>
          ${isError && h.error ? `<div class="q-error">${escapeHtml(h.error)}</div>` : ''}
          ${h.outputFile ? `<div class="q-file" title="${escapeHtml(h.outputFile)}">📄 ${escapeHtml(h.outputFile)}</div>` : ''}
        </div>
        <div class="q-actions">
          ${h.outputFile ? `<button class="icon-btn primary" data-act="open">▶ Öffnen</button><button class="icon-btn" data-act="show">📂 Ordner</button>` : ''}
          ${isError && h.url ? `<button class="icon-btn" data-act="retry">↻ Erneut</button>` : ''}
          <button class="icon-btn icon-only ${h.favorite ? 'favorite active' : ''}" data-act="favorite" aria-label="Favorit umschalten" title="Favorit">★</button>
          <button class="icon-btn icon-only" data-act="remove" aria-label="Entfernen">✕</button>
        </div>
      </div>
    </div>`;
  }).join('');
  $$('#historyList .q-item').forEach(item => {
    const h = list.find(x => String(x.id) === item.dataset.id);
    if (!h) return;
    item.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', async () => {
      if (b.dataset.act === 'open' && h.outputFile) window.neon.openPath(h.outputFile);
      if (b.dataset.act === 'show' && h.outputFile) window.neon.showItem(h.outputFile);
      if (b.dataset.act === 'favorite') { await window.neon.setHistoryFavorite(h.id, !h.favorite); refreshHistory(); }
      if (b.dataset.act === 'retry' && h.url) {
        try { await window.neon.enqueue({ url: h.url, kind: h.kind || 'video', mediaKind: h.mediaKind, formatId: h.formatId, playlistTitle: h.playlistTitle || null, title: h.title, thumb: h.thumb }); toast('Erneut in die Warteschlange gestellt.', 'success'); }
        catch (err) { toast(`Erneut versuchen fehlgeschlagen: ${err.message}`, 'error'); }
      }
      if (b.dataset.act === 'remove') { await window.neon.removeHistory(h.id); refreshHistory(); }
    }));
  });
}
async function refreshHistory() {
  refreshStats();
  state.history = await window.neon.getHistory();
  renderHistoryList();
}
$('#historySearch').addEventListener('input', e => { state.historyQuery = e.target.value; renderHistoryList(); });
$('#historyFilter').addEventListener('change', e => { state.historyFilter = e.target.value; renderHistoryList(); });
$('#historySort').addEventListener('change', e => { state.historySort = e.target.value; renderHistoryList(); });
$('#btnClearHistory').addEventListener('click', async () => { await window.neon.clearHistory(); refreshHistory(); });

/* ---------- Debug log ---------- */
async function refreshLog() {
  try {
    const { path, lines } = await window.neon.debugRead();
    $('#debugLogPath').textContent = path;
    $('#debugLog').textContent = lines.length ? lines.join('\n') : 'Log ist leer.';
  } catch (err) { $('#debugLog').textContent = `Log konnte nicht gelesen werden: ${err.message}`; }
}
$('#btnRefreshLog').addEventListener('click', refreshLog);
$('#btnOpenLog').addEventListener('click', async () => { await window.neon.debugOpen(); });
$('#btnClearLog').addEventListener('click', async () => { await window.neon.debugClear(); refreshLog(); });

/* ---------- Tools ---------- */
async function refreshTools() {
  try {
    const st = await window.neon.toolStatus();
    const yt = $('#toolYtDlp'), ff = $('#toolFfmpeg');
    yt.textContent = st.ytDlp.ok ? `✓ ${st.ytDlp.version} (${st.ytDlp.bundled ? 'mitgeliefert' : 'PATH'})` : `✗ nicht gefunden – ${st.ytDlp.path}`;
    ff.textContent = st.ffmpeg.ok ? `✓ ${st.ffmpeg.version.split(' ').slice(0, 3).join(' ')} (${st.ffmpeg.bundled ? 'mitgeliefert' : 'PATH'})` : '✗ nicht gefunden';
    const el = $('#toolStatus');
    el.className = `tool-status ${st.ytDlp.ok && st.ffmpeg.ok ? 'ok' : st.ytDlp.ok || st.ffmpeg.ok ? '' : 'bad'}`;
    $('#toolStatusText').textContent = st.ytDlp.ok && st.ffmpeg.ok ? 'Werkzeuge bereit' : st.ytDlp.ok ? 'yt-dlp ✓ · FFmpeg fehlt' : 'yt-dlp fehlt – installieren';
  } catch (err) { $('#toolStatusText').textContent = 'Werkzeug-Prüfung fehlgeschlagen'; }
}
$('#toolStatus').addEventListener('click', refreshTools);
$('#btnInstallYtDlp').addEventListener('click', async () => {
  $('#btnInstallYtDlp').disabled = true;
  $('#toolProgress').hidden = false;
  $('#toolProgress').textContent = 'yt-dlp wird heruntergeladen …';
  try {
    const st = await window.neon.installYtDlp();
    $('#toolProgress').textContent = `yt-dlp ${st.ytDlp.version || ''} installiert.`;
    toast('yt-dlp erfolgreich installiert/aktualisiert.', 'success');
  } catch (err) {
    $('#toolProgress').textContent = `Installation fehlgeschlagen: ${err.message}`;
    toast(`yt-dlp-Installation fehlgeschlagen: ${err.message}`, 'error');
  } finally {
    $('#btnInstallYtDlp').disabled = false;
    await refreshTools();
  }
});
window.neon.on('tools:progress', (p) => {
  if (!$('#toolProgress').hidden) $('#toolProgress').textContent = `yt-dlp wird heruntergeladen … ${p.percent}%`;
});

/* ---------- Updates ---------- */
function renderUpdate() {
  const u = state.update;
  $('#updateCurrent').textContent = u.currentVersion ? `v${u.currentVersion}` : '…';
  $('#updateBadge').hidden = !u.available;
  const btn = $('#btnInstallUpdate');
  btn.hidden = !u.available;
  btn.disabled = u.downloading;
  btn.textContent = u.downloading ? 'Wird heruntergeladen …' : u.downloadedPath ? 'Jetzt aktualisieren' : 'Update herunterladen';
  const st = $('#updateStatus');
  if (u.error) { st.hidden = false; st.textContent = `Update-Prüfung fehlgeschlagen: ${u.error}`; }
  else if (u.downloading) { st.hidden = false; st.textContent = `Update v${u.latestVersion} wird heruntergeladen …`; }
  else if (u.available && u.downloadedPath) { st.hidden = false; st.textContent = u.portable ? `Portable-Update v${u.latestVersion} heruntergeladen – wird nach dem Neustart ersetzt.` : `Update v${u.latestVersion} heruntergeladen – bereit zur Installation.`; }
  else if (u.available) { st.hidden = false; st.textContent = `Neue Version v${u.latestVersion} ist verfügbar.`; }
  else if (u.checked) { st.hidden = true; st.textContent = ''; }
}
async function checkUpdate(manual = false) {
  if (state.update.downloading) return;
  try {
    const info = await window.neon.checkUpdate();
    state.update.currentVersion = info.currentVersion;
    state.update.latestVersion = info.latestVersion;
    state.update.portable = !!info.portable;
    state.update.available = !!info.available;
    state.update.checked = true;
    state.update.error = null;
    if (info.available && !state.update.notified) { state.update.notified = true; toast(`Update v${info.latestVersion} ist verfügbar – in den Einstellungen aktualisieren.`, 'success'); }
    if (manual) toast(info.available ? `Update v${info.latestVersion} verfügbar.` : 'Du nutzt bereits die aktuelle Version.', info.available ? 'success' : 'info');
  } catch (err) {
    state.update.error = err.message;
    if (manual) toast(`Update-Prüfung fehlgeschlagen: ${err.message}`, 'error');
  }
  renderUpdate();
}
window.neon.on('update:available', (info) => {
  state.update.currentVersion = info.currentVersion;
  state.update.latestVersion = info.latestVersion;
  state.update.portable = !!info.portable;
  state.update.available = !!info.available;
  state.update.checked = true;
  state.update.error = null;
  if (!state.update.notified) { state.update.notified = true; toast(`Update v${info.latestVersion} ist verfügbar – in den Einstellungen aktualisieren.`, 'success'); }
  renderUpdate();
});
window.neon.on('update:progress', (p) => {
  $('#updateProgressTrack').hidden = false;
  $('#updateProgressFill').style.width = `${p.percent}%`;
  $('#updateProgressText').hidden = false;
  $('#updateProgressText').textContent = `${state.update.portable ? 'Portable-Update' : 'Installer'} wird heruntergeladen … ${p.percent}%`; 
});
$('#btnCheckUpdate').addEventListener('click', () => checkUpdate(true));
$('#btnInstallUpdate').addEventListener('click', async () => {
  const u = state.update;
  if (!u.available || u.downloading) return;
  try {
    if (!u.downloadedPath) {
      u.downloading = true; renderUpdate();
      u.downloadedPath = await window.neon.downloadUpdate();
      u.downloading = false;
      $('#updateProgressTrack').hidden = true; $('#updateProgressText').hidden = true;
      toast(u.portable ? 'Portable-Update heruntergeladen – Neustart startet jetzt.' : 'Update heruntergeladen – Installation startet jetzt.', 'success');
    }
    await window.neon.installUpdate(u.downloadedPath);
  } catch (err) {
    u.downloading = false;
    $('#updateProgressTrack').hidden = true; $('#updateProgressText').hidden = true;
    toast(`Update fehlgeschlagen: ${err.message}`, 'error');
  }
  renderUpdate();
});

/* ---------- Init ---------- */
(async function init() {
  try {
    const info = await window.neon.info();
    $('#appVersion').textContent = `v${info.version}`;
    state.update.currentVersion = info.version;
    renderUpdate();
  } catch {}
  state.formats = await window.neon.formats();
  await loadSettings();
  renderJobs();
  refreshHistory();
  if (state.settings?.checkToolsOnStart !== false) refreshTools();
  else refreshTools();
  // Auto-load preview when a URL is pasted into the input via Ctrl+V.
  $('#urlInput').addEventListener('paste', () => setTimeout(() => { if ($('#urlInput').value.trim()) loadPreview(); }, 60));
})();
