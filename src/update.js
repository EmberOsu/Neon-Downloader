'use strict';
/** Update helpers – pure logic, no Electron / network dependencies. */

const REPO = 'EmberOsu/Neon-Downloader';
const LATEST_RELEASE_URL = `https://api.github.com/repos/${REPO}/releases/latest`;

function parseVersion(v) {
  const m = String(v || '').replace(/^v/i, '').match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Returns 1 if a > b, -1 if a < b, 0 if equal, null if either unparsable. */
function compareVersions(a, b) {
  const pa = parseVersion(a), pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  return 0;
}

function isNewerVersion(latest, current) {
  return compareVersions(latest, current) === 1;
}

/** Pick a build asset from a release. Portable installs prefer the
 * "Portable" .exe (self-replacing update); installed builds prefer the
 * NSIS "Setup" .exe. Falls back to any other .exe, otherwise null. */
function pickInstallerAsset(assets, preferPortable = false) {
  if (!Array.isArray(assets)) return null;
  const exes = assets.filter(a => a && /\.exe$/i.test(a.name || '') && a.browser_download_url);
  if (!exes.length) return null;
  if (preferPortable) return exes.find(a => /portable/i.test(a.name)) || exes[0] || null;
  return exes.find(a => /setup/i.test(a.name)) || exes[0] || null;
}

module.exports = { REPO, LATEST_RELEASE_URL, parseVersion, compareVersions, isNewerVersion, pickInstallerAsset };
