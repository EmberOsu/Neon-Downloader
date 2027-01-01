'use strict';
/**
 * History filtering / sorting – shared by main process and renderer.
 * UMD: module.exports in Node, window.NeonHistory in the browser.
 *
 * filterHistory(entries, { query, filter, sort })
 *   filter: 'all' | 'done' | 'error' | 'favorites' | 'audio' | 'video'
 *   sort:   'newest' | 'oldest' | 'title' | 'format'
 * Entries: { title, mediaKind, formatId, status, favorite, finishedAt, ... }.
 * Entries without a status count as 'done' (legacy entries).
 */

function entryStatus(entry) {
  return entry && entry.status === 'error' ? 'error' : 'done';
}

function matchesFilter(entry, filter) {
  switch (filter) {
    case 'done': return entryStatus(entry) === 'done';
    case 'error': return entryStatus(entry) === 'error';
    case 'favorites': return !!entry.favorite;
    case 'audio': return entry.mediaKind === 'audio';
    case 'video': return entry.mediaKind === 'video';
    default: return true; // 'all' and unknown values
  }
}

function matchesQuery(entry, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const haystack = [entry.title, entry.url, entry.formatId, entry.playlistTitle, entry.mediaKind]
    .filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every(part => haystack.includes(part));
}

function filterHistory(entries, options = {}) {
  const { query = '', filter = 'all', sort = 'newest' } = options || {};
  if (!Array.isArray(entries)) return [];
  const filtered = entries.filter(e => e && matchesFilter(e, filter) && matchesQuery(e, query));
  const byTime = (a, b) => (Number(b.finishedAt) || 0) - (Number(a.finishedAt) || 0);
  switch (sort) {
    case 'oldest': filtered.sort((a, b) => -byTime(a, b)); break;
    case 'title': filtered.sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'de')); break;
    case 'format': filtered.sort((a, b) => String(a.formatId || '').localeCompare(String(b.formatId || '')) || byTime(a, b)); break;
    default: filtered.sort(byTime); break; // 'newest' and unknown values
  }
  return filtered;
}

const api = { filterHistory, entryStatus, matchesFilter, matchesQuery };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else if (typeof window !== 'undefined') window.NeonHistory = api;
