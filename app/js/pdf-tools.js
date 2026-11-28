/* ============================================================
   模块：PDF 工具（图片转PDF / 合并 / 拆分 / 加水印 / 转图片）
   依赖：PDFLib（pdf-lib）、pdfjsLib（PDF.js）、JSZip
   ============================================================ */
'use strict';

const { PDFDocument } = PDFLib;

/* 拆分模块的单文件列表 */
const spl = [];

/* ---------- 通用：可排序文件列表 ---------- */
function renderFileList(ul, arr, onChange, sortable = true) {
  ul.innerHTML = '';
  arr.forEach((item, i) => {
    const li = document.createElement('li');
    const nm = document.createElement('span');
    nm.className = 'fname';
    nm.textContent = item.file.name;
    nm.title = item.file.name;
    const sz = document.createElement('span');
    sz.className = 'fsize';
    sz.textContent = fmtSize(item.file.size);
    li.append(nm, sz);

    if (sortable) {
      const up = document.createElement('button');
      up.className = 'mini'; up.textContent = '↑'; up.disabled = i === 0;
      up.onclick = () => { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; onChange(); };
      const dn = document.createElement('button');
      dn.className = 'mini'; dn.textContent = '↓'; dn.disabled = i === arr.length - 1;
      dn.onclick = () => { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; onChange(); };
      li.append(up, dn);
    }
    const rm = document.createElement('button');
    rm.className = 'mini'; rm.textContent = '✕';
    rm.onclick = () => { arr.splice(i, 1); onChange(); };
    li.appendChild(rm);
    ul.appendChild(li);
  });
}

/* ---------- 通用：水印画布（返回 PNG Blob） ---------- */
function makeWatermarkBlob(W, H, o, scale = 2) {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(W * scale));
  cv.height = Math.max(1, Math.round(H * scale));
  const ctx = cv.getContext('2d');
  ctx.scale(scale, scale);
  ctx.font = `600 ${o.fs}px "Microsoft YaHei", system-ui, sans-serif`;
  ctx.fillStyle = o.color;
  ctx.globalAlpha = o.opacity;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const text = o.text;
  const tw = ctx.measureText(text).width;

  const put = (x, y, ang) => {
    ctx.save();
    ctx.translate(x, y);
    if (ang) ctx.rotate(ang * Math.PI / 180);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };

  if (o.pos === 'tile') {
    const stepX = tw + o.fs * 3.2;
    const stepY = o.fs * 5.2;
    for (let y = stepY / 2; y < H + stepY; y += stepY)
      for (let x = stepX / 2; x < W + stepX; x += stepX)
        put(x, y, o.rotate || -30);
  } else {
    const pad = o.fs * 0.8;
    const map = {
      tl: [pad + tw / 2, pad + o.fs / 2],
      tr: [W - pad - tw / 2, pad + o.fs / 2],
      bl: [pad + tw / 2, H - pad - o.fs / 2],
      br: [W - pad - tw / 2, H - pad - o.fs / 2],
      center: [W / 2, H / 2]
    };
    const [x, y] = map[o.pos] || map.center;
    put(x, y, o.rotate);
  }
  return canvasToBlob(cv, 'image/png');
}

