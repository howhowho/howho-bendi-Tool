/* ============================================================
   预加载脚本（preload.js）· UI v3
   ------------------------------------------------------------
   contextIsolation 开启时，渲染进程唯一的桌面能力入口。
   只暴露白名单化的异步 API，绝不透传 ipcRenderer 本身，
   也不暴露 Node 能力（自检页会验证这一点）。
   ============================================================ */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('winControls', {
  minimize: () => ipcRenderer.send('win:minimize'),
  maximizeToggle: () => ipcRenderer.send('win:maximizeToggle'),
  close: () => ipcRenderer.send('win:close'),
  hideToTray: () => ipcRenderer.send('win:hideToTray'),
  toggleMaximizeState: (v) => ipcRenderer.send('win:maximizeState', !!v),
  onMaximizeChange: (cb) => {
    if (typeof cb !== 'function') return;
    ipcRenderer.on('win:maximized', (_e, v) => cb(!!v));
  }
});

contextBridge.exposeInMainWorld('settingsAPI', {
  get: () => ipcRenderer.invoke('settings:get'),
  set: (patch) => ipcRenderer.invoke('settings:set', patch),
  resetAll: () => ipcRenderer.invoke('settings:resetAll'),
  openDownloads: () => ipcRenderer.invoke('convert:openDownloads'),
  tempUsage: () => ipcRenderer.invoke('settings:tempUsage'),
  cleanupTemp: () => ipcRenderer.invoke('settings:cleanupTemp')
});

contextBridge.exposeInMainWorld('appAPI', {
  info: () => ipcRenderer.invoke('app:info'),
  openPath: (which) => ipcRenderer.invoke('app:openPath', which),
  selftest: () => ipcRenderer.invoke('app:selftest'),
  copyText: (text) => ipcRenderer.invoke('app:copyText', text),
  readClipboard: () => ipcRenderer.invoke('app:readClipboard'),
  setZoom: (factor) => ipcRenderer.invoke('app:setZoom', factor),
  engineInfo: () => ipcRenderer.invoke('convert:engineInfo'),
  notify: (title, body) => ipcRenderer.invoke('app:notify', { title, body })
});
