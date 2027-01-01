'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('neon', {
  info: () => ipcRenderer.invoke('app:info'),
  formats: () => ipcRenderer.invoke('formats:list'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  pickDir: (initial) => ipcRenderer.invoke('dialog:pick-dir', initial),
  pickFile: (filters) => ipcRenderer.invoke('dialog:pick-file', filters),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  readTextFile: (p) => ipcRenderer.invoke('file:read-text', p),
  getPathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return null; } },
  openPath: (p) => ipcRenderer.invoke('shell:open-path', p),
  showItem: (p) => ipcRenderer.invoke('shell:show-item', p),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),

  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: (filePath) => ipcRenderer.invoke('update:install', filePath),

  toolStatus: () => ipcRenderer.invoke('tools:status'),
  installYtDlp: () => ipcRenderer.invoke('tools:install-ytdlp'),

  fetchPreview: (url, mode) => ipcRenderer.invoke('preview:fetch', { url, mode }),
  enqueue: (payload) => ipcRenderer.invoke('download:enqueue', payload),
  enqueueBatch: (payload) => ipcRenderer.invoke('download:enqueue-batch', payload),
  cancelDownload: (id) => ipcRenderer.invoke('download:cancel', id),
  removeDownload: (id) => ipcRenderer.invoke('download:remove', id),
  clearFinished: () => ipcRenderer.invoke('download:clear-finished'),
  listDownloads: () => ipcRenderer.invoke('download:list'),

  getHistory: () => ipcRenderer.invoke('history:get'),
  removeHistory: (id) => ipcRenderer.invoke('history:remove', id),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  setHistoryFavorite: (id, favorite) => ipcRenderer.invoke('history:favorite', id, favorite),
  parseUrlList: (text) => ipcRenderer.invoke('util:parse-url-list', text),

  getStats: () => ipcRenderer.invoke('stats:get'),
  debugRead: () => ipcRenderer.invoke('debug:read'),
  debugClear: () => ipcRenderer.invoke('debug:clear'),
  debugOpen: () => ipcRenderer.invoke('debug:open'),

  on: (channel, listener) => {
    const allowed = ['download:changed', 'download:progress', 'tools:progress', 'update:progress', 'update:available', 'url:external', 'clipboard:url'];
    if (!allowed.includes(channel)) return () => {};
    const handler = (_e, data) => listener(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },

  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
});
