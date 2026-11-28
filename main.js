/* ============================================================
   桌面版主进程（main.js）· UI v3.0
   ------------------------------------------------------------
   v3 变更摘要：
     · 托盘常驻：启动即创建托盘，菜单含唤回 / 下载目录 / 清理 /
       设置 / 关于 / 退出；关闭行为默认「最小化到托盘」；
     · 设置项扩展：主题（含强调色）、缩放、托盘、启动隐藏、
       并发（支持"自动"）、保留时长、完成通知；
     · 新增 IPC：app:info / app:openPath / app:selftest / app:copyText /
       app:readClipboard / app:setZoom / app:notify / settings:resetAll /
       win:hideToTray；
     · 保留 2.x 的全部安全策略：本地 127.0.0.1 服务 + 随机端口、
       contextIsolation、sandbox、禁导航/禁 webview/只放行麦克风、
       下载文件名清洗、IPC 参数校验、单实例锁、--selftest 自检。
   ============================================================ */
'use strict';

const { app, BrowserWindow, session, Menu, shell, dialog, ipcMain, Tray, nativeTheme, clipboard, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { sanitizeFilename } = require('./filename-safe');

const APP_ROOT = __dirname;
const STATIC_ROOT = path.join(APP_ROOT, 'app');
const SELFTEST = process.argv.includes('--selftest');
const DEV = !app.isPackaged || !!process.env.TOOLBOX_DEV;

/* ---------------- 用户设置（主进程持久化） ----------------
   存放在 userData/settings.json；渲染进程通过 preload 暴露的
   settingsAPI 读写。字段白名单校验，非法值一律回落默认。 */
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const SET_DEFAULTS = {
  closeAction: 'tray',      // exit | minimize | tray
  trayAlways: true,         // 托盘图标常驻
  trayHint: true,           // 首次隐藏到托盘时提示
  theme: 'system',         // system | light | dark
  accent: 'ink',            // ink | lime | blue | violet | amber
  zoom: 1,                  // 0.9 | 1 | 1.1 | 1.25
  autostart: false,
  startHidden: false,       // 启动即隐藏到托盘
  concurrency: 0,           // 0 = 按核数自动；1-8 = 用户指定
  outputTtlMin: 30,         // 转换产物保留分钟数
  notify: false             // 任务完成发系统通知
};
let userSettings = Object.assign({}, SET_DEFAULTS);

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8'));
    if (raw && typeof raw === 'object') {
      for (const k of Object.keys(SET_DEFAULTS)) {
        if (raw[k] !== undefined) userSettings[k] = raw[k];
      }
    }
  } catch (_) { /* 首次运行或文件损坏：用默认值 */ }
  sanitizeSettings();
}

function sanitizeSettings() {
  if (!['exit', 'minimize', 'tray'].includes(userSettings.closeAction)) userSettings.closeAction = 'tray';
  if (!['system', 'light', 'dark'].includes(userSettings.theme)) userSettings.theme = 'dark';
  if (!['ink', 'lime', 'blue', 'violet', 'amber'].includes(userSettings.accent)) userSettings.accent = 'ink';
  const z = Number(userSettings.zoom);
  userSettings.zoom = [0.9, 1, 1.1, 1.25].includes(z) ? z : 1;
  userSettings.trayAlways = userSettings.trayAlways !== false;
  userSettings.trayHint = userSettings.trayHint !== false;
  userSettings.autostart = !!userSettings.autostart;
  userSettings.startHidden = !!userSettings.startHidden;
  userSettings.notify = !!userSettings.notify;
  const c = Number(userSettings.concurrency);
  userSettings.concurrency = Number.isInteger(c) && c >= 1 && c <= 8 ? c : 0;
  const t = Number(userSettings.outputTtlMin);
  userSettings.outputTtlMin = [10, 30, 60, 180].includes(t) ? t : 30;
}

function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(userSettings, null, 2), 'utf8'); }
  catch (e) { console.log('[设置] 保存失败：' + (e && e.message)); }
}

