'use strict';
const test = require('node:test');
const assert = require('node:assert');
const u = require('../src/update');

test('parseVersion / compareVersions', () => {
  assert.deepEqual(u.parseVersion('v1.2.3'), [1, 2, 3]);
  assert.deepEqual(u.parseVersion('1.0.1'), [1, 0, 1]);
  assert.equal(u.parseVersion('garbage'), null);
  assert.equal(u.compareVersions('1.0.2', '1.0.1'), 1);
  assert.equal(u.compareVersions('1.0.1', '1.0.1'), 0);
  assert.equal(u.compareVersions('0.9.9', '1.0.0'), -1);
  assert.equal(u.compareVersions('2.0.0', '1.9.9'), 1);
  assert.equal(u.compareVersions('x', '1.0.0'), null);
  assert.equal(u.isNewerVersion('v1.0.2', '1.0.1'), true);
  assert.equal(u.isNewerVersion('v1.0.1', '1.0.1'), false);
});

test('pickInstallerAsset prefers the Setup .exe', () => {
  const assets = [
    { name: 'notes.txt', browser_download_url: 'https://x/notes.txt' },
    { name: 'Neon.Downloader.Setup.1.0.2.exe', browser_download_url: 'https://x/setup.exe' },
    { name: 'other.exe', browser_download_url: 'https://x/other.exe' },
  ];
  assert.equal(u.pickInstallerAsset(assets).name, 'Neon.Downloader.Setup.1.0.2.exe');
  assert.equal(u.pickInstallerAsset([{ name: 'a.exe' }]), null);
  assert.equal(u.pickInstallerAsset([]), null);
  assert.equal(u.pickInstallerAsset(null), null);
});

test('pickInstallerAsset ignores the Portable build when a Setup exists', () => {
  const assets = [
    { name: 'Neon.Downloader.Portable.1.1.0.exe', browser_download_url: 'https://x/portable.exe' },
    { name: 'Neon.Downloader.Setup.1.1.0.exe', browser_download_url: 'https://x/setup.exe' },
  ];
  assert.equal(u.pickInstallerAsset(assets).name, 'Neon.Downloader.Setup.1.1.0.exe');
});

test('pickInstallerAsset prefers the Portable build when preferPortable is set', () => {
  const assets = [
    { name: 'Neon.Downloader.Setup.1.2.0.exe', browser_download_url: 'https://x/setup.exe' },
    { name: 'Neon.Downloader.Portable.1.2.0.exe', browser_download_url: 'https://x/portable.exe' },
  ];
  assert.equal(u.pickInstallerAsset(assets, true).name, 'Neon.Downloader.Portable.1.2.0.exe');
  assert.equal(u.pickInstallerAsset(assets).name, 'Neon.Downloader.Setup.1.2.0.exe');
  // Falls back to the only .exe when no Portable asset exists.
  assert.equal(u.pickInstallerAsset([{ name: 'Neon.Downloader.Setup.1.2.0.exe', browser_download_url: 'https://x/setup.exe' }], true).name, 'Neon.Downloader.Setup.1.2.0.exe');
  assert.equal(u.pickInstallerAsset([], true), null);
});
