'use strict';
/**
 * WAV metadata for Windows Explorer.
 *
 * yt-dlp/FFmpeg embeds WAV tags as RIFF INFO chunks (ITIT, IART, …),
 * which many tools ignore. After a WAV download we insert an ID3v2.3
 * copy built from the file's own INFO chunks as an `id3 ` chunk *inside*
 * the RIFF, right before the `data` chunk, and fix the RIFF size.
 *
 * Prepending ID3v2 before RIFF was rejected: the bundled FFmpeg (and
 * VLC/ffprobe) refuse to open such files, so the WAV would be corrupt
 * for common tools. An in-RIFF chunk keeps the file decodable and the
 * INFO chunks intact.
 *
 * Best-effort only: any failure leaves the (valid) WAV file as-is.
 */

const fs = require('node:fs');
const { once } = require('node:events');
const { pipeline } = require('node:stream/promises');

async function writeAll(stream, buf) {
  if (!stream.write(buf)) await once(stream, 'drain');
}

// RIFF INFO subchunk IDs are exactly 4 characters: ITIT = title.
const INFO_MAP = {
  ITIT: 'title', INAM: 'title',
  IART: 'artist', IPRD: 'album', IGNR: 'genre',
  ICRD: 'date', ICMT: 'comment',
};

const HEAD_SCAN_BYTES = 1024 * 1024; // INFO chunks are written right after the fmt chunk

function decodeInfoValue(buf) {
  const text = buf.toString('utf8').replace(/\0+$/, '').trim();
  return text.includes('\uFFFD') ? buf.toString('latin1').replace(/\0+$/, '').trim() : text;
}

/** Parse RIFF INFO chunks from a head buffer. Returns tags or null. */
function parseWavInfoHead(buf) {
  if (!buf || buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF') return null;
  let off = 12;
  const out = {};
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const dataStart = off + 8;
    if (dataStart + size > buf.length) break; // incomplete chunk in head scan
    if (id === 'LIST' && buf.toString('ascii', dataStart, dataStart + 4) === 'INFO') {
      let p = dataStart + 4;
      const end = Math.min(dataStart + size, buf.length);
      while (p + 8 <= end) {
        const subId = buf.toString('ascii', p, p + 4);
        const subSize = buf.readUInt32LE(p + 4);
        const valStart = p + 8;
        if (valStart + subSize > end) break;
        const key = INFO_MAP[subId];
        if (key && !out[key]) {
          const value = decodeInfoValue(buf.subarray(valStart, valStart + subSize));
          if (value) out[key] = value;
        }
        p = valStart + subSize + (subSize % 2);
      }
      break; // first INFO list is enough
    }
    off = dataStart + size + (size % 2);
  }
  return Object.keys(out).length ? out : null;
}

function toId3Date(value) {
  // TDRC wants YYYY-MM-DD; FFmpeg writes YYYYMMDD.
  if (/^\d{8}$/.test(value)) return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  return value;
}

function textFrame(id, value) {
  const body = Buffer.concat([Buffer.from([1]), Buffer.from('\uFEFF' + value, 'utf16le')]); // UTF-16 + BOM
  const header = Buffer.alloc(10);
  header.write(id, 0, 'ascii');
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}

function commentFrame(value) {
  // ISO-8859-1: FFmpeg's WAV id3 parser rejects UTF-16 COMM frames
  // ("Incorrect BOM value"); Latin-1 parses cleanly. Titles etc. stay UTF-16.
  const body = Buffer.concat([
    Buffer.from([0]),
    Buffer.from('eng', 'ascii'),
    Buffer.from([0]), // empty description
    Buffer.from(value, 'latin1'),
  ]);
  const header = Buffer.alloc(10);
  header.write('COMM', 0, 'ascii');
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}

/** Build an ID3v2.3 tag from { title, artist, album, genre, date, comment }. */
function buildId3v2Tag(tags) {
  const frames = [];
  if (tags.title) frames.push(textFrame('TIT2', tags.title));
  if (tags.artist) frames.push(textFrame('TPE1', tags.artist));
  if (tags.album) frames.push(textFrame('TALB', tags.album));
  if (tags.genre) frames.push(textFrame('TCON', tags.genre));
  if (tags.date) frames.push(textFrame('TDRC', toId3Date(tags.date)));
  if (tags.comment) frames.push(commentFrame(tags.comment));
  if (!frames.length) return Buffer.alloc(0);
  const body = Buffer.concat(frames);
  const header = Buffer.alloc(10);
  header.write('ID3', 0, 'ascii');
  header[3] = 3; header[4] = 0; // version 2.3.0
  header[5] = (body.length >> 21) & 0x7f; // synchsafe size
  header[6] = (body.length >> 14) & 0x7f;
  header[7] = (body.length >> 7) & 0x7f;
  header[8] = body.length & 0x7f;
  return Buffer.concat([header, body]);
}

/**
 * Find the `data` chunk header in the head buffer. The payload may extend
 * far past the head scan (real WAVs), so only the 8-byte header is needed.
 * Returns { dataOff, hasId3 } or null.
 */
function locateDataChunk(head) {
  let off = 12;
  let hasId3 = false;
  while (off + 8 <= head.length) {
    const id = head.toString('ascii', off, off + 4);
    const size = head.readUInt32LE(off + 4);
    if (id === 'id3 ') hasId3 = true;
    if (id === 'data') return { dataOff: off, hasId3 };
    const dataStart = off + 8;
    if (dataStart + size > head.length) break; // chunk extends past head scan
    off = dataStart + size + (size % 2);
  }
  return null;
}

/** Insert an ID3v2 tag (from the file's INFO chunks) as an `id3 ` chunk before `data`. */
async function embedWavId3v2(filePath) {
  try {
    if (!filePath || !/\.wav$/i.test(filePath)) return false;
    const fd = fs.openSync(filePath, 'r');
    let head;
    try {
      head = Buffer.alloc(Math.min(HEAD_SCAN_BYTES, fs.fstatSync(fd).size));
      const read = fs.readSync(fd, head, 0, head.length, 0);
      head = head.subarray(0, read);
    } finally { fs.closeSync(fd); }
    if (head.length < 12 || head.toString('ascii', 0, 4) !== 'RIFF') return false;
    const located = locateDataChunk(head);
    if (!located || located.hasId3) return false; // no data chunk / already embedded
    const dataChunk = { off: located.dataOff };
    const tags = parseWavInfoHead(head);
    if (!tags) return false;
    const tag = buildId3v2Tag(tags);
    if (!tag.length) return false;
    const chunkHeader = Buffer.alloc(8);
    chunkHeader.write('id3 ', 0, 'ascii');
    chunkHeader.writeUInt32LE(tag.length, 4);
    const inserted = Buffer.concat([chunkHeader, tag, Buffer.alloc(tag.length % 2)]);
    // Patch the RIFF size in the header copy before writing.
    const headOut = Buffer.from(head.subarray(0, dataChunk.off));
    headOut.writeUInt32LE(headOut.readUInt32LE(4) + inserted.length, 4);
    const tmp = `${filePath}.id3tmp`;
    const out = fs.createWriteStream(tmp, { flags: 'w' });
    try {
      await writeAll(out, headOut);
      await writeAll(out, inserted);
      // Stream-copy everything from the `data` chunk to EOF, then finish.
      await pipeline(fs.createReadStream(filePath, { start: dataChunk.off }), out);
    } catch (err) {
      out.destroy();
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
      throw err;
    }
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    return false; // best-effort: never break a finished download
  }
}

module.exports = { parseWavInfoHead, buildId3v2Tag, embedWavId3v2 };