if (SELFTEST) {
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
}

let serverInfo = null;

/* ---------------- 工具函数 ---------------- */

const isAppUrl = (url) => !!serverInfo && String(url || '').startsWith(serverInfo.origin);

function fmtBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return (i === 0 ? n : (n / Math.pow(1024, i)).toFixed(1)) + ' ' + u[i];
}

/* ---------------- 渲染进程安全策略 ---------------- */

function hardenSession(ses) {
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    const ok = permission === 'media' && isAppUrl(wc.getURL());
    if (!ok) console.log('[安全] 拒绝权限请求：' + permission);
    callback(ok);
  });
  ses.setPermissionCheckHandler((wc, permission) => permission === 'media' && isAppUrl(wc ? wc.getURL() : ''));

  ses.on('will-download', (event, item) => {
    const safe = sanitizeFilename(item.getFilename());
    const target = path.join(app.getPath('downloads'), safe);
    if (SELFTEST) {
      try { item.setSavePath(target); } catch (_) { }
      return;
    }
    try {
      item.setSaveDialogOptions({ title: '保存文件', defaultPath: target });
    } catch (_) {
      item.setSavePath(target);
    }
  });
}

function hardenWebContents(wc) {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      console.log('[安全] 已拦截页面跳转：' + url);
    }
  });
  wc.on('will-attach-webview', (event) => event.preventDefault());
  wc.on('will-prevent-unload', (event) => event.preventDefault());
}

function baseWebPreferences() {
  return {
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webviewTag: false,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    spellcheck: false,
    devTools: DEV,
    partition: 'persist:toolbox',
    preload: path.join(APP_ROOT, 'preload.js')
  };
}

/* ---------------- 转换相关 IPC ----------------
   渲染进程没有 Node 能力，所有"碰文件系统"的动作都必须回到主进程。
   每个 handler 都要做参数校验：IPC 的入参同样属于不可信输入。 */

function registerConvertIpc() {
  ipcMain.handle('convert:chooseOutputDir', async () => {
    const r = await dialog.showOpenDialog({
      title: '选择转换结果的保存位置',
      properties: ['openDirectory', 'createDirectory']
    });
    if (r.canceled || !r.filePaths.length) return { ok: false, cancelled: true };
    return { ok: true, dir: r.filePaths[0] };
  });

  ipcMain.handle('convert:reveal', async (_evt, fileName) => {
    if (typeof fileName !== 'string' || !fileName) return { ok: false, reason: 'BAD_ARG' };
    const safe = sanitizeFilename(fileName);
    const full = path.join(app.getPath('downloads'), safe);
    if (!fs.existsSync(full)) return { ok: false, reason: 'NOT_FOUND' };
    shell.showItemInFolder(full);
    return { ok: true };
  });

  ipcMain.handle('convert:engineInfo', async () => {
    if (!serverInfo || !serverInfo.service) return { ok: false, reason: 'NO_SERVICE' };
    try {
      const status = serverInfo.service.engineStatus();
      const versions = await serverInfo.service.probeEngines();
      return { ok: true, status, versions };
    } catch (e) {
      return { ok: false, reason: String(e && e.message) };
    }
  });

  ipcMain.handle('convert:openDownloads', async () => {
    const dir = app.getPath('downloads');
    const err = await shell.openPath(dir);
    return err ? { ok: false, reason: err } : { ok: true };
  });
}

/* ---------------- 设置相关 IPC ---------------- */

