'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { filterHistory, entryStatus } = require('../src/history');

const ENTRIES = [
  { id: '1', title: 'Alpha Song', mediaKind: 'audio', formatId: 'mp3-320', status: 'done', favorite: true, finishedAt: 1000 },
  { id: '2', title: 'Beta Video', mediaKind: 'video', formatId: 'mp4-1080', status: 'done', favorite: false, finishedAt: 3000 },
  { id: '3', title: 'Gamma Song', mediaKind: 'audio', formatId: 'flac', status: 'error', favorite: false, finishedAt: 2000 },
  { id: '4', title: 'Delta Clip', mediaKind: 'video', formatId: 'webm-720', favorite: true, finishedAt: 4000 }, // legacy: no status
];

test('filterHistory: newest default, legacy entries count as done', () => {
  assert.deepEqual(filterHistory(ENTRIES).map(e => e.id), ['4', '2', '3', '1']);
  assert.equal(entryStatus(ENTRIES[3]), 'done');
  assert.deepEqual(filterHistory(ENTRIES, { filter: 'done' }).map(e => e.id), ['4', '2', '1']);
});

test('filterHistory: filters error / favorites / audio / video', () => {
  assert.deepEqual(filterHistory(ENTRIES, { filter: 'error' }).map(e => e.id), ['3']);
  assert.deepEqual(filterHistory(ENTRIES, { filter: 'favorites' }).map(e => e.id), ['4', '1']);
  assert.deepEqual(filterHistory(ENTRIES, { filter: 'audio' }).map(e => e.id), ['3', '1']);
  assert.deepEqual(filterHistory(ENTRIES, { filter: 'video' }).map(e => e.id), ['4', '2']);
  assert.deepEqual(filterHistory(ENTRIES, { filter: 'bogus' }).length, 4);
});

test('filterHistory: query matches title/format, all words must match', () => {
  assert.deepEqual(filterHistory(ENTRIES, { query: 'song' }).map(e => e.id), ['3', '1']);
  assert.deepEqual(filterHistory(ENTRIES, { query: 'song flac' }).map(e => e.id), ['3']);
  assert.deepEqual(filterHistory(ENTRIES, { query: 'MP4' }).map(e => e.id), ['2']);
  assert.deepEqual(filterHistory(ENTRIES, { query: '  ' }).length, 4);
  assert.deepEqual(filterHistory(ENTRIES, { query: 'nope' }), []);
});

test('filterHistory: sort oldest / title / format, does not mutate input order', () => {
  assert.deepEqual(filterHistory(ENTRIES, { sort: 'oldest' }).map(e => e.id), ['1', '3', '2', '4']);
  assert.deepEqual(filterHistory(ENTRIES, { sort: 'title' }).map(e => e.id), ['1', '2', '4', '3']);
  assert.deepEqual(filterHistory(ENTRIES, { sort: 'format' }).map(e => e.id), ['3', '1', '2', '4']);
  assert.deepEqual(ENTRIES.map(e => e.id), ['1', '2', '3', '4']);
  assert.deepEqual(filterHistory(null), []);
});
