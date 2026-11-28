/* ============================================================
   首页目录 + 全局主题（js/home.js）· UI v3
   ------------------------------------------------------------
   职责：
     · 首页工具目录：搜索过滤、卡片点击跳转到对应面板
     · 全局主题：system / light / dark + 强调色（accent）
     · 面板统一页头（page-head）
     · 无框窗口自绘三键
   依赖：common.js 的 $ / $$ / toast、icons.js 的 uiIcon
   ============================================================ */
'use strict';

/* ---------------- 主题 ----------------
   三种模式：system（跟随系统）/ light / dark。
   强调色：ink / lime / blue / violet / amber，写入 html[data-accent]。 */
const Theme = (() => {
  const KEY = 'toolbox-theme';
  const AKEY = 'toolbox-accent';
  let mode = 'light';
  let effective = 'light';
  let accent = 'ink';
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function resolve(m) {
    if (m !== 'system') return m;
    return (mq && mq.matches) ? 'dark' : 'light';
  }

  function paintToggle() {
    const btn = document.getElementById('themeToggle');
    if (btn) btn.innerHTML = uiIcon(effective === 'dark' ? 'sun' : 'moon');
    const sb = document.querySelector('#sbTheme [data-icon]');
    if (sb) sb.innerHTML = uiIcon(effective === 'dark' ? 'sun' : 'moon');
  }

  function apply(m) {
    mode = m === 'system' ? 'system' : (m === 'dark' ? 'dark' : 'light');
    effective = resolve(mode);
    document.documentElement.setAttribute('data-theme', effective);
    paintToggle();
    try { localStorage.setItem(KEY, mode); } catch (_) { }
  }

  function applyAccent(a) {
    accent = ['ink', 'lime', 'blue', 'violet', 'amber'].includes(a) ? a : 'ink';
    if (accent === 'ink') document.documentElement.removeAttribute('data-accent');
    else document.documentElement.setAttribute('data-accent', accent);
    try { localStorage.setItem(AKEY, accent); } catch (_) { }
  }

  function init() {
    if (typeof window.settingsAPI === 'object' && window.settingsAPI) {
      document.documentElement.classList.add('app-shell');
      injectWinControls();
    }
    let saved = null, savedAccent = null;
    try { saved = localStorage.getItem(KEY); savedAccent = localStorage.getItem(AKEY); } catch (_) { }
    apply(saved || 'light');
    applyAccent(savedAccent || 'ink');

    if (mq) {
      const onChange = () => { if (mode === 'system') apply('system'); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    const btn = document.getElementById('themeToggle');
    if (btn) btn.addEventListener('click', () => {
      const next = effective === 'dark' ? 'light' : 'dark';
      apply(next);
      if (window.settingsAPI) window.settingsAPI.set({ theme: next }).catch(() => { });
    });

    /* 与主进程设置对齐（桌面壳）：以主进程的记录为准 */
    if (window.settingsAPI && window.settingsAPI.get) {
      window.settingsAPI.get().then(st => {
        if (!st || !st.ok) return;
        if (st.theme && st.theme !== mode) apply(st.theme);
        if (st.accent) applyAccent(st.accent);
      }).catch(() => { });
    }
  }

  return {
    init, apply, setAccent: applyAccent,
    get: () => mode,
    accent: () => accent,
    effective: () => effective
  };
})();
window.Theme = Theme;

/* ---------------- 无框窗口控制条 ---------------- */
function injectWinControls() {
  if (document.querySelector('.win-drag')) return;
  const drag = document.createElement('div');
  drag.className = 'win-drag';

  const controls = document.createElement('div');
  controls.className = 'win-controls';
  const mk = (icon, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'win-btn ' + icon;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.innerHTML = uiIcon(icon === 'win-min' ? 'minus' : icon === 'win-max' ? 'square' : 'x');
    b.addEventListener('click', fn);
    return b;
  };
  const wc = window.winControls || {};
  controls.append(
    mk('win-min', '最小化', () => wc.minimize && wc.minimize()),
    mk('win-max', '最大化 / 还原', () => wc.maximizeToggle && wc.maximizeToggle()),
    mk('win-close', '关闭', () => wc.close && wc.close())
  );
  document.body.append(drag, controls);
}

/* ---------------- 面板跳转（全局工具函数） ----------------
   home 卡片、命令面板、其他模块都可用。sub: 目标面板内的子选项卡 data-sub */
function switchTab(tab, sub) {
  const btn = document.querySelector(`#tabs .tab[data-tab="${tab}"]`);
  if (!btn) return;
  btn.click();
  if (!sub) return;
  requestAnimationFrame(() => {
    const panel = document.getElementById('panel-' + tab);
    if (!panel) return;
    const st = panel.querySelector(`.subtab[data-sub="${sub}"]`);
    if (st) st.click();
  });
}

/* ---------------- 首页目录 ---------------- */
const HomeDir = (() => {

  function normalize(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, '');
  }

  function init() {
    const input = $('#dirSearch');
    const clearBtn = $('#dirSearchClear');
    const empty = $('#dirEmpty');
    if (!input) return;

    const cards = $$('.dir-card');
    const cats = $$('.dir-cat');
    const countEl = $('#homeToolCount');
    if (countEl) countEl.textContent = String(cards.length);

    function filter() {
      const q = normalize(input.value);
      if (clearBtn) clearBtn.hidden = !input.value;
      if (!q) {
        cards.forEach(c => c.classList.remove('hidden'));
        cats.forEach(c => c.classList.remove('hidden'));
        if (empty) empty.hidden = true;
        return;
      }
      let visibleTotal = 0;
      cards.forEach(c => {
        const hay = normalize(c.textContent + ' ' + (c.dataset.keywords || '') + ' ' + (c.dataset.goto || ''));
        const hit = hay.includes(q);
        c.classList.toggle('hidden', !hit);
        if (hit) visibleTotal++;
      });
      cats.forEach(cat => {
        const any = cat.querySelectorAll('.dir-card:not(.hidden)').length > 0;
        cat.classList.toggle('hidden', !any);
      });
      if (empty) empty.hidden = visibleTotal > 0;
    }

    input.addEventListener('input', filter);
    if (clearBtn) clearBtn.addEventListener('click', () => { input.value = ''; filter(); input.focus(); });

    cards.forEach(c => {
      c.addEventListener('click', () => switchTab(c.dataset.goto, c.dataset.sub || null));
    });

    /* 快捷键：/ 聚焦搜索（仅首页可见时） */
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey) return;
      const home = document.getElementById('panel-home');
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (home && home.classList.contains('active') && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
        e.preventDefault();
        input.focus();
      }
    });

    /* 首页卡片是否显示标签（设置项） */
    const chipsOff = (() => { try { return localStorage.getItem('toolbox-chips') === '0'; } catch (_) { return false; } })();
    if (chipsOff) document.body.classList.add('no-chips');
    const chipsEl = document.getElementById('setChips');
    if (chipsEl) {
      chipsEl.checked = !chipsOff;
      chipsEl.addEventListener('change', () => {
        document.body.classList.toggle('no-chips', !chipsEl.checked);
        try { localStorage.setItem('toolbox-chips', chipsEl.checked ? '1' : '0'); } catch (_) { }
      });
    }
  }

  return { init, refreshCount: () => { const c = $('#homeToolCount'); if (c) c.textContent = String($$('.dir-card').length); } };
})();