function registerSettingsIpc() {
  ipcMain.on('win:minimize', (e) => { BrowserWindow.fromWebContents(e.sender)?.minimize(); });
  ipcMain.on('win:maximizeToggle', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w) return;
    w.isMaximized() ? w.unmaximize() : w.maximize();
  });
  ipcMain.on('win:close', (e) => { BrowserWindow.fromWebContents(e.sender)?.close(); });
  ipcMain.on('win:hideToTray', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    ensureTray();
    if (w) {
      w.hide();
      if (userSettings.trayHint && tray && !registerSettingsIpc._hintShown) {
        registerSettingsIpc._hintShown = true;
        try { tray.displayBalloon({ title: '本地办公工具箱', content: '已收进系统托盘，双击图标可重新打开。' }); } catch (_) { }
      }
    }
  });

  ipcMain.handle('settings:get', async () => {
    const st = serverInfo ? serverInfo.service.engineStatus() : null;
    return {
      ok: true,
      closeAction: userSettings.closeAction,
      trayAlways: userSettings.trayAlways,
      trayHint: userSettings.trayHint,
      theme: userSettings.theme,
      accent: userSettings.accent,
      zoom: userSettings.zoom,
      autostart: app.isPackaged ? app.getLoginItemSettings().openAtLogin : userSettings.autostart,
      startHidden: userSettings.startHidden,
      notify: userSettings.notify,
      concurrency: userSettings.concurrency,
      cores: osCpus(),
      outputTtlMin: userSettings.outputTtlMin,
      downloads: app.getPath('downloads'),
      temp: { dir: serverInfo ? serverInfo.service.workspace.root : null },
      engines: st ? { ok: st.ok, missing: st.missing } : null,
      version: app.getVersion()
    };
  });

  ipcMain.handle('settings:set', async (_evt, patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, reason: 'BAD_ARG' };
    const before = JSON.stringify(userSettings);
    for (const k of Object.keys(SET_DEFAULTS)) {
      if (k in patch) userSettings[k] = patch[k];
    }
    sanitizeSettings();
    if (JSON.stringify(userSettings) !== before) {
      applySettingsToRuntime();
      saveSettings();
    }
    return { ok: true, settings: userSettings };
  });

  ipcMain.handle('settings:resetAll', async () => {
    userSettings = Object.assign({}, SET_DEFAULTS);
    sanitizeSettings();
    applySettingsToRuntime();
    saveSettings();
    return { ok: true, settings: userSettings };
  });

  ipcMain.handle('settings:tempUsage', async () => {
    if (!serverInfo) return { error: 'NO_SERVICE' };
    const root = serverInfo.service.workspace.root;
    let bytes = 0, dirs = 0, files = 0;
    const walk = async (dir, depth) => {
      if (depth > 4) return;
      let entries;
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
      catch (_) { return; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        try {
          if (e.isDirectory()) { dirs++; await walk(full, depth + 1); }
          else { files++; bytes += (await fs.promises.stat(full)).size; }
        } catch (_) { /* 单个条目失败不影响统计 */ }
      }
    };
    await walk(root, 0);
    return { ok: true, bytes, dirs, files, sizeText: fmtBytes(bytes) };
  });

  ipcMain.handle('settings:cleanupTemp', async () => {
    if (!serverInfo) return { error: 'NO_SERVICE' };
    try {
      const removed = await serverInfo.service.sweepExpiredOutputs();
      return { ok: true, removed };
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  });
}

function osCpus() {
  try { return require('os').cpus().length; } catch (_) { return 0; }
}

/* ---------------- 应用信息 / 工具 IPC ---------------- */

