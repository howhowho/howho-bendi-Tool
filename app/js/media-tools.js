/* ============================================================
   媒体处理（app/js/media-tools.js）
   ------------------------------------------------------------
   18 个基于 FFmpeg / ImageMagick 的操作型工具：
   视频压缩、合并、去音轨、转 GIF、加水印、提取音频、
   音频转码/压缩、音视频合并，以及图片黑白、加边距、圆形裁剪、
   换背景色、JFIF、证件照排版、涂黑遮挡、占位图、旋转翻转。

   为什么参数表写在前端：
     这些控件（滑块、下拉、颜色）本身就是展示层的事，放前端能立即联动；
     服务端只负责校验与执行（engine/ops.js 里对每个数值都做了 clamp）。

   为什么不复用 format-convert.js：
     那个模块的状态机是"单文件 → 目标格式"，这里是"多文件 + 一组参数"，
     硬塞进去会让两边都难维护。共用的是后端队列与下载通道。
   ============================================================ */
'use strict';

const MediaTools = (() => {
  const API = '/api/convert';

  /* ---------------- 参数表（每个操作的界面控件） ---------------- */
  const P = {
    number: (key, label, min, max, step, dflt, hint) => ({ type: 'number', key, label, min, max, step, dflt, hint }),
    select: (key, label, options, dflt, hint) => ({ type: 'select', key, label, options, dflt, hint }),
    color: (key, label, dflt, hint) => ({ type: 'color', key, label, dflt, hint }),
    text: (key, label, dflt, hint, max) => ({ type: 'text', key, label, dflt, hint, max: max || 80 }),
    check: (key, label, dflt, hint) => ({ type: 'check', key, label, dflt, hint })
  };

  const OP_UI = {
    'video-compress': {
      out: 'mp4', accept: 'video',
      params: [
        P.select('crf', '质量', [['20', '高（文件大）'], ['26', '标准（推荐）'], ['30', '小（画质一般）'], ['34', '极小']], '26'),
        P.select('maxDimension', '最长边', [['0', '保持原始尺寸'], ['1080', '1080p'], ['720', '720p'], ['480', '480p']], '0', '数值越小体积越小')
      ]
    },
    'video-remove-audio': {
      out: 'mp4', accept: 'video',
      params: [P.check('copyVideo', '直接复制画面（快、无损）', true, '取消勾选则重新编码，可修复部分兼容性问题')]
    },
    'video-to-gif': {
      out: 'gif', accept: 'video',
      params: [
        P.number('start', '开始时间（秒）', 0, 86400, 0.5, 0),
        P.number('duration', '时长（秒）', 0.2, 60, 0.5, 5, '最长 60 秒'),
        P.number('fps', '帧率', 5, 30, 1, 12, '越高越流畅，体积也越大'),
        P.number('width', '宽度（像素）', 120, 960, 20, 480)
      ]
    },
    'video-watermark': {
      out: 'mp4', accept: 'video',
      params: [
        P.text('text', '水印文字', '内部资料 请勿外传', '支持中文', 60),
        P.select('position', '位置', [['br', '右下'], ['bl', '左下'], ['tr', '右上'], ['tl', '左上'], ['center', '居中']], 'br'),
        P.number('fontSize', '字号', 12, 120, 2, 32),
        P.number('opacity', '不透明度', 0.05, 1, 0.05, 0.6),
        P.color('color', '颜色', '#FFFFFF')
      ]
    },
    'video-merge': {
      out: 'mp4', accept: 'video', multiple: true,
      params: [
        P.select('size', '统一分辨率', [['', '按第一个视频'], ['1920x1080', '1920×1080'], ['1280x720', '1280×720'], ['854x480', '854×480']], '1280x720', '不同分辨率的视频拼接必须统一尺寸')
      ]
    },
    'audio-extract': {
      out: 'mp3', accept: 'video',
      params: [
        P.select('format', '输出格式', [['mp3', 'MP3'], ['wav', 'WAV 无损'], ['ogg', 'OGG'], ['aac', 'AAC'], ['flac', 'FLAC']], 'mp3'),
        P.number('bitrate', '码率（kbps）', 64, 320, 32, 192, '仅 MP3/AAC 有效')
      ]
    },
    'audio-convert': {
      out: 'mp3', accept: 'audio',
      params: [
        P.select('format', '目标格式', [['mp3', 'MP3'], ['wav', 'WAV'], ['ogg', 'OGG'], ['aac', 'AAC'], ['flac', 'FLAC'], ['m4a', 'M4A']], 'mp3'),
        P.number('bitrate', '码率（kbps）', 64, 320, 32, 192)
      ]
    },
    'audio-compress': {
      out: 'mp3', accept: 'audio',
      params: [
        P.number('bitrate', '码率（kbps）', 32, 192, 16, 96, '语音 64 足够，音乐建议 128'),
        P.check('mono', '转成单声道', false, '体积再减半，适合会议录音')
      ]
    },
    'audio-video-merge': {
      out: 'mp4', accept: 'video', multiple: true, order: '先视频，后音频',
      params: []
    },
    'img-grayscale': {
      out: 'png', accept: 'image',
      params: [P.select('tone', '色调', [['gray', '中性灰'], ['sepia', '棕褐（复古）'], ['saturate0', '去饱和']], 'gray')]
    },
    'img-expand': {
      out: 'png', accept: 'image',
      params: [
        P.number('margin', '边距（像素）', 0, 2000, 4, 40),
        P.color('color', '边框颜色', '#FFFFFF')
      ]
    },
    'img-circle-crop': {
      out: 'png', accept: 'image',
      params: [P.number('size', '输出边长（像素）', 32, 4096, 32, 512)]
    },
    'img-bgcolor': {
      out: 'png', accept: 'image',
      params: [
        P.select('mode', '方式', [['fill-alpha', '给透明区域填底色'], ['replace-white', '把白底替换成彩色']], 'fill-alpha'),
        P.color('color', '颜色', '#FFFFFF'),
        P.number('tolerance', '容差（%）', 0, 100, 1, 12, '仅"替换白底"有效')
      ]
    },
    'img-jfif': {
      out: 'jpg', accept: 'image',
      params: [P.number('quality', '质量', 40, 100, 5, 90)]
    },
    'img-id-photo': {
      out: 'png', accept: 'image',
      params: [
        P.select('spec', '规格', [['1inch', '一寸 25×35mm'], ['2inch', '二寸 35×49mm'], ['passport', '护照 33×48mm']], '1inch'),
        P.number('count', '张数', 1, 8, 1, 8, '按 4 张一行排列'),
        P.number('gap', '间距（像素）', 0, 60, 2, 20)
      ]
    },
    'img-redact': {
      out: 'png', accept: 'image',
      params: [
        P.select('mode', '方式', [['black', '纯色涂黑'], ['mosaic', '马赛克'], ['blur', '模糊']], 'black'),
        P.number('x', '区域 X', 0, 20000, 1, 0),
        P.number('y', '区域 Y', 0, 20000, 1, 0),
        P.number('w', '区域宽', 1, 20000, 1, 100),
        P.number('h', '区域高', 1, 20000, 1, 40),
        P.number('block', '马赛克粒度', 2, 64, 1, 10, '仅"马赛克"有效')
      ]
    },
    'img-placeholder': {
      out: 'png', accept: 'image', optionalInput: true,
      params: [
        P.number('width', '宽（像素）', 16, 8192, 1, 800),
        P.number('height', '高（像素）', 16, 8192, 1, 600),
        P.color('color', '底色', '#EEF1FD'),
        P.select('style', '样式', [['solid', '纯色'], ['grid', '网格']], 'grid'),
        P.number('step', '网格间距', 8, 400, 1, 40),
        P.text('text', '文字', '', '可留空', 60)
      ]
    },
    'img-orient': {
      out: 'png', accept: 'image',
      params: [P.select('action', '操作', [
        ['rotate90', '顺时针 90°'], ['rotate180', '旋转 180°'], ['rotate270', '逆时针 90°'],
        ['flipH', '水平翻转'], ['flipV', '垂直翻转']
      ], 'rotate90')]
    }
  };

  /* ---------------- 状态 ---------------- */
  const state = {
    ops: [],
    current: 'video-compress',
    files: [],
    params: {},
    theme: 'light',
    busy: false,
    job: null,
    pollTimer: null,
    error: ''
  };

  /* ---------------- 工具函数 ---------------- */
  function el(tag, attrs) {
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
    for (let i = 2; i < arguments.length; i++) {
      const c = arguments[i];
      if (c == null) continue;
      if (typeof c === 'string') n.insertAdjacentHTML('beforeend', c);
      else n.appendChild(c);
    }
    return n;
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtSize(b) {
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0, v = b;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(1)) + ' ' + u[i];
  }
  function readToken() {
    const m = document.querySelector('meta[name="toolbox-token"]');
    return m ? m.content : '';
  }
  function toast(msg, kind, ms) {
    let box = document.getElementById('mtToast');
    if (!box) {
      box = el('div', { id: 'mtToast', style: 'position:fixed;left:50%;bottom:32px;transform:translateX(-50%);z-index:9999;padding:10px 18px;border-radius:10px;font-size:13px;font-family:inherit;box-shadow:0 6px 20px rgba(0,0,0,.18);transition:opacity .2s' });
      document.body.appendChild(box);
    }
    box.textContent = msg;
    box.style.background = kind === 'err' ? '#c62f2f' : '#131720';
    box.style.color = '#fff';
    box.style.opacity = '1';
    clearTimeout(box._t);
    box._t = setTimeout(() => { box.style.opacity = '0'; }, ms || 2200);
  }

  /* ---------------- 渲染 ---------------- */
  function root() { return document.getElementById('mtRoot'); }

  function render() {
    const host = root();
    if (!host) return;
    host.innerHTML = '';
    host.setAttribute('data-theme', state.theme);
    host.appendChild(renderHead());

    if (!state.ops.length) {
      host.appendChild(el('div', { class: 'dt-empty', text: '正在读取可用的处理工具…' }));
      loadOps().then(render).catch((e) => {
        host.appendChild(el('div', { class: 'dt-out err', text: '读取失败：' + e.message }));
      });
      return;
    }

    const layout = el('div', { class: 'dt-layout' });
    layout.append(renderNav(), renderWork());
    host.appendChild(layout);
  }

  function renderHead() {
    const head = el('div', { class: 'dt-head' });
    const left = el('div');
    left.append(
      el('h2', { class: 'dt-title', text: '音视频与图片处理' }),
      el('p', { class: 'dt-sub', text: '压缩 · 合并 · 去音轨 · 提取音频 · 转 GIF · 加水印 · 抠底色 · 证件照排版' })
    );
    const tools = el('div', { style: 'display:flex;gap:8px' });
    tools.appendChild(el('button', {
      type: 'button', class: 'dt-btn',
      onclick: () => {
        state.theme = state.theme === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem('toolbox.mt.theme', state.theme); } catch (_) { }
        render();
      }
    }, state.theme === 'dark' ? uiIcon('sun', 'dt-ic') + '浅色' : uiIcon('moon', 'dt-ic') + '深色'));
    head.append(left, tools);
    return head;
  }

  const GROUPS = [
    { key: 'video', label: '视频' },
    { key: 'audio', label: '音频' },
    { key: 'image', label: '图片' }
  ];

  function renderNav() {
    const nav = el('nav', { class: 'dt-nav' });
    for (const g of GROUPS) {
      const list = state.ops.filter(o => o.kind === g.key || (g.key === 'video' && o.kind === 'mixed'));
      if (!list.length) continue;
      nav.appendChild(el('div', { class: 'dt-group', text: g.label }));
      for (const o of list) {
        nav.appendChild(el('button', {
          type: 'button',
          'aria-current': state.current === o.id ? 'true' : 'false',
          html: `<span>${esc(o.label)}</span>`,
          onclick: () => {
            if (state.busy) { toast('正在处理中，请稍候'); return; }
            state.current = o.id;
            state.files = [];
            state.params = defaultParams(o.id);
            state.job = null;
            state.error = '';
            render();
          }
        }));
      }
    }
    return nav;
  }

  function defaultParams(opId) {
    const spec = OP_UI[opId];
    const out = {};
    if (!spec) return out;
    for (const p of spec.params) out[p.key] = p.dflt;
    return out;
  }

  function currentSpec() {
    const op = state.ops.find(o => o.id === state.current);
    const ui = OP_UI[state.current] || { out: 'bin', accept: 'video', params: [] };
    return { op, ui };
  }

  function renderWork() {
    const { op, ui } = currentSpec();
    const work = el('div', { class: 'dt-work' });
    work.appendChild(el('div', {
      class: 'dt-work-head',
      html: `<div class="dt-work-title">${esc(op ? op.label : state.current)}</div>` +
        `<div class="dt-work-desc">${esc(op ? op.desc : '')}</div>`
    }));

    const body = el('div', { class: 'dt-work-body' });

    // 选择文件
    const fileInput = el('input', { type: 'file', hidden: true, multiple: ui.multiple || false });
    fileInput.accept = ui.accept === 'image' ? 'image/*' : ui.accept === 'audio' ? 'audio/*' : 'video/*';
    fileInput.addEventListener('change', () => {
      addFiles([...fileInput.files]);
      fileInput.value = '';
    });

    const drop = el('div', {
      class: 'fc-drop',
      style: 'border:2px dashed var(--dt-line-strong);border-radius:12px;padding:28px;text-align:center;cursor:pointer;transition:all .15s',
      onclick: () => fileInput.click()
    },
      `<div style="opacity:.45;margin-bottom:6px">${uiIcon('upload')}</div>` +
      `<div style="font-size:13px;font-weight:600">${ui.multiple ? '选择多个文件，或拖到这里' : '选择文件，或拖到这里'}</div>` +
      `<div style="font-size:11.5px;color:var(--dt-text-3);margin-top:4px">${fileHint(ui)}</div>`
    );
    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.style.borderColor = 'var(--dt-accent)';
      drop.style.background = 'var(--dt-accent-weak)';
    });
    drop.addEventListener('dragleave', () => {
      drop.style.borderColor = 'var(--dt-line-strong)';
      drop.style.background = '';
    });
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.style.borderColor = 'var(--dt-line-strong)';
      drop.style.background = '';
      addFiles([...e.dataTransfer.files]);
    });

    body.append(fileInput, drop);

    if (op && op.multiple && ui.order) {
      body.appendChild(el('div', { class: 'dt-hint', text: '顺序要求：' + ui.order }));
    }

    // 已选文件
    if (state.files.length) {
      const list = el('div', { style: 'margin-top:12px;display:flex;flex-direction:column;gap:6px' });
      state.files.forEach((f, i) => {
        const row = el('div', {
          style: 'display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--dt-line);border-radius:8px;font-size:12.5px'
        });
        row.append(
          el('span', { style: 'color:var(--dt-text-3);font-size:11px', text: '#' + (i + 1) }),
          el('span', { style: 'flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', text: f.name, title: f.name }),
          el('span', { style: 'color:var(--dt-text-3)', text: fmtSize(f.size) }),
          el('button', {
            type: 'button', class: 'dt-btn small', text: '移除',
            onclick: () => { state.files.splice(i, 1); render(); }
          })
        );
        list.appendChild(row);
      });
      body.appendChild(list);
    }

    // 参数
    const params = el('div', { style: 'margin-top:14px' });
    for (const p of ui.params) {
      params.appendChild(renderParam(p));
    }
    if (ui.params.length) body.appendChild(params);

    // 动作
    const canRun = state.files.length > 0 && (!ui.multiple || state.files.length >= 2) && !state.busy;
    const actions = el('div', { class: 'dt-row', style: 'margin-top:16px' });
    actions.append(
      el('button', {
        type: 'button', class: 'dt-btn primary',
        disabled: !canRun,
        onclick: start
      }, state.busy ? '处理中…' : '开始处理'),
      el('button', {
        type: 'button', class: 'dt-btn',
        disabled: state.busy,
        onclick: () => { state.files = []; state.job = null; state.error = ''; render(); }
      }, '清空')
    );
    if (ui.multiple) {
      actions.appendChild(el('span', { class: 'dt-hint', text: `已选 ${state.files.length} 个（至少 2 个）` }));
    }
    body.appendChild(actions);

    // 错误
    if (state.error) {
      body.appendChild(el('div', { class: 'dt-out err', style: 'margin-top:12px', text: state.error }));
    }

    // 任务进度 / 结果
    if (state.job) body.appendChild(renderJob());

    work.appendChild(body);
    return work;
  }

  function fileHint(ui) {
    if (ui.accept === 'image') return '支持 JPG / PNG / WebP / HEIC / AVIF / PSD / TIFF / SVG 等';
    if (ui.accept === 'audio') return '支持 MP3 / WAV / OGG / AAC / FLAC / M4A';
    return '支持 MP4 / MOV / MKV / AVI / WebM / WMV / FLV 等';
  }

  function renderParam(p) {
    const wrap = el('div', { class: 'dt-field' });
    wrap.appendChild(el('div', {
      class: 'dt-label',
      html: `<span>${esc(p.label)}</span>` + (p.hint ? `<span class="hint">${esc(p.hint)}</span>` : '')
    }));

    let input;
    if (p.type === 'select') {
      input = el('select', { class: 'dt-select' });
      for (const [v, label] of p.options) {
        const opt = el('option', { value: v }, label);
        if (String(state.params[p.key]) === String(v)) opt.selected = true;
        input.appendChild(opt);
      }
      input.addEventListener('change', () => {
        state.params[p.key] = input.value;
        // 分辨率是 "1920x1080" 形式，拆成宽高交给后端
        if (p.key === 'size') {
          const m = /^(\d+)x(\d+)$/.exec(input.value);
          state.params.width = m ? Number(m[1]) : 0;
          state.params.height = m ? Number(m[2]) : 0;
        }
      });
      if (p.key === 'size') {
        const m = /^(\d+)x(\d+)$/.exec(String(state.params[p.key] || ''));
        if (m) { state.params.width = Number(m[1]); state.params.height = Number(m[2]); }
      }
    } else if (p.type === 'number') {
      input = el('input', { class: 'dt-input', type: 'number', min: p.min, max: p.max, step: p.step, value: String(state.params[p.key]) });
      input.addEventListener('input', () => { state.params[p.key] = Number(input.value); });
    } else if (p.type === 'color') {
      input = el('input', { type: 'color', value: state.params[p.key] || '#FFFFFF', style: 'width:64px;height:34px;padding:2px;border:1px solid var(--dt-line-strong);border-radius:8px;background:var(--dt-surface)' });
      input.addEventListener('input', () => { state.params[p.key] = input.value.toUpperCase(); });
    } else if (p.type === 'check') {
      input = el('input', { type: 'checkbox' });
      input.checked = !!state.params[p.key];
      input.addEventListener('change', () => { state.params[p.key] = input.checked; });
      const label = el('label', { class: 'dt-check' });
      label.append(input, el('span', { text: p.label }));
      wrap.innerHTML = '';
      wrap.appendChild(label);
      if (p.hint) wrap.appendChild(el('div', { class: 'dt-hint', text: p.hint }));
      return wrap;
    } else {
      input = el('input', { class: 'dt-input', value: state.params[p.key] || '', maxlength: String(p.max) });
      input.addEventListener('input', () => { state.params[p.key] = input.value; });
    }
    wrap.appendChild(input);
    return wrap;
  }

  function renderJob() {
    const j = state.job;
    const box = el('div', {
      style: 'margin-top:14px;padding:12px;border:1px solid var(--dt-line);border-radius:10px;background:var(--dt-surface-2)'
    });
    const statusText = {
      queued: '排队中', running: '处理中', done: '完成', failed: '失败', cancelled: '已取消'
    }[j.status] || j.status;

    const head = el('div', { style: 'display:flex;align-items:center;gap:10px;font-size:12.5px' });
    head.append(
      el('span', {
        class: 'dt-badge ' + (j.status === 'done' ? 'ok' : j.status === 'failed' ? 'err' : ''),
        text: statusText
      }),
      el('span', { style: 'flex:1;color:var(--dt-text-3)', text: (j.progress && j.progress.phase) || '' }),
      el('span', { style: 'color:var(--dt-text-3)', text: Math.round((j.progress && j.progress.percent) || 0) + '%' })
    );
    box.appendChild(head);

    const bar = el('div', { style: 'margin-top:8px;height:6px;border-radius:3px;background:var(--dt-surface-3);overflow:hidden' });
    const fill = el('div', {
      style: `height:100%;width:${Math.round((j.progress && j.progress.percent) || 0)}%;background:var(--dt-accent);transition:width .3s ease`
    });
    bar.appendChild(fill);
    box.appendChild(bar);

    if (j.status === 'done' && j.result) {
      const row = el('div', { style: 'margin-top:10px;display:flex;align-items:center;gap:10px;font-size:12.5px' });
      row.append(
        el('span', { style: 'flex:1', text: `${j.result.fileName} · ${fmtSize(j.result.size)}` }),
        el('a', {
          class: 'dt-btn primary',
          href: `${API}/download/${j.result.downloadId}`,
          download: j.result.fileName,
          style: 'text-decoration:none'
        }, '下载')
      );
      box.appendChild(row);
    }
    if (j.status === 'failed' && j.error) {
      box.appendChild(el('div', { class: 'dt-hint', style: 'color:var(--dt-err);margin-top:8px', text: describeError(j.error) }));
    }
    if (j.status === 'running' || j.status === 'queued') {
      box.appendChild(el('div', { class: 'dt-row', style: 'margin-top:8px' },
        el('button', { type: 'button', class: 'dt-btn small', text: '取消', onclick: cancelJob })));
    }
    return box;
  }

  function describeError(err) {
    const code = err.code || '';
    const map = {
      ENGINE_MISSING: '转换引擎组件缺失，请重新安装完整版（vendor 目录必须随包）。',
      CONVERT_FAILED: '处理失败。请确认文件没有损坏，或换一种参数再试。',
      TIMEOUT: '处理超时。可以先降低分辨率或缩短时长再试。',
      EMPTY_OUTPUT: '没有产生有效文件。可能是源文件缺少必要的轨道（例如视频里没有音频）。',
      FILE_TOO_LARGE: '文件超过体积上限。',
      FORMAT_UNRECOGNIZED: '无法识别文件真实格式，可能已损坏或不是受支持的媒体文件。',
      KIND_MISMATCH: '文件类型与这个工具不匹配。',
      TOO_FEW_FILES: '这个操作至少需要两个文件。',
      NO_TEMP_DIR: '没有可写的临时目录，请清理磁盘后重试。',
      ABORTED: '已取消。'
    };
    let msg = map[code] || (err.message || '处理失败');
    if (err.detail && err.detail.hint === 'FONT_MISSING') {
      msg += '（缺少中文字体，已经自动尝试系统字体；如果仍然失败，请把水印文字改成英文）';
    }
    if (err.detail && err.detail.stderr) {
      msg += '\n\n技术细节：' + String(err.detail.stderr).slice(-400);
    }
    return msg;
  }

  /* ---------------- 交互 ---------------- */
  function addFiles(files) {
    const { ui } = currentSpec();
    const max = ui.multiple ? 12 : 1;
    for (const f of files) {
      if (state.files.length >= max) {
        toast(`最多 ${max} 个文件`, 'err');
        break;
      }
      // 同名同大小视为重复，避免手滑拖两次
      if (state.files.some(x => x.name === f.name && x.size === f.size)) continue;
      state.files.push(f);
    }
    render();
  }

  async function start() {
    const { ui } = currentSpec();
    if (!state.files.length) return;
    state.busy = true;
    state.error = '';
    state.job = { status: 'queued', progress: { percent: 0, phase: '上传中' } };
    render();

    try {
      const form = new FormData();
      for (const f of state.files) form.append('files', f, f.name);

      // 只提交该操作认识的参数，避免把无关键透传给引擎
      const allowed = {};
      for (const p of ui.params) allowed[p.key] = state.params[p.key];
      if (state.current === 'video-merge') {
        allowed.width = state.params.width || 0;
        allowed.height = state.params.height || 0;
      }

      // 参数放表单字段而不是 HTTP 头：头只能承载 Latin-1，
      // 中文水印/占位图文字放进头会让 fetch 直接抛 ByteString 异常。
      form.append('params', JSON.stringify(allowed));

      const res = await fetch(`${API}/op`, {
        method: 'POST',
        headers: {
          'X-Toolbox-Token': readToken(),
          'X-Op': state.current,
          'X-Target-Ext': ui.out
        },
        body: form
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw Object.assign(new Error(data.message || '提交失败'), { code: data.error, detail: data.detail });
      }
      state.job = { status: 'queued', progress: { percent: 5, phase: '排队中' }, id: data.jobId };
      render();
      pollJob(data.jobId);
    } catch (e) {
      state.busy = false;
      state.job = null;
      state.error = describeError(e);
      render();
    }
  }

  function pollJob(id) {
    clearTimeout(state.pollTimer);
    const tick = async () => {
      try {
        const res = await fetch(`${API}/jobs/${id}`);
        if (!res.ok) throw new Error('任务状态读取失败');
        const { job } = await res.json();
        const wasDone = state.job && state.job.status === 'done';
        state.job = job;
        if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') {
          state.busy = false;
          render();
          if (job.status === 'done' && !wasDone) toast('处理完成');
          return;
        }
        render();
        state.pollTimer = setTimeout(tick, 400);
      } catch (e) {
        state.busy = false;
        state.error = '读取进度失败：' + e.message;
        render();
      }
    };
    tick();
  }

  async function cancelJob() {
    if (!state.job || !state.job.id) return;
    try {
      await fetch(`${API}/jobs/${state.job.id}/cancel`, {
        method: 'POST',
        headers: { 'X-Toolbox-Token': readToken() }
      });
    } catch (_) { }
  }

  /* ---------------- 启动 ---------------- */
  async function loadOps() {
    const res = await fetch(`${API}/ops`, { headers: { 'X-Toolbox-Token': readToken() } });
    if (!res.ok) throw new Error('服务未就绪（' + res.status + '）');
    const data = await res.json();
    state.ops = data.ops || [];
  }

  function init() {
    try {
      const saved = localStorage.getItem('toolbox.mt.theme');
      if (saved === 'dark' || saved === 'light') state.theme = saved;
    } catch (_) { }
    state.params = defaultParams(state.current);
    render();
    loadOps().then(() => {
      if (!state.ops.find(o => o.id === state.current) && state.ops.length) {
        state.current = state.ops[0].id;
        state.params = defaultParams(state.current);
      }
      render();
    }).catch(() => { render(); });
  }

  return { init, state, OP_UI };
})();

if (typeof window !== 'undefined') window.MediaTools = MediaTools;