/* ---------------- 工具面板统一页头 ----------------
   自带页头的版块（convert / format / devtools / media）不注入，
   避免出现两层标题 */
const PANEL_META = {
  images: { title: '图片处理', desc: '批量压缩、文字水印、拼图、九宫格切图、裁剪旋转' },
  imagepro: { title: '图像增强', desc: 'EXIF 查看与清除、Logo 水印、马赛克打码、主色提取、ICO、Base64' },
  img2pdf: { title: '图片转 PDF', desc: '多图按顺序合成 PDF，支持 A4 / Letter 与每页张数' },
  pdftools: { title: 'PDF 工具', desc: '合并、拆分、水印、页码、页面管理、压缩、转图片、提取文字' },
  pdfpro: { title: 'PDF 进阶', desc: '拼版、长页、骑马钉小册子、去空白页、夜间模式、元数据与书脊计算' },
  doc: { title: '文档工坊', desc: 'Markdown 实时预览，导出 HTML / Word(.docx) / 纯文本' },
  text: { title: '文本工具', desc: '去重排序、查找替换、编码转换、内容提取、统计' },
  qrcode: { title: '二维码', desc: '文本、网址、WiFi、名片、短信、电话、邮件' },
  sheet: { title: '表格数据', desc: 'CSV / TSV 编辑，导出 Excel / JSON / Markdown / SQL，列汇总与多表合并' },
  files: { title: '文件管理', desc: '批量重命名、按类型归档、重复文件查找（均带预览与撤销）' },
  efficiency: { title: '效率助手', desc: '密码生成、单位换算、日期计算、待办便签、文件哈希校验' },
  random: { title: '随机工具', desc: '点名抽奖、随机分组、随机数' },
  settings: { title: '设置', desc: '外观与强调色、窗口与托盘、转换参数、存储清理、快捷键与诊断' }
};

function injectPageHeads() {
  for (const [id, meta] of Object.entries(PANEL_META)) {
    const panel = document.getElementById('panel-' + id);
    if (!panel || panel.querySelector('.page-head')) continue;
    const head = document.createElement('div');
    head.className = 'page-head';
    const h = document.createElement('h2');
    h.textContent = meta.title;
    const p = document.createElement('p');
    p.textContent = meta.desc;
    head.append(h, p);
    panel.insertBefore(head, panel.firstChild);
  }
}

/* ---------------- 初始化 ---------------- */
document.addEventListener('DOMContentLoaded', () => {
  Theme.init();
  injectPageHeads();
  HomeDir.init();
});