function registerAppIpc() {
  ipcMain.handle('app:info', async () => {
    const st = serverInfo && serverInfo.service ? serverInfo.service.engineStatus() : null;
    return {
      ok: true,
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      appPath: path.dirname(process.execPath),
      userData: app.getPath('userData'),
      tempDir: serverInfo ? serverInfo.service.workspace.root : app.getPath('temp'),
      downloads: app.getPath('downloads'),
      settingsFile: SETTINGS_FILE(),
      origin: serverInfo ? serverInfo.origin : null,
      engines: st ? { ok: st.ok, missing: st.missing } : null
    };
  });

  ipcMain.handle('app:openPath', async (_evt, which) => {
    const map = {
      downloads: app.getPath('downloads'),
      userData: app.getPath('userData'),
      temp: serverInfo ? serverInfo.service.workspace.root : app.getPath('temp'),
      settingsFile: SETTINGS_FILE(),
      logs: app.getPath('logs')
    };
    const target = map[String(which || '')];
    if (!target) return { ok: false, reason: 'BAD_ARG' };
    if (which === 'settingsFile' && !fs.existsSync(target)) {
      try { fs.writeFileSync(target, JSON.stringify(userSettings, null, 2), 'utf8'); } catch (_) { }
    }
    if (which === 'settingsFile') {
      const err = await shell.openPath(target);
      return err ? { ok: false, reason: err } : { ok: true };
    }
    const err = await shell.openPath(target);
    return err ? { ok: false, reason: err } : { ok: true };
  });

  ipcMain.handle('app:selftest', async () => {
    if (!serverInfo) return { ok: false, reason: 'NO_SERVICE' };
    const win = new BrowserWindow({
      width: 1180, height: 860, title: '功能自检',
      icon: resolveIconPath('icon.ico') || undefined,
      backgroundColor: '#0a0a09',
      webPreferences: baseWebPreferences()
    });
    hardenWebContents(win.webContents);
    win.loadURL(serverInfo.origin + '/%E8%87%AA%E6%A3%80.html');
    return { ok: true };
  });

  ipcMain.handle('app:copyText', async (_evt, text) => {
    if (typeof text !== 'string') return { ok: false, reason: 'BAD_ARG' };
    if (text.length > 8 * 1024 * 1024) return { ok: false, reason: 'TOO_LARGE' };
    clipboard.writeText(text);
    return { ok: true };
  });

  ipcMain.handle('app:readClipboard', async () => ({ ok: true, text: clipboard.readText().slice(0, 8 * 1024 * 1024) }));

  ipcMain.handle('app:setZoom', async (e, factor) => {
    const f = Number(factor);
    if (!Number.isFinite(f) || f < 0.5 || f > 2) return { ok: false, reason: 'BAD_ARG' };
    const w = BrowserWindow.fromWebContents(e.sender);
    if (w) w.webContents.setZoomFactor(f);
    return { ok: true, zoom: f };
  });

  ipcMain.handle('app:notify', async (_evt, payload) => {
    const { title, body } = payload || {};
    if (!Notification.isSupported()) return { ok: false, reason: 'UNSUPPORTED' };
    try {
      new Notification({ title: String(title || '本地办公工具箱'), body: String(body || '') }).show();
      return { ok: true };
    } catch (e) { return { ok: false, reason: String(e && e.message) }; }
  });
}

/** 把设置落到运行时：队列并发、产物保留时长、原生主题、自启动、缩放 */
function applySettingsToRuntime() {
  if (serverInfo && serverInfo.service) {
    serverInfo.service.queue.concurrency = userSettings.concurrency >= 1
      ? userSettings.concurrency
      : Math.max(1, Math.min(4, osCpus() - 1 || 1));
    serverInfo.service.policy.outputTtlMs = userSettings.outputTtlMin * 60 * 1000;
  }
  try { nativeTheme.themeSource = userSettings.theme; } catch (_) { }
  try {
    BrowserWindow.getAllWindows().forEach(w => {
      if (!w.isDestroyed()) w.webContents.setZoomFactor(userSettings.zoom || 1);
    });
  } catch (_) { }
  try {
    if (app.isPackaged) {
      app.setLoginItemSettings({
        openAtLogin: !!userSettings.autostart,
        args: userSettings.startHidden ? ['--hidden'] : []
      });
    }
  } catch (_) { }
  try {
    if (tray) updateTrayMenu();
  } catch (_) { }
}

/* ---------------- 菜单 ---------------- */

function buildMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '打开下载文件夹', click: () => shell.openPath(app.getPath('downloads')) },
        { label: '打开临时目录', click: () => { if (serverInfo) shell.openPath(serverInfo.service.workspace.root); } },
        { type: 'separator' },
        { label: '设置', accelerator: 'CmdOrCtrl+,', click: () => focusTab('settings') },
        { type: 'separator' },
        { label: '退出', role: 'quit' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { label: '工具首页', accelerator: 'CmdOrCtrl+0', click: () => focusTab('home') },
        { type: 'separator' },
        { label: '重新加载页面', accelerator: 'F5', role: 'reload' },
        { label: '放大', role: 'zoomIn' },
        { label: '缩小', role: 'zoomOut' },
        { label: '实际大小', role: 'resetZoom' },
        ...(DEV ? [{ type: 'separator' }, { label: '开发者工具', role: 'toggleDevTools' }] : [])
      ]
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于',
          click: () => {
            const engine = serverInfo && serverInfo.service ? serverInfo.service.engineStatus() : null;
            const lines = [
              '本地办公工具箱 · 全能本地工具集',
              '',
              '版本：' + app.getVersion(),
              '内核：Electron ' + process.versions.electron + '（Chromium ' + process.versions.chrome + '）',
              '',
              '所有文件处理都在本机完成，不联网、不上传。',
              '转换引擎：' + (engine ? (engine.ok ? 'ImageMagick + FFmpeg 已就绪' : '缺失 ' + engine.missing.join('、')) : '未初始化'),
              '服务地址：' + (serverInfo ? serverInfo.origin : '（未启动）'),
              '下载目录：' + app.getPath('downloads')
            ];
            dialog.showMessageBox({
              type: 'info', title: '关于', message: '本地办公工具箱', detail: lines.join('\n'), buttons: ['好']
            });
          }
        },
        { label: '功能自检（打开自检页）', click: () => openSelftestWindow() },
        { label: '打开设置文件所在目录', click: () => shell.openPath(app.getPath('userData')) }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function focusTab(tab) {
  const w = BrowserWindow.getAllWindows()[0];
  if (!w) return;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  w.webContents.executeJavaScript(
    `(() => { const b = document.querySelector('#tabs .tab[data-tab="${tab}"]'); if (b) b.click(); })()`
  ).catch(() => { });
}

function openSelftestWindow() {
  if (!serverInfo) return;
  const win = new BrowserWindow({
    width: 1180, height: 860, title: '功能自检',
    icon: resolveIconPath('icon.ico') || undefined,
    backgroundColor: '#0a0a09',
    webPreferences: baseWebPreferences()
  });
  hardenWebContents(win.webContents);
  win.loadURL(serverInfo.origin + '/%E8%87%AA%E6%A3%80.html');
}

/* ---------------- 主窗口 ---------------- */

let tray = null;
let isQuitting = false;
let pendingShowOnStart = false;

function resolveIconPath(...names) {
  const candidates = [];
  for (const name of names) {
    if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, name));
    candidates.push(path.join(APP_ROOT, 'app', 'build', name));
    candidates.push(path.join(APP_ROOT, 'build', name));
  }
  for (const p of candidates) {
    try { if (p && fs.existsSync(p)) return p; } catch (_) { }
  }
  return null;
}