/* ---------- 通用：把图片文件转成可嵌入 PDF 的字节 ---------- */
async function imageForPdf(file) {
  if (file.type === 'image/jpeg') {
    return { kind: 'jpg', bytes: await readAsArrayBuffer(file) };
  }
  // 其它格式统一经画布转 PNG（可保留透明）
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth;
    cv.height = img.naturalHeight;
    cv.getContext('2d').drawImage(img, 0, 0);
    const blob = await canvasToBlob(cv, 'image/png');
    return { kind: 'png', bytes: await blob.arrayBuffer() };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ============================================================
   子模块
   ============================================================ */
const PdfTools = (() => {
  const i2p = [];   // 图片转PDF
  const mrg = [];   // 合并
  const wml = [];   // 水印
  const t2i = [];   // 转图片

  /* ================= 图片转 PDF ================= */
  const PAGE = { a4: [595.28, 841.89], a4l: [841.89, 595.28], letter: [612, 792] };

  async function runImg2Pdf() {
    if (!i2p.length) { toast('请先选择图片', 'err'); return; }
    const prog = makeProgress(document.getElementById('i2pProg'));
    const perPage = parseInt($('#i2pPerPage').value, 10);
    const sizeMode = $('#i2pSize').value;
    const margin = (parseFloat($('#i2pMargin').value) || 0) * 72 / 25.4;

    prog.set(3, '读取图片…');
    const doc = await PDFDocument.create();
    const imgs = [];
    for (let i = 0; i < i2p.length; i++) {
      prog.set(3 + (i / i2p.length) * 40, `嵌入图片 ${i + 1}/${i2p.length}`);
      await new Promise(r => setTimeout(r, 0));
      const raw = await imageForPdf(i2p[i].file);
      const emb = raw.kind === 'jpg'
        ? await doc.embedJpg(raw.bytes)
        : await doc.embedPng(raw.bytes);
      imgs.push({ emb, width: emb.width, height: emb.height });
    }

    const cols = perPage === 1 ? 1 : perPage === 2 ? 1 : 2;
    const rows = perPage === 1 ? 1 : perPage === 2 ? 2 : 2;

    prog.set(50, '生成页面…');
    for (let i = 0; i < imgs.length; i += perPage) {
      const batch = imgs.slice(i, i + perPage);

      let W, H;
      if (sizeMode === 'fit' && perPage === 1) {
        W = batch[0].width * 0.75;
        H = batch[0].height * 0.75;
      } else {
        const p = PAGE[sizeMode === 'fit' ? 'a4' : sizeMode];
        W = p[0]; H = p[1];
      }
      const page = doc.addPage([W, H]);
      const m = Math.min(margin, W / 6, H / 6);
      const availW = W - m * 2, availH = H - m * 2;
      const cw = availW / cols, ch = availH / rows;
      const gap = 4;

      batch.forEach((im, idx) => {
        const r = Math.floor(idx / cols), c = idx % cols;
        const cellX = m + c * cw;
        const cellY = H - m - (r + 1) * ch;
        const s = Math.min((cw - gap) / im.width, (ch - gap) / im.height);
        const w = im.width * s, h = im.height * s;
        page.drawImage(im.emb, {
          x: cellX + (cw - w) / 2,
          y: cellY + (ch - h) / 2,
          width: w, height: h
        });
      });
      prog.set(50 + (i / imgs.length) * 45, `生成第 ${Math.floor(i / perPage) + 1} 页`);
    }

    const bytes = await doc.save();
    const name = ($('#i2pName').value.trim() || '合并文档') + '.pdf';
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
    prog.set(100, `完成：${imgs.length} 张图 → ${doc.getPageCount()} 页`);
    toast('PDF 已生成', 'ok');
  }

  /* ================= 合并 ================= */
  async function runMerge() {
    if (mrg.length < 1) { toast('请至少选择 1 个 PDF', 'err'); return; }
    const prog = makeProgress(document.getElementById('mrgProg'));
    const out = await PDFDocument.create();
    for (let i = 0; i < mrg.length; i++) {
      prog.set((i / mrg.length) * 100, `合并 ${i + 1}/${mrg.length}：${mrg[i].file.name}`);
      await new Promise(r => setTimeout(r, 0));
      const buf = await readAsArrayBuffer(mrg[i].file);
      const src = await PDFDocument.load(buf, { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(p => out.addPage(p));
    }
    const bytes = await out.save();
    const name = ($('#mrgName').value.trim() || '合并结果') + '.pdf';
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
    prog.set(100, `完成：共 ${out.getPageCount()} 页`);
    toast('合并完成', 'ok');
  }

  /* ================= 拆分 ================= */
  async function runSplit() {
    const f = spl[0];
    if (!f) { toast('请先选择 1 个 PDF', 'err'); return; }
    const prog = makeProgress(document.getElementById('splProg'));
    prog.set(5, '读取 PDF…');
    const buf = await readAsArrayBuffer(f.file);
    const src = await PDFDocument.load(buf, { ignoreEncryption: true });
    const total = src.getPageCount();
    const base = baseName(f.file.name);
    const entries = [];

    if ($('#splMode').value === 'each') {
      for (let i = 0; i < total; i++) {
        prog.set(10 + (i / total) * 85, `导出第 ${i + 1}/${total} 页`);
        await new Promise(r => setTimeout(r, 0));
        const d = await PDFDocument.create();
        const [p] = await d.copyPages(src, [i]);
        d.addPage(p);
        const b = await d.save();
        entries.push({ name: `${base}_第${String(i + 1).padStart(String(total).length, '0')}页.pdf`, blob: new Blob([b], { type: 'application/pdf' }) });
      }
    } else {
      const groups = String($('#splRange').value).split(/[,，\s]+/).filter(Boolean).map(tok => {
        const m = tok.match(/^(\d+)\s*[-~]\s*(\d+)$/);
        if (m) {
          let a = +m[1], b = +m[2];
          if (a > b) [a, b] = [b, a];
          const arr = [];
          for (let i = a; i <= b; i++) if (i >= 1 && i <= total) arr.push(i - 1);
          return arr;
        }
        if (/^\d+$/.test(tok)) {
          const n = +tok;
          return (n >= 1 && n <= total) ? [n - 1] : [];
        }
        return [];
      }).filter(a => a.length);

      if (!groups.length) { prog.set(0, '页范围无效'); toast('页范围无效，请检查', 'err'); return; }

      for (let g = 0; g < groups.length; g++) {
        prog.set(10 + (g / groups.length) * 85, `导出第 ${g + 1}/${groups.length} 组`);
        await new Promise(r => setTimeout(r, 0));
        const d = await PDFDocument.create();
        const pages = await d.copyPages(src, groups[g]);
        pages.forEach(p => d.addPage(p));
        const b = await d.save();
        const label = groups[g].map(i => i + 1).join('-');
        entries.push({ name: `${base}_${label}.pdf`, blob: new Blob([b], { type: 'application/pdf' }) });
      }
    }

    prog.set(97, '打包…');
    await downloadAll(entries, `${base}_拆分.zip`);
    prog.set(100, `完成：输出 ${entries.length} 个文件`);
    toast('拆分完成', 'ok');
  }

  /* ================= 加水印 ================= */
  async function runWatermark() {
    if (!wml.length) { toast('请先选择 PDF', 'err'); return; }
    const text = $('#pwText').value.trim();
    if (!text) { toast('请填写水印文字', 'err'); return; }
    const prog = makeProgress(document.getElementById('wmProg'));
    const pos = $('#pwPos').value;
    const sizePct = parseFloat($('#pwSize').value) || 8;
    const opacity = parseFloat($('#pwOpacity').value);
    const color = $('#pwColor').value;
    const rotate = parseFloat($('#pwRotate').value) || 0;
    const pageSpec = $('#pwPages').value.trim();
    const entries = [];
    const cache = {};

    for (let fi = 0; fi < wml.length; fi++) {
      const f = wml[fi];
      prog.set((fi / wml.length) * 100, `处理 ${fi + 1}/${wml.length}：${f.file.name}`);
      await new Promise(r => setTimeout(r, 0));
      try {
        const buf = await readAsArrayBuffer(f.file);
        const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
        const total = doc.getPageCount();
        const targets = pageSpec ? parsePageRange(pageSpec, total) : Array.from({ length: total }, (_, i) => i + 1);
        if (!targets.length) throw new Error('页码范围无有效页');

        for (const pn of targets) {
          const page = doc.getPage(pn - 1);
          const { width: W, height: H } = page.getSize();
          const fs = Math.max(8, Math.round(Math.min(W, H) * sizePct / 100));
          const key = [Math.round(W), Math.round(H), fs, pos, rotate].join('_');
          let pngBytes = cache[key];
          if (!pngBytes) {
            const blob = await makeWatermarkBlob(W, H, { text, pos, fs, opacity, color, rotate });
            pngBytes = await blob.arrayBuffer();
            cache[key] = pngBytes;
          }
          const img = await doc.embedPng(pngBytes);
          page.drawImage(img, { x: 0, y: 0, width: W, height: H });
        }

        const out = await doc.save();
        entries.push({ name: `${baseName(f.file.name)}_已加水印.pdf`, blob: new Blob([out], { type: 'application/pdf' }) });
      } catch (e) {
        toast(`${f.file.name} 处理失败：${e.message}`, 'err');
      }
    }

    if (!entries.length) { prog.set(0, '没有成功处理的文件'); return; }
    await downloadAll(entries, entries.length > 1 ? '加水印结果.zip' : entries[0].name);
    prog.set(100, `完成：${entries.length} 个文件`);
    toast('水印添加完成', 'ok');
  }

  /* ================= 转图片 ================= */
  async function runToImg() {
    if (!t2i.length) { toast('请先选择 PDF', 'err'); return; }
    const prog = makeProgress(document.getElementById('t2iProg'));
    const scale = parseFloat($('#t2iScale').value);
    const fmt = $('#t2iFormat').value;
    const ext = fmt === 'image/png' ? 'png' : 'jpg';
    const entries = [];

    if (!window.pdfjsLib) { prog.set(0, 'PDF 渲染组件未加载'); toast('PDF 渲染组件未加载，请用启动脚本打开', 'err'); return; }

    for (let fi = 0; fi < t2i.length; fi++) {
      const f = t2i[fi];
      try {
        const buf = await readAsArrayBuffer(f.file);
        const task = pdfjsLib.getDocument({
          data: new Uint8Array(buf),
          cMapUrl: 'libs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: 'libs/standard_fonts/'
        });
        const pdf = await task.promise;
        const n = pdf.numPages;
        const base = baseName(f.file.name);
        const pad = String(n).length;

        for (let p = 1; p <= n; p++) {
          prog.set(((fi + p / n) / t2i.length) * 100, `${f.file.name}：第 ${p}/${n} 页`);
          await new Promise(r => setTimeout(r, 0));
          const page = await pdf.getPage(p);
          const vp = page.getViewport({ scale });
          const cv = document.createElement('canvas');
          cv.width = Math.ceil(vp.width);
          cv.height = Math.ceil(vp.height);
          const ctx = cv.getContext('2d');
          if (fmt === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); }
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const blob = await canvasToBlob(cv, fmt, fmt === 'image/jpeg' ? 0.92 : undefined);
          entries.push({ name: `${base}_第${String(p).padStart(pad, '0')}页.${ext}`, blob });
        }
        await pdf.destroy();
      } catch (e) {
        toast(`${f.file.name} 转换失败：${e.message}`, 'err');
      }
    }

    if (!entries.length) { prog.set(0, '没有生成任何图片'); return; }
    await downloadAll(entries, entries.length > 1 ? 'PDF转图片.zip' : entries[0].name);
    prog.set(100, `完成：${entries.length} 张图片`);
    toast('转换完成', 'ok');
  }

  /* ================= 初始化 ================= */
  function init() {
    // 子选项卡
    $$('#pdfSubtabs .subtab').forEach(btn => {
      btn.addEventListener('click', () => {
        $$('#pdfSubtabs .subtab').forEach(b => b.classList.remove('active'));
        $$('#panel-pdftools .subpanel').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        $('#sub-' + btn.dataset.sub).classList.add('active');
      });
    });

    // 进度容器（动态插入）
    const mk = (host, id) => {
      const d = document.createElement('div');
      d.id = id; d.className = 'mt12';
      host.appendChild(d);
    };
    mk($('#sub-merge .card:last-child'), 'mrgProg');
    mk($('#sub-split .card:last-child'), 'splProg');
    mk($('#sub-watermark .card:last-child'), 'wmProg');
    mk($('#sub-toimg .card:last-child'), 't2iProg');
    mk($('#panel-img2pdf .card:last-child'), 'i2pProg');

    /* 图片转 PDF */
    bindDrop($('#i2pDrop'), $('#i2pInput'),
      files => { files.forEach(f => i2p.push({ file: f })); refreshI2p(); },
      f => f.type.startsWith('image/'));
    function refreshI2p() {
      renderFileList($('#i2pList'), i2p, refreshI2p);
      $('#i2pCount').textContent = `已选 ${i2p.length} 张`;
    }
    $('#i2pClear').onclick = () => { i2p.length = 0; refreshI2p(); };
    $('#i2pRun').onclick = runImg2Pdf;

    /* 合并 */
    bindDrop($('#mrgDrop'), $('#mrgInput'),
      files => { files.forEach(f => mrg.push({ file: f })); refreshMrg(); },
      f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    function refreshMrg() {
      renderFileList($('#mrgList'), mrg, refreshMrg);
      $('#mrgCount').textContent = `已选 ${mrg.length} 个`;
    }
    $('#mrgClear').onclick = () => { mrg.length = 0; refreshMrg(); };
    $('#mrgRun').onclick = runMerge;

    /* 拆分 */
    bindDrop($('#splDrop'), $('#splInput'),
      files => {
        const f = files[0];
        if (!f) return;
        spl.length = 0;
        spl.push({ file: f });
        $('#splInfo').textContent = `已选择：${f.name}（${fmtSize(f.size)}）`;
      },
      f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    $('#splMode').onchange = e => { $('#splRangeWrap').hidden = e.target.value !== 'range'; };
    $('#splRun').onclick = runSplit;

    /* 水印 */
    bindDrop($('#wmDrop'), $('#wmInput'),
      files => { files.forEach(f => wml.push({ file: f })); refreshWm(); },
      f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    function refreshWm() {
      renderFileList($('#wmList'), wml, refreshWm);
      $('#wmCount').textContent = `已选 ${wml.length} 个`;
    }
    $('#wmClear').onclick = () => { wml.length = 0; refreshWm(); };
    $('#pwOpacity').oninput = e => { $('#pwOpacityVal').textContent = Math.round(e.target.value * 100) + '%'; };
    $('#pwRun').onclick = runWatermark;

    /* 转图片 */
    bindDrop($('#t2iDrop'), $('#t2iInput'),
      files => { files.forEach(f => t2i.push({ file: f })); refreshT2i(); },
      f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    function refreshT2i() {
      renderFileList($('#t2iList'), t2i, refreshT2i, false);
      $('#t2iCount').textContent = `已选 ${t2i.length} 个`;
    }
    $('#t2iClear').onclick = () => { t2i.length = 0; refreshT2i(); };
    $('#t2iRun').onclick = runToImg;
  }

  return { init };
})();
