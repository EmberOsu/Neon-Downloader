'use strict';
/* Downloads yt-dlp.exe into bin/ and copies ffmpeg.exe from ffmpeg-static.
   Run automatically before electron-builder via pre-dist / pre-pack. */
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin');
const YT_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Neon-Downloader/1.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); return download(res.headers.location, dest).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode} für ${url}`)); }
      const file = fs.createWriteStream(dest);
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
      file.on('error', reject);
    });
    req.on('error', reject);
  });
}

(async () => {
  fs.mkdirSync(BIN, { recursive: true });
  const ytPath = path.join(BIN, 'yt-dlp.exe');
  if (!fs.existsSync(ytPath)) {
    console.log('Lade yt-dlp.exe …');
    await download(YT_URL, ytPath);
    console.log('yt-dlp.exe bereit.');
  } else console.log('yt-dlp.exe vorhanden.');
  try {
    const staticFfmpeg = require('ffmpeg-static');
    const dest = path.join(BIN, 'ffmpeg.exe');
    if (staticFfmpeg && fs.existsSync(staticFfmpeg) && !fs.existsSync(dest)) {
      fs.copyFileSync(staticFfmpeg, dest);
      console.log('ffmpeg.exe kopiert.');
    }
  } catch (e) { console.warn('ffmpeg-static nicht verfügbar, überspringe:', e.message); }
})().catch((e) => { console.error(e); process.exit(1); });