function ensureTray() {
  if (tray || SELFTEST) return;
  try {
    const iconPath = resolveIconPath('icon-32.png', 'icon-16.png', 'icon.ico');
    tray = new Tray(iconPath);
    tray.setToolTip('本地办公工具箱（后台运行中）');
    updateTrayMenu();
    tray.on('double-click', () => showMainWindow());
    tray.on('click', () => {
      const w = BrowserWindow.getAllWindows()[0];
      if (w && w.isVisible() && !w.isMinimized()) w.hide();
      else showMainWindow();
    });
    console.log('[托盘] 已创建');
  } catch (e) {
    console.log('[托盘] 创建失败：' + (e && e.message));
    tray = null;
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const items = [
    { label: '打开主界面', click: () => showMainWindow() },
    { type: 'separator' },
    { label: '工具首页', click: () => { showMainWindow(); focusTab('home'); } },
    { label: '万能转换中心', click: () => { showMainWindow(); focusTab('convert'); } },
    { label: 'PDF 工具', click: () => { showMainWindow(); focusTab('pdftools'); } },
    { label: '图片处理', click: () => { showMainWindow(); focusTab('images'); } },
    { label: '表格数据', click: () => { showMainWindow(); focusTab('sheet'); } },
    { label: '效率助手', click: () => { showMainWindow(); focusTab('efficiency'); } },
    { type: 'separator' },
    { label: '设置', click: () => { showMainWindow(); focusTab('settings'); } },
    { label: '打开下载文件夹', click: () => shell.openPath(app.getPath('downloads')) },
    { label: '清理临时文件', click: async () => {
        try {
          const removed = await serverInfo.service.sweepExpiredOutputs();
          if (userSettings.notify) {
            try { new Notification({ title: '已清理临时文件', body: removed + ' 个目录' }).show(); } catch (_) { }
          }
        } catch (_) { }
      } },
    { type: 'separator' },
    { label: '退出', click: () => { isQuitting = true; app.quit(); } }
  ];
  try { tray.setContextMenu(Menu.buildFromTemplate(items)); } catch (_) { }
}

function showMainWindow() {
  ensureTray();
  const w = BrowserWindow.getAllWindows()[0];
  if (!w) {
    if (serverInfo) createMainWindow(serverInfo.origin);
    return;
  }
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
}

function createMainWindow(origin) {
  const dark = userSettings.theme === 'dark' ||
    (userSettings.theme === 'system' && nativeTheme.shouldUseDarkColors);
  /* 按当前显示器工作区收敛窗口尺寸：小屏（1280×720 等）下也不会超出屏幕 */
  let workW = 1420, workH = 920;
  try {
    const { screen } = require('electron');
    const wa = screen.getPrimaryDisplay().workAreaSize;
    workW = Math.max(1024, Math.min(1420, wa.width - 40));
    workH = Math.max(640, Math.min(920, wa.height - 60));
  } catch (_) { }
  const win = new BrowserWindow({
    width: workW, height: workH,
    minWidth: 960, minHeight: 620,
    show: !pendingShowOnStart,
    backgroundColor: dark ? '#0a0a09' : '#f4f4ef',
    title: '本地办公工具箱',
    icon: resolveIconPath('icon.ico') || undefined,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    webPreferences: baseWebPreferences()
  });
  hardenWebContents(win.webContents);
  win.loadURL(origin + '/index.html');

  win.webContents.setZoomFactor(userSettings.zoom || 1);

  if (!pendingShowOnStart) {
    win.once('ready-to-show', () => {
      if (!SELFTEST && !win.isVisible()) {
        console.log('[SHELL] 主窗口创建后不可见，执行兜底 show()');
        win.show();
      }
    });
    setTimeout(() => {
      if (!win.isDestroyed() && !win.isVisible()) {
        console.log('[SHELL] 主窗口 5 秒后仍不可见，执行兜底 show()');
        win.show();
      }
    }, 5000);
  }

  win.on('maximize', () => win.webContents.send('win:maximized', true));
  win.on('unmaximize', () => win.webContents.send('win:maximized', false));

  if (!SELFTEST) {
    win.on('close', (event) => {
      if (isQuitting) return;
      if (userSettings.closeAction === 'tray') {
        event.preventDefault();
        ensureTray();
        win.hide();
        if (userSettings.trayHint && tray && !ensureTray._hintShown) {
          ensureTray._hintShown = true;
          try { tray.displayBalloon({ title: '本地办公工具箱', content: '已最小化到系统托盘，双击图标可重新打开。' }); } catch (_) { }
        }
      } else if (userSettings.closeAction === 'minimize') {
        event.preventDefault();
        win.minimize();
      }
    });
    /* 最小化按钮：托盘常驻时先收进托盘（更安静），否则普通最小化 */
    win.on('minimize', () => { /* 保持默认行为，用户可用托盘按钮 */ });
  }
  return win;
}

/* ---------------- 自检模式 ---------------- */

function makeReporter() {
  const arg = process.argv.find(a => a.startsWith('--report='));
  const file = arg ? arg.slice('--report='.length)
    : path.join(app.getPath('temp'), '本地办公工具箱-自检报告.txt');
  try { fs.writeFileSync(file, ''); } catch (_) { }
  return {
    file,
    write(line) {
      const s = String(line);
      process.stdout.write(s + '\n');
      try { fs.appendFileSync(file, s + '\n'); } catch (_) { }
    }
  };
}

async function runSelftest(origin) {
  const rep = makeReporter();
  const say = (line) => rep.write(line);

  say('=== 本地办公工具箱 · 安装版自检 ===');
  say('时间：' + new Date().toLocaleString('zh-CN'));
  say('[SHELL] 版本 electron=' + process.versions.electron + ' chromium=' + process.versions.chrome + ' node=' + process.versions.node);
  say('[SHELL] 静态资源目录=' + STATIC_ROOT);
  say('[SHELL] 本地服务=' + origin);
  say('[SHELL] 报告文件=' + rep.file);
  if (serverInfo && serverInfo.service) {
    const st = serverInfo.service.engineStatus();
    say('[SHELL] 转换引擎=' + JSON.stringify({ ok: st.ok, missing: st.missing, policy: st.policyPresent }));
  }

  const win = new BrowserWindow({
    show: false,
    width: 1500, height: 1000,
    webPreferences: Object.assign(baseWebPreferences(), {
      backgroundThrottling: false,
      devTools: false
    })
  });
  const wc = win.webContents;
  const effective = wc.getLastWebPreferences() || {};
  say('[SHELL] 实际生效的 webPreferences=' + JSON.stringify({
    contextIsolation: effective.contextIsolation,
    nodeIntegration: effective.nodeIntegration,
    sandbox: effective.sandbox,
    webviewTag: effective.webviewTag,
    allowRunningInsecureContent: effective.allowRunningInsecureContent
  }));

  let finished = false;
  const bail = (code, msg) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    say('[SHELL] 结论：' + msg + '（退出码 ' + code + '）');
    setTimeout(() => app.exit(code), 80);
  };
  const timer = setTimeout(() => bail(2, '自检超时（360 秒未拿到结果）'), 360000);

  wc.on('console-message', (...args) => {
    let message = '';
    if (args[0] && typeof args[0] === 'object' && typeof args[0].message === 'string') message = args[0].message;
    else if (typeof args[2] === 'string') message = args[2];
    if (!message) return;
    if (message.indexOf('[SELFTEST-RESULT]') === 0) {
      let payload = null;
      try { payload = JSON.parse(message.slice('[SELFTEST-RESULT] '.length)); } catch (_) { }
      (async () => {
        say('[SHELL] 原始结果 ' + message);
        let probe = null;
        try {
          const raw = await wc.executeJavaScript(`JSON.stringify({
            require: typeof require, process: typeof process, module: typeof module,
            Buffer: typeof Buffer, electron: typeof window.electron,
            secure: window.isSecureContext, origin: location.origin,
            mic: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
            worker: typeof Worker,
            token: (document.querySelector('meta[name="toolbox-token"]') || {}).content ? 'present' : 'absent',
            formatConvert: typeof window.FormatConvert
          })`);
          probe = JSON.parse(raw);
        } catch (e) { probe = { error: String((e && e.message) || e) }; }
        say('[SHELL-PROBE] ' + JSON.stringify(probe));
        const nodeLeaked = !!probe && (probe.require !== 'undefined' || probe.process !== 'undefined' ||
          probe.module !== 'undefined' || probe.Buffer !== 'undefined' || probe.electron !== 'undefined');
        say('[SHELL] 渲染进程 Node 能力泄漏=' + (nodeLeaked ? '有（不安全）' : '无'));
        say('[SHELL] 安全上下文=' + (probe && probe.secure) + '　麦克风可用=' + (probe && probe.mic));
        say('[SHELL] CSRF 令牌=' + (probe && probe.token) + '　格式转换模块=' + (probe && probe.formatConvert));
        if (payload) {
          say('[SHELL] 页面自检 pass=' + payload.pass + ' fail=' + payload.fail + ' total=' + payload.total);
          (payload.fails || []).forEach(f => say('[SHELL] 失败项：' + f));
        }
        const ok = !!payload && payload.fail === 0 && !nodeLeaked && !!probe && probe.secure === true;
        bail(ok ? 0 : 1, ok ? '自检通过 ✅' : '自检未通过 ❌');
      })();
    } else if (/SELFTEST|错误|失败/.test(message)) {
      say('[页面] ' + message);
    }
  });

  wc.on('render-process-gone', (_e, d) => bail(3, '渲染进程崩溃：' + JSON.stringify(d)));
  wc.on('did-fail-load', (_e, code, desc, url) => bail(4, '页面加载失败 ' + code + ' ' + desc + ' ' + url));

  await win.loadURL(origin + '/%E8%87%AA%E6%A3%80.html');
}

