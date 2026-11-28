/* ============================================================
   模块：图片增强（拼图 / 九宫格切图 / 裁剪旋转翻转）
   ============================================================ */
'use strict';

const ImageExtra = (() => {
  const clg = [];      // 拼图素材
  const tr = [];       // 裁剪旋转素材
  let g9 = null;       // 九宫格素材

  /* ---------- 小工具 ---------- */
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  // 按 cover / contain 计算源图裁剪区域
  function fitRect(iw, ih, dw, dh, mode) {
    const s = mode === 'cover' ? Math.max(dw / iw, dh / ih) : Math.min(dw / iw, dh / ih);
    const sw = dw / s, sh = dh / s;
    return [(iw - sw) / 2, (ih - sh) / 2, sw, sh];
  }
  async function loadInto(arr, files) {
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      try {
        const url = URL.createObjectURL(f);
        const img = await loadImage(url);
        arr.push({ file: f, url, img, w: img.naturalWidth, h: img.naturalHeight });
      } catch (_) { toast(`无法读取：${f.name}`, 'err'); }
    }
  }
  function renderThumbs(box, arr) {
    if (!box) return;
    box.innerHTML = '';
    arr.forEach(it => {
      const d = document.createElement('div');
      d.className = 'thumb';
      d.title = it.file.name;
      const im = document.createElement('img'); im.src = it.url;
      const s = document.createElement('span'); s.textContent = it.file.name;
      d.append(im, s); box.appendChild(d);
    });
  }

  /* ================= 拼图 ================= */
  async function runCollage() {
    if (clg.length < 2) { toast('至少需要 2 张图片', 'err'); return; }
    const out = $('#clgOut');
    const prog = makeProgress(out);
    prog.set(10, '计算画布尺寸…');
    await new Promise(r => setTimeout(r, 0));

    const mode = $('#clgMode').value;
    const gap = parseInt($('#clgGap').value, 10) || 0;
    const pad = parseInt($('#clgPad').value, 10) || 0;
    const unit = parseInt($('#clgWidth').value, 10) || 0;
    const radius = parseInt($('#clgRadius').value, 10) || 0;
    const bg = $('#clgBg').value;
    const fmt = $('#clgFormat').value;

    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const drawOne = (img, x, y, w, h, crop) => {
      ctx.save();
      roundRect(ctx, x, y, w, h, radius);
      ctx.clip();
      if (crop) {
        const [sx, sy, sw, sh] = fitRect(img.naturalWidth, img.naturalHeight, w, h, 'cover');
        ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
      } else {
        ctx.drawImage(img, x, y, w, h);
      }
      ctx.restore();
    };

    if (mode === 'v') {
      // unit = 成品总宽度（含外边距）
      const W = unit || (Math.max(...clg.map(i => i.w)) + pad * 2);
      const contentW = Math.max(1, W - pad * 2);
      const items = clg.map(i => ({ img: i.img, w: contentW, h: Math.round(i.h * contentW / i.w) }));
      const H = pad * 2 + items.reduce((s, i) => s + i.h, 0) + gap * (items.length - 1);
      cv.width = W; cv.height = H;
      ctx.fillStyle = bg; ctx.fillRect(0, 0, cv.width, cv.height);
      let y = pad;
      items.forEach(it => { drawOne(it.img, pad, y, it.w, it.h); y += it.h + gap; });

    } else if (mode === 'h') {
      // unit = 成品总高度（含外边距）
      const H = unit || (Math.max(...clg.map(i => i.h)) + pad * 2);
      const contentH = Math.max(1, H - pad * 2);
      const items = clg.map(i => ({ img: i.img, h: contentH, w: Math.round(i.w * contentH / i.h) }));
      const W = pad * 2 + items.reduce((s, i) => s + i.w, 0) + gap * (items.length - 1);
      cv.width = W; cv.height = H;
      ctx.fillStyle = bg; ctx.fillRect(0, 0, cv.width, cv.height);
      let x = pad;
      items.forEach(it => { drawOne(it.img, x, pad, it.w, it.h); x += it.w + gap; });

    } else {
      const cols = parseInt($('#clgCols').value, 10) || 3;
      const totalW = unit || 1200;
      const contentW = Math.max(1, totalW - pad * 2);
      const cellW = Math.max(1, Math.floor((contentW - gap * (cols - 1)) / cols));
      const cellH = cellW;
      const rows = Math.ceil(clg.length / cols);
      cv.width = pad * 2 + cols * cellW + gap * (cols - 1);
      cv.height = pad * 2 + rows * cellH + gap * (rows - 1);
      ctx.fillStyle = bg; ctx.fillRect(0, 0, cv.width, cv.height);
      clg.forEach((it, i) => {
        const r = Math.floor(i / cols), c = i % cols;
        drawOne(it.img, pad + c * (cellW + gap), pad + r * (cellH + gap), cellW, cellH, true);
      });
    }

    prog.set(70, '导出图片…');
    const blob = await canvasToBlob(cv, fmt, fmt === 'image/jpeg' ? 0.92 : undefined);
    const name = `拼图_${clg.length}张.${fmt === 'image/png' ? 'png' : 'jpg'}`;
    downloadBlob(blob, name);

    const url = URL.createObjectURL(blob);
    out.innerHTML = '';
    const s = document.createElement('div');
    s.className = 'summary';
    s.textContent = `已生成：${cv.width} × ${cv.height} 像素，${fmtSize(blob.size)}，共 ${clg.length} 张素材。`;
    const im = document.createElement('img');
    im.src = url;
    im.style.cssText = 'max-width:100%;border:1px solid #e4e8ef;border-radius:8px;margin-top:10px';
    const dl = document.createElement('button');
    dl.textContent = '重新下载';
    dl.className = 'mt12';
    dl.onclick = () => downloadBlob(blob, name);
    out.append(s, im, dl);
    prog.set(100, '完成');
    toast('拼图已生成并下载', 'ok');
  }

  /* ================= 九宫格切图 ================= */
  async function runGrid9() {
    if (!g9) { toast('请先选择 1 张图片', 'err'); return; }
    const out = $('#g9Out');
    const prog = makeProgress(out);
    prog.set(10, '准备…');
    await new Promise(r => setTimeout(r, 0));

    const cols = Math.max(1, parseInt($('#g9Cols').value, 10) || 3);
    const rows = Math.max(1, parseInt($('#g9Rows').value, 10) || 3);
    const gap = Math.max(0, parseInt($('#g9Gap').value, 10) || 0);
    const fmt = $('#g9Format').value;
    const ext = fmt === 'image/png' ? 'png' : 'jpg';

    const W = g9.img.naturalWidth, H = g9.img.naturalHeight;
    const cw = Math.floor((W - gap * (cols - 1)) / cols);
    const ch = Math.floor((H - gap * (rows - 1)) / rows);
    if (cw < 1 || ch < 1) { prog.set(0, '切块太小，请减少行列数'); toast('切块太小', 'err'); return; }

    const entries = [];
    const previews = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        prog.set(10 + ((r * cols + c) / (rows * cols)) * 80, `切第 ${r + 1} 行第 ${c + 1} 列`);
        await new Promise(x => setTimeout(x, 0));
        const cv = document.createElement('canvas');
        cv.width = cw; cv.height = ch;
        const ctx = cv.getContext('2d');
        if (fmt === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch); }
        ctx.drawImage(g9.img, c * (cw + gap), r * (ch + gap), cw, ch, 0, 0, cw, ch);
        const blob = await canvasToBlob(cv, fmt, fmt === 'image/jpeg' ? 0.92 : undefined);
        const nm = `${baseName(g9.file.name)}_${r + 1}-${c + 1}.${ext}`;
        entries.push({ name: nm, blob });
        if (previews.length < 12) previews.push({ url: URL.createObjectURL(blob), nm });
      }
    }

    prog.set(92, '打包下载…');
    await downloadAll(entries, `${baseName(g9.file.name)}_切图${cols}x${rows}.zip`);

    out.innerHTML = '';
    const s = document.createElement('div');
    s.className = 'summary';
    s.textContent = `已切成 ${rows} 行 × ${cols} 列，共 ${entries.length} 张，每张 ${cw} × ${ch} 像素。`;
    const grid = document.createElement('div');
    grid.className = 'thumbs';
    previews.forEach(p => {
      const d = document.createElement('div');
      d.className = 'thumb'; d.style.width = '96px';
      const im = document.createElement('img');
      im.src = p.url; im.style.height = '80px'; im.style.objectFit = 'cover';
      const t = document.createElement('span'); t.textContent = p.nm.replace(/^.*_/, '');
      d.append(im, t); grid.appendChild(d);
    });
    out.append(s, grid);
    prog.set(100, `完成：${entries.length} 张`);
    toast('切图完成', 'ok');
  }

  /* ================= 裁剪 / 旋转 / 翻转 ================= */
  async function runTransform() {
    if (!tr.length) { toast('请先选择图片', 'err'); return; }
    const out = $('#trOut');
    const prog = makeProgress(out);
    const ratio = $('#trRatio').value;
    const rotate = parseInt($('#trRotate').value, 10) || 0;
    const flip = $('#trFlip').value;
    const fmtSel = $('#trFormat').value;
    const quality = parseFloat($('#trQuality').value);
    const entries = [];
    const rows = [];

    for (let i = 0; i < tr.length; i++) {
      const it = tr[i];
      prog.set((i / tr.length) * 100, `处理 ${i + 1}/${tr.length}：${it.file.name}`);
      await new Promise(r => setTimeout(r, 0));
      try {
        let sx = 0, sy = 0, sw = it.w, sh = it.h;
        if (ratio !== 'none') {
          const [ra, rb] = ratio.split(':').map(Number);
          const target = ra / rb, cur = it.w / it.h;
          if (cur > target) { sw = Math.round(it.h * target); sx = Math.round((it.w - sw) / 2); }
          else { sh = Math.round(it.w / target); sy = Math.round((it.h - sh) / 2); }
        }
        const swap = (rotate === 90 || rotate === 270);
        const cw = swap ? sh : sw;
        const ch = swap ? sw : sh;

        const cv = document.createElement('canvas');
        cv.width = cw; cv.height = ch;
        const ctx = cv.getContext('2d');
        let type = fmtSel === 'keep'
          ? (['image/jpeg', 'image/png', 'image/webp'].includes(it.file.type) ? it.file.type : 'image/png')
          : fmtSel;
        if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch); }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        ctx.save();
        ctx.translate(cw / 2, ch / 2);
        if (rotate) ctx.rotate(rotate * Math.PI / 180);
        ctx.scale(flip === 'h' ? -1 : 1, flip === 'v' ? -1 : 1);
        ctx.drawImage(it.img, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh);
        ctx.restore();

        const q = (type === 'image/jpeg' || type === 'image/webp') ? quality : undefined;
        const blob = await canvasToBlob(cv, type, q);
        const name = `${baseName(it.file.name)}.${extOfMime(type)}`;
        entries.push({ name, blob });
        rows.push({ url: it.url, name, w: cw, h: ch, oldSize: it.file.size, newSize: blob.size });
      } catch (e) {
        rows.push({ name: it.file.name, error: e.message });
      }
    }

    prog.set(100, '打包下载…');
    await downloadAll(entries, `裁剪旋转_${entries.length}张.zip`);

    out.innerHTML = '';
    rows.forEach(r => {
      const d = document.createElement('div');
      d.className = 'result-item';
      if (r.error) {
        d.innerHTML = `<div class="info"><div class="nm">${escapeHtml(r.name)}</div><div class="sz grew">失败：${escapeHtml(r.error)}</div></div>`;
      } else {
        const delta = r.newSize - r.oldSize;
        d.innerHTML = `<img src="${escapeHtml(r.url)}" alt="">
          <div class="info"><div class="nm">${escapeHtml(r.name)}</div>
          <div class="sz">${r.w}×${r.h} · ${fmtSize(r.oldSize)} → ${fmtSize(r.newSize)}
          <span class="${delta <= 0 ? 'saving' : 'grew'}">${delta <= 0 ? '↓' : '↑'}${Math.abs(r.oldSize ? delta / r.oldSize * 100 : 0).toFixed(0)}%</span></div></div>`;
      }
      out.appendChild(d);
    });
    prog.set(100, `完成：${entries.length} 张`);
    toast('处理完成', 'ok');
  }

  /* ================= 初始化 ================= */
  function init() {
    /* --- 拼图 --- */
    function refreshClg() {
      renderFileList($('#clgList'), clg, refreshClg);
      $('#clgCount').textContent = `已选 ${clg.length} 张`;
    }
    bindDrop($('#clgDrop'), $('#clgInput'),
      files => { loadInto(clg, files).then(refreshClg); },
      f => f.type.startsWith('image/'));
    $('#clgClear').onclick = () => {
      clg.forEach(i => URL.revokeObjectURL(i.url));
      clg.length = 0; refreshClg();
    };
    $('#clgMode').onchange = e => { $('#clgColsWrap').hidden = e.target.value !== 'grid'; };
    $('#clgRun').onclick = runCollage;

    /* --- 九宫格 --- */
    bindDrop($('#g9Drop'), $('#g9Input'), files => {
      (async () => {
        const f = files[0];
        if (!f) return;
        try {
          if (g9) URL.revokeObjectURL(g9.url);
          const url = URL.createObjectURL(f);
          const img = await loadImage(url);
          g9 = { file: f, url, img, w: img.naturalWidth, h: img.naturalHeight };
          $('#g9Info').textContent = `已选择：${f.name}（${img.naturalWidth} × ${img.naturalHeight}）`;
        } catch (_) { toast('图片无法解码', 'err'); }
      })();
    }, f => f.type.startsWith('image/'));
    $('#g9Run').onclick = runGrid9;

    /* --- 裁剪旋转 --- */
    function refreshTr() {
      renderThumbs($('#trThumbs'), tr);
      $('#trCount').textContent = `已选 ${tr.length} 张`;
    }
    bindDrop($('#trDrop'), $('#trInput'),
      files => { loadInto(tr, files).then(refreshTr); },
      f => f.type.startsWith('image/'));
    $('#trClear').onclick = () => {
      tr.forEach(i => URL.revokeObjectURL(i.url));
      tr.length = 0; refreshTr();
    };
    $('#trQuality').oninput = e => { $('#trQualityVal').textContent = Math.round(e.target.value * 100) + '%'; };
    $('#trRun').onclick = runTransform;
  }

  return { init };
})();
