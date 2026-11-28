/* ============================================================
   格式转换中心 · 界面逻辑（app/js/format-convert.js）
   ------------------------------------------------------------
   职责：拖拽/选择 → 预检 → 上传 → 轮询/订阅进度 → 下载结果。

   与既有模块的关系：
     本文件是新增的独立模块，只使用 #fcRoot 这个容器，
     不读写 ConvertCenter / ImageTool 等既有模块的任何 DOM 或全局变量。
     唯一的共享是 js/common.js 里的 toast()（只用于提示，不依赖其内部状态）。

   关键设计决定：
     1) 不用 <form> 提交：fetch + FormData 才能读到 202/JSON，也便于取消。
     2) 进度双通道：优先 SSE（/events），断线自动回落到轮询（2s）。
        为什么：SSE 在本地回环上延迟最低，但 Chromium 在某些休眠/唤醒场景
        会静默断开且不触发 onerror，纯 SSE 会让界面"卡在 40%"。
     3) 客户端预检只做"体验优化"（体积、空文件、明显类型不符），
        真正的安全校验必须在服务端做 —— 客户端校验永远可被绕过。
     4) 令牌从 <meta name="toolbox-token"> 读取；页面直开（file://）时没有令牌，
        此时禁用上传并给出明确说明，而不是让请求静默失败。
   ============================================================ */
'use strict';

