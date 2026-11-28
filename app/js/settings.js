/* ============================================================
   设置页逻辑（js/settings.js）· UI v3
   ------------------------------------------------------------
   桌面版通过 preload 暴露的 settingsAPI / appAPI 读写主进程设置
   （userData/settings.json）；纯浏览器模式下只保留外观类设置。
   ============================================================ */
'use strict';

const Settings = (() => {

  const hasAPI = () => typeof window.settingsAPI === 'object' && !!window.settingsAPI.get;
  const hasApp = () => typeof window.appAPI === 'object' && !!window.appAPI.info;

  /* ---------- 设置内导航 ---------- */
  function initNav() {
    const nav = document.getElementById('setNav');
    if (!nav) return;
    nav.querySelectorAll('button[data-pane]').forEach(btn => {
      btn.addEventListener('click', () => {
        nav.querySelectorAll('button').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('#panel-settings .set-pane').forEach(p => p.classList.remove('active'));
        const pane = document.getElementById(btn.dataset.pane);
        if (pane) pane.classList.add('active');
        const main = document.querySelector('main');
        if (main) main.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  /* ---------- 分段控件 ---------- */
  function bindSeg(id, value, onChange) {
    const seg = document.getElementById(id);
    if (!seg) return;
    const btns = Array.from(seg.querySelectorAll('button'));
    const mark = () => btns.forEach(b => b.classList.toggle('active', b.dataset.v === value));
    mark();
    btns.forEach(b => b.addEventListener('click', () => {
      if (b.dataset.v === value) return;
      value = b.dataset.v;
      mark();
      onChange(value);
    }));
  }
  function setSegSilent(id, value) {
    const seg = document.getElementById(id);
    if (!seg) return;
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.v === value));
  }

  /* ---------- 写回主进程（防抖合并） ---------- */
  let syncTimer = null;
  let syncQueue = {};
  function sync(patch) {
    Object.assign(syncQueue, patch);
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      const payload = syncQueue; syncQueue = {};
      if (!hasAPI()) return;
      window.settingsAPI.set(payload).then(r => {
        if (!r || !r.ok) toast('设置保存失败', 'err');
      }).catch(e => toast('设置保存失败：' + e.message, 'err'));
    }, 220);
  }

  /* ---------- 临时目录用量 ---------- */
  async function refreshTemp() {
    const el = document.getElementById('setTempSize');
    if (!el || !hasAPI()) return;
    el.textContent = '…';
    try {
      const r = await window.settingsAPI.tempUsage();
      el.textContent = r.error ? '不可用' : (r.sizeText + '（' + r.dirs + ' 个任务目录）');
    } catch (_) { el.textContent = '不可用'; }
  }

  function fmtConcurrency(v, cores) {
    if (!v) return '自动' + (cores ? '（' + cores + ' 核）' : '');
    return '固定 ' + v;
  }

  /* ---------- 初始化 ---------- */
  function init() {
    initNav();

    /* ======== 外观（浏览器也生效） ======== */
    const savedTheme = (() => { try { return localStorage.getItem('toolbox-theme'); } catch (_) { return null; } })() || 'light';
    bindSeg('setTheme', savedTheme, (v) => {
      window.Theme.apply(v);
      sync({ theme: v });
    });

    const savedAccent = (() => { try { return localStorage.getItem('toolbox-accent'); } catch (_) { return null; } })() || 'ink';
    const dots = document.querySelectorAll('#setAccent .accent-dot');
    const markAccent = (a) => dots.forEach(d => d.classList.toggle('active', d.dataset.accent === a));
    markAccent(savedAccent);
    dots.forEach(d => d.addEventListener('click', () => {
      markAccent(d.dataset.accent);
      window.Theme.setAccent(d.dataset.accent);
      sync({ accent: d.dataset.accent });
    }));

    const savedZoom = (() => { try { return localStorage.getItem('toolbox-zoom'); } catch (_) { return null; } })() || '1';
    bindSeg('setZoom', savedZoom, (v) => {
      try { localStorage.setItem('toolbox-zoom', v); } catch (_) { }
      if (window.appAPI && window.appAPI.setZoom) window.appAPI.setZoom(Number(v));
    });

    const remember = document.getElementById('setRemember');
    if (remember) {
      remember.checked = (() => { try { return localStorage.getItem('toolbox-remember') !== '0'; } catch (_) { return true; } })();
      remember.addEventListener('change', () => {
        try { localStorage.setItem('toolbox-remember', remember.checked ? '1' : '0'); } catch (_) { }
      });
    }

    /* ======== 桌面版专属 ======== */
    if (!hasAPI()) {
      const n = document.getElementById('setNotice');
      if (n) n.hidden = false;
      ['setConcurrency', 'setTtl', 'setTempRefresh', 'setCleanup', 'setEngineProbe']
        .forEach(id => { const el = document.getElementById(id); if (el) el.disabled = true; });
      document.querySelectorAll('#setp-window .switch input').forEach(el => { el.disabled = true; });
      refreshDiag();
      return;
    }

    window.settingsAPI.get().then(st => {
      /* 主题/强调色以主进程为准 */
      if (st.theme) { setSegSilent('setTheme', st.theme); window.Theme.apply(st.theme); }
      if (st.accent) { markAccent(st.accent); window.Theme.setAccent(st.accent); }
      if (st.zoom) {
        setSegSilent('setZoom', String(st.zoom));
        try { localStorage.setItem('toolbox-zoom', String(st.zoom)); } catch (_) { }
        if (window.appAPI && window.appAPI.setZoom) window.appAPI.setZoom(Number(st.zoom));
      }

      /* 窗口与托盘 */
      setSegSilent('setClose', st.closeAction);
      bindSeg('setClose', st.closeAction, v => sync({ closeAction: v }));

      const bindSwitch = (id, field, val) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.checked = !!val;
        el.addEventListener('change', () => sync({ [field]: el.checked }));
      };
      bindSwitch('setTrayAlways', 'trayAlways', st.trayAlways);
      bindSwitch('setTrayHint', 'trayHint', st.trayHint);
      bindSwitch('setStartHidden', 'startHidden', st.startHidden);
      bindSwitch('setNotify', 'notify', st.notify);

      const as = document.getElementById('setAutostart');
      if (as) {
        as.checked = !!st.autostart;
        as.addEventListener('change', () => sync({ autostart: as.checked }));
      }

      /* 转换 */
      const cores = st.cores || navigator.hardwareConcurrency || 0;
      const cc = document.getElementById('setConcurrency');
      const ccv = document.getElementById('setConcurrencyVal');
      if (cc) {
        cc.value = String(st.concurrency || 0);
        if (ccv) ccv.textContent = fmtConcurrency(Number(cc.value), cores);
        cc.addEventListener('input', () => { if (ccv) ccv.textContent = fmtConcurrency(Number(cc.value), cores); });
        cc.addEventListener('change', () => sync({ concurrency: Number(cc.value) }));
      }

      const ttl = document.getElementById('setTtl');
      if (ttl) {
        ttl.value = String(st.outputTtlMin);
        ttl.addEventListener('change', () => sync({ outputTtlMin: Number(ttl.value) }));
      }

      const dlPath = document.getElementById('setDlPath');
      if (dlPath && st.downloads) { dlPath.textContent = st.downloads; dlPath.title = st.downloads; }

      const eng = document.getElementById('setEngineText');
      if (eng && st.engines) {
        eng.textContent = st.engines.ok
          ? '已就绪' + (st.engines.versions ? '：' + (st.engines.versions.ffmpeg || '—') + ' / ' + (st.engines.versions.imagemagick || '—') : '')
          : '缺失 ' + (st.engines.missing || []).join('、');
      }

      if (st.temp && st.temp.dir) {
        const d = document.getElementById('setTempDir');
        if (d) { d.textContent = st.temp.dir; d.title = st.temp.dir; }
      }
      refreshTemp();
      refreshDiag();
    }).catch(err => toast('读取设置失败：' + err.message, 'err'));

    /* ---- 按钮 ---- */
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };

    on('setOpenDl', () => window.settingsAPI.openDownloads());
    on('setTempRefresh', refreshTemp);
    on('setOpenTemp', () => window.appAPI && window.appAPI.openPath('temp'));
    on('setOpenUserData', () => window.appAPI && window.appAPI.openPath('userData'));
    on('setOpenSettings', () => window.appAPI && window.appAPI.openPath('settingsFile'));
    on('setSelftest', () => window.appAPI && window.appAPI.selftest());
    on('setReload', () => location.reload());

    on('setHideNow', () => {
      if (window.winControls && window.winControls.hideToTray) {
        window.winControls.hideToTray();
        toast('已隐藏到托盘');
      } else {
        toast('托盘只在桌面版可用', 'err');
      }
    });

    on('setEngineProbe', async () => {
      const eng = document.getElementById('setEngineText');
      if (eng) eng.textContent = '探测中…';
      try {
        const r = await window.appAPI.engineInfo();
        if (eng) {
          eng.textContent = r && r.ok
            ? '已就绪' + (r.versions ? '：' + (r.versions.ffmpeg || '—') + ' / ' + (r.versions.imagemagick || '—') : '')
            : '缺失 ' + ((r && r.status && r.status.missing) || []).join('、');
        }
      } catch (e) {
        if (eng) eng.textContent = '探测失败：' + e.message;
      }
    });

    on('setCleanup', async () => {
      const btn = document.getElementById('setCleanup');
      if (btn) btn.disabled = true;
      try {
        const r = await window.settingsAPI.cleanupTemp();
        toast(r.error ? ('清理失败：' + r.error) : `已清理 ${r.removed} 个残留目录（含过期产物）`, r.error ? 'err' : 'ok');
        refreshTemp();
      } catch (e) { toast('清理失败：' + e.message, 'err'); }
      if (btn) btn.disabled = false;
    });

    on('setResetUi', () => {
      if (!confirm('将清空主题、搜索记录等界面偏好并刷新页面，继续吗？')) return;
      ['toolbox-theme', 'toolbox-accent', 'toolbox-zoom', 'toolbox-remember', 'toolbox-chips', 'toolbox-last-tab']
        .forEach(k => { try { localStorage.removeItem(k); } catch (_) { } });
      location.reload();
    });

    on('setResetAll', async () => {
      if (!confirm('所有设置（主题、托盘、并发、缩放…）都会恢复出厂默认，继续吗？')) return;
      try {
        const r = await window.settingsAPI.resetAll();
        if (r && r.ok) {
          ['toolbox-theme', 'toolbox-accent', 'toolbox-zoom', 'toolbox-remember', 'toolbox-chips', 'toolbox-last-tab']
            .forEach(k => { try { localStorage.removeItem(k); } catch (_) { } });
          toast('已恢复默认设置，正在刷新…', 'ok');
          setTimeout(() => location.reload(), 400);
        } else {
          toast('恢复失败', 'err');
        }
      } catch (e) { toast('恢复失败：' + e.message, 'err'); }
    });

    on('setCopyDiag', async () => {
      const dl = document.getElementById('setDiagKv');
      const text = (dl && dl._text) || '（暂无诊断信息）';
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(text);
        else await navigator.clipboard.writeText(text);
        toast('诊断信息已复制', 'ok');
      } catch (_) { toast('复制失败', 'err'); }
    });
  }

  /* ---------- 诊断信息 ---------- */
  function refreshDiag() {
    if (!hasApp()) return;
    window.appAPI.info().then(info => {
      const dl = document.getElementById('setDiagKv');
      if (!dl || !info || !info.ok) return;
      const rows = [
        ['版本', 'v' + info.version],
        ['Electron', info.electron],
        ['Chromium', info.chrome],
        ['Node', info.node],
        ['平台', info.platform + ' / ' + info.arch],
        ['安装目录', info.appPath],
        ['用户数据', info.userData],
        ['临时目录', info.tempDir],
        ['下载目录', info.downloads],
        ['设置文件', info.settingsFile],
        ['本地服务', info.origin || '（未启动）'],
        ['转换引擎', info.engines ? (info.engines.ok ? '已就绪' : '缺失：' + (info.engines.missing || []).join('、')) : '未知']
      ];
      dl.innerHTML = rows.map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v == null ? '—' : v))}</dd>`).join('');
      dl._text = rows.map(([k, v]) => k + '：' + v).join('\n');
    }).catch(() => { });
  }

  return { init, refreshDiag };
})();

document.addEventListener('DOMContentLoaded', () => Settings.init());
