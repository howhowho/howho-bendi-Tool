/* ============================================================
   模块：万能转换中心（ConvertCenter）
   ------------------------------------------------------------
   界面层。视觉语言参考 "Features 01 Halo"：
   暖白底 #F9F9F6 / 深墨绿 #011E1E / 强调青绿 #024F47 / 青柠 #E4F0C6，
   单开手风琴 + 胶囊按钮 + 24px 大圆角 + 200~300ms 柔和过渡。
   本模块自建 DOM，不改动工具箱里任何已有模块与样式。
   ============================================================ */
'use strict';

const ConvertCenter = (() => {

  /* ============================================================
     0. 图标（内联 SVG，风格对齐 lucide：24×24、stroke 1.5~2）
     ============================================================ */
  const ic = (inner, vb) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb || 24} ${vb || 24}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  const ICON = {
    zap: ic('<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>'),
    target: ic('<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>'),
    scale: ic('<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>'),
    moon: ic('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>'),
    shield: ic('<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>'),
    chev: ic('<path d="m6 9 6 6 6-6"/>'),
    right: ic('<path d="m9 18 6-6-6-6"/>'),
    close: ic('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
    mic: ic('<path d="M12 19v3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M8 22h8"/>'),
    filepen: ic('<path d="M12.5 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h7l5 5v3.5"/><path d="M16 19l4.5-4.5a2.12 2.12 0 0 1 3 3L19 22h-3z"/>'),
    scantext: ic('<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8h10"/><path d="M7 12h10"/><path d="M7 16h6"/>'),
    rotate: ic('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>'),
    sliders: ic('<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M1.5 14h5"/><path d="M9.5 8h5"/><path d="M17.5 16h5"/>'),
    eraser: ic('<path d="m7 21-4.3-4.3a1.9 1.9 0 0 1 0-2.7l8.6-8.6a1.9 1.9 0 0 1 2.7 0l4.6 4.6a1.9 1.9 0 0 1 0 2.7L13 21"/><path d="M22 21H7"/><path d="m5 11 8 8"/>'),
    droplet: ic('<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/><path d="m3 3 18 18"/>'),
    sparkles: ic('<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/><path d="M5 3v4"/><path d="M19 17v4"/><path d="M3 5h4"/><path d="M17 19h4"/>'),
    images: ic('<path d="M18 22H4a2 2 0 0 1-2-2V6"/><path d="M22 4v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2Z"/><circle cx="15" cy="8" r="1.4"/>'),
    folder: ic('<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9L9.6 3.9A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>'),
    arrow: `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44" fill="none"><rect width="44" height="44" rx="22" fill="#E4F0C6"/><path d="M17 27.5L26.5 18M26.5 18V26M26.5 18H18.5" stroke="#024F47" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  };

  /* ============================================================
     1. 通用小工具
     ============================================================ */
  function el(tag, attrs, html) {
    const n = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] != null) n.setAttribute(k, attrs[k]);
    }
    if (html != null) n.innerHTML = html;
    return n;
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const cvBlob = (cv, type, q) => canvasToBlob(cv, type, q);
  async function blobToImageWrap(blob) {
    const url = URL.createObjectURL(blob);
    const wrap = el('div', { class: 'hx-preview-wrap' });
    const img = el('img', { class: 'hx-preview' });
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    wrap.appendChild(img);
    return wrap;
  }
  function ocrLang(v) { return v === 'eng' ? 'eng' : v === 'chi_sim' ? 'chi_sim' : 'chi_sim+eng'; }

  /** 把 OCR 的行结构转成表格行（按 x 间隙切列） */
  function ocrLinesToRows(lines, gapFactor) {
    const rows = [];
    const gf = gapFactor == null ? 1.6 : gapFactor;
    (lines || []).forEach(l => {
      const ws = l.words || [];
      if (!ws.length) return;
      const hSum = ws.reduce((a, w) => a + (w.bbox.y1 - w.bbox.y0), 0);
      const cSum = ws.reduce((a, w) => a + Math.max(1, w.text.length), 0);
      const avg = cSum ? hSum / cSum : 10;
      const cells = [];
      let buf = '';
      let prev = null;
      ws.forEach(w => {
        if (prev) {
          const gap = w.bbox.x0 - prev.bbox.x1;
          if (gap > avg * gf) { cells.push(buf.trim()); buf = ''; }
          else buf += ' ';
        }
        buf += w.text;
        prev = w;
      });
      cells.push(buf.trim());
      if (cells.some(c => c !== '')) rows.push(cells);
    });
    return rows;
  }

  /* ============================================================
     2. 工作台外壳
     ============================================================ */
  let SHEET = null;         // 当前浮层
  let CURRENT = null;       // 当前工具上下文
  let ESC_HANDLER = null;   // 当前浮层的 ESC 监听（关闭时必须摘掉，避免累积）
  let HERO_TRIM = true;     // 主页「自动裁剪白边」开关，作为各工具 trim 选项的默认值

  function closeSheet() {
    if (ESC_HANDLER) { document.removeEventListener('keydown', ESC_HANDLER); ESC_HANDLER = null; }
    const old = SHEET;
    SHEET = null;
    if (CURRENT && CURRENT.cleanup) { try { CURRENT.cleanup(); } catch (_) { } }
    CURRENT = null;
    document.body.style.overflow = '';
    if (old) {
      old.classList.remove('open');
      // 等淡出动画结束再把节点摘掉，避免浮层在文档里越积越多
      setTimeout(() => { if (old.parentNode) old.parentNode.removeChild(old); }, 240);
    }
  }

  function buildField(f) {
    const wrap = el('div', { class: f.type === 'check' ? 'hx-check' : 'hx-field' });
    if (f.type === 'check') {
      const inp = el('input', { type: 'checkbox', 'data-opt': f.id });
      if (f.value) inp.checked = true;
      wrap.append(inp, el('span', { text: f.label }));
      return wrap;
    }
    wrap.appendChild(el('label', { text: f.label }));
    if (f.type === 'select') {
      const s = el('select', { 'data-opt': f.id });
      (f.options || []).forEach(([v, t]) => {
        const o = el('option', { value: v, text: t });
        if (String(f.value) === String(v)) o.selected = true;
        s.appendChild(o);
      });
      wrap.appendChild(s);
    } else if (f.type === 'range') {
      const inp = el('input', { type: 'range', 'data-opt': f.id, min: f.min, max: f.max, step: f.step || 1, value: f.value });
      const val = el('span', { style: 'font-size:12px;color:#8b95a5', text: f.value + (f.suffix || '') });
      inp.addEventListener('input', () => { val.textContent = inp.value + (f.suffix || ''); });
      const row = el('div', { style: 'display:flex;align-items:center;gap:6px' });
      row.append(inp, val);
      wrap.appendChild(row);
    } else {
      const inp = el('input', { type: f.type || 'text', 'data-opt': f.id, value: f.value == null ? '' : f.value });
      if (f.min != null) inp.min = f.min;
      if (f.placeholder) inp.placeholder = f.placeholder;
      wrap.appendChild(inp);
    }
    if (f.hint) wrap.appendChild(el('div', { class: 'hx-note' }, f.hint));
    return wrap;
  }

  /**
   * 打开一个工具工作台
   * tool: {id,title,desc,accept,multiple,fields,note,run,runText,zipName}
   */
  function openSheet(tool, presetFiles) {
    closeSheet();
    const mask = el('div', { class: 'hx-mask' });
    const sheet = el('div', { class: 'hx-sheet' });

    const head = el('div', { class: 'hx-sheet-head' },
      `<div><h3>${escapeHtml(tool.title)}</h3><p>${tool.desc || ''}</p></div>`);
    head.appendChild(el('button', { class: 'hx-close', title: '关闭', onclick: closeSheet }, ICON.close));

    const body = el('div', { class: 'hx-sheet-body' });
    const left = el('div');
    const right = el('div');
    body.append(left, right);

    // 左侧：投放区
    const drop = el('div', { class: 'hx-drop' },
      `<div class="hx-plus">＋</div><b>点击选择文件，或拖到这里</b><span>${tool.acceptText || ''}</span>`);
    const input = el('input', { type: 'file', hidden: 'hidden' });
    input.accept = tool.accept || '*';
    if (tool.multiple !== false) input.multiple = true;
    drop.appendChild(input);

    const files = [];
    const listEl = el('ul', { class: 'hx-files' });
    const LIMIT = tool.multiple === false ? 1 : 999;
    function refresh() {
      listEl.innerHTML = '';
      files.forEach((f, i) => {
        const li = el('li');
        li.innerHTML = `<span class="nm">${escapeHtml(f.name)}</span><span class="sz">${fmtSize(f.size)}</span>`;
        const rm = el('button', { class: 'rm', title: '移除' }, '✕');
        rm.onclick = () => { files.splice(i, 1); refresh(); };
        li.appendChild(rm);
        listEl.appendChild(li);
      });
      if (files.length >= LIMIT) drop.classList.add('hx-hidden');
      else drop.classList.remove('hx-hidden');
    }
    function addFiles(fs) {
      fs.forEach(f => {
        if (tool.filter && !tool.filter(f)) { toast('跳过不支持的文件：' + f.name, 'err'); return; }
        if (tool.multiple === false) files.length = 0;
        files.push(f);
      });
      refresh();
      if (tool.autoRun && files.length) doRun();
    }
    drop.onclick = () => input.click();
    input.onchange = () => { addFiles(Array.from(input.files || [])); input.value = ''; };
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); addFiles(Array.from(e.dataTransfer.files || [])); });

    left.append(drop, listEl);

    const fieldsWrap = el('div');
    (tool.fields || []).forEach(f => fieldsWrap.appendChild(buildField(f)));
    left.appendChild(fieldsWrap);
    // 主页的「自动裁剪白边」开关联动到工具里的同名选项
    const trimBox = sheet.querySelector('[data-opt="trim"]');
    if (trimBox && trimBox.type === 'checkbox') trimBox.checked = HERO_TRIM;

    const runBtn = el('button', { class: 'hx-run' }, tool.runText || '开始处理');
    left.appendChild(runBtn);
    if (tool.note) left.appendChild(el('div', { class: 'hx-note' }, tool.note));

    // 右侧输出区
    const out = el('div', { class: 'hx-out' });
    out.innerHTML = '<div class="hx-out-h"><span>结果</span><span class="hx-out-st">等待处理</span></div><div class="hx-out-body" style="font-size:13px;color:#8b95a5">还没有开始。</div>';
    right.appendChild(out);

    const ctx = {
      files,
      tool,
      opt(id) {
        const n = sheet.querySelector('[data-opt="' + id + '"]');
        if (!n) return undefined;
        if (n.type === 'checkbox') return n.checked;
        if (n.type === 'number' || n.type === 'range') return parseFloat(n.value);
        return n.value;
      },
      set(id, v) {
        const n = sheet.querySelector('[data-opt="' + id + '"]');
        if (!n) return;
        if (n.type === 'checkbox') n.checked = !!v; else n.value = v;
      },
      outBody: () => out.querySelector('.hx-out-body'),
      outStatus: (t) => { out.querySelector('.hx-out-st').textContent = t || ''; },
      addFiles,
      clearFiles() { files.length = 0; refresh(); },
      busy(b) {
        runBtn.disabled = !!b;
        runBtn.textContent = b ? '处理中…' : (tool.runText || '开始处理');
      },
      progress(p, label) {
        let box = out.querySelector('.hx-prog');
        if (!box) {
          box = el('div', { class: 'hx-prog' },
            '<div class="hx-bar"><i></i></div><div class="hx-bar-txt" style="font-size:12px;color:#8b95a5"></div>');
          const b = ctx.outBody();
          // 只插到最前面，绝不能清空结果面板 —— 有些工具（PDF 编辑、智能消除）
          // 会在结果面板里画自己的工作界面，清空会把它们抹掉。
          b.insertBefore(box, b.firstChild);
        }
        box.querySelector('.hx-bar > i').style.width = Math.max(0, Math.min(100, p)) + '%';
        if (label != null) box.querySelector('.hx-bar-txt').textContent = label;
        ctx.outStatus('处理中 ' + Math.round(p) + '%');
      },
      message(html, bad) { ctx.outBody().innerHTML = '<div class="hx-summary' + (bad ? ' hx-bad' : '') + '">' + html + '</div>'; },
      async setEntries(entries, summary) {
        const b = ctx.outBody();
        b.innerHTML = '';
        if (summary) b.appendChild(el('div', { class: 'hx-summary' }, summary));
        if (!entries || !entries.length) { b.appendChild(el('div', { class: 'hx-note' }, '没有生成文件。')); return; }
        const ul = el('ul', { class: 'hx-reslist' });
        entries.forEach(e => {
          const li = el('li');
          li.innerHTML = `<span class="nm">${escapeHtml(e.name)}</span><span class="sz">${fmtSize(e.blob.size)}</span>`;
          const d = el('button', { class: 'hx-mini' }, '下载');
          d.onclick = () => downloadBlob(e.blob, e.name);
          li.appendChild(d);
          ul.appendChild(li);
        });
        b.appendChild(ul);
        if (entries.length > 1) {
          const all = el('button', { class: 'hx-mini', style: 'margin-top:4px' }, '全部下载（zip）');
          all.onclick = () => downloadAll(entries, (tool.zipName || '转换结果') + '.zip');
          b.appendChild(all);
        }
        ctx.outStatus('完成');
      },
      log(note) { pushLog(tool.title, note); }
    };
    CURRENT = ctx;
    /* 把"运行"挂到上下文上：转换记录等场景会直接调用 ctx.run(ctx)；
       v2.4 里上下文没有 run，导致「转换记录」弹出的面板永远是空的
       并抛 TypeError: ctx.run is not a function。 */
    ctx.run = doRun;

    async function doRun() {
      // 有的工具不需要文件（例如录音纪要），needsFiles 设为 false 即可直接进入
      if (!files.length && tool.needsFiles !== false) { toast('请先选择文件', 'err'); return; }
      ctx.busy(true);
      out.querySelector('.hx-out-body').innerHTML = '';
      try {
        await tool.run(ctx);
      } catch (e) {
        console.error(e);
        ctx.message('处理失败：' + escapeHtml(e.message || String(e)), true);
        ctx.outStatus('失败');
        toast((e.message || '处理失败'), 'err');
      } finally {
        ctx.busy(false);
      }
    }
    runBtn.onclick = doRun;

    sheet.append(head, body);
    if (tool.footer !== false) {
      sheet.appendChild(el('div', { class: 'hx-sheet-foot' },
        '全部处理都在本机浏览器里完成，文件不会上传到任何服务器。'));
    }
    mask.appendChild(sheet);
    mask.addEventListener('click', e => { if (e.target === mask) closeSheet(); });
    ESC_HANDLER = e => { if (e.key === 'Escape') closeSheet(); };
    document.addEventListener('keydown', ESC_HANDLER);

    const root = document.getElementById('ccRoot') || document.body;
    root.appendChild(mask);
    SHEET = mask;
    // Electron 的 show:false 窗口 document.hidden 可能仍报 false，而 rAF
    // 在无合成帧的窗口里又不会触发 —— 自检模式曾经因此全部"浮层没有渲染出来"。
    // 双保险：rAF（可见时正常淡入）+ 50ms 定时器兜底（幂等，最坏情况是跳过动画）。
    const armOpen = () => mask.classList.add('open');
    requestAnimationFrame(armOpen);
    setTimeout(armOpen, 50);
    document.body.style.overflow = 'hidden';

    if (presetFiles && presetFiles.length) addFiles(presetFiles);
    return ctx;
  }

  /* ============================================================
     3. 转换记录（本地保存）
     ============================================================ */
  const LOG_KEY = 'hx_convert_log_v1';
  function pushLog(tool, note) {
    try {
      const arr = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
      arr.unshift({ t: new Date().toLocaleString('zh-CN'), tool, note: note || '' });
      localStorage.setItem(LOG_KEY, JSON.stringify(arr.slice(0, 200)));
    } catch (_) { }
  }
  function readLog() {
    try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (_) { return []; }
  }
  function openLog() {
    const ctx = openSheet({
      id: 'log', title: '转换记录', desc: '只保存在这台电脑的浏览器里，不会上传。', multiple: false,
      needsFiles: false,
      acceptText: '', footer: false, fields: [], runText: '刷新记录',
      async run(c2) {
        const arr = readLog();
        const b = c2.outBody();
        b.innerHTML = '';
        if (!arr.length) { b.appendChild(el('div', { class: 'hx-note' }, '还没有转换记录。')); return; }
        const ul = el('ul', { class: 'hx-reslist' });
        arr.forEach(r => {
          const li = el('li');
          li.innerHTML = `<span class="nm">${escapeHtml(r.tool)}　<span style="color:#8b95a5">${escapeHtml(r.note || '')}</span></span><span class="sz">${escapeHtml(r.t)}</span>`;
          ul.appendChild(li);
        });
        b.appendChild(ul);
        const clr = el('button', { class: 'hx-mini', style: 'margin-top:6px' }, '清空记录');
        clr.onclick = () => { localStorage.removeItem(LOG_KEY); b.innerHTML = '<div class="hx-note">已清空。</div>'; };
        b.appendChild(clr);
      }
    });
    const drop = document.querySelector('#ccRoot .hx-drop');
    if (drop) drop.classList.add('hx-hidden');
    ctx.run(ctx);
  }

  /* ============================================================
     4. 工具定义
     ============================================================ */
  const LANG_FIELD = { type: 'select', id: 'lang', label: '识别语言', value: 'chi_sim+eng', options: [['chi_sim+eng', '中文 + 英文（推荐）'], ['chi_sim', '仅中文'], ['eng', '仅英文（最快）']] };
  const TRIM_FIELD = { type: 'check', id: 'trim', label: '自动裁剪白边', value: true };

  const TOOLS = {};

  /* ---------- PDF 转格式 ---------- */
  TOOLS.pdf2word = {
    id: 'pdf2word', title: 'PDF 转 Word', accept: '.pdf,application/pdf',
    acceptText: '支持 .pdf，可多选批量转换', zipName: 'PDF转Word',
    desc: '文字版可编辑；扫描件可开启 OCR 识别，识别后同样是可编辑文字。',
    fields: [
      { type: 'select', id: 'mode', label: '转换方式', value: 'text', options: [['text', '文字版（可编辑，推荐）'], ['layout', '版式还原（每页转图插入 Word）']] },
      { type: 'check', id: 'ocr', label: '扫描件用 OCR 识别文字（慢，需等待）', value: false },
      LANG_FIELD,
      { type: 'select', id: 'dpi', label: 'OCR 清晰度', value: '2', options: [['1.5', '快速'], ['2', '标准（推荐）'], ['3', '高清（最慢）']] }
    ],
    note: '文字版会把 PDF 文字层按标题/正文重新排版；<b>版式还原</b>则把每页转成图片插入 Word，原样保留排版但不可编辑文字。',
    async run(ctx) {
      const entries = [];
      for (let i = 0; i < ctx.files.length; i++) {
        const f = ctx.files[i];
        const base = baseName(f.name);
        const mode = ctx.opt('mode');
        let blocks;
        if (mode === 'layout') {
          const pdf = await ConvertCore.openPdf(f);
          blocks = [];
          for (let p = 1; p <= pdf.numPages; p++) {
            ctx.progress((i + p / pdf.numPages) / ctx.files.length * 100, `${f.name}：导出第 ${p}/${pdf.numPages} 页`);
            const cv = await ConvertCore.pdfPageToCanvas(pdf, p, 2);
            blocks.push({ type: 'img', src: await cvBlob(cv, 'image/png') });
            if (p < pdf.numPages) blocks.push({ type: 'pagebreak' });
          }
          await pdf.destroy();
        } else {
          const r = await ConvertCore.pdfToBlocks(f, p => ctx.progress((i + p) / ctx.files.length * 100, `${f.name}：解析 ${Math.round(p * 100)}%`));
          blocks = r.blocks;
          if (ctx.opt('ocr') && r.chars < Math.max(20, r.pages * 10)) {
            blocks = await pdfBlocksByOcr(f, ctx, i, ctx.files.length);
          }
        }
        entries.push({ name: base + '.docx', blob: await ConvertCore.makeDocx(blocks, { title: base }) });
      }
      await ctx.setEntries(entries, `已生成 ${entries.length} 个 Word 文档`);
      ctx.log(entries.map(e => e.name).join('、'));
    }
  };

  /** 扫描件 PDF → OCR → blocks */
  async function pdfBlocksByOcr(file, ctx, idx, total) {
    const pdf = await ConvertCore.openPdf(file);
    const scale = parseFloat(ctx.opt('dpi')) || 2;
    const blocks = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const cv = await ConvertCore.pdfPageToCanvas(pdf, p, scale);
      const t0 = idx / total + (p / pdf.numPages) / total;
      const res = await ConvertCore.ocr(cv, {
        lang: ocrLang(ctx.opt('lang')),
        onProgress: m => { if (m.status === 'recognizing text') ctx.progress((t0 + m.progress / total) * 100, `${file.name}：OCR 第 ${p}/${pdf.numPages} 页`); }
      });
      res.lines.forEach(l => { if (l.text.trim()) blocks.push({ type: 'p', text: l.text }); });
      if (p < pdf.numPages) blocks.push({ type: 'pagebreak' });
    }
    await pdf.destroy();
    return blocks;
  }

  TOOLS.pdf2excel = {
    id: 'pdf2excel', title: 'PDF 转 Excel', accept: '.pdf,application/pdf',
    acceptText: '支持 .pdf；按文字位置自动切分列，每页一个工作表', zipName: 'PDF转Excel',
    desc: '按文字横坐标间隙自动分列，适合表格型 PDF；扫描件可开启 OCR。',
    fields: [
      { type: 'range', id: 'gap', label: '分列灵敏度', min: 1, max: 4, step: 0.2, value: 1.6, suffix: '（越大列越少）' },
      { type: 'check', id: 'ocr', label: '扫描件用 OCR 识别（慢）', value: false },
      LANG_FIELD,
      { type: 'select', id: 'dpi', label: 'OCR 清晰度', value: '2', options: [['1.5', '快速'], ['2', '标准（推荐）'], ['3', '高清（最慢）']] }
    ],
    note: '复杂版式的 PDF 建议先用「PDF 转 Word」再手工整理；扫描件必须勾选 OCR。',
    async run(ctx) {
      const entries = [];
      for (const f of ctx.files) {
        let sheets;
        if (ctx.opt('ocr')) {
          const pdf = await ConvertCore.openPdf(f);
          sheets = [];
          const scale = parseFloat(ctx.opt('dpi')) || 2;
          for (let p = 1; p <= pdf.numPages; p++) {
            ctx.progress(p / pdf.numPages * 100, `${f.name}：OCR 第 ${p}/${pdf.numPages} 页`);
            const cv = await ConvertCore.pdfPageToCanvas(pdf, p, scale);
            const res = await ConvertCore.ocr(cv, { lang: ocrLang(ctx.opt('lang')) });
            sheets.push({ name: '第' + p + '页', rows: ocrLinesToRows(res.lines, 1.6), header: false });
          }
          await pdf.destroy();
        } else {
          const gap = ctx.opt('gap');
          if (gap && Math.abs(gap - 1.6) > 0.01) {
            const pdf = await ConvertCore.openPdf(f);
            sheets = [];
            for (let p = 1; p <= pdf.numPages; p++) {
              const { lines } = await ConvertCore.pdfPageLines(pdf, p);
              sheets.push({ name: '第' + p + '页', rows: ConvertCore.linesToTable(lines, gap), header: false });
            }
            await pdf.destroy();
          } else {
            sheets = await ConvertCore.pdfToTableSheets(f, p => ctx.progress(p * 100, `${f.name}：解析中`));
          }
        }
        entries.push({ name: baseName(f.name) + '.xlsx', blob: await ConvertCore.makeXlsx(sheets, { title: baseName(f.name) }) });
      }
      await ctx.setEntries(entries, `已生成 ${entries.length} 个 Excel 工作簿（每个 PDF 页对应一个工作表）`);
      ctx.log(entries.map(e => e.name).join('、'));
    }
  };

  TOOLS.pdf2img = {
    id: 'pdf2img', title: 'PDF 转 图片', accept: '.pdf,application/pdf',
    acceptText: '支持 .pdf，可多选', zipName: 'PDF转图片',
    desc: '把 PDF 每一页渲染成高清图片，多页自动打包成 zip。',
    fields: [
      { type: 'select', id: 'scale', label: '清晰度', value: '2', options: [['1', '标准 1×'], ['2', '清晰 2×（推荐）'], ['3', '超清 3×（较慢）'], ['4', '印刷级 4×（很慢）']] },
      { type: 'select', id: 'format', label: '图片格式', value: 'image/png', options: [['image/png', 'PNG（无损）'], ['image/jpeg', 'JPEG（体积小）']] },
      { type: 'range', id: 'quality', label: 'JPEG 质量', min: 0.4, max: 1, step: 0.05, value: 0.9 }
    ],
    async run(ctx) {
      const scale = parseFloat(ctx.opt('scale')) || 2;
      const format = ctx.opt('format');
      const ext = format === 'image/jpeg' ? 'jpg' : 'png';
      const entries = [];
      for (const f of ctx.files) {
        const pdf = await ConvertCore.openPdf(f);
        const base = baseName(f.name);
        for (let p = 1; p <= pdf.numPages; p++) {
          ctx.progress((p / pdf.numPages) * 100, `${f.name}：第 ${p}/${pdf.numPages} 页`);
          const cv = await ConvertCore.pdfPageToCanvas(pdf, p, scale);
          entries.push({ name: `${base}_p${String(p).padStart(2, '0')}.${ext}`, blob: await cvBlob(cv, format, ctx.opt('quality')) });
        }
        await pdf.destroy();
      }
      await ctx.setEntries(entries, `已导出 ${entries.length} 张图片`);
      ctx.log(`${entries.length} 张图片`);
    }
  };

  TOOLS.pdf2longimg = {
    id: 'pdf2longimg', title: 'PDF 转 长图', accept: '.pdf,application/pdf',
    acceptText: '支持 .pdf，一个 PDF 拼成一张长图', zipName: 'PDF长图',
    desc: '把 PDF 所有页面上下拼成一张长图，适合发微信 / 钉钉预览。',
    fields: [
      { type: 'select', id: 'scale', label: '清晰度', value: '1.6', options: [['1', '标准'], ['1.6', '清晰（推荐）'], ['2.2', '超清（体积大）']] },
      { type: 'number', id: 'gap', label: '页间距（像素）', value: 0 },
      { type: 'select', id: 'format', label: '输出格式', value: 'image/png', options: [['image/png', 'PNG'], ['image/jpeg', 'JPEG（体积小）']] }
    ],
    note: '页数很多时浏览器画布有上限，会自动等比缩小以保证能导出。',
    async run(ctx) {
      const scale = parseFloat(ctx.opt('scale')) || 1.6;
      const entries = [];
      for (const f of ctx.files) {
        const pdf = await ConvertCore.openPdf(f);
        const cvs = [];
        for (let p = 1; p <= pdf.numPages; p++) {
          ctx.progress((p / pdf.numPages) * 100, `${f.name}：渲染第 ${p}/${pdf.numPages} 页`);
          cvs.push(await ConvertCore.pdfPageToCanvas(pdf, p, scale));
          await new Promise(r => setTimeout(r, 0));
        }
        await pdf.destroy();
        const long = ConvertCore.stitch(cvs, { direction: 'v', gap: parseInt(ctx.opt('gap'), 10) || 0, pad: 0, bg: '#ffffff' });
        const fmt = ctx.opt('format');
        entries.push({ name: baseName(f.name) + '_长图.' + (fmt === 'image/jpeg' ? 'jpg' : 'png'), blob: await cvBlob(long, fmt, 0.9) });
      }
      await ctx.setEntries(entries, `已生成 ${entries.length} 张长图`);
      if (entries.length) ctx.outBody().appendChild(await blobToImageWrap(entries[0].blob));
      ctx.log(entries.map(e => e.name).join('、'));
    }
  };

  /* ---------- Office 文件 转格式 ---------- */
  TOOLS.word2pdf = {
    id: 'word2pdf', title: 'Word 转 PDF', accept: '.docx',
    acceptText: '支持 .docx（Word 2007 及以上）；老式 .doc 请先用 Word 另存为 .docx',
    zipName: 'Word转PDF',
    desc: '按 A4 纸重新排版导出 PDF，文字、表格与图片都保留，不需要装 Office。',
    fields: [
      { type: 'select', id: 'margin', label: '页边距', value: '20', options: [['15', '窄（15mm）'], ['20', '标准（20mm，推荐）'], ['25', '宽（25mm）']] },
      { type: 'select', id: 'fontSize', label: '正文字号', value: '12', options: [['10.5', '五号 10.5pt'], ['12', '小四 12pt（推荐）'], ['14', '四号 14pt']] },
      { type: 'range', id: 'lineHeight', label: '行距', min: 1.2, max: 2.2, step: 0.05, value: 1.55 },
      { type: 'select', id: 'quality', label: '清晰度', value: '0.88', options: [['0.75', '体积优先'], ['0.88', '均衡（推荐）'], ['0.95', '清晰优先']] }
    ],
    note: '转换原理：读取 .docx 里的文字、层级、表格与图片 → 按 A4 重新排版 → 生成 PDF。复杂版式（分栏、文本框、艺术字）可能被简化。',
    async run(ctx) {
      const entries = [];
      let pv = null;
      for (const f of ctx.files) {
        if (/\.doc$/i.test(f.name)) { toast('暂不支持老式 .doc，请先另存为 .docx：' + f.name, 'err'); continue; }
        ctx.progress(20, `${f.name}：解析文档`);
        const { blocks } = await ConvertCore.readDocx(f);
        if (!blocks.length) { toast(f.name + ' 里没有解析到内容', 'err'); continue; }
        ctx.progress(55, `${f.name}：排版`);
        const pages = await ConvertCore.layoutBlocks(blocks, {
          marginMm: parseFloat(ctx.opt('margin')) || 20,
          fontPt: parseFloat(ctx.opt('fontSize')) || 12,
          lineHeight: ctx.opt('lineHeight') || 1.55
        });
        ctx.progress(80, `${f.name}：生成 PDF（共 ${pages.length} 页）`);
        entries.push({
          name: baseName(f.name) + '.pdf',
          blob: await ConvertCore.pagesToPdf(pages, { format: 'jpeg', quality: parseFloat(ctx.opt('quality')) || 0.88 })
        });
        if (!pv) pv = await blobToImageWrap(await cvBlob(pages[0], 'image/jpeg', 0.7));
      }
      await ctx.setEntries(entries, `已生成 ${entries.length} 个 PDF`);
      if (pv) ctx.outBody().appendChild(pv);
      ctx.log(entries.map(e => e.name).join('、'));
    }
  };

  TOOLS.word2img = {
    id: 'word2img', title: 'Word 转 图片', accept: '.docx',
    acceptText: '支持 .docx', zipName: 'Word转图片', desc: '把 Word 每一页导出成图片。',
    fields: [
      { type: 'select', id: 'margin', label: '页边距', value: '20', options: [['15', '窄'], ['20', '标准'], ['25', '宽']] },
      { type: 'select', id: 'fontSize', label: '正文字号', value: '12', options: [['10.5', '五号'], ['12', '小四'], ['14', '四号']] },
      { type: 'select', id: 'format', label: '图片格式', value: 'image/png', options: [['image/png', 'PNG'], ['image/jpeg', 'JPEG']] }
    ],
    async run(ctx) {
      const entries = [];
      for (const f of ctx.files) {
        const { blocks } = await ConvertCore.readDocx(f);
        const pages = await ConvertCore.layoutBlocks(blocks, { marginMm: parseFloat(ctx.opt('margin')) || 20, fontPt: parseFloat(ctx.opt('fontSize')) || 12 });
        const fmt = ctx.opt('format');
        for (let i = 0; i < pages.length; i++) {
          ctx.progress((i + 1) / pages.length * 100, `${f.name}：第 ${i + 1}/${pages.length} 页`);
          entries.push({ name: `${baseName(f.name)}_p${String(i + 1).padStart(2, '0')}.${fmt === 'image/png' ? 'png' : 'jpg'}`, blob: await cvBlob(pages[i], fmt, 0.92) });
        }
      }
      await ctx.setEntries(entries, `已导出 ${entries.length} 张图片`);
      ctx.log(`${entries.length} 张图片`);
    }
  };

  TOOLS.excel2pdf = {
    id: 'excel2pdf', title: 'Excel 转 PDF', accept: '.xlsx,.csv',
    acceptText: '支持 .xlsx / .csv，每个工作表单独排版', zipName: 'Excel转PDF',
    desc: '把表格按 A4 排版成 PDF，自动分列、自动换行、自动分页。',
    fields: [
      { type: 'select', id: 'margin', label: '页边距', value: '15', options: [['10', '窄（10mm）'], ['15', '标准（15mm）'], ['20', '宽（20mm）']] },
      { type: 'select', id: 'orient', label: '纸张方向', value: 'v', options: [['v', '纵向 A4'], ['h', '横向 A4（列多时推荐）']] },
      { type: 'check', id: 'header', label: '首行作为表头（加粗加底色）', value: true },
      { type: 'number', id: 'maxRows', label: '最多输出行数（0 = 不限）', value: 0 }
    ],
    note: '列很多时会自动压缩列宽，建议列数较多时选「横向 A4」。',
    async run(ctx) {
      const entries = [];
      let pv = null;
      for (const f of ctx.files) {
        ctx.progress(25, `${f.name}：读取表格`);
        const { sheets } = await ConvertCore.readXlsx(f, f.name);
        const maxRows = parseInt(ctx.opt('maxRows'), 10) || 0;
        const blocks = [];
        sheets.forEach((s, i) => {
          let rows = s.rows || [];
          if (maxRows > 0) rows = rows.slice(0, maxRows);
          rows = rows.map(r => r.map(c => (c == null ? '' : String(c))));
          const cols = Math.max(0, ...rows.map(r => r.length));
          if (rows.length && rows[0].length < cols) rows[0] = rows[0].concat(new Array(cols - rows[0].length).fill(''));
          if (i > 0) blocks.push({ type: 'pagebreak' });
          if (sheets.length > 1) blocks.push({ type: 'h3', text: s.name });
          blocks.push({ type: 'table', rows, header: ctx.opt('header') !== false });
        });
        ctx.progress(70, `${f.name}：排版`);
        const pages = await ConvertCore.layoutBlocks(blocks, {
          marginMm: parseFloat(ctx.opt('margin')) || 15,
          fontPt: 11,
          lineHeight: 1.35,
          landscape: ctx.opt('orient') === 'h'
        });
        entries.push({
          name: baseName(f.name) + '.pdf',
          blob: await ConvertCore.pagesToPdf(pages, { format: 'jpeg', quality: 0.9 })
        });
        if (!pv) pv = await blobToImageWrap(await cvBlob(pages[0], 'image/jpeg', 0.7));
      }
      await ctx.setEntries(entries, `已生成 ${entries.length} 个 PDF`);
      if (pv) ctx.outBody().appendChild(pv);
      ctx.log(entries.map(e => e.name).join('、'));
    }
  };

  TOOLS.excel2img = {
    id: 'excel2img', title: 'Excel 转 图片', accept: '.xlsx,.csv',
    acceptText: '支持 .xlsx / .csv', zipName: 'Excel转图片', desc: '把表格按 A4 排版导出图片。',
    fields: [
      { type: 'check', id: 'header', label: '首行作为表头', value: true },
      { type: 'select', id: 'orient', label: '纸张方向', value: 'v', options: [['v', '纵向 A4'], ['h', '横向 A4']] },
      { type: 'select', id: 'format', label: '图片格式', value: 'image/png', options: [['image/png', 'PNG'], ['image/jpeg', 'JPEG']] }
    ],
    async run(ctx) {
      const entries = [];
      for (const f of ctx.files) {
        const { sheets } = await ConvertCore.readXlsx(f, f.name);
        const blocks = [];
        sheets.forEach((s, i) => {
          if (i > 0) blocks.push({ type: 'pagebreak' });
          if (sheets.length > 1) blocks.push({ type: 'h3', text: s.name });
          blocks.push({ type: 'table', rows: (s.rows || []).map(r => r.map(c => c == null ? '' : String(c))), header: ctx.opt('header') !== false });
        });
        const pages = await ConvertCore.layoutBlocks(blocks, { marginMm: 15, fontPt: 11, lineHeight: 1.35, landscape: ctx.opt('orient') === 'h' });
        const fmt = ctx.opt('format');
        for (let i = 0; i < pages.length; i++) {
          entries.push({ name: `${baseName(f.name)}_p${i + 1}.${fmt === 'image/png' ? 'png' : 'jpg'}`, blob: await cvBlob(pages[i], fmt, 0.92) });
        }
      }
      await ctx.setEntries(entries, `已导出 ${entries.length} 张图片`);
    }
  };

  /* ---------- 图片 转格式 ---------- */
  TOOLS.img2pdf = {
    id: 'img2pdf', title: '图片 转 PDF', accept: 'image/*',
    acceptText: '支持 JPG / PNG / WebP / BMP / GIF，可多选', zipName: '图片转PDF',
    desc: '多张图片按顺序合成 PDF，支持自动裁剪白边。',
    fields: [
      { type: 'select', id: 'pageSize', label: '纸张', value: 'fit', options: [['fit', '跟随图片尺寸（推荐）'], ['a4', 'A4 纵向'], ['a4l', 'A4 横向']] },
      { type: 'number', id: 'marginMm', label: '页边距（毫米）', value: 0 },
      { type: 'range', id: 'quality', label: 'JPEG 质量', min: 0.5, max: 1, step: 0.05, value: 0.92 },
      TRIM_FIELD,
      { type: 'text', id: 'name', label: '输出文件名', value: '合并文档' }
    ],
    async run(ctx) {
      const items = [];
      for (let i = 0; i < ctx.files.length; i++) {
        ctx.progress((i + 1) / ctx.files.length * 100, `处理第 ${i + 1}/${ctx.files.length} 张`);
        let cv = await ConvertCore.toJpegCanvas(ctx.files[i]);
        if (ctx.opt('trim')) cv = ConvertCore.autoTrim(cv, {});
        items.push({ canvas: cv });
      }
      const blob = await ConvertCore.imagesToPdf(items, {
        pageSize: ctx.opt('pageSize'), marginMm: parseFloat(ctx.opt('marginMm')) || 0, quality: ctx.opt('quality')
      });
      const name = (ctx.opt('name') || '合并文档') + '.pdf';
      await ctx.setEntries([{ name, blob }], `已合成 PDF，共 ${items.length} 页`);
      ctx.outBody().appendChild(await blobToImageWrap(await cvBlob(items[0].canvas, 'image/jpeg', 0.6)));
      ctx.log(name);
    }
  };

  TOOLS.img2word = {
    id: 'img2word', title: '图片 转 Word', accept: 'image/*',
    acceptText: '支持 JPG / PNG，可多选；扫描件、拍照的文档都能用', zipName: '图片转Word',
    desc: '可选择「识别成文字」（可编辑）或「原图嵌入」（保留原样），也可以两者都要。',
    fields: [
      { type: 'select', id: 'mode', label: '转换方式', value: 'text', options: [['text', '识别文字（可编辑）'], ['image', '原图嵌入（保排版）'], ['both', '先文字再附图']] },
      LANG_FIELD,
      { type: 'select', id: 'dpi', label: '识别精度', value: '2', options: [['1.5', '快速'], ['2', '标准（推荐）'], ['3', '高清']] },
      TRIM_FIELD,
      { type: 'check', id: 'merge', label: '多张图片合并到一个 Word', value: true }
    ],
    note: '识别出的文字会按行合成段落；表格类图片建议选「原图嵌入」，再用工具箱里的表格功能处理。',
    async run(ctx) {
      const oneFile = ctx.opt('merge') !== false;
      const groups = oneFile ? [ctx.files] : ctx.files.map(f => [f]);
      const entries = [];
      for (const group of groups) {
        const blocks = [];
        for (const f of group) {
          ctx.progress(0, `${f.name}：准备`);
          let cv = await ConvertCore.toJpegCanvas(f);
          if (ctx.opt('trim')) cv = ConvertCore.autoTrim(cv, {});
          const mode = ctx.opt('mode');
          if (mode !== 'image') {
            const res = await ConvertCore.ocr(cv, {
              lang: ocrLang(ctx.opt('lang')),
              onProgress: m => { if (m.status === 'recognizing text') ctx.progress(m.progress * 100, `${f.name}：识别中 ${Math.round(m.progress * 100)}%`); }
            });
            if (res.lines.length) {
              blocks.push({ type: 'h3', text: baseName(f.name) });
              res.lines.forEach(l => { if (l.text.trim()) blocks.push({ type: 'p', text: l.text, sizePt: 12 }); });
            } else {
              blocks.push({ type: 'p', text: '（未识别到文字：' + f.name + '）', italic: true });
            }
          }
          if (mode !== 'text') blocks.push({ type: 'img', src: await cvBlob(cv, 'image/png') });
          if (group.length > 1) blocks.push({ type: 'pagebreak' });
        }
        const base = oneFile
          ? baseName(group[0].name) + (group.length > 1 ? '_等' + group.length + '张' : '')
          : baseName(group[0].name);
        entries.push({ name: base + '.docx', blob: await ConvertCore.makeDocx(blocks, { title: base }) });
      }
      await ctx.setEntries(entries, `已生成 ${entries.length} 个 Word 文档`);
      ctx.log(entries.map(e => e.name).join('、'));
    }
  };

  TOOLS.img2excel = {
    id: 'img2excel', title: '图片 转 Excel', accept: 'image/*',
    acceptText: '支持 JPG / PNG；适合表格、对账单、清单类图片', zipName: '图片转Excel',
    desc: '识别图片里的文字，并按横向间距自动切成表格列。',
    fields: [
      LANG_FIELD,
      { type: 'select', id: 'dpi', label: '识别精度', value: '2', options: [['1.5', '快速'], ['2', '标准（推荐）'], ['3', '高清（慢）']] },
      TRIM_FIELD,
      { type: 'range', id: 'gap', label: '分列灵敏度', min: 1, max: 4, step: 0.2, value: 1.6 },
      { type: 'check', id: 'merge', label: '多张图片放在同一个工作簿（每张一个工作表）', value: true }
    ],
    async run(ctx) {
      const merge = ctx.opt('merge') !== false;
      const groups = merge ? [ctx.files] : ctx.files.map(f => [f]);
      const entries = [];
      for (const group of groups) {
        const sheets = [];
        for (const f of group) {
          let cv = await ConvertCore.toJpegCanvas(f);
          if (ctx.opt('trim')) cv = ConvertCore.autoTrim(cv, {});
          const res = await ConvertCore.ocr(cv, {
            lang: ocrLang(ctx.opt('lang')),
            onProgress: m => { if (m.status === 'recognizing text') ctx.progress(m.progress * 100, `${f.name}：识别中 ${Math.round(m.progress * 100)}%`); }
          });
          sheets.push({ name: baseName(f.name).slice(0, 28) || 'Sheet', rows: ocrLinesToRows(res.lines, ctx.opt('gap')), header: false });
        }
        const base = merge ? (group.length > 1 ? '图片表格_共' + group.length + '张' : baseName(group[0].name)) : baseName(group[0].name);
        entries.push({ name: base + '.xlsx', blob: await ConvertCore.makeXlsx(sheets, { title: base }) });
      }
      await ctx.setEntries(entries, `已生成 ${entries.length} 个 Excel 工作簿`);
      ctx.log(entries.map(e => e.name).join('、'));
    }
  };

  TOOLS.longimg = {
    id: 'longimg', title: '合并长图', accept: 'image/*',
    acceptText: '选择多张图片，按列表顺序拼接成长图', zipName: '长图',
    desc: '上下或左右拼接，可加间距、外边距、圆角、统一宽度。',
    fields: [
      { type: 'select', id: 'dir', label: '拼接方向', value: 'v', options: [['v', '上下（竖长图）'], ['h', '左右（横长图）']] },
      { type: 'number', id: 'gap', label: '图片间距（像素）', value: 8 },
      { type: 'number', id: 'pad', label: '外边距（像素）', value: 16 },
      { type: 'number', id: 'width', label: '统一宽度（像素，0 = 不统一）', value: 0 },
      { type: 'number', id: 'radius', label: '圆角（像素）', value: 0 },
      { type: 'select', id: 'bg', label: '背景色', value: '#ffffff', options: [['#ffffff', '白色'], ['#f5f5f5', '浅灰'], ['#000000', '黑色']] },
      { type: 'select', id: 'format', label: '输出格式', value: 'image/png', options: [['image/png', 'PNG'], ['image/jpeg', 'JPEG（体积小）']] }
    ],
    async run(ctx) {
      const cvs = [];
      for (let i = 0; i < ctx.files.length; i++) {
        ctx.progress((i + 1) / ctx.files.length * 100, `读取第 ${i + 1}/${ctx.files.length} 张`);
        cvs.push(await ConvertCore.toJpegCanvas(ctx.files[i]));
      }
      const out = ConvertCore.stitch(cvs, {
        direction: ctx.opt('dir') === 'h' ? 'h' : 'v',
        gap: parseInt(ctx.opt('gap'), 10) || 0,
        pad: parseInt(ctx.opt('pad'), 10) || 0,
        width: parseInt(ctx.opt('width'), 10) || 0,
        radius: parseInt(ctx.opt('radius'), 10) || 0,
        bg: ctx.opt('bg')
      });
      const fmt = ctx.opt('format');
      const name = '长图_' + Date.now() + '.' + (fmt === 'image/jpeg' ? 'jpg' : 'png');
      const blob = await cvBlob(out, fmt, 0.92);
      await ctx.setEntries([{ name, blob }], `已生成 ${out.width}×${out.height} 的长图`);
      ctx.outBody().appendChild(await blobToImageWrap(blob));
      ctx.log(name);
    }
  };

  /* ---------- 文件/图片编辑 ---------- */
  TOOLS.ocrExtract = {
    id: 'ocrExtract', title: '提取文字（OCR）', accept: 'image/*,.pdf',
    acceptText: '支持图片（JPG/PNG…）和 PDF 扫描件', zipName: '提取文字',
    desc: '把图片或扫描件里的文字识别出来，可导出 txt / Word / Markdown。',
    fields: [
      LANG_FIELD,
      { type: 'select', id: 'dpi', label: '识别精度', value: '2', options: [['1.5', '快速'], ['2', '标准（推荐）'], ['3', '高清（慢）']] },
      TRIM_FIELD,
      { type: 'check', id: 'keepLine', label: '保留原始分行', value: true },
      { type: 'select', id: 'out', label: '导出格式', value: 'txt', options: [['txt', '纯文本 .txt'], ['docx', 'Word .docx'], ['md', 'Markdown .md']] },
      { type: 'text', id: 'name', label: '输出文件名', value: '识别结果' }
    ],
    note: '识别完全在本机离线完成（中英文语言包已随工具箱一起放好，约 3.7MB）。首次识别需要加载引擎，多等几秒即可。',
    async run(ctx) {
      const chunks = [];
      for (const f of ctx.files) {
        if (ConvertCore.detectKind(f) === 'pdf') {
          const pdf = await ConvertCore.openPdf(f);
          const scale = parseFloat(ctx.opt('dpi')) || 2;
          for (let p = 1; p <= pdf.numPages; p++) {
            const cv = await ConvertCore.pdfPageToCanvas(pdf, p, scale);
            const res = await ConvertCore.ocr(cv, {
              lang: ocrLang(ctx.opt('lang')),
              onProgress: m => { if (m.status === 'recognizing text') ctx.progress(m.progress * 100, `${f.name} 第 ${p}/${pdf.numPages} 页：${Math.round(m.progress * 100)}%`); }
            });
            chunks.push({ title: `${f.name} 第 ${p} 页`, text: res.text, lines: res.lines, conf: res.confidence });
          }
          await pdf.destroy();
        } else {
          let cv = await ConvertCore.toJpegCanvas(f);
          if (ctx.opt('trim')) cv = ConvertCore.autoTrim(cv, {});
          const res = await ConvertCore.ocr(cv, {
            lang: ocrLang(ctx.opt('lang')),
            onProgress: m => { if (m.status === 'recognizing text') ctx.progress(m.progress * 100, `${f.name}：识别中 ${Math.round(m.progress * 100)}%`); }
          });
          chunks.push({ title: f.name, text: res.text, lines: res.lines, conf: res.confidence });
        }
      }
      const keepLine = ctx.opt('keepLine') !== false;
      const body = chunks.map(c => {
        const t = keepLine ? c.lines.map(l => l.text).join('\n') : c.text.replace(/\n{2,}/g, '\n');
        return chunks.length > 1 ? `【${c.title}】\n${t}` : t;
      }).join('\n\n');
      const base = ctx.opt('name') || '识别结果';
      const fmt = ctx.opt('out');
      let blob, ext;
      if (fmt === 'docx') {
        const blocks = [];
        chunks.forEach((c, i) => {
          if (chunks.length > 1) blocks.push({ type: 'h3', text: c.title });
          (keepLine ? c.lines.map(l => l.text) : c.text.split('\n')).forEach(t => { if (t.trim()) blocks.push({ type: 'p', text: t }); });
          if (i < chunks.length - 1) blocks.push({ type: 'pagebreak' });
        });
        blob = await ConvertCore.makeDocx(blocks, { title: base }); ext = 'docx';
      } else if (fmt === 'md') {
        const blocks = chunks.flatMap(c => [{ type: 'h3', text: c.title }].concat(c.lines.map(l => ({ type: 'p', text: l.text }))));
        blob = new Blob([ConvertCore.markdownFromBlocks(blocks, base)], { type: 'text/markdown;charset=utf-8' }); ext = 'md';
      } else {
        blob = new Blob([body], { type: 'text/plain;charset=utf-8' }); ext = 'txt';
      }
      const name = base + '.' + ext;
      await ctx.setEntries([{ name, blob }], `识别完成，共 ${body.replace(/\s/g, '').length} 个字符`);
      const pre = el('div', {}, escapeHtml(body.slice(0, 1500) + (body.length > 1500 ? '\n……' : '')));
      pre.style.cssText = 'white-space:pre-wrap;font-size:12.5px;line-height:1.8;background:#f7f9f7;border:1px solid #e5e4e2;border-radius:10px;padding:12px;max-height:320px;overflow:auto;margin-top:10px';
      ctx.outBody().appendChild(pre);
      ctx.log(name);
    }
  };

  TOOLS.rotateCrop = {
    id: 'rotateCrop', title: '旋转 · 裁剪', accept: 'image/*',
    acceptText: '支持 JPG / PNG / WebP', zipName: '旋转裁剪',
    desc: '旋转、翻转、按比例裁剪，也可以精确输入裁剪框像素。',
    fields: [
      { type: 'select', id: 'rotate', label: '旋转', value: '0', options: [['0', '不旋转'], ['90', '顺时针 90°'], ['180', '180°'], ['270', '逆时针 90°']] },
      { type: 'select', id: 'flip', label: '翻转', value: 'none', options: [['none', '不翻转'], ['h', '水平翻转'], ['v', '垂直翻转']] },
      { type: 'select', id: 'ratio', label: '按比例裁剪', value: 'none', options: [['none', '不裁剪'], ['1:1', '1:1 正方形'], ['4:3', '4:3'], ['3:4', '3:4'], ['16:9', '16:9'], ['9:16', '9:16'], ['2:3', '2:3']] },
      { type: 'number', id: 'cx', label: '精确裁剪：左（像素，留空=不用）', value: '' },
      { type: 'number', id: 'cy', label: '精确裁剪：上', value: '' },
      { type: 'number', id: 'cw', label: '精确裁剪：宽', value: '' },
      { type: 'number', id: 'ch', label: '精确裁剪：高', value: '' },
      { type: 'check', id: 'trim', label: '自动裁剪白边', value: false },
      { type: 'select', id: 'format', label: '输出格式', value: 'keep', options: [['keep', '保持原格式'], ['image/jpeg', 'JPEG'], ['image/png', 'PNG'], ['image/webp', 'WebP']] },
      { type: 'range', id: 'quality', label: '质量', min: 0.4, max: 1, step: 0.05, value: 0.92 }
    ],
    async run(ctx) {
      const entries = [];
      for (const f of ctx.files) {
        let cv = await ConvertCore.toJpegCanvas(f);
        if (ctx.opt('trim')) cv = ConvertCore.autoTrim(cv, {});
        const cw = parseFloat(ctx.opt('cw')), ch = parseFloat(ctx.opt('ch'));
        cv = ConvertCore.transformCanvas(cv, {
          rotate: parseInt(ctx.opt('rotate'), 10) || 0,
          flip: ctx.opt('flip'),
          ratio: ctx.opt('ratio'),
          crop: (cw > 0 && ch > 0) ? { x: parseFloat(ctx.opt('cx')) || 0, y: parseFloat(ctx.opt('cy')) || 0, w: cw, h: ch } : null
        });
        const fmt = ctx.opt('format');
        const useFmt = fmt === 'keep' ? (/\.png$/i.test(f.name) ? 'image/png' : 'image/jpeg') : fmt;
        const ext = useFmt === 'image/png' ? 'png' : useFmt === 'image/webp' ? 'webp' : 'jpg';
        entries.push({ name: `${baseName(f.name)}_处理.${ext}`, blob: await cvBlob(cv, useFmt, ctx.opt('quality')) });
      }
      await ctx.setEntries(entries, `已处理 ${entries.length} 张图片`);
      ctx.log(`${entries.length} 张`);
    }
  };

  TOOLS.smartFilter = {
    id: 'smartFilter', title: '智能滤镜', accept: 'image/*',
    acceptText: '支持 JPG / PNG；扫描件、发灰的照片都适用', zipName: '智能滤镜',
    desc: '一键增强：文档转高清黑白扫描件、照片自动色阶、去噪锐化。',
    fields: [
      { type: 'select', id: 'mode', label: '增强模式', value: 'doc', options: [['doc', '文档模式（自动去底色，变高清扫描件）'], ['photo', '照片模式（自动色阶 + 对比度）'], ['gray', '灰度（体积更小）']] },
      { type: 'range', id: 'strength', label: '文档模式强度', min: 5, max: 95, step: 5, value: 45 },
      { type: 'range', id: 'contrast', label: '照片对比度', min: 0.8, max: 2, step: 0.05, value: 1.1 },
      { type: 'check', id: 'denoise', label: '去噪（适合手机拍的文档）', value: false },
      { type: 'check', id: 'sharpen', label: '锐化文字', value: true },
      { type: 'check', id: 'keepColor', label: '保留彩色（印章、红头文件）', value: false },
      { type: 'check', id: 'trim', label: '自动裁剪白边', value: false },
      { type: 'select', id: 'format', label: '输出格式', value: 'image/jpeg', options: [['image/jpeg', 'JPEG（推荐）'], ['image/png', 'PNG']] }
    ],
    note: '「文档模式」用自适应阈值算法，能把发黄、发灰、带阴影的扫描件变成干净的黑白文件。',
    async run(ctx) {
      const entries = [];
      let pv = null;
      for (const f of ctx.files) {
        ctx.progress(30, `${f.name}：处理中`);
        let cv = await ConvertCore.toJpegCanvas(f);
        const c2 = cv.getContext('2d');
        const img = c2.getImageData(0, 0, cv.width, cv.height);
        const out = ConvertCore.autoEnhance(img, {
          mode: ctx.opt('mode'), strength: ctx.opt('strength'), contrast: ctx.opt('contrast'),
          denoise: ctx.opt('denoise'), sharpen: ctx.opt('sharpen'), keepColor: ctx.opt('keepColor')
        });
        c2.putImageData(out, 0, 0);
        if (ctx.opt('trim')) cv = ConvertCore.autoTrim(cv, {});
        const fmt = ctx.opt('format');
        entries.push({ name: `${baseName(f.name)}_增强.${fmt === 'image/png' ? 'png' : 'jpg'}`, blob: await cvBlob(cv, fmt, 0.92) });
        if (!pv) pv = await blobToImageWrap(await cvBlob(cv, 'image/jpeg', 0.7));
      }
      await ctx.setEntries(entries, `已处理 ${entries.length} 张图片`);
      if (pv) ctx.outBody().appendChild(pv);
      ctx.log(`${entries.length} 张`);
    }
  };

  TOOLS.dehand = {
    id: 'dehand', title: '去除手写', accept: 'image/*',
    acceptText: '支持 JPG / PNG；适合「印刷体 + 手写批注」的扫描件', zipName: '去除手写',
    desc: '按墨迹颜色识别手写笔迹（蓝笔 / 红笔 / 绿笔 / 铅笔），用纸张底色补上，保留印刷正文。',
    fields: [
      { type: 'check', id: 'cBlue', label: '去除蓝色笔迹', value: true },
      { type: 'check', id: 'cRed', label: '去除红色笔迹', value: true },
      { type: 'check', id: 'cGreen', label: '去除绿色笔迹', value: true },
      { type: 'check', id: 'cPurple', label: '去除紫 / 粉色笔迹', value: false },
      { type: 'check', id: 'pencil', label: '同时去除浅灰铅笔字（可能影响浅色印刷）', value: false },
      { type: 'range', id: 'strength', label: '识别强度', min: 10, max: 95, step: 5, value: 60 },
      { type: 'check', id: 'trim', label: '自动裁剪白边', value: false },
      { type: 'select', id: 'format', label: '输出格式', value: 'image/jpeg', options: [['image/jpeg', 'JPEG'], ['image/png', 'PNG']] }
    ],
    note: '原理：手写多用彩色墨水，印刷正文是中性黑。程序检出彩色墨迹像素后，用周围纸张颜色填充。黑色签字笔手写无法与印刷体区分，这种情况请改用「智能消除」手动涂抹。',
    async run(ctx) {
      const colors = [];
      if (ctx.opt('cBlue')) colors.push('blue');
      if (ctx.opt('cRed')) colors.push('red');
      if (ctx.opt('cGreen')) colors.push('green');
      if (ctx.opt('cPurple')) colors.push('purple');
      if (!colors.length && !ctx.opt('pencil')) { toast('请至少选择一种要去除的笔迹颜色', 'err'); return; }
      const entries = [];
      let pv = null;
      for (const f of ctx.files) {
        ctx.progress(30, `${f.name}：分析墨迹`);
        let cv = await ConvertCore.toJpegCanvas(f);
        const c2 = cv.getContext('2d');
        const img = c2.getImageData(0, 0, cv.width, cv.height);
        const res = ConvertCore.removeHandwriting(img, { colors, strength: ctx.opt('strength'), pickPencil: ctx.opt('pencil') });
        c2.putImageData(res.imageData, 0, 0);
        if (ctx.opt('trim')) cv = ConvertCore.autoTrim(cv, {});
        const fmt = ctx.opt('format');
        entries.push({ name: `${baseName(f.name)}_去手写.${fmt === 'image/png' ? 'png' : 'jpg'}`, blob: await cvBlob(cv, fmt, 0.92) });
        if (!pv) pv = await blobToImageWrap(await cvBlob(cv, 'image/jpeg', 0.7));
        ctx.progress(100, `${f.name}：清除 ${res.removed.toLocaleString()} 个墨迹像素`);
      }
      await ctx.setEntries(entries, `已处理 ${entries.length} 张图片`);
      if (pv) ctx.outBody().appendChild(pv);
      ctx.log(`${entries.length} 张`);
    }
  };

  TOOLS.dewm = {
    id: 'dewm', title: '去除水印', accept: 'image/*',
    acceptText: '支持 JPG / PNG；适合带浅色水印、发灰发黄的扫描件', zipName: '去除水印',
    desc: '自动算出墨色阈值，把浅色水印压成白底，同时把正文拉黑，输出干净的高清黑白件。',
    fields: [
      { type: 'select', id: 'mode', label: '力度', value: 'normal', options: [['light', '轻度（保留浅色细节）'], ['normal', '标准（推荐）'], ['strong', '强力（水印深时用）']] },
      { type: 'check', id: 'colorToo', label: '同时清除彩色水印 / 色块', value: true },
      { type: 'check', id: 'outGray', label: '输出灰度（文档推荐）', value: true },
      { type: 'check', id: 'sharpenAfter', label: '输出后锐化文字', value: false },
      { type: 'check', id: 'trim', label: '自动裁剪白边', value: false },
      { type: 'select', id: 'format', label: '输出格式', value: 'image/png', options: [['image/png', 'PNG（无损）'], ['image/jpeg', 'JPEG（体积小）']] }
    ],
    note: '原理：水印通常比正文浅。程序用 Otsu 算法在灰度直方图上自动找墨色阈值，高于阈值的像素直接变白，低于阈值的正文重新拉黑 —— 相当于一次精准的自动色阶。',
    async run(ctx) {
      const entries = [];
      let pv = null, lastInfo = null;
      for (const f of ctx.files) {
        ctx.progress(30, `${f.name}：计算阈值`);
        let cv = await ConvertCore.toJpegCanvas(f);
        const c2 = cv.getContext('2d');
        const img = c2.getImageData(0, 0, cv.width, cv.height);
        lastInfo = ConvertCore.removeWatermark(img, {
          mode: ctx.opt('mode'), colorToo: ctx.opt('colorToo'), outGray: ctx.opt('outGray')
        });
        if (ctx.opt('sharpenAfter')) {
          const sharpened = ConvertCore.autoEnhance(img, { mode: 'gray', sharpen: true, contrast: 1 });
          img.data.set(sharpened.data);
        }
        c2.putImageData(img, 0, 0);
        if (ctx.opt('trim')) cv = ConvertCore.autoTrim(cv, {});
        const fmt = ctx.opt('format');
        entries.push({ name: `${baseName(f.name)}_去水印.${fmt === 'image/png' ? 'png' : 'jpg'}`, blob: await cvBlob(cv, fmt, 0.92) });
        if (!pv) pv = await blobToImageWrap(await cvBlob(cv, 'image/jpeg', 0.7));
      }
      await ctx.setEntries(entries, `已处理 ${entries.length} 张图片${lastInfo ? '　自动阈值 ' + lastInfo.threshold + '（Otsu 参考 ' + lastInfo.otsu + '）' : ''}`);
      if (pv) ctx.outBody().appendChild(pv);
      ctx.log(`${entries.length} 张`);
    }
  };

  TOOLS.erase = {
    id: 'erase', title: '智能消除', accept: 'image/*',
    acceptText: '支持 JPG / PNG；一次处理一张（在图上涂抹要消除的东西）', multiple: false,
    desc: '用画笔画住要去掉的内容（水印、路人、杂物），程序用周边像素把它补掉。',
    fields: [
      { type: 'range', id: 'brush', label: '画笔大小', min: 8, max: 120, step: 2, value: 34 },
      { type: 'select', id: 'mode', label: '填充模式', value: 'smooth', options: [['smooth', '平滑填充（纸张、纯色背景）'], ['texture', '纹理填充（照片、复杂背景）']] },
      { type: 'range', id: 'radius', label: '取样范围', min: 4, max: 30, step: 1, value: 10 },
      { type: 'select', id: 'format', label: '输出格式', value: 'image/png', options: [['image/png', 'PNG'], ['image/jpeg', 'JPEG']] }
    ],
    note: '操作：在右侧图上按住左键涂抹 → 点「执行消除」。涂错了可以点「清除涂抹」重来。过大的图会自动缩到 2400 像素以内以保证流畅。',
    async run(ctx) {
      const f = ctx.files[0];
      const b = ctx.outBody();
      b.innerHTML = '';
      let baseCv = await ConvertCore.toJpegCanvas(f);
      const MAXPX = 2400;
      if (Math.max(baseCv.width, baseCv.height) > MAXPX) {
        const k = MAXPX / Math.max(baseCv.width, baseCv.height);
        const c = document.createElement('canvas');
        c.width = Math.round(baseCv.width * k); c.height = Math.round(baseCv.height * k);
        const cc = c.getContext('2d'); cc.imageSmoothingQuality = 'high';
        cc.drawImage(baseCv, 0, 0, c.width, c.height);
        baseCv = c;
      }
      const wrap = el('div', { class: 'hx-brush-wrap' });
      baseCv.className = 'hx-base';
      const maskCv = el('canvas', { class: 'hx-maskc' });
      maskCv.width = baseCv.width; maskCv.height = baseCv.height;
      const mctx = maskCv.getContext('2d');
      const mask = new Uint8Array(baseCv.width * baseCv.height);
      let drawing = false;
      const paint = (e) => {
        const r = maskCv.getBoundingClientRect();
        const scale = baseCv.width / (r.width || 1);
        const x = (e.clientX - r.left) * scale, y = (e.clientY - r.top) * scale;
        const rad = Math.max(3, (parseFloat(ctx.opt('brush')) || 34) / 2 * scale);
        mctx.fillStyle = 'rgba(229,72,77,.55)';
        mctx.beginPath(); mctx.arc(x, y, rad, 0, Math.PI * 2); mctx.fill();
        const x0 = Math.max(0, Math.floor(x - rad)), x1 = Math.min(baseCv.width - 1, Math.ceil(x + rad));
        const y0 = Math.max(0, Math.floor(y - rad)), y1 = Math.min(baseCv.height - 1, Math.ceil(y + rad));
        for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
          if ((xx - x) * (xx - x) + (yy - y) * (yy - y) <= rad * rad) mask[yy * baseCv.width + xx] = 1;
        }
      };
      maskCv.addEventListener('pointerdown', e => { drawing = true; try { maskCv.setPointerCapture(e.pointerId); } catch (_) { } paint(e); });
      maskCv.addEventListener('pointermove', e => { if (drawing) paint(e); });
      maskCv.addEventListener('pointerup', () => { drawing = false; });
      maskCv.addEventListener('pointerleave', () => { drawing = false; });
      wrap.append(baseCv, maskCv);

      const bar = el('div', { class: 'hx-toolbar' });
      const stat = el('span', { style: 'font-size:12px;color:#8b95a5' }, '');
      const clearBtn = el('button', { class: 'hx-mini' }, '清除涂抹');
      clearBtn.onclick = () => { mask.fill(0); mctx.clearRect(0, 0, maskCv.width, maskCv.height); stat.textContent = ''; };
      const goBtn = el('button', { class: 'hx-mini' }, '执行消除');
      bar.append(clearBtn, goBtn, stat);
      b.append(el('div', { class: 'hx-note' }, '在图上涂抹要去掉的内容，然后点「执行消除」：'), wrap, bar);

      goBtn.onclick = async () => {
        const n = mask.reduce((a, v) => a + v, 0);
        if (!n) { toast('请先在图上涂抹要消除的区域', 'err'); return; }
        goBtn.disabled = true;
        stat.textContent = '正在计算…';
        await new Promise(r => setTimeout(r, 30));
        const bctx = baseCv.getContext('2d');
        const img = bctx.getImageData(0, 0, baseCv.width, baseCv.height);
        const out = ConvertCore.inpaint(img, mask, { mode: ctx.opt('mode'), radius: ctx.opt('radius'), searchRadius: 70, iterations: 4 });
        bctx.putImageData(out.imageData, 0, 0);
        mask.fill(0); mctx.clearRect(0, 0, maskCv.width, maskCv.height);
        stat.textContent = `已消除 ${n.toLocaleString()} 个像素，用时 ${out.ms}ms`;
        goBtn.disabled = false;
        const fmt = ctx.opt('format');
        const blob = await cvBlob(baseCv, fmt, 0.93);
        const name = `${baseName(f.name)}_消除.${fmt === 'image/png' ? 'png' : 'jpg'}`;
        const old = b.querySelector('.hx-reslist');
        if (old) old.remove();
        const ul = el('ul', { class: 'hx-reslist' });
        const li = el('li');
        li.innerHTML = `<span class="nm">${escapeHtml(name)}</span><span class="sz">${fmtSize(blob.size)}</span>`;
        const d = el('button', { class: 'hx-mini' }, '下载');
        d.onclick = () => downloadBlob(blob, name);
        li.appendChild(d); ul.appendChild(li); b.appendChild(ul);
        ctx.log(name);
      };
    }
  };

  /* ---------- PDF 编辑（扫描件图内文字修改） ---------- */
  TOOLS.pdfedit = {
    id: 'pdfedit', title: 'PDF 编辑', accept: '.pdf,application/pdf',
    acceptText: '支持 .pdf（文字版、扫描件都可以）', multiple: false,
    desc: '把 PDF 页面渲染出来，识别图内文字后点击修改，导出新的 PDF，原版式完整保留。',
    fields: [
      LANG_FIELD,
      { type: 'select', id: 'scale', label: '渲染精度', value: '2', options: [['1.5', '快速'], ['2', '标准（推荐）'], ['3', '高清（慢）']] },
      { type: 'range', id: 'quality', label: '导出 JPEG 质量', min: 0.6, max: 1, step: 0.05, value: 0.9 }
    ],
    note: '操作：等待页面加载 → 点「识别本页文字」→ 图上出现绿色文字框 → 点任意文字框，在输入框里改成新内容并回车 → 点「导出新 PDF」。其余内容原样保留。',
    async run(ctx) {
      const f = ctx.files[0];
      const b = ctx.outBody();
      b.innerHTML = '<div class="hx-note">正在打开 PDF…</div>';
      const scale = parseFloat(ctx.opt('scale')) || 2;
      const pdf = await ConvertCore.openPdf(f);
      const total = pdf.numPages;
      CURRENT.cleanup = async () => { try { await pdf.destroy(); } catch (_) { } };
      const pages = [];
      let cur = 0, selected = null;

      const info = el('div', { class: 'hx-kv' });
      const navRow = el('div', { class: 'hx-toolbar' });
      const prev = el('button', { class: 'hx-mini' }, '← 上一页');
      const next = el('button', { class: 'hx-mini' }, '下一页 →');
      const pageInfo = el('span', { style: 'font-size:12.5px;color:#5f6b70' }, '');
      const ocrBtn = el('button', { class: 'hx-mini' }, '识别本页文字');
      const exportBtn = el('button', { class: 'hx-run', style: 'width:auto;padding:9px 18px;margin-left:auto' }, '导出新 PDF');
      navRow.append(prev, next, pageInfo, ocrBtn, exportBtn);

      const stage = el('div', { class: 'hx-scroll' });
      const editor = el('div', { class: 'hx-field hx-hidden', style: 'margin-top:12px' });
      editor.appendChild(el('label', { text: '选中的文字框' }));
      const inp = el('input', { type: 'text', placeholder: '先在上面的图里点一个文字框' });
      const applyBtn = el('button', { class: 'hx-mini' }, '确认修改');
      const resetBtn = el('button', { class: 'hx-mini' }, '还原此框');
      const editRow = el('div', { class: 'hx-toolbar' });
      editRow.append(applyBtn, resetBtn, el('span', { style: 'font-size:12px;color:#8b95a5' }, '也可以在输入框里按回车确认'));
      editor.append(inp, editRow);

      b.innerHTML = '';
      b.append(info, navRow, stage, editor);

      async function ensurePage(i) {
        if (pages[i]) return pages[i];
        const cv = await ConvertCore.pdfPageToCanvas(pdf, i + 1, scale);
        pages[i] = { canvas: cv, edits: [], words: null };
        return pages[i];
      }
      function renderStage() {
        const pg = pages[cur];
        stage.innerHTML = '';
        const wrap = el('div', { class: 'hx-ocr-stage' });
        pg.canvas.style.maxWidth = '100%';
        pg.canvas.style.display = 'block';
        pg.canvas.style.borderRadius = '10px';
        pg.canvas.style.border = '1px solid #e5e4e2';
        wrap.appendChild(pg.canvas);
        stage.appendChild(wrap);           // 必须先入文档，才能量到真实显示宽度
        if (pg.words && pg.words.length) {
          const disp = wrap.getBoundingClientRect().width || pg.canvas.width;
          const k = disp / pg.canvas.width;
          pg.words.forEach((w, wi) => {
            const box = el('div', { class: 'hx-ocr-box' + (pg.edits.some(e => e.wi === wi) ? ' done' : '') });
            box.style.left = (w.bbox.x0 * k) + 'px';
            box.style.top = (w.bbox.y0 * k) + 'px';
            box.style.width = Math.max(6, (w.bbox.x1 - w.bbox.x0) * k) + 'px';
            box.style.height = Math.max(6, (w.bbox.y1 - w.bbox.y0) * k) + 'px';
            box.title = w.text;
            box.onclick = () => {
              selected = wi;
              const cur2 = pg.edits.find(e => e.wi === wi);
              inp.value = cur2 ? cur2.text : w.text;
              editor.classList.remove('hx-hidden');
              inp.focus(); inp.select();
            };
            wrap.appendChild(box);
          });
        }
        pageInfo.textContent = `第 ${cur + 1} / ${total} 页${pg.words ? '（已识别 ' + pg.words.length + ' 个文字块）' : ''}`;
        prev.disabled = cur === 0; next.disabled = cur === total - 1;
        info.innerHTML = `<span>文件</span><b>${escapeHtml(f.name)}</b><span>页数</span><b>${total}</b><span>已修改</span><b>${pages.reduce((a, p) => a + (p ? p.edits.length : 0), 0)} 处</b>`;
      }
      async function goto(i) {
        if (i < 0 || i >= total) return;
        cur = i;
        ctx.progress(20, `加载第 ${i + 1} 页…`);
        await ensurePage(i);
        selected = null;
        editor.classList.add('hx-hidden');
        renderStage();
        ctx.progress(100, '就绪');
      }
      ocrBtn.onclick = async () => {
        const pg = pages[cur];
        ocrBtn.disabled = true; ocrBtn.textContent = '识别中…';
        try {
          const r = await ConvertCore.ocr(pg.canvas, {
            lang: ocrLang(ctx.opt('lang')),
            onProgress: m => { if (m.status === 'recognizing text') ocrBtn.textContent = '识别中 ' + Math.round(m.progress * 100) + '%'; }
          });
          pg.words = r.words;
          if (!r.words.length) toast('这一页没有识别到文字块，可改用「智能消除」处理', 'err');
          renderStage();
        } catch (e) { toast('识别失败：' + e.message, 'err'); }
        ocrBtn.disabled = false; ocrBtn.textContent = '识别本页文字';
      };
      function commit() {
        const pg = pages[cur];
        if (selected == null) { toast('请先点选一个文字框', 'err'); return; }
        const w = pg.words[selected];
        const t = inp.value;
        const idx = pg.edits.findIndex(e => e.wi === selected);
        if (idx >= 0) pg.edits.splice(idx, 1);
        if (t !== w.text) pg.edits.push({ wi: selected, bbox: w.bbox, oldText: w.text, text: t });
        renderStage();
        toast('已记录修改', 'ok');
      }
      applyBtn.onclick = commit;
      inp.onkeydown = e => { if (e.key === 'Enter') commit(); };
      resetBtn.onclick = () => {
        const pg = pages[cur];
        const i = pg.edits.findIndex(e => e.wi === selected);
        if (i >= 0) { pg.edits.splice(i, 1); renderStage(); toast('已还原', 'ok'); }
      };
      prev.onclick = () => goto(cur - 1);
      next.onclick = () => goto(cur + 1);

      exportBtn.onclick = async () => {
        exportBtn.disabled = true; exportBtn.textContent = '导出中…';
        try {
          const outCvs = [];
          for (let i = 0; i < total; i++) {
            ctx.progress((i + 1) / total * 100, `导出第 ${i + 1}/${total} 页`);
            const pg = pages[i] || await ensurePage(i);
            const cv = document.createElement('canvas');
            cv.width = pg.canvas.width; cv.height = pg.canvas.height;
            const c2 = cv.getContext('2d');
            c2.drawImage(pg.canvas, 0, 0);
            for (const e of pg.edits) drawReplace(c2, pg.canvas, e);
            outCvs.push(cv);
            await new Promise(r => setTimeout(r, 0));
          }
          const blob = await ConvertCore.imagesToPdf(outCvs.map(c => ({ canvas: c })), {
            pageSize: 'fit', quality: parseFloat(ctx.opt('quality')) || 0.9
          });
          const name = baseName(f.name) + '_已编辑.pdf';
          const ul = el('ul', { class: 'hx-reslist' });
          const li = el('li');
          li.innerHTML = `<span class="nm">${escapeHtml(name)}</span><span class="sz">${fmtSize(blob.size)}</span>`;
          const d = el('button', { class: 'hx-mini' }, '下载');
          d.onclick = () => downloadBlob(blob, name);
          li.appendChild(d); ul.appendChild(li);
          const old = b.querySelector('.hx-reslist'); if (old) old.remove();
          b.appendChild(ul);
          toast('已生成新的 PDF', 'ok');
          ctx.log(name);
        } catch (e) { toast('导出失败：' + e.message, 'err'); console.error(e); }
        exportBtn.disabled = false; exportBtn.textContent = '导出新 PDF';
      };

      await goto(0);
    }
  };

  /** 在画布上把某个文字框改成新文字（底色与字色从原图采样） */
  function drawReplace(ctx2, srcCanvas, e) {
    const b = e.bbox;
    const w = Math.max(1, b.x1 - b.x0), h = Math.max(1, b.y1 - b.y0);
    const sctx = srcCanvas.getContext('2d');
    const pad = Math.max(2, Math.round(h * 0.25));
    const x0 = Math.max(0, Math.floor(b.x0 - pad)), y0 = Math.max(0, Math.floor(b.y0 - pad));
    const x1 = Math.min(srcCanvas.width, Math.ceil(b.x1 + pad)), y1 = Math.min(srcCanvas.height, Math.ceil(b.y1 + pad));
    const sw = Math.max(1, x1 - x0), sh = Math.max(1, y1 - y0);
    const region = sctx.getImageData(x0, y0, sw, sh).data;
    let br = 0, bg = 0, bb = 0, bn = 0, darkR = 0, darkG = 0, darkB = 0, darkN = 0;
    for (let i = 0; i < region.length; i += 4) {
      const lum = (region[i] * 299 + region[i + 1] * 587 + region[i + 2] * 114) / 1000;
      if (lum > 150) { br += region[i]; bg += region[i + 1]; bb += region[i + 2]; bn++; }
      else if (lum < 110) { darkR += region[i]; darkG += region[i + 1]; darkB += region[i + 2]; darkN++; }
    }
    const bgc = bn ? `rgb(${(br / bn) | 0},${(bg / bn) | 0},${(bb / bn) | 0})` : '#ffffff';
    const fgc = darkN ? `rgb(${(darkR / darkN) | 0},${(darkG / darkN) | 0},${(darkB / darkN) | 0})` : '#000000';
    ctx2.fillStyle = bgc;
    ctx2.fillRect(b.x0 - pad, b.y0 - pad, w + pad * 2, h + pad * 2);
    let size = Math.max(8, Math.round(h * 0.82));
    ctx2.textBaseline = 'alphabetic';
    const font = (s) => `${s}px "Microsoft YaHei","PingFang SC","SimHei",sans-serif`;
    ctx2.font = font(size);
    const tw = ctx2.measureText(e.text).width;
    if (tw > w + pad && tw > 0) { size = Math.max(7, Math.floor(size * (w + pad) / tw)); ctx2.font = font(size); }
    ctx2.fillStyle = fgc;
    ctx2.fillText(e.text, b.x0, b.y1 - Math.max(1, h * 0.18));
  }

  /* ---------- 录音纪要 ---------- */
  TOOLS.recording = {
    id: 'recording', title: '录音纪要', accept: '.txt', multiple: false, footer: false,
    needsFiles: false,          // 录音不需要先选文件
    acceptText: '这里不需要选文件，点「打开录音面板」即可开始',
    desc: '本地录音 + 实时转写纪要，可导出 Word / 文本，也能把录音文件存到自己电脑上。',
    fields: [],
    note: '<b>录音与导出 100% 本地</b>，音频只存在你的浏览器内存里。实时转写调用的是浏览器自带的语音识别（Chrome 需要联网）；不想联网的话，可以直接录音 + 手动记要，或录音后自己整理。',
    runText: '打开录音面板',
    async run(ctx) {
      const b = ctx.outBody();
      b.innerHTML = '';
      const bar = el('div', { class: 'hx-toolbar' });
      const startBtn = el('button', { class: 'hx-run', style: 'width:auto;padding:9px 20px' }, '● 开始录音');
      const stopBtn = el('button', { class: 'hx-mini', disabled: 'disabled' }, '■ 停止');
      const sttToggle = el('label', { class: 'hx-check' }, '<input type="checkbox" checked> 实时转写（需要联网）');
      bar.append(startBtn, stopBtn, sttToggle);
      const recLine = el('div', { class: 'hx-rec', style: 'display:none' }, '<span class="dot"></span><span>录音中</span><span class="hx-time">00:00</span>');
      const wave = el('canvas', { class: 'hx-wave', width: 640, height: 64 });
      const ta = el('textarea', { class: 'hx-transcript', placeholder: '识别到的内容会实时出现在这里，也可以直接在这里编辑纪要、补充要点…' });
      b.append(bar, recLine, wave, ta);

      let stream = null, rec = null, chunks = [], audioCtx = null, analyser = null, raf = 0, timer = 0, t0 = 0, speech = null;
      const wctx = wave.getContext('2d');
      const w = wave.width, h = wave.height;
      const drawIdle = () => { wctx.fillStyle = '#0d2b28'; wctx.fillRect(0, 0, w, h); };
      drawIdle();
      function loop() {
        if (!analyser) return;
        const n = analyser.frequencyBinCount;
        const data = new Uint8Array(n);
        analyser.getByteTimeDomainData(data);
        wctx.fillStyle = 'rgba(13,43,40,.35)'; wctx.fillRect(0, 0, w, h);
        wctx.strokeStyle = '#7fd8b6'; wctx.lineWidth = 2;
        wctx.beginPath();
        for (let i = 0; i < n; i++) {
          const x = i / n * w, y = h / 2 + (data[i] - 128) / 128 * (h / 2 - 4);
          i ? wctx.lineTo(x, y) : wctx.moveTo(x, y);
        }
        wctx.stroke();
        raf = requestAnimationFrame(loop);
      }
      function tick() {
        const s = Math.floor((Date.now() - t0) / 1000);
        recLine.querySelector('.hx-time').textContent =
          String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
      }

      startBtn.onclick = async () => {
        if (!navigator.mediaDevices || !window.MediaRecorder) { toast('当前浏览器不支持录音，请用 Chrome 或 Edge 打开', 'err'); return; }
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
        catch (e) { toast('无法访问麦克风：' + e.message, 'err'); return; }
        chunks = [];
        rec = new MediaRecorder(stream);
        rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        rec.onstop = () => {
          const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
          const name = '录音_' + new Date().toLocaleString('zh-CN').replace(/[\/:\s]/g, '-') + '.webm';
          const ul = el('ul', { class: 'hx-reslist' });
          const li = el('li');
          li.innerHTML = `<span class="nm">${escapeHtml(name)}</span><span class="sz">${fmtSize(blob.size)}</span>`;
          const d = el('button', { class: 'hx-mini' }, '下载录音');
          d.onclick = () => downloadBlob(blob, name);
          li.appendChild(d); ul.appendChild(li);
          b.appendChild(ul);
          toast('录音已停止，可下载', 'ok');
        };
        rec.start(1000);
        t0 = Date.now(); timer = setInterval(tick, 500);
        recLine.style.display = 'flex';
        startBtn.disabled = true; stopBtn.disabled = false;

        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const src = audioCtx.createMediaStreamSource(stream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 2048;
        src.connect(analyser);
        loop();

        const SRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (sttToggle.querySelector('input').checked && SRec) {
          try {
            speech = new SRec();
            speech.lang = 'zh-CN';
            speech.continuous = true;
            speech.interimResults = true;
            let finalText = ta.value;
            speech.onresult = (ev) => {
              let interim = '';
              for (let i = ev.resultIndex; i < ev.results.length; i++) {
                const r = ev.results[i];
                if (r.isFinal) finalText += r[0].transcript + '\n';
                else interim += r[0].transcript;
              }
              ta.value = finalText + interim;
              ta.scrollTop = ta.scrollHeight;
            };
            speech.onerror = (ev) => { if (ev.error !== 'no-speech' && ev.error !== 'aborted') toast('语音识别提示：' + ev.error, 'err'); };
            speech.onend = () => { if (speech && startBtn.disabled) { try { speech.start(); } catch (_) { } } };
            speech.start();
          } catch (_) { toast('实时转写不可用，已改为仅录音', 'err'); }
        } else if (sttToggle.querySelector('input').checked && !SRec) {
          toast('这个浏览器不支持实时转写，已改为仅录音', 'err');
        }
      };

      stopBtn.onclick = async () => {
        stopBtn.disabled = true; startBtn.disabled = false;
        recLine.style.display = 'none';
        cancelAnimationFrame(raf); clearInterval(timer); drawIdle();
        if (speech) { try { speech.onend = null; speech.stop(); } catch (_) { } speech = null; }
        if (rec && rec.state !== 'inactive') rec.stop();
        if (stream) stream.getTracks().forEach(t => t.stop());
        if (audioCtx) { try { await audioCtx.close(); } catch (_) { } }
        analyser = null; audioCtx = null;

        const text = ta.value.trim();
        if (text) {
          const mini = el('div', { class: 'hx-toolbar hx-export' });
          const mkTxt = el('button', { class: 'hx-mini' }, '导出 txt');
          mkTxt.onclick = () => downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), '录音纪要.txt');
          const mkMd = el('button', { class: 'hx-mini' }, '导出 Markdown');
          mkMd.onclick = () => downloadBlob(new Blob(['# 录音纪要\n\n' + text], { type: 'text/markdown;charset=utf-8' }), '录音纪要.md');
          const mkDocx = el('button', { class: 'hx-mini' }, '导出 Word');
          mkDocx.onclick = async () => {
            const blocks = [{ type: 'h1', text: '录音纪要' }, { type: 'p', text: '整理时间：' + new Date().toLocaleString('zh-CN'), italic: true }];
            text.split('\n').forEach(l => { if (l.trim()) blocks.push({ type: 'p', text: l.trim() }); });
            downloadBlob(await ConvertCore.makeDocx(blocks, { title: '录音纪要' }), '录音纪要.docx');
          };
          mini.append(mkTxt, mkMd, mkDocx);
          const old = b.querySelector('.hx-export'); if (old) old.remove();
          b.appendChild(mini);
        }
      };
      CURRENT.cleanup = () => {
        cancelAnimationFrame(raf); clearInterval(timer);
        if (speech) { try { speech.onend = null; speech.stop(); } catch (_) { } }
        if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch (_) { } }
        if (stream) stream.getTracks().forEach(t => t.stop());
        if (audioCtx) { try { audioCtx.close(); } catch (_) { } }
      };
    }
  };

  /* ============================================================
     5. 界面渲染
     ============================================================ */
  const ACC_ITEMS = [
    { icon: 'zap', label: '格式转换：PDF / Word / Excel / 图片 互相转', desc: '常用的 12 种格式互转都在这里：PDF 转 Word、Word 转 PDF、Excel 转 PDF、图片转 Excel……支持批量，多文件自动打包下载。' },
    { icon: 'target', label: '扫描件文字可编辑', desc: '内置离线 OCR（中英文语言包已随工具箱放好，不联网也能识别），扫描件、拍照的文档都能转成文字，还能直接在 PDF 上改图内文字并导出新 PDF。' },
    { icon: 'scale', label: '手写与水印清理', desc: '按墨迹颜色识别蓝笔、红笔批注，用纸张底色补掉；水印用 Otsu 自动阈值压白，输出干净的高清黑白扫描件。' },
    { icon: 'moon', label: '长图与批量处理', desc: '多张图片一键拼成竖长图或横长图，PDF 可整本转长图；所有工具都支持一次选多个文件，结果自动打包 zip。' },
    { icon: 'shield', label: '纯本地运行，文件不出电脑', desc: '不装软件、不注册账号、没有会员和激活码。所有转换都在你的浏览器里算完，断网也照样能用。' }
  ];

  const GROUP_DEFS = [
    {
      cls: '', title: '<span class="c-red">PDF</span> 转格式',
      rows: [
        ['pdf2word', 'word', 'W', 'PDF 转 Word', '可编辑文字'],
        ['pdf2excel', 'excel', 'X', 'PDF 转 Excel', '自动分列'],
        ['pdf2img', 'image', '图', 'PDF 转 图片', '高清导出'],
        ['pdf2longimg', 'mix', '长', 'PDF 转 长图', '整本拼一张']
      ]
    },
    {
      cls: '', title: '<span class="c-blue">Office 文件</span> 转格式',
      rows: [
        ['word2pdf', 'pdf', 'PDF', 'Word 转 PDF', '不用装 Office'],
        ['word2img', 'image', '图', 'Word 转 图片', '逐页导出'],
        ['excel2pdf', 'pdf', 'PDF', 'Excel 转 PDF', '自动分页'],
        ['excel2img', 'image', '图', 'Excel 转 图片', '逐页导出']
      ]
    },
    {
      cls: 'lime', title: '<span class="c-purple">图片</span> 转格式',
      rows: [
        ['img2word', 'word', 'W', '图片 转 Word', 'OCR 或原图'],
        ['img2excel', 'excel', 'X', '图片 转 Excel', '表格识别'],
        ['img2pdf', 'pdf', 'PDF', '图片 转 PDF', '多图合成'],
        ['longimg', 'mix', '长', '合并长图', '一键拼接']
      ]
    }
  ];

  const EDIT_TOOLS = [
    ['ocrExtract', 'scantext', '提取文字'],
    ['rotateCrop', 'rotate', '旋转裁剪'],
    ['smartFilter', 'sliders', '智能滤镜'],
    ['dehand', 'eraser', '去除手写'],
    ['dewm', 'droplet', '去除水印'],
    ['erase', 'sparkles', '智能消除'],
    ['longimg', 'images', '合并长图']
  ];

  const MORE_TOOLS = [
    ['PDF 合并 / 拆分 / 加水印 / 页码', 'pdftools', null],
    ['PDF 压缩', 'pdftools', 'compress'],
    ['图片批量压缩加水印', 'images', 'img-basic'],
    ['图片拼图 / 九宫格切图', 'images', 'img-collage'],
    ['文本批量处理', 'text', null],
    ['二维码生成', 'qrcode', null],
    ['批量重命名 / 文件归档 / 查重', 'files', null],
    ['随机点名与分组', 'random', null]
  ];

  function toolRow(tool, cls, ch, label, tag) {
    const r = el('button', { class: 'hx-row' });
    r.innerHTML = `<span class="hx-row-ic ${cls}">${ch}</span><span class="hx-row-t">${label}${tag ? '<em>' + tag + '</em>' : ''}</span>${ICON.right}`;
    r.onclick = () => openSheet(tool);
    return r;
  }

  /** 切到工具箱里已有的标签页 */
  function gotoExisting(tab, sub) {
    const btn = document.querySelector(`#tabs .tab[data-tab="${tab}"]`);
    if (!btn) { toast('没找到对应功能', 'err'); return; }
    btn.click();
    if (sub) {
      const nav = { images: '#imgSubtabs', files: '#fileSubtabs', pdftools: '#pdfSubtabs' }[tab];
      if (nav) {
        const s = document.querySelector(`${nav} .subtab[data-sub="${sub}"]`);
        if (s) s.click();
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /** 拖进文件后，自动推荐可用工具 */
  function openAutoPick(files) {
    if (!files.length) return;
    const kinds = Array.from(new Set(files.map(f => ConvertCore.detectKind(f))));
    const picks = [];
    const add = (id, why) => { if (TOOLS[id] && !picks.some(p => p[0] === id)) picks.push([id, why]); };
    if (kinds.includes('pdf')) {
      add('pdf2word', '把 PDF 变成可编辑的 Word');
      add('pdf2excel', '表格型 PDF 转成 Excel');
      add('pdf2img', '每一页导出成图片');
      add('pdf2longimg', '整本 PDF 拼成一张长图');
      add('pdfedit', '直接改 PDF 里的文字');
      add('ocrExtract', '扫描件提取文字');
    }
    if (kinds.includes('docx') || kinds.includes('doc-legacy')) {
      add('word2pdf', 'Word 转成 PDF');
      add('word2img', 'Word 每一页导出图片');
    }
    if (kinds.includes('xlsx') || kinds.includes('csv') || kinds.includes('xls-legacy')) {
      add('excel2pdf', 'Excel 转成 PDF');
      add('excel2img', 'Excel 每一页导出图片');
    }
    if (kinds.includes('image')) {
      add('img2pdf', '多张图片合成 PDF');
      add('img2word', '图片识别成 Word');
      add('img2excel', '表格图片转 Excel');
      add('ocrExtract', '提取图片里的文字');
      add('longimg', '拼成长图');
      add('smartFilter', '一键增强成高清扫描件');
      add('dehand', '去掉手写批注');
      add('dewm', '去掉水印');
      add('erase', '涂掉多余内容');
    }
    if (!picks.length) { toast('没有识别到可处理的文件类型', 'err'); return; }

    const ctx = openSheet({
      id: 'autopick', title: '选择要做的转换', multiple: false, footer: false,
      acceptText: '已收到 ' + files.length + ' 个文件',
      desc: '已自动识别文件类型，下面列出可以做的事，点一个就开始。',
      fields: [], runText: '重新选择文件',
      async run(c2) { c2.outBody().innerHTML = '<div class="hx-note">点左边的工具开始处理。</div>'; }
    });
    const b = ctx.outBody();
    b.innerHTML = '';
    picks.forEach(([id, why]) => {
      const t = TOOLS[id];
      const r = el('button', { class: 'hx-row', style: 'background:#fff;border:1px solid #e5e4e2;margin-bottom:8px;width:100%' });
      r.innerHTML = `<span class="hx-row-t"><b style="font-weight:600">${t.title}</b><em>${why}</em></span>${ICON.right}`;
      r.onclick = () => { closeSheet(); setTimeout(() => openSheet(t, files), 60); };
      b.appendChild(r);
    });
    const drop = document.querySelector('#ccRoot .hx-drop');
    if (drop) drop.classList.add('hx-hidden');
  }

  function render(root) {
    root.innerHTML = '';
    const canvas = el('div', { class: 'hx-canvas' });

    /* 顶部条 */
    const top = el('div', { class: 'hx-top' },
      `<div><h2>万能转换中心</h2><div class="hx-sub">文件格式互转 · OCR 提取 · 图片清理 · 录音纪要，全部在本机完成</div></div>`);
    const chips = el('div', { class: 'hx-chips' });
    chips.append(
      el('span', { class: 'hx-chip' }, '<span class="hx-dot"></span>纯本地处理'),
      el('span', { class: 'hx-chip lime' }, '<span class="hx-dot"></span>离线可用'),
      el('span', { class: 'hx-chip ai' }, 'AI 增强功能无需会员')
    );
    const logBtn = el('button', { class: 'hx-chip', style: 'cursor:pointer' }, '转换记录');
    logBtn.onclick = openLog;
    chips.appendChild(logBtn);
    top.appendChild(chips);
    canvas.appendChild(top);

    /* 主栅格 */
    const hero = el('div', { class: 'hx-hero' });
    const left = el('div', { class: 'hx-left' });
    left.appendChild(el('h2', { class: 'hx-h1' }, '文件格式互转、扫描件处理，<br class="hx-br">一个页面全部搞定'));

    const acc = el('div', { class: 'hx-acc' });
    ACC_ITEMS.forEach((it, i) => {
      const item = el('div', { class: 'hx-acc-item' + (i === 0 ? ' open' : '') });
      const btn = el('button', { class: 'hx-acc-btn' });
      btn.innerHTML = `<span class="hx-acc-head">${ICON[it.icon]}<span class="hx-acc-label">${it.label}</span></span><span class="hx-chev">${ICON.chev}</span>`;
      const panel = el('div', { class: 'hx-acc-panel' }, `<div><div class="hx-acc-desc">${it.desc}</div></div>`);
      btn.onclick = () => {
        const willOpen = !item.classList.contains('open');
        Array.from(acc.children).forEach(c => c.classList.remove('open'));
        if (willOpen) item.classList.add('open');
      };
      item.append(btn, panel);
      acc.appendChild(item);
    });
    left.appendChild(acc);

    const btns = el('div', { class: 'hx-btns' });
    const primary = el('button', { class: 'hx-btn hx-btn-primary' });
    primary.innerHTML = ICON.arrow + '<span>选择文件开始转换</span>';
    primary.onclick = () => heroInput.click();
    const secondary = el('button', { class: 'hx-btn hx-btn-secondary' }, '查看全部工具');
    secondary.onclick = () => {
      const t = root.querySelector('.hx-groups');
      if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    btns.append(primary, secondary);
    left.appendChild(btns);
    hero.appendChild(left);

    /* 右列上传面板 */
    const media = el('div', { class: 'hx-media' });
    media.appendChild(el('div', { class: 'hx-media-grid' }));
    const up = el('div', { class: 'hx-upload' });
    up.innerHTML = `<div class="hx-icons">
        <span class="hx-ico x">X</span><span class="hx-ico w">W</span><span class="hx-ico pdf">PDF</span><span class="hx-ico img">图</span>
      </div>
      <div class="hx-upload-title">拖拽或复制文件到此处</div>`;
    const trimLabel = el('label', { class: 'hx-trim' }, '<input type="checkbox" checked> 自动裁剪白边');
    trimLabel.querySelector('input').addEventListener('change', e => { HERO_TRIM = e.target.checked; });
    up.appendChild(trimLabel);
    const heroInput = el('input', { type: 'file', multiple: 'multiple', hidden: 'hidden' });
    heroInput.accept = '.pdf,.docx,.xlsx,.csv,image/*';
    up.appendChild(heroInput);
    up.onclick = (e) => { if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'LABEL') heroInput.click(); };
    ['dragenter', 'dragover'].forEach(ev => up.addEventListener(ev, e => { e.preventDefault(); up.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => up.addEventListener(ev, e => { e.preventDefault(); up.classList.remove('over'); }));
    up.addEventListener('drop', e => { e.preventDefault(); up.classList.remove('over'); openAutoPick(Array.from(e.dataTransfer.files || [])); });
    heroInput.onchange = () => { openAutoPick(Array.from(heroInput.files || [])); heroInput.value = ''; };
    media.appendChild(up);
    hero.appendChild(media);
    canvas.appendChild(hero);

    /* 快捷卡片 */
    const side = el('div', { class: 'hx-side' });
    const c1 = el('button', { class: 'hx-sidecard blue' });
    c1.innerHTML = `<span class="hx-side-ic">${ICON.mic}</span><span class="hx-side-body"><b>录音纪要</b><span>边录边转文字，支持导出 Word / 文本</span></span><span class="hx-side-go">${ICON.right}</span>`;
    c1.onclick = () => openSheet(TOOLS.recording);
    const c2 = el('button', { class: 'hx-sidecard peach' });
    c2.innerHTML = `<span class="hx-side-ic">${ICON.filepen}</span><span class="hx-side-body"><b>PDF 编辑</b><span>扫描件图内文字直接改，版式完整还原</span></span><span class="hx-side-go">${ICON.right}</span>`;
    c2.onclick = () => openSheet(TOOLS.pdfedit);
    side.append(c1, c2);
    canvas.appendChild(side);

    /* 文件/图片编辑 */
    const editBlock = el('div', { class: 'hx-block' });
    editBlock.appendChild(el('h3', { class: 'hx-block-title' }, '文件 / 图片编辑'));
    const row = el('div', { class: 'hx-chips-row' });
    EDIT_TOOLS.forEach(([id, icon, label]) => {
      const t = el('button', { class: 'hx-tool' }, ICON[icon] + '<span>' + label + '</span>');
      t.onclick = () => openSheet(TOOLS[id]);
      row.appendChild(t);
    });
    editBlock.appendChild(row);
    canvas.appendChild(editBlock);

    /* 全部工具 */
    const toolsBlock = el('div', { class: 'hx-block' });
    toolsBlock.appendChild(el('h3', { class: 'hx-block-title' }, '全部工具'));
    const groups = el('div', { class: 'hx-groups' });
    GROUP_DEFS.forEach(g => {
      const gEl = el('div', { class: 'hx-group' + (g.cls ? ' ' + g.cls : '') });
      gEl.appendChild(el('h4', {}, g.title));
      g.rows.forEach(([id, cls, ch, label, tag]) => gEl.appendChild(toolRow(TOOLS[id], cls, ch, label, tag)));
      groups.appendChild(gEl);
    });
    toolsBlock.appendChild(groups);
    canvas.appendChild(toolsBlock);

    /* 老功能快捷入口 */
    const moreBlock = el('div', { class: 'hx-block' });
    moreBlock.appendChild(el('h3', { class: 'hx-block-title' }, '这份工具箱里的其它功能'));
    const moreRow = el('div', { class: 'hx-chips-row' });
    MORE_TOOLS.forEach(([label, tab, sub]) => {
      const t = el('button', { class: 'hx-tool' }, ICON.folder + '<span>' + label + '</span>');
      t.onclick = () => gotoExisting(tab, sub);
      moreRow.appendChild(t);
    });
    moreBlock.appendChild(moreRow);
    canvas.appendChild(moreBlock);

    root.appendChild(canvas);
  }

  /* ============================================================
     6. 初始化
     ============================================================ */
  function init() {
    const root = document.getElementById('ccRoot');
    if (!root) return;
    render(root);
    console.log('万能转换中心 已就绪（' + Object.keys(TOOLS).length + ' 个转换工具）');
  }

  return { init, TOOLS, openSheet, openAutoPick, render };
})();