const FormatConvert = (() => {
  const API = '/api/convert';
  const MAX_FILES = 30;

  /* ---------------- 内联图标（不引入图标库，减少依赖与体积） ---------------- */
  const svg = (inner, extra) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"${extra || ''}>${inner}</svg>`;
  const ICON = {
    upload: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5-5 5 5"/><path d="M12 5v12"/>'),
    image: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="1.6"/><path d="m21 15-4.5-4.5L7 20"/>'),
    video: svg('<rect x="2" y="5" width="14" height="14" rx="2"/><path d="m16 10 6-3v10l-6-3z"/>'),
    sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    moon: svg('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),
    x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
    play: svg('<path d="m5 3 14 9-14 9V3z"/>'),
    download: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>'),
    check: svg('<path d="M20 6 9 17l-5-5"/>'),
    alert: svg('<path d="M12 9v4"/><path d="M12 17h.01"/><circle cx="12" cy="12" r="10"/>'),
    shield: svg('<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>'),
    layers: svg('<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>'),
    refresh: svg('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>')
  };

  /* ---------------- 状态 ---------------- */
  const state = {
    kind: 'image',
    catalog: null,
    files: [],            // { file, id, name, size, kindHint }
    target: 'PNG',
    options: { quality: 88, maxDimension: 0, mute: false, crf: 23 },
    theme: 'light',
    accent: 'indigo',
    jobs: new Map(),      // jobId → job view
    jobOrder: [],
    sse: null,
    pollTimer: null,
    uploading: 0,
    engineOk: false
  };

  const root = () => document.getElementById('fcRoot');

  /* ---------------- 工具 ---------------- */
  function el(tag, attrs, html) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k === 'html') n.innerHTML = v;
        else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
        else if (v === true) n.setAttribute(k, '');
        else n.setAttribute(k, String(v));
      }
    }
    if (html != null) n.innerHTML = html;
    return n;
  }

  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return '—';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0, v = bytes;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + units[i];
  }

  function extOf(name) {
    const i = String(name).lastIndexOf('.');
    return i > 0 ? String(name).slice(i + 1).toLowerCase() : '';
  }

  function readToken() {
    const m = document.querySelector('meta[name="toolbox-token"]');
    return m ? m.getAttribute('content') || '' : '';
  }

  function apiUrl(p) { return API + p; }

  function headers(extra) {
    const h = Object.assign({ 'X-Toolbox-Token': readToken() }, extra || {});
    return h;
  }

  /** 统一的 fetch 包装：把网络错误翻译成 NETWORK，避免上层到处 try/catch */
  async function api(path, opts) {
    let res;
    try {
      res = await fetch(apiUrl(path), Object.assign({ credentials: 'same-origin' }, opts || {}));
    } catch (e) {
      const err = new Error('与本地服务连接中断');
      err.code = 'NETWORK';
      throw err;
    }
    let body = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      body = await res.json().catch(() => null);
    }
    if (!res.ok) {
      const err = new Error((body && body.message) || ('请求失败（' + res.status + '）'));
      err.code = (body && body.error) || 'UNKNOWN';
      err.status = res.status;
      err.detail = body && body.detail;
      throw err;
    }
    return body;
  }

  /* ============================================================
     渲染：骨架
     ============================================================ */
  function render() {
    const host = root();
    if (!host) return;
    host.innerHTML = '';
    host.setAttribute('data-theme', state.theme);
    host.setAttribute('data-accent', state.accent);
    // 首次渲染 / 重新渲染时保持外层 panel 的主题一致
    const panel = document.getElementById('panel-format');
    if (panel) panel.classList.toggle('fc-dark', state.theme === 'dark');

    host.appendChild(renderHead());
    host.appendChild(renderBanner());
    host.appendChild(renderGrid());
    host.appendChild(renderJobs());
    host.appendChild(renderFooter());
  }

  function renderHead() {
    const head = el('div', { class: 'fc-head' });
    const left = el('div');
    left.append(
      el('h2', { class: 'fc-title', text: '格式转换' }),
      el('p', {
        class: 'fc-sub',
        text: '图片与视频跨格式互转 · 全部在本机完成，文件不出网'
      })
    );

    const tools = el('div', { class: 'fc-tools' });

    // 类别切换
    const seg = el('div', { class: 'fc-seg', role: 'tablist', 'aria-label': '转换类别' });
    [['image', '图片', ICON.image], ['video', '视频', ICON.video]].forEach(([k, label, icon]) => {
      const b = el('button', {
        type: 'button', role: 'tab', 'aria-selected': state.kind === k ? 'true' : 'false',
        onclick: () => switchKind(k)
      }, `<span style="display:inline-flex;align-items:center;gap:6px">${icon}${label}</span>`);
      seg.appendChild(b);
    });
    tools.appendChild(seg);

    // 引擎状态
    const pill = el('span', { class: 'fc-pill' + (state.engineOk ? ' ok' : ' bad'), id: 'fcEnginePill' },
      `<span class="dot"></span>${state.engineOk ? '引擎就绪' : '引擎未就绪'}`);
    tools.appendChild(pill);

    // 主题
    tools.appendChild(el('button', {
      type: 'button', class: 'fc-icon-btn', title: state.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题',
      'aria-label': '切换主题',
      onclick: () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; persistPrefs(); applyTheme(); }
    }, state.theme === 'dark' ? ICON.sun : ICON.moon));

    // 强调色循环
    tools.appendChild(el('button', {
      type: 'button', class: 'fc-icon-btn', title: '切换强调色（靛蓝 / 青绿 / 琥珀）',
      'aria-label': '切换强调色',
      onclick: () => {
        const order = ['indigo', 'teal', 'amber'];
        state.accent = order[(order.indexOf(state.accent) + 1) % order.length];
        persistPrefs(); applyTheme();
      }
    }, ICON.layers));

    head.append(left, tools);
    return head;
  }

  function renderBanner() {
    const wrap = el('div');
    if (!readToken()) {
      wrap.appendChild(el('div', { class: 'fc-banner warn' },
        `${ICON.alert}<div><b>当前是以文件方式打开的页面，格式转换不可用。</b><br>
         请关闭本页，改用「启动工具箱.bat」或桌面版启动，转换功能需要本地服务支持。</div>`));
    } else if (!state.engineOk) {
      wrap.appendChild(el('div', { class: 'fc-banner err' },
        `${ICON.alert}<div><b>转换引擎组件缺失，暂时无法转换。</b><br>
         请重新安装完整版本；如果你只复制了单个 exe，请改为完整安装。</div>`));
    }
    return wrap;
  }

  function renderGrid() {
    const grid = el('div', { class: 'fc-grid' });

    /* ---- 左：投放区 + 文件列表 ---- */
    const dropCard = el('div', { class: 'fc-card' });
    const dropHead = el('div', { class: 'fc-card-head' });
    dropHead.append(
      el('span', { class: 'fc-card-title', text: state.kind === 'image' ? '待转换图片' : '待转换视频' }),
      el('span', { class: 'fc-file-meta', text: `最多 ${MAX_FILES} 个` })
    );

    const body = el('div', { class: 'fc-card-body' });
    const drop = el('div', {
      class: 'fc-drop', tabindex: '0', role: 'button',
      'aria-label': '选择或拖入文件',
      onclick: () => input.click()
    }, `
      <div class="fc-drop-icon">${ICON.upload}</div>
      <div class="fc-drop-main">拖拽文件到这里，或点击选择</div>
      <div class="fc-drop-sub">
        ${state.kind === 'image' ? '支持 JPG / PNG / GIF / WebP / BMP / TIFF / HEIC / AVIF / SVG / ICO / TGA / PSD / RAW 等' : '支持 MP4 / MOV / MKV / AVI / WMV / FLV / WebM / M4V / MPG / TS 等'}
        <br>也可以按 <kbd>Ctrl</kbd> + <kbd>V</kbd> 粘贴剪贴板里的图片
      </div>`);

    const input = el('input', {
      type: 'file', multiple: true, hidden: true,
      accept: state.kind === 'image' ? 'image/*,.heic,.heif,.avif,.tif,.tiff,.psd,.dng,.cr2,.nef,.arw,.jxl' : 'video/*,.mkv,.ts,.m4v,.wmv,.flv,.mpg,.3gp'
    });
    input.addEventListener('change', () => {
      addFiles(Array.from(input.files || []));
      input.value = '';
    });

    bindDropEvents(drop);
    body.append(drop, input);
    body.appendChild(renderFileList());

    dropCard.append(dropHead, body);

    /* ---- 右：设置 + 主按钮 ---- */
    const setCard = el('div', { class: 'fc-card' });
    setCard.appendChild(el('div', { class: 'fc-card-head' }, '<span class="fc-card-title">转换设置</span>'));
    const setBody = el('div', { class: 'fc-card-body' });
    setBody.appendChild(renderTargetPicker());
    setBody.appendChild(renderOptions());
    setBody.appendChild(renderActions());
    setCard.appendChild(setBody);

    grid.append(dropCard, setCard);
    return grid;
  }

  function renderFileList() {
    // 注意：即使没有文件也要返回带 id 的容器。
    // 早期版本在空列表时返回了一个无 id 的 div，导致 refreshFileList()
    // 找不到挂载点而直接 return —— 表现为"选了文件但列表不显示、
    // 开始按钮一直灰着"。这是必须靠真实交互才能发现的缺陷。
    const wrap = el('div', { class: 'fc-files', id: 'fcFileList' });
    state.files.forEach((f, i) => {
      const row = el('div', { class: 'fc-file' });
      row.append(
        el('span', { class: 'fc-file-badge', text: (extOf(f.name) || '?').toUpperCase().slice(0, 5) }),
        el('span', { class: 'fc-file-name', text: f.name, title: f.name }),
        el('span', { class: 'fc-file-meta', text: fmtSize(f.size) }),
        el('button', {
          type: 'button', class: 'fc-file-x', title: '移除',
          'aria-label': '移除 ' + f.name,
          onclick: (e) => { e.stopPropagation(); state.files.splice(i, 1); refreshFileList(); }
        }, ICON.x)
      );
      wrap.appendChild(row);
    });
    return wrap;
  }

  function refreshFileList() {
    const old = document.getElementById('fcFileList');
    if (!old) {
      // 理论上不该发生（renderFileList 总会带 id）。真发生了就整块重绘，
      // 宁可闪一下，也不能让"选了文件却没反应"这种静默失败出现。
      render();
      return;
    }
    const next = renderFileList();
    old.replaceWith(next);
    const btn = document.getElementById('fcStartBtn');
    if (btn) {
      btn.disabled = !state.files.length || !state.engineOk || !readToken() || state.uploading > 0;
    }
    const count = document.getElementById('fcFileCount');
    if (count) count.textContent = state.files.length ? `已选 ${state.files.length} 个` : '';
  }

  function renderTargetPicker() {
    const wrap = el('div', { class: 'fc-field' });
    wrap.appendChild(el('div', { class: 'fc-label' }, '<span>目标格式</span><span class="hint" id="fcFmtHint"></span>'));

    const grid = el('div', { class: 'fc-formats', role: 'group', 'aria-label': '目标格式' });
    const list = (state.catalog && state.catalog[state.kind]) || [];
    list.forEach(f => {
      const b = el('button', {
        type: 'button', class: 'fc-fmt',
        'aria-pressed': state.target === f.id ? 'true' : 'false',
        'data-risk': f.risk,
        disabled: !f.writable,
        title: f.writable ? `${f.label}（${f.ext.join(' / ')}）` : `${f.label}：仅支持读取，不能作为输出`,
        onclick: () => { state.target = f.id; persistPrefs(); render(); }
      }, `${f.label}${f.writable ? '' : '<small>只读</small>'}`);
      grid.appendChild(b);
    });
    wrap.appendChild(grid);

    const hint = el('div', { class: 'hint', style: 'margin-top:6px;font-size:11.5px;color:var(--fc-text-3)' });
    const cur = list.find(f => f.id === state.target);
    hint.textContent = cur
      ? (cur.writable
        ? `输出文件扩展名：.${cur.outExt || cur.ext[0]}${cur.animated ? '（保留动画）' : ''}`
        : '该格式只能作为输入')
      : '';
    wrap.appendChild(hint);
    return wrap;
  }

  function renderOptions() {
    const wrap = el('div');

    if (state.kind === 'image') {
      wrap.appendChild(el('div', { class: 'fc-field' },
        `<div class="fc-label"><span>画质</span><span class="hint">数值越高越清晰、体积越大</span></div>
         <div class="fc-range">
           <input type="range" id="fcQuality" min="40" max="100" step="1" value="${state.options.quality}"
                  aria-label="画质">
           <span class="fc-range-val" id="fcQualityVal">${state.options.quality}</span>
         </div>`));
      wrap.querySelector('#fcQuality').addEventListener('input', (e) => {
        state.options.quality = Number(e.target.value);
        document.getElementById('fcQualityVal').textContent = String(state.options.quality);
        persistPrefs();
      });

      const dim = el('div', { class: 'fc-field' },
        `<div class="fc-label"><span>最长边限制</span><span class="hint">0 表示保持原始尺寸</span></div>
         <select class="fc-select" id="fcMaxDim" aria-label="最长边限制">
           ${[0, 640, 1280, 1920, 2560, 3840].map(v =>
          `<option value="${v}"${state.options.maxDimension === v ? ' selected' : ''}>${v === 0 ? '保持原始尺寸' : v + ' px'}</option>`).join('')}
         </select>`);
      dim.querySelector('#fcMaxDim').addEventListener('change', (e) => {
        state.options.maxDimension = Number(e.target.value);
        persistPrefs();
      });
      wrap.appendChild(dim);
    } else {
      wrap.appendChild(el('div', { class: 'fc-field' },
        `<div class="fc-label"><span>视频质量</span><span class="hint">数值越小越清晰、体积越大</span></div>
         <div class="fc-range">
           <input type="range" id="fcCrf" min="16" max="34" step="1" value="${state.options.crf}"
                  aria-label="视频质量">
           <span class="fc-range-val" id="fcCrfVal">${state.options.crf}</span>
         </div>`));
      wrap.querySelector('#fcCrf').addEventListener('input', (e) => {
        state.options.crf = Number(e.target.value);
        document.getElementById('fcCrfVal').textContent = String(state.options.crf);
        persistPrefs();
      });

      const dim = el('div', { class: 'fc-field' },
        `<div class="fc-label"><span>分辨率上限</span><span class="hint">按比例缩小，不拉伸</span></div>
         <select class="fc-select" id="fcVidDim" aria-label="分辨率上限">
           ${[0, 720, 1080, 1440, 2160].map(v =>
          `<option value="${v}"${state.options.maxDimension === v ? ' selected' : ''}>${v === 0 ? '保持原分辨率' : v + 'p'}</option>`).join('')}
         </select>`);
      dim.querySelector('#fcVidDim').addEventListener('change', (e) => {
        state.options.maxDimension = Number(e.target.value);
        persistPrefs();
      });
      wrap.appendChild(dim);

      const mute = el('div', { class: 'fc-switch' });
      mute.append(
        el('span', { class: 'fc-switch-label', text: '去掉音轨（仅保留画面）' }),
        (() => {
          const cb = el('input', { type: 'checkbox', id: 'fcMute', 'aria-label': '去掉音轨' });
          cb.checked = !!state.options.mute;
          cb.addEventListener('change', () => { state.options.mute = cb.checked; persistPrefs(); });
          const track = el('label', { class: 'track', for: 'fcMute' });
          const box = el('div', { style: 'display:flex;align-items:center' });
          box.append(cb, track);
          return box;
        })()
      );
      wrap.appendChild(mute);
    }
    return wrap;
  }

  function renderActions() {
    const wrap = el('div', { style: 'margin-top:16px' });
    const btn = el('button', {
      type: 'button', class: 'fc-primary', id: 'fcStartBtn',
      disabled: !state.files.length || !state.engineOk || !readToken() || state.uploading > 0,
      onclick: startConvert
    }, `${ICON.play}<span>${state.uploading ? '上传中…' : '开始转换'}</span>`);
    wrap.appendChild(btn);

    const meta = el('div', {
      class: 'fc-file-meta', id: 'fcFileCount',
      style: 'margin-top:8px;text-align:center'
    }, state.files.length ? `已选 ${state.files.length} 个` : '');
    wrap.appendChild(meta);

    wrap.appendChild(el('div', {
      class: 'fc-note'
    }, `${ICON.shield}<span>文件只在本机临时目录处理，转换完成或取消后立即删除</span>`));
    return wrap;
  }

  /* ============================================================
     任务列表
     ============================================================ */
  function renderJobs() {
    const wrap = el('div', { class: 'fc-jobs' });
    const head = el('div', {
      style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:10px'
    });
    head.append(
      el('span', { class: 'fc-card-title', text: '转换进度' }),
      el('div', { class: 'fc-stats', id: 'fcStats' })
    );
    wrap.appendChild(head);

    const list = el('div', { id: 'fcJobList' });
    wrap.appendChild(list);
    renderJobList(list);
    updateStats();
    return wrap;
  }

  function renderJobList(container) {
    container.innerHTML = '';
    if (!state.jobOrder.length) {
      container.appendChild(el('div', { class: 'fc-empty' },
        `${ICON.layers}<div>还没有转换任务</div>
         <div style="margin-top:4px;font-size:11.5px">选好文件后点「开始转换」，进度会实时显示在这里</div>`));
      return;
    }
    for (const id of state.jobOrder) {
      const job = state.jobs.get(id);
      if (job) container.appendChild(renderJobCard(job));
    }
  }

  function renderJobCard(job) {
    const card = el('div', { class: 'fc-job', 'data-status': job.status, 'data-job': job.id });
    const main = el('div', { class: 'fc-job-main' });
    const info = el('div', { class: 'fc-job-info' });
    info.append(
      el('div', { class: 'fc-job-name', text: job.label || job.id, title: job.label || '' }),
      el('div', { class: 'fc-job-sub' }, jobSubText(job))
    );
    main.append(info, el('span', { class: 'fc-status ' + job.status, text: statusText(job) }));

    if (job.status === 'running' || job.status === 'queued') {
      main.appendChild(el('button', {
        type: 'button', class: 'fc-ghost', title: '取消这个任务',
        onclick: () => cancelJob(job.id)
      }, '取消'));
    }
    if (job.status === 'done' && job.result && job.result.downloadId) {
      main.appendChild(el('button', {
        type: 'button', class: 'fc-ghost',
        onclick: () => download(job)
      }, '下载'));
    }
    if (job.status === 'failed') {
      main.appendChild(el('button', {
        type: 'button', class: 'fc-ghost', onclick: () => retryJob(job)
      }, '重试'));
    }

    card.appendChild(main);

    const bar = el('div', { class: 'fc-bar' });
    bar.appendChild(el('i', { style: `width:${job.status === 'done' ? 100 : (job.progress || 0)}%` }));
    card.appendChild(bar);

    if (job.status === 'failed' && job.error) {
      const d = window.describeError ? window.describeError(job.error.code) : null;
      const box = el('div', { class: 'fc-error' });
      box.innerHTML = d
        ? `<b>${escapeHtml(d.title)}</b><br>${escapeHtml(d.reason)}
           ${d.actions && d.actions.length ? '<ul>' + d.actions.map(a => `<li>${escapeHtml(a)}</li>`).join('') + '</ul>' : ''}`
        : `<b>转换失败</b><br>${escapeHtml(job.error.message || '请重试')}`;
      card.appendChild(box);
    }
    return card;
  }

  function jobSubText(job) {
    const parts = [];
    if (job.status === 'queued') parts.push('排队中');
    else if (job.status === 'running') parts.push(`${job.progress || 0}%${job.phase ? ' · ' + job.phase : ''}`);
    else if (job.status === 'done') {
      if (job.result && job.result.size) parts.push('产物 ' + fmtSize(job.result.size));
      if (job.result && job.result.source && job.result.source.width) {
        parts.push(`${job.result.source.width}×${job.result.source.height}`);
      }
      parts.push('已就绪，30 分钟内可下载');
    } else if (job.status === 'cancelled') parts.push('已取消');
    else parts.push('失败');
    return parts.map(p => `<span>${escapeHtml(p)}</span>`).join('');
  }

  function statusText(job) {
    return { queued: '排队', running: '转换中', done: '完成', failed: '失败', cancelled: '已取消' }[job.status] || job.status;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function updateStats() {
    const box = document.getElementById('fcStats');
    if (!box) return;
    let running = 0, done = 0, failed = 0;
    for (const j of state.jobs.values()) {
      if (j.status === 'running' || j.status === 'queued') running++;
      else if (j.status === 'done') done++;
      else if (j.status === 'failed') failed++;
    }
    box.innerHTML = `<span>进行中 <b>${running}</b></span><span>完成 <b>${done}</b></span>` +
      (failed ? `<span style="color:var(--fc-err)">失败 <b>${failed}</b></span>` : '');
  }

  /** 局部更新某个任务卡片，避免整表重绘导致进度条闪烁 */
  function upsertJob(job) {
    const isNew = !state.jobs.has(job.id);
    state.jobs.set(job.id, job);
    if (isNew) state.jobOrder.unshift(job.id);

    const list = document.getElementById('fcJobList');
    if (!list) return;
    // 空状态占位要先移除
    const empty = list.querySelector('.fc-empty');
    if (empty) empty.remove();

    const existing = list.querySelector(`[data-job="${job.id}"]`);
    const next = renderJobCard(job);
    if (existing) existing.replaceWith(next);
    else list.prepend(next);

    updateStats();
  }

  function renderFooter() {
    const f = el('div', {
      style: 'margin-top:24px;padding-top:16px;border-top:1px solid var(--fc-line);' +
        'display:flex;gap:16px;flex-wrap:wrap;font-size:11.5px;color:var(--fc-text-3)'
    });
    f.innerHTML = `
      <span>离线转换 · 不联网</span>
      <span>单文件上限：图片 512MB / 视频 8GB</span>
      <span>转换结果保留 30 分钟</span>
      <span id="fcEngineDetail"></span>`;
    return f;
  }

  /* ============================================================
     行为
     ============================================================ */
  function switchKind(kind) {
    if (state.kind === kind) return;
    state.kind = kind;
    state.files = [];
    // 切类别时目标格式必须重置：图片的 PNG 对视频无意义
    const list = (state.catalog && state.catalog[kind]) || [];
    const first = list.find(f => f.writable);
    state.target = first ? first.id : (kind === 'image' ? 'PNG' : 'MP4');
    persistPrefs();
    render();
  }

  function bindDropEvents(zone) {
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    ['dragenter', 'dragover'].forEach(ev =>
      zone.addEventListener(ev, (e) => { stop(e); zone.classList.add('over'); }));
    ['dragleave', 'dragend'].forEach(ev =>
      zone.addEventListener(ev, (e) => { stop(e); zone.classList.remove('over'); }));
    zone.addEventListener('drop', (e) => {
      stop(e);
      zone.classList.remove('over');
      const dt = e.dataTransfer;
      if (!dt) return;
      const files = Array.from(dt.files || []);
      if (!files.length) {
        toast('没有检测到文件。如果是网页里的图片，请先右键另存到本地再拖入', 'err');
        return;
      }
      addFiles(files);
    });
    zone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); zone.click(); }
    });
  }

  /** 客户端预检：只挡明显错误，真正的安全校验在服务端 */
  function addFiles(files) {
    const maxBytes = state.kind === 'image'
      ? (state.catalog ? state.catalog.limits.maxImageBytes : 512 * 1024 * 1024)
      : (state.catalog ? state.catalog.limits.maxVideoBytes : 8 * 1024 * 1024 * 1024);

    let added = 0;
    const rejected = [];

    for (const f of files) {
      if (state.files.length >= MAX_FILES) { rejected.push('一次最多 ' + MAX_FILES + ' 个文件'); break; }
      if (!f || !f.name) continue;
      if (f.size === 0) { rejected.push(`「${f.name}」是空文件`); continue; }
      if (f.size > maxBytes) {
        rejected.push(`「${f.name}」超过 ${fmtSize(maxBytes)} 上限`);
        continue;
      }
      // 明显的类型不符（浏览器给的是 MIME 猜测，仅作提示，不作安全依据）
      const mimeKind = String(f.type || '').split('/')[0];
      if (mimeKind === 'image' && state.kind === 'video') {
        rejected.push(`「${f.name}」是图片，请切换到「图片」页签`);
        continue;
      }
      if (mimeKind === 'video' && state.kind === 'image') {
        rejected.push(`「${f.name}」是视频，请切换到「视频」页签`);
        continue;
      }
      // 同名同大小去重
      if (state.files.some(x => x.name === f.name && x.size === f.size)) continue;

      state.files.push({
        file: f,
        id: 'f_' + Math.random().toString(36).slice(2, 10),
        name: f.name,
        size: f.size
      });
      added++;
    }

    refreshFileList();
    if (rejected.length) toast(rejected[0] + (rejected.length > 1 ? ` 等 ${rejected.length} 个文件` : ''), 'err', 5000);
    else if (added) toast(`已加入 ${added} 个文件`, 'ok', 1800);
  }

  async function startConvert() {
    if (!state.files.length) return;
    if (!readToken()) { toast('请通过「启动工具箱」打开，才能使用转换功能', 'err', 5000); return; }
    if (!state.engineOk) { toast('转换引擎未就绪，无法开始', 'err'); return; }

    const batch = state.files.slice();
    state.files = [];
    state.uploading = batch.length;
    refreshFileList();

    // 并行上传会让本地服务同时解 multipart，收益不大且难做进度；
    // 串行上传 + 队列并发转换，整体更快也更稳
    for (const item of batch) {
      try {
        const fd = new FormData();
        fd.append('file', item.file, item.name);
        const res = await api('/upload', {
          method: 'POST',
          headers: headers({
            'X-File-Kind': state.kind,
            'X-Target-Format': state.target,
            'X-Convert-Options': JSON.stringify(state.options)
          }),
          body: fd
        });
        state.uploading--;
        if (res && res.jobId) {
          upsertJob({
            id: res.jobId, label: item.name, kind: state.kind,
            status: 'queued', progress: 0, phase: '排队中', result: null, error: null
          });
        }
      } catch (err) {
        state.uploading--;
        const fakeId = 'local_' + Math.random().toString(36).slice(2, 10);
        upsertJob({
          id: fakeId, label: item.name, kind: state.kind,
          status: 'failed', progress: 0,
          error: { code: err.code || 'UNKNOWN', message: err.message }
        });
      }
      refreshFileList();
    }
    state.uploading = 0;
    refreshFileList();
    ensureStreaming();
  }

  async function cancelJob(id) {
    try {
      await api(`/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST', headers: headers() });
      toast('已请求取消', 'info', 1600);
    } catch (err) {
      toast(err.message || '取消失败', 'err');
    }
  }

  function retryJob(job) {
    // 重试只是重新打开选择器：原始 File 对象在上传后已被释放，
    // 无法在不重新读取文件的情况下重传（浏览器安全模型不允许）
    toast('请重新选择该文件后再转换', 'info', 3000);
    const input = root() && root().querySelector('input[type=file]');
    if (input) input.click();
  }

  async function download(job) {
    if (!job.result || !job.result.downloadId) return;
    const a = document.createElement('a');
    a.href = apiUrl('/download/' + job.result.downloadId);
    a.download = job.result.fileName || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  /* ---------------- 进度通道 ---------------- */
  function ensureStreaming() {
    if (state.sse || state.pollTimer) return;
    if (typeof EventSource === 'undefined') { startPolling(); return; }
    try {
      const es = new EventSource(apiUrl('/events'));
      state.sse = es;
      es.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch (_) { return; }
        if (msg.type === 'job' && msg.job) {
          // 只接受本页提交过的任务，避免把其他窗口的任务混进来
          if (state.jobs.has(msg.job.id) || msg.job.status === 'running' || msg.job.status === 'queued') {
            upsertJob(msg.job);
          }
        }
      };
      es.onerror = () => {
        // 断线后回落到轮询，并保留 SSE 以便浏览器自动重连
        if (!state.pollTimer) startPolling();
      };
    } catch (_) {
      startPolling();
    }
  }

  function startPolling() {
    if (state.pollTimer) return;
    state.pollTimer = setInterval(async () => {
      try {
        const data = await api('/jobs');
        if (!data || !Array.isArray(data.jobs)) return;
        for (const j of data.jobs) {
          if (state.jobs.has(j.id)) upsertJob(j);
        }
        // 全部结束就停止轮询，省电
        const active = data.jobs.some(j => j.status === 'queued' || j.status === 'running');
        if (!active && state.pollTimer) {
          clearInterval(state.pollTimer);
          state.pollTimer = null;
        }
      } catch (_) { /* 网络抖动时静默，下次再试 */ }
    }, 2000);
  }

  /* ---------------- 主题与偏好 ---------------- */
  function applyTheme() {
    const host = root();
    if (!host) return;
    host.setAttribute('data-theme', state.theme);
    host.setAttribute('data-accent', state.accent);
    // 深色模式要把外层 section 一起刷深，否则卡片周围会留一圈白底
    const panel = document.getElementById('panel-format');
    if (panel) panel.classList.toggle('fc-dark', state.theme === 'dark');
    render();
  }

  function persistPrefs() {
    try {
      localStorage.setItem('toolbox.fc.prefs', JSON.stringify({
        theme: state.theme, accent: state.accent,
        target: state.target, options: state.options
      }));
    } catch (_) { /* 隐私模式下 localStorage 可能不可用 */ }
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem('toolbox.fc.prefs');
      if (!raw) return;
      const p = JSON.parse(raw);
      if (p.theme === 'dark' || p.theme === 'light') state.theme = p.theme;
      if (['indigo', 'teal', 'amber'].includes(p.accent)) state.accent = p.accent;
      if (p.options && typeof p.options === 'object') {
        Object.assign(state.options, {
          quality: clamp(p.options.quality, 40, 100, 88),
          maxDimension: clamp(p.options.maxDimension, 0, 7680, 0),
          mute: !!p.options.mute,
          crf: clamp(p.options.crf, 16, 34, 23)
        });
      }
      // 跟随系统深色偏好（仅当用户没手动选过时）
      if (!raw) {
        state.theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
    } catch (_) { }
  }

  function clamp(v, min, max, dflt) {
    const n = Number(v);
    if (!Number.isFinite(n)) return dflt;
    return Math.max(min, Math.min(max, n));
  }

  /* ---------------- 初始化 ---------------- */
  async function init() {
    const host = root();
    if (!host) return;

    loadPrefs();
    // 首次加载时若系统是深色且用户没存过偏好，跟随系统
    try {
      if (!localStorage.getItem('toolbox.fc.prefs') &&
        window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        state.theme = 'dark';
      }
    } catch (_) { }

    render();

    // 拿格式清单 + 引擎状态；失败也要把界面渲染出来（用内置兜底列表）
    try {
      const [formats, health] = await Promise.all([
        api('/formats'),
        api('/health')
      ]);
      state.catalog = formats;
      state.engineOk = !!(health && health.engine && health.engine.ok);
      if (!state.target || !(state.catalog[state.kind] || []).some(f => f.id === state.target && f.writable)) {
        const first = (state.catalog[state.kind] || []).find(f => f.writable);
        if (first) state.target = first.id;
      }
      const detail = document.getElementById('fcEngineDetail');
      if (detail && health && health.engine) {
        detail.textContent = health.engine.ok ? '引擎：ImageMagick + FFmpeg 已加载' : '引擎缺失：' + (health.engine.missing || []).join('、');
      }
    } catch (err) {
      state.engineOk = false;
      if (err.code !== 'NETWORK') console.warn('[格式转换] 初始化失败：', err);
    }

    render();

    // 粘贴图片：Ctrl+V 直接把剪贴板里的图片加进列表
    document.addEventListener('paste', (e) => {
      if (state.kind !== 'image') return;
      const items = (e.clipboardData && e.clipboardData.items) || [];
      const files = [];
      for (const it of items) {
        if (it.kind === 'file' && it.type.startsWith('image/')) {
          const f = it.getAsFile();
          if (f) files.push(new File([f], f.name || ('粘贴图片_' + Date.now() + '.png'), { type: f.type }));
        }
      }
      if (files.length) { addFiles(files); e.preventDefault(); }
    });

    // 页面卸载时关掉 SSE，避免服务端积累死连接
    window.addEventListener('beforeunload', () => {
      if (state.sse) { try { state.sse.close(); } catch (_) { } state.sse = null; }
      if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
    });
  }

  return { init, state };
})();

if (typeof window !== 'undefined') {
  window.FormatConvert = FormatConvert;
}