/* ---------------- 启动流程 ---------------- */

/* 单实例锁：正常情况下用它避免重复开窗；但部分受限环境 / 安全软件会拦掉
   命名管道，导致 requestSingleInstanceLock() 返回 false。此时绝不能静默退出
   （现象就是双击没反应、进程 0 秒退出），改为记录日志后继续启动。 */
function acquireSingleInstance() {
  if (SELFTEST) return true;
  let ok = false;
  try { ok = app.requestSingleInstanceLock(); } catch (_) { ok = false; }
  if (!ok) {
    console.log('[SHELL] 单实例锁不可用（可能受安全软件或受限环境影响），本次以独立实例启动');
  }
  return true;
}

if (!acquireSingleInstance()) {
  app.quit();
} else {
  loadSettings();
  pendingShowOnStart = !SELFTEST && (process.argv.includes('--hidden') || userSettings.startHidden === true);

  if (!SELFTEST) {
    app.on('second-instance', () => { showMainWindow(); });
  }

  app.on('web-contents-created', (_e, wc) => hardenWebContents(wc));
  app.on('window-all-closed', () => {
    /* 托盘常驻模式下窗口是 hide 而不是 close，不会走到这里；
       真关窗时：设置要求托盘常驻就留着，否则退出 */
    if (userSettings.closeAction === 'tray' && !isQuitting && !SELFTEST) {
      ensureTray();
      return;
    }
    app.quit();
  });
  app.on('before-quit', () => {
    isQuitting = true;
    if (tray) { try { tray.destroy(); } catch (_) { } tray = null; }
    if (serverInfo && serverInfo.shutdown) {
      try { serverInfo.shutdown(); } catch (_) { }
    }
  });

  app.whenReady().then(async () => {
    if (!fs.existsSync(path.join(STATIC_ROOT, 'index.html'))) {
      dialog.showErrorBox('文件缺失', '没有找到程序文件：' + path.join(STATIC_ROOT, 'index.html'));
      app.exit(5);
      return;
    }
    try {
      const { boot } = require('./server/index.js');
      serverInfo = await boot({
        port: 0,
        appRoot: STATIC_ROOT,
        tempRoot: path.join(app.getPath('temp'), '本地办公工具箱'),
        onLog: (m) => console.log('[安全] ' + m)
      });
    } catch (e) {
      dialog.showErrorBox('启动失败', '本地服务无法启动：' + (e && e.message ? e.message : e));
      app.exit(6);
      return;
    }
    console.log('[SHELL] 本地服务已启动：' + serverInfo.origin);
    hardenSession(session.fromPartition('persist:toolbox'));
    registerConvertIpc();
    registerSettingsIpc();
    registerAppIpc();
    applySettingsToRuntime();

    if (SELFTEST) {
      await runSelftest(serverInfo.origin);
    } else {
      ensureTray();
      buildMenu();
      createMainWindow(serverInfo.origin);
    }
  });
}
