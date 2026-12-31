'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseWavInfoHead, buildId3v2Tag, embedWavId3v2 } = require('../src/main/wav-tags');

function chunk(id, payload) {
  const header = Buffer.alloc(8);
  header.write(id, 0, 'ascii');
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload, Buffer.alloc(payload.length % 2)]);
}

function infoSub(id, value) {
  return chunk(id, Buffer.concat([Buffer.from(value, 'utf8'), Buffer.from([0])]));
}

function makeWavBuffer() {
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(1, 2); fmt.writeUInt32LE(44100, 4);
  fmt.writeUInt32LE(88200, 8); fmt.writeUInt16LE(2, 12); fmt.writeUInt16LE(16, 14);
  const info = Buffer.concat([
    Buffer.from('INFO', 'ascii'),
    infoSub('ITIT', 'With You'),
    infoSub('IART', 'Sigala'),
    infoSub('IPRD', 'With You (Single)'),
    infoSub('IGNR', 'Dance'),
    infoSub('ICRD', '20241125'),
  ]);
  const body = Buffer.concat([chunk('fmt ', fmt), chunk('LIST', info), chunk('data', Buffer.alloc(4))]);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WAVE', 8, 'ascii');
  return Buffer.concat([header, body]);
}

test('parseWavInfoHead reads INFO chunks', () => {
  assert.deepEqual(parseWavInfoHead(makeWavBuffer()), {
    title: 'With You', artist: 'Sigala', album: 'With You (Single)', genre: 'Dance', date: '20241125',
  });
  assert.equal(parseWavInfoHead(Buffer.from('not a wav file at all')), null);
  assert.equal(parseWavInfoHead(Buffer.alloc(0)), null);
});

test('buildId3v2Tag: header, synchsafe size, frames, date normalization', () => {
  const tag = buildId3v2Tag({ title: 'With You', artist: 'Sigala', date: '20241125' });
  assert.equal(tag.toString('ascii', 0, 3), 'ID3');
  assert.equal(tag[3], 3); assert.equal(tag[4], 0);
  const declared = ((tag[5] << 21) | (tag[6] << 14) | (tag[7] << 7) | tag[8]);
  assert.equal(declared, tag.length - 10);
  // Search raw UTF-16LE bytes: decoding the whole tag as utf16le misaligns
  // on the ASCII frame headers.
  assert.ok(tag.includes(Buffer.from('\uFEFFWith You', 'utf16le')));
  assert.ok(tag.includes(Buffer.from('\uFEFFSigala', 'utf16le')));
  assert.ok(tag.includes(Buffer.from('\uFEFF2024-11-25', 'utf16le')));
  assert.ok(tag.includes(Buffer.from('TIT2', 'ascii')));
  assert.ok(tag.includes(Buffer.from('TPE1', 'ascii')));
  assert.equal(buildId3v2Tag({}).length, 0);
});

test('embedWavId3v2 inserts id3 chunk inside RIFF before data, RIFF size fixed, idempotent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-wav-'));
  const file = path.join(dir, 'With You.wav');
  const original = makeWavBuffer();
  fs.writeFileSync(file, original);
  const dataOff = original.indexOf(Buffer.from('data', 'ascii'));
  assert.equal(await embedWavId3v2(file), true);
  const after = fs.readFileSync(file);
  assert.equal(after.toString('ascii', 0, 4), 'RIFF'); // still a plain WAV header
  const insertedLen = after.length - original.length;
  assert.ok(insertedLen > 8);
  assert.equal(after.readUInt32LE(4), original.readUInt32LE(4) + insertedLen);
  assert.deepEqual(after.subarray(12, dataOff), original.subarray(12, dataOff)); // fmt + INFO untouched (only RIFF size patched)
  assert.equal(after.toString('ascii', dataOff, dataOff + 4), 'id3 ');
  const tagSize = after.readUInt32LE(dataOff + 4);
  assert.equal(after.toString('ascii', dataOff + 8, dataOff + 11), 'ID3');
  assert.ok(after.subarray(dataOff + 8, dataOff + 8 + tagSize).includes(Buffer.from('\uFEFFWith You', 'utf16le')));
  assert.deepEqual(after.subarray(dataOff + 8 + tagSize + (tagSize % 2)), original.subarray(dataOff)); // data untouched
  assert.equal(await embedWavId3v2(file), false); // already embedded
  assert.equal(await embedWavId3v2(path.join(dir, 'x.mp3')), false);
  assert.equal(await embedWavId3v2(path.join(dir, 'missing.wav')), false);
});
