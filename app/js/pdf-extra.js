/* ============================================================
   模块：PDF 增强（加页码 / 页面管理 / 有损压缩 / 提取文字）
   依赖：PDFLib（pdf-lib）、pdfjsLib（PDF.js）、JSZip
   ============================================================ */
'use strict';

/* ---------- 生成页码图层（canvas → PNG，支持中文） ---------- */
function makePageNumBlob(W, H, text, pos, fs, color, margin, scale = 3) {
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(W * scale));
  cv.height = Math.max(1, Math.round(H * scale));
  const ctx = cv.getContext('2d');
  ctx.scale(scale, scale);
  ctx.font = `600 ${fs}px "Microsoft YaHei", system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(text).width;
  const map = {
    bc: [W / 2, H - margin - fs / 2],
    br: [W - margin - tw / 2, H - margin - fs / 2],
    bl: [margin + tw / 2, H - margin - fs / 2],
    tc: [W / 2, margin + fs / 2],
    tr: [W - margin - tw / 2, margin + fs / 2]
  };
  const [x, y] = map[pos] || map.bc;
  ctx.fillText(text, x, y);
  return canvasToBlob(cv, 'image/png');
}

const PdfExtra = (() => {
  const pn = [];    // 加页码
  const cp = [];    // 压缩
  const ex = [];    // 提取文字
  let mgFile = null, mgPages = [], mgPdfjs = null;

  const MM = 72 / 25.4;

  /* ================= 加页码 ================= */
  async function runPageNum() {
    if (!pn.length) { toast('请先选择 PDF', 'err'); return; }
    const tpl = $('#pnTpl').value || '{p}';
    const pos = $('#pnPos').value;
    const sizePct = parseFloat($('#pnSize').value) || 3;
    const margin = (parseFloat($('#pnMargin').value) || 0) * MM;
    const color = $('#pnColor').value;
    const start = parseInt($('#pnStart').value, 10) || 1;
    const spec = $('#pnPages').value.trim();

    const prog = makeProgress($('#pnProg'));
    const entries = [];

    for (let fi = 0; fi < pn.length; fi++) {
      const f = pn[fi];
      prog.set((fi / pn.length) * 100, `处理 ${fi + 1}/${pn.length}：${f.file.name}`);
      await new Promise(r => setTimeout(r, 0));
      try {
        const buf = await readAsArrayBuffer(f.file);
        const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
        const total = doc.getPageCount();
        const targets = spec ? parsePageRange(spec, total) : Array.from({ length: total }, (_, i) => i + 1);
        if (!targets.length) throw new Error('页码范围无有效页');
        const first = targets[0];
        const cache = {};

        for (const p of targets) {
          const page = doc.getPage(p - 1);
          const { width: W, height: H } = page.getSize();
          const fs = Math.max(6, W * sizePct / 100);
          const text = tpl.replace(/\{p\}/g, String(start + (p - first))).replace(/\{n\}/g, String(total));
          const key = `${Math.round(W)}_${Math.round(H)}_${text}`;
          if (!cache[key]) {
            const blob = await makePageNumBlob(W, H, text, pos, fs, color, margin);
            cache[key] = await blob.arrayBuffer();
          }
          const img = await doc.embedPng(cache[key]);
          page.drawImage(img, { x: 0, y: 0, width: W, height: H });
        }

        const out = await doc.save();
        entries.push({ name: `${baseName(f.file.name)}_已加页码.pdf`, blob: new Blob([out], { type: 'application/pdf' }) });
      } catch (e) {
        toast(`${f.file.name} 失败：${e.message}`, 'err');
      }
    }

    if (!entries.length) { prog.set(0, '没有成功处理的文件'); return; }
    await downloadAll(entries, entries.length > 1 ? '加页码结果.zip' : entries[0].name);
    prog.set(100, `完成：${entries.length} 个文件`);
    toast('页码添加完成', 'ok');
  }

  /* ================= 页面管理 ================= */
  async function loadForManage(file) {
    const prog = makeProgress($('#mgProg'));
    prog.set(5, '读取 PDF…');
    const buf = await readAsArrayBuffer(file);
    const task = pdfjsLib.getDocument({
      data: new Uint8Array(buf),
      cMapUrl: 'libs/cmaps/', cMapPacked: true,
      standardFontDataUrl: 'libs/standard_fonts/'
    });
    mgPdfjs = await task.promise;
    const n = mgPdfjs.numPages;
    mgPages = [];
    for (let i = 1; i <= n; i++) {
      prog.set(5 + (i / n) * 90, `渲染缩略图 ${i}/${n}`);
      await new Promise(r => setTimeout(r, 0));
      const page = await mgPdfjs.getPage(i);
      const vp = page.getViewport({ scale: 0.4 });
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      mgPages.push({ src: i, rot: 0, del: false, thumb: cv.toDataURL('image/jpeg', 0.6) });
    }
    prog.set(100, `共 ${n} 页`);
    renderManage();
  }

  function renderManage() {
    const grid = $('#mgGrid');
    grid.innerHTML = '';
    const keep = mgPages.filter(p => !p.del).length;
    $('#mgStat').textContent = `（共 ${mgPages.length} 页，保留 ${keep} 页）`;
    $('#mgRun').disabled = keep === 0;

    mgPages.forEach((p, i) => {
      const d = document.createElement('div');
      d.className = 'pagecard' + (p.del ? ' del' : '');

      const im = document.createElement('img');
      im.src = p.thumb;
      im.style.transform = p.rot ? `rotate(${p.rot}deg)` : '';
      im.style.transition = 'transform .2s';

      const no = document.createElement('div');
      no.className = 'pno';
      no.textContent = `第 ${p.src} 页` + (p.rot ? ` · ${p.rot}°` : '') + (p.del ? ' · 已删除' : '');

      const ops = document.createElement('div');
      ops.className = 'ops';
      const mk = (label, title, fn) => {
        const b = document.createElement('button');
        b.textContent = label; b.title = title; b.onclick = fn;
        return b;
      };
      ops.append(
        mk('↺', '逆时针 90°', () => { p.rot = (p.rot + 270) % 360; renderManage(); }),
        mk('↻', '顺时针 90°', () => { p.rot = (p.rot + 90) % 360; renderManage(); }),
        mk(p.del ? '恢复' : '删除', p.del ? '恢复此页' : '删除此页', () => { p.del = !p.del; renderManage(); }),
        mk('↑', '前移', () => { if (i > 0) { [mgPages[i - 1], mgPages[i]] = [mgPages[i], mgPages[i - 1]]; renderManage(); } }),
        mk('↓', '后移', () => { if (i < mgPages.length - 1) { [mgPages[i + 1], mgPages[i]] = [mgPages[i], mgPages[i + 1]]; renderManage(); } })
      );
      d.append(im, no, ops);
      grid.appendChild(d);
    });
  }

  async function runManage() {
    if (!mgFile) { toast('请先选择 PDF', 'err'); return; }
    const keep = mgPages.filter(p => !p.del);
    if (!keep.length) { toast('至少要保留 1 页', 'err'); return; }
    const prog = makeProgress($('#mgProg'));
    prog.set(20, '重建 PDF…');
    try {
      const buf = await readAsArrayBuffer(mgFile);
      const src = await PDFDocument.load(buf, { ignoreEncryption: true });
      const out = await PDFDocument.create();
      const pages = await out.copyPages(src, keep.map(p => p.src - 1));
      pages.forEach((pg, i) => {
        const base = pg.getRotation().angle || 0;
        const rot = ((base + keep[i].rot) % 360 + 360) % 360;
        if (rot) pg.setRotation(PDFLib.degrees(rot));
        out.addPage(pg);
      });
      const bytes = await out.save();
      const name = `${baseName(mgFile.name)}_已整理.pdf`;
      downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
      prog.set(100, `完成：保留 ${keep.length} 页 / 原 ${mgPages.length} 页`);
      toast('新 PDF 已生成', 'ok');
    } catch (e) {
      prog.set(0, '失败：' + e.message);
      toast('生成失败：' + e.message, 'err');
    }
  }

  /* ================= 压缩 ================= */
  async function runCompress() {
    if (!cp.length) { toast('请先选择 PDF', 'err'); return; }
    const scale = parseFloat($('#cpScale').value);
    const quality = parseFloat($('#cpQuality').value);
    const gray = $('#cpGray').checked;

    const prog = makeProgress($('#cpOut'));
    const entries = [];
    const rows = [];

    for (let fi = 0; fi < cp.length; fi++) {
      const f = cp[fi];
      try {
        const buf = await readAsArrayBuffer(f.file);
        const task = pdfjsLib.getDocument({
          data: new Uint8Array(buf),
          cMapUrl: 'libs/cmaps/', cMapPacked: true,
          standardFontDataUrl: 'libs/standard_fonts/'
        });
        const pdf = await task.promise;
        const n = pdf.numPages;
        const outDoc = await PDFDocument.create();

        for (let p = 1; p <= n; p++) {
          prog.set(((fi + p / n) / cp.length) * 100, `${f.file.name}：压缩第 ${p}/${n} 页`);
          await new Promise(r => setTimeout(r, 0));
          const page = await pdf.getPage(p);
          const vp1 = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale });
          const cv = document.createElement('canvas');
          cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
          const ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;

          if (gray) {
            const d = ctx.getImageData(0, 0, cv.width, cv.height);
            const a = d.data;
            for (let i = 0; i < a.length; i += 4) {
              const g = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
              a[i] = a[i + 1] = a[i + 2] = g;
            }
            ctx.putImageData(d, 0, 0);
          }

          const blob = await canvasToBlob(cv, 'image/jpeg', quality);
          const img = await outDoc.embedJpg(await blob.arrayBuffer());
          const pg = outDoc.addPage([vp1.width, vp1.height]);
          pg.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
        }
        await pdf.destroy();

        const bytes = await outDoc.save();
        const name = `${baseName(f.file.name)}_压缩.pdf`;
        const outBlob = new Blob([bytes], { type: 'application/pdf' });
        entries.push({ name, blob: outBlob });
        rows.push({ name, oldSize: f.file.size, newSize: outBlob.size, pages: n });
      } catch (e) {
        rows.push({ name: f.file.name, error: e.message });
      }
    }

    if (!entries.length) { prog.set(0, '没有成功压缩的文件'); }
    else await downloadAll(entries, entries.length > 1 ? 'PDF压缩结果.zip' : entries[0].name);

    const box = $('#cpOut');
    box.innerHTML = '';
    const sum = document.createElement('div');
    sum.className = 'summary';
    const to = rows.reduce((s, r) => s + (r.oldSize || 0), 0);
    const tn = rows.reduce((s, r) => s + (r.newSize || 0), 0);
    sum.textContent = `原始合计 ${fmtSize(to)} → 压缩后 ${fmtSize(tn)}` +
      (tn && to ? `（约为原来的 ${(tn / to * 100).toFixed(0)}%）` : '');
    box.appendChild(sum);
    rows.forEach(r => {
      const d = document.createElement('div');
      d.className = 'result-item';
      if (r.error) {
        d.innerHTML = `<div class="info"><div class="nm">${escapeHtml(r.name)}</div><div class="sz grew">失败：${escapeHtml(r.error)}</div></div>`;
      } else {
        const delta = r.newSize - r.oldSize;
        d.innerHTML = `<div class="info"><div class="nm">${escapeHtml(r.name)}（${r.pages} 页）</div>
          <div class="sz">${fmtSize(r.oldSize)} → ${fmtSize(r.newSize)}
          <span class="${delta <= 0 ? 'saving' : 'grew'}">${delta <= 0 ? '↓' : '↑'}${Math.abs(r.oldSize ? delta / r.oldSize * 100 : 0).toFixed(0)}%</span></div></div>`;
      }
      box.appendChild(d);
    });
    prog.set(100, `完成：${entries.length} 个文件`);
    toast('压缩完成', 'ok');
  }

  /* ================= 提取文字 ================= */
  function extractPageText(items) {
    const lines = [];
    let cur = null;
    for (const it of items) {
      if (typeof it.str !== 'string') continue;
      const y = Math.round(it.transform[5]);
      const x = it.transform[4];
      if (!cur || Math.abs(cur.y - y) > 3) { cur = { y, parts: [] }; lines.push(cur); }
      cur.parts.push({ x, w: it.width || 0, s: it.str });
    }
    return lines.map(l => {
      l.parts.sort((a, b) => a.x - b.x);
      let out = '';
      let prev = null;
      for (const p of l.parts) {
        if (prev && p.x - (prev.x + prev.w) > 1.5 && out && !/\s$/.test(out) && !/^\s/.test(p.s)) out += ' ';
        out += p.s;
        prev = p;
      }
      return out.trimEnd();
    }).join('\n');
  }

  async function runExtract() {
    if (!ex.length) { toast('请先选择 PDF', 'err'); return; }
    const fmt = $('#exFormat').value;
    const keepPage = $('#exKeepPage').checked;
    const trim = $('#exTrim').checked;
    const prog = makeProgress($('#exOut'));
    const entries = [];
    let preview = '';

    for (let fi = 0; fi < ex.length; fi++) {
      const f = ex[fi];
      try {
        const buf = await readAsArrayBuffer(f.file);
        const task = pdfjsLib.getDocument({
          data: new Uint8Array(buf),
          cMapUrl: 'libs/cmaps/', cMapPacked: true,
          standardFontDataUrl: 'libs/standard_fonts/'
        });
        const pdf = await task.promise;
        const n = pdf.numPages;
        const chunks = [];
        for (let p = 1; p <= n; p++) {
          prog.set(((fi + p / n) / ex.length) * 100, `${f.file.name}：提取第 ${p}/${n} 页`);
          await new Promise(r => setTimeout(r, 0));
          const page = await pdf.getPage(p);
          const tc = await page.getTextContent();
          let txt = extractPageText(tc.items);
          if (trim) txt = txt.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
          if (keepPage) {
            const head = fmt === 'md' ? `\n\n## 第 ${p} 页\n\n` : `\n\n===== 第 ${p} 页 =====\n\n`;
            chunks.push(head + txt);
          } else chunks.push(txt);
        }
        await pdf.destroy();
        const body = chunks.join('\n').trim();
        const name = `${baseName(f.file.name)}.${fmt}`;
        entries.push({ name, blob: new Blob([body], { type: 'text/plain;charset=utf-8' }) });
        if (!preview) preview = body.slice(0, 1200) || '（未提取到文字，可能是扫描件）';
      } catch (e) {
        toast(`${f.file.name} 失败：${e.message}`, 'err');
      }
    }

    if (!entries.length) { prog.set(0, '没有成功提取的文件'); return; }
    await downloadAll(entries, entries.length > 1 ? 'PDF提取文字.zip' : entries[0].name);

    const box = $('#exOut');
    box.innerHTML = '';
    const s = document.createElement('div');
    s.className = 'summary';
    s.textContent = `已提取 ${entries.length} 个文件，合计 ${fmtSize(entries.reduce((a, b) => a + b.blob.size, 0))}。下面是预览（最多 1200 字）：`;
    const pre = document.createElement('pre');
    pre.className = 'preview-pre';
    pre.textContent = preview;
    box.append(s, pre);
    prog.set(100, `完成：${entries.length} 个文件`);
    toast('提取完成', 'ok');
  }

  /* ================= 初始化 ================= */
  function init() {
    const mk = (host, id) => {
      if (!host) return;
      const d = document.createElement('div');
      d.id = id; d.className = 'mt12';
      host.appendChild(d);
    };
    mk($('#sub-pagenum .card:last-child'), 'pnProg');
    mk($('#sub-manage .card:first-child'), 'mgProg');

    /* 加页码 */
    bindDrop($('#pnDrop'), $('#pnInput'),
      files => { files.forEach(f => pn.push({ file: f })); refreshPn(); },
      f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    function refreshPn() {
      renderFileList($('#pnList'), pn, refreshPn);
      $('#pnCount').textContent = `已选 ${pn.length} 个`;
    }
    $('#pnClear').onclick = () => { pn.length = 0; refreshPn(); };
    $('#pnRun').onclick = runPageNum;

    /* 页面管理 */
    bindDrop($('#mgDrop'), $('#mgInput'), files => {
      const f = files[0];
      if (!f) return;
      mgFile = f;
      $('#mgInfo').textContent = `已选择：${f.name}（${fmtSize(f.size)}）`;
      loadForManage(f).catch(e => toast('读取失败：' + e.message, 'err'));
    }, f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    $('#mgReset').onclick = () => {
      mgPages.forEach(p => { p.rot = 0; p.del = false; });
      mgPages.sort((a, b) => a.src - b.src);
      renderManage();
    };
    $('#mgRun').onclick = runManage;

    /* 压缩 */
    bindDrop($('#cpDrop'), $('#cpInput'),
      files => { files.forEach(f => cp.push({ file: f })); refreshCp(); },
      f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    function refreshCp() {
      renderFileList($('#cpList'), cp, refreshCp, false);
      $('#cpCount').textContent = `已选 ${cp.length} 个`;
    }
    $('#cpClear').onclick = () => { cp.length = 0; refreshCp(); };
    $('#cpQuality').oninput = e => { $('#cpQualityVal').textContent = Math.round(e.target.value * 100) + '%'; };
    $('#cpRun').onclick = runCompress;

    /* 提取文字 */
    bindDrop($('#exDrop'), $('#exInput'),
      files => { files.forEach(f => ex.push({ file: f })); refreshEx(); },
      f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    function refreshEx() {
      renderFileList($('#exList'), ex, refreshEx, false);
      $('#exCount').textContent = `已选 ${ex.length} 个`;
    }
    $('#exClear').onclick = () => { ex.length = 0; refreshEx(); };
    $('#exRun').onclick = runExtract;
  }

  return { init };
})();
