/* ============================================================
   外壳交互（js/ui-shell.js）· UI v3
   ------------------------------------------------------------
   职责：
     · 面包屑跟随当前页签
     · 命令面板（Ctrl+K）：搜索所有工具 / 设置分区
     · 全局快捷键：Ctrl+K、Ctrl+,、Alt+1..9、Ctrl+Shift+H
     · 侧栏底部按钮（主题 / 托盘）、顶栏按钮（搜索 / 下载）
     · 记住上次页面
   依赖：home.js 的 switchTab / Theme，common.js 的 $ / $$ / toast
   ============================================================ */
'use strict';

const Shell = (() => {
  const KEY_LAST = 'toolbox-last-tab';
  let paletteItems = [];
  let selIdx = 0;

  /* ---------------- 面包屑 ---------------- */
  function currentTitle(tab) {
    const btn = document.querySelector(`#tabs .tab[data-tab="${tab}"]`);
    const n = btn && btn.querySelector('.tab-n');
    return n ? n.textContent : (btn ? btn.textContent.trim() : '工具箱');
  }

  function syncCrumb(tab) {
    const el = document.getElementById('crumbCur');
    if (el) el.textContent = currentTitle(tab);
  }

  function rememberTab(tab) {
    try { localStorage.setItem(KEY_LAST, tab); } catch (_) { }
  }

  function restoreTab() {
    let last = null, enabled = true;
    try {
      last = localStorage.getItem(KEY_LAST);
      enabled = localStorage.getItem('toolbox-remember') !== '0';
    } catch (_) { }
    if (!enabled || !last || last === 'home') return;
    const btn = document.querySelector(`#tabs .tab[data-tab="${last}"]`);
    if (btn) requestAnimationFrame(() => btn.click());
  }

  /* ---------------- 命令面板索引 ---------------- */
  function buildIndex() {
    const items = [];

    /* 页面 */
    $$('#tabs .tab').forEach(btn => {
      const tab = btn.dataset.tab;
      const iconSpan = btn.querySelector('[data-icon]');
      const icon = iconSpan ? iconSpan.dataset.icon : 'file';
      items.push({
        title: currentTitle(tab),
        desc: '页面',
        icon,
        run: () => btn.click()
      });
    });

    /* 首页卡片上的具体工具 */
    $$('.dir-card').forEach(card => {
      const name = card.querySelector('.dir-card-name');
      const desc = card.querySelector('.dir-card-desc');
      const iconEl = card.querySelector('.dir-icon');
      if (!name) return;
      items.push({
        title: name.textContent,
        desc: (desc ? desc.textContent : '').slice(0, 26) + '…',
        icon: iconEl ? iconEl.dataset.icon : 'file',
        run: () => switchTab(card.dataset.goto, card.dataset.sub || null)
      });
    });

    /* 设置分区 */
    [
      ['外观', '主题与强调色', 'monitor'],
      ['窗口与托盘', '关闭行为、自启、托盘', 'power'],
      ['转换', '并发、保留时长、引擎', 'sliders'],
      ['存储与维护', '临时目录、清理、重置', 'hard-drive'],
      ['快捷键', '键盘操作一览', 'terminal'],
      ['诊断', '版本、路径、自检', 'info']
    ].forEach(([title, desc, icon]) => {
      items.push({
        title: '设置 · ' + title,
        desc,
        icon,
        run: () => {
          switchTab('settings');
          requestAnimationFrame(() => {
            const nav = document.querySelector(`#setNav button[data-pane]`);
            const map = { '外观': 'setp-look', '窗口与托盘': 'setp-window', '转换': 'setp-convert', '存储与维护': 'setp-storage', '快捷键': 'setp-keys', '诊断': 'setp-diag' };
            const target = document.querySelector(`#setNav button[data-pane="${map[title]}"]`);
            if (target) target.click(); else if (nav) nav.click();
          });
        }
      });
    });

    /* 常用动作 */
    items.push(
      { title: '打开下载文件夹', desc: '动作', icon: 'download', run: () => { if (window.settingsAPI) window.settingsAPI.openDownloads(); } },
      { title: '清理临时文件', desc: '动作', icon: 'trash', run: () => { switchTab('settings'); } },
      { title: '隐藏到托盘', desc: '动作', icon: 'minus', run: () => { if (window.winControls && window.winControls.hideToTray) window.winControls.hideToTray(); } },
      { title: '打开功能自检页', desc: '动作', icon: 'zap', run: () => { if (window.appAPI && window.appAPI.selftest) window.appAPI.selftest(); } }
    );

    return items;
  }

  /* ---------------- 命令面板 ---------------- */
  function openPalette(prefill) {
    const box = document.getElementById('cmdk');
    const input = document.getElementById('cmdkInput');
    if (!box || !input) return;
    box.classList.add('open');
    box.setAttribute('aria-hidden', 'false');
    input.value = prefill || '';
    renderPalette(input.value);
    setTimeout(() => input.focus(), 10);
  }

  function closePalette() {
    const box = document.getElementById('cmdk');
    const input = document.getElementById('cmdkInput');
    if (!box) return;
    box.classList.remove('open');
    box.setAttribute('aria-hidden', 'true');
    if (input) input.blur();
  }

  function paletteOpen() {
    const box = document.getElementById('cmdk');
    return !!box && box.classList.contains('open');
  }

  function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ''); }

  function renderPalette(q) {
    const list = document.getElementById('cmdkList');
    if (!list) return;
    const query = norm(q);
    const hits = paletteItems.filter(it => !query || norm(it.title + ' ' + it.desc).includes(query)).slice(0, 30);
    selIdx = 0;
    if (!hits.length) {
      list.innerHTML = '<div class="cmdk-item" style="cursor:default;color:var(--muted)">没有匹配项</div>';
      return;
    }
    list.innerHTML = hits.map((it, i) => `
      <button class="cmdk-item${i === 0 ? ' sel' : ''}" type="button" data-i="${i}">
        ${uiIcon(it.icon)}
        <span>${escapeHtml(it.title)}</span>
        <span class="c-desc">${escapeHtml(it.desc)}</span>
      </button>`).join('');
    list.querySelectorAll('.cmdk-item[data-i]').forEach(btn => {
      btn.addEventListener('click', () => {
        const it = hits[Number(btn.dataset.i)];
        closePalette();
        if (it) it.run();
      });
      btn.addEventListener('mousemove', () => {
        list.querySelectorAll('.cmdk-item').forEach(b => b.classList.remove('sel'));
        btn.classList.add('sel');
        selIdx = Number(btn.dataset.i);
      });
    });
    list._hits = hits;
  }

  function moveSel(delta) {
    const list = document.getElementById('cmdkList');
    if (!list || !list._hits) return;
    const n = list._hits.length;
    if (!n) return;
    selIdx = (selIdx + delta + n) % n;
    list.querySelectorAll('.cmdk-item').forEach(b => b.classList.toggle('sel', Number(b.dataset.i) === selIdx));
    const el = list.querySelector(`.cmdk-item[data-i="${selIdx}"]`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }

  function runSel() {
    const list = document.getElementById('cmdkList');
    if (!list || !list._hits || !list._hits.length) return;
    const it = list._hits[selIdx] || list._hits[0];
    closePalette();
    if (it) it.run();
  }

  /* ---------------- 快捷键 ---------------- */
  function bindKeys() {
    document.addEventListener('keydown', (e) => {
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || (document.activeElement && document.activeElement.isContentEditable);

      /* 命令面板 */
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        paletteOpen() ? closePalette() : openPalette();
        return;
      }
      if (paletteOpen()) {
        if (e.key === 'Escape') { e.preventDefault(); closePalette(); return; }
        if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); return; }
        if (e.key === 'Enter') { e.preventDefault(); runSel(); return; }
      }

      /* 设置 */
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        switchTab('settings');
        return;
      }
      /* 隐藏到托盘 */
      if (e.ctrlKey && e.shiftKey && (e.key === 'h' || e.key === 'H')) {
        e.preventDefault();
        if (window.winControls && window.winControls.hideToTray) window.winControls.hideToTray();
        return;
      }
      /* Alt+1..9 切页 */
      if (e.altKey && !e.ctrlKey && /^[1-9]$/.test(e.key)) {
        const tabs = $$('#tabs .tab');
        const t = tabs[Number(e.key) - 1];
        if (t) { e.preventDefault(); t.click(); }
        return;
      }
      /* Esc 关闭面板 */
      if (e.key === 'Escape' && !typing && paletteOpen()) closePalette();
    });
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    paletteItems = buildIndex();
    bindKeys();

    /* 顶部命令条 / 拖拽条双击 = 最大化还原（自绘标题栏需要自己实现） */
    const wc = window.winControls || {};
    ['appbar', 'sidebar'].forEach(() => { });
    document.querySelectorAll('.appbar, .win-drag, .sb-brand').forEach(el => {
      el.addEventListener('dblclick', (e) => {
        if (e.target.closest('button,input,select,textarea,a')) return;
        if (wc.maximizeToggle) wc.maximizeToggle();
      });
    });

    /* 页签点击 → 面包屑 + 记忆 */
    $$('#tabs .tab').forEach(btn => {
      btn.addEventListener('click', () => {
        syncCrumb(btn.dataset.tab);
        rememberTab(btn.dataset.tab);
      });
    });

    const cmdk = document.getElementById('cmdk');
    if (cmdk) cmdk.addEventListener('click', (e) => { if (e.target === cmdk) closePalette(); });
    const ci = document.getElementById('cmdkInput');
    if (ci) ci.addEventListener('input', () => renderPalette(ci.value));

    const openers = ['sbSearch', 'abSearch'];
    openers.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', () => openPalette(''));
    });

    const dl = document.getElementById('abDownloads');
    if (dl) dl.addEventListener('click', () => {
      if (window.settingsAPI && window.settingsAPI.openDownloads) window.settingsAPI.openDownloads();
    });

    const sbTheme = document.getElementById('sbTheme');
    if (sbTheme) sbTheme.addEventListener('click', () => {
      const next = Theme.effective() === 'dark' ? 'light' : 'dark';
      Theme.apply(next);
      if (window.settingsAPI) window.settingsAPI.set({ theme: next }).catch(() => { });
    });

    const sbTray = document.getElementById('sbTray');
    if (sbTray) sbTray.addEventListener('click', () => {
      if (window.winControls && window.winControls.hideToTray) {
        window.winControls.hideToTray();
        toast('已收进托盘，双击右下角图标可回来');
      } else {
        toast('托盘只在桌面版可用', 'err');
      }
    });

    /* 版本号 */
    const ver = document.getElementById('sbVer');
    const aboutVer = document.getElementById('aboutVer');
    if (window.appAPI && window.appAPI.info) {
      window.appAPI.info().then(info => {
        if (!info || !info.ok) return;
        if (ver) ver.textContent = 'v' + info.version + ' · 本地运行';
        if (aboutVer) aboutVer.textContent = 'v' + info.version;
        const s = document.getElementById('setDiagKv');
        if (s) fillDiag(s, info);
      }).catch(() => { });
    } else if (ver) {
      ver.textContent = 'v3.0.0 · 网页模式';
    }

    const t = document.querySelector('#tabs .tab.active');
    syncCrumb(t ? t.dataset.tab : 'home');
    restoreTab();
  }

  function fillDiag(dl, info) {
    const rows = [
      ['版本', info.version],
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
  }

  return { init, openPalette, closePalette, rebuildIndex: () => { paletteItems = buildIndex(); } };
})();

document.addEventListener('DOMContentLoaded', () => Shell.init());
