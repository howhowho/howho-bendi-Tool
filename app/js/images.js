/* ============================================================
   模块：图片批量处理（压缩 / 改尺寸 / 转格式 / 加水印）
   ============================================================ */
'use strict';

const ImageTool = (() => {
  const state = { items: [] };

  /* ---------- 水印绘制 ---------- */
  function stamp(ctx, text, cx, cy, angle, opacity, color, font) {
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.translate(cx, cy);
    if (angle) ctx.rotate(angle * Math.PI / 180);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  function drawWatermark(ctx, W, H, o) {
    if (!o.text || o.pos === 'none') return;
    const fs = Math.max(10, Math.round(Math.min(W, H) * o.sizePct / 100));
    const font = `600 ${fs}px "Microsoft YaHei", system-ui, sans-serif`;
    ctx.font = font;
    const tw = ctx.measureText(o.text).width;
    const pad = Math.round(fs * 0.7);
    const A = o.rotate;

    if (o.pos === 'tile') {
      const stepX = tw + fs * 3.2;
      const stepY = fs * 5.2;
      for (let y = stepY / 2; y < H + stepY; y += stepY) {
        for (let x = stepX / 2; x < W + stepX; x += stepX) {
          stamp(ctx, o.text, x, y, A || -30, o.opacity, o.color, font);
        }
      }
      return;
    }

    const map = {
      tl: [pad + tw / 2, pad + fs / 2],
      tr: [W - pad - tw / 2, pad + fs / 2],
      bl: [pad + tw / 2, H - pad - fs / 2],
      br: [W - pad - tw / 2, H - pad - fs / 2],
      center: [W / 2, H / 2]
    };
    const [cx, cy] = map[o.pos] || map.br;
    stamp(ctx, o.text, cx, cy, A, o.opacity, o.color, font);
  }

  /* ---------- 计算目标尺寸 ---------- */
  function targetSize(w, h, mode, val) {
    if (mode === 'none' || !val) return [w, h];
    if (mode === 'width') return [val, Math.max(1, Math.round(h * val / w))];
    if (mode === 'height') return [Math.max(1, Math.round(w * val / h)), val];
    if (mode === 'longest') {
      const s = Math.min(val / Math.max(w, h), 1);
      return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
    }
    if (mode === 'percent') {
      const s = val / 100;
      return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
    }
    return [w, h];
  }

  /* ---------- 读设置 ---------- */
  function readOpts() {
    return {
      format: $('#imgFormat').value,
      quality: parseFloat($('#imgQuality').value),
      resizeMode: $('#imgResizeMode').value,
      resizeVal: parseInt($('#imgResizeVal').value, 10) || 0,
      wm: {
        text: $('#wmText').value.trim(),
        pos: $('#wmPos').value,
        sizePct: parseFloat($('#wmSize').value) || 5,
        opacity: parseFloat($('#wmOpacity').value),
        color: $('#wmColor').value,
        rotate: 0
      }
    };
  }

  /* ---------- 渲染缩略图 ---------- */
  function renderThumbs() {
    const box = $('#imgThumbs');
    box.innerHTML = '';
    state.items.forEach(it => {
      const d = document.createElement('div');
      d.className = 'thumb';
      d.title = it.file.name;
      const im = document.createElement('img');
      im.src = it.url;
      const s = document.createElement('span');
      s.textContent = it.file.name;
      d.append(im, s);
      box.appendChild(d);
    });
    $('#imgCount').textContent = `已选 ${state.items.length} 张`;
  }

  /* ---------- 添加文件 ---------- */
  async function addFiles(files) {
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      try {
        const url = URL.createObjectURL(f);
        const img = await loadImage(url);
        state.items.push({ file: f, url, img, w: img.naturalWidth, h: img.naturalHeight });
      } catch (e) {
        toast(`无法读取：${f.name}`, 'err');
      }
    }
    renderThumbs();
  }

  /* ---------- 处理 ---------- */
  async function run() {
    if (!state.items.length) { toast('请先选择图片', 'err'); return; }
    const o = readOpts();
    const out = $('#imgResult');
    const prog = makeProgress(out);
    const entries = [];
    const rows = [];

    for (let i = 0; i < state.items.length; i++) {
      const it = state.items[i];
      prog.set((i / state.items.length) * 100, `处理中 ${i + 1}/${state.items.length}：${it.file.name}`);
      await new Promise(r => setTimeout(r, 0)); // 让界面有机会刷新

      try {
        const [W, H] = targetSize(it.w, it.h, o.resizeMode, o.resizeVal);
        const cv = document.createElement('canvas');
        cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');

        let type = o.format;
        if (type === 'keep') {
          type = ['image/jpeg', 'image/png', 'image/webp'].includes(it.file.type) ? it.file.type : 'image/png';
        }
        if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(it.img, 0, 0, W, H);

        drawWatermark(ctx, W, H, o.wm);

        const q = (type === 'image/jpeg' || type === 'image/webp') ? o.quality : undefined;
        const blob = await canvasToBlob(cv, type, q);
        const name = `${baseName(it.file.name)}.${extOfMime(type)}`;
        entries.push({ name, blob });

        rows.push({ src: it.url, name, oldSize: it.file.size, newSize: blob.size, w: W, h: H });
      } catch (e) {
        rows.push({ name: it.file.name, error: e.message });
      }
    }

    prog.set(100, '打包下载中…');
    try {
      const zipName = `图片处理_${state.items.length}张.zip`;
      await downloadAll(entries, zipName);
      prog.set(100, '完成');
    } catch (e) {
      prog.set(0, '下载失败：' + e.message);
      toast('下载失败：' + e.message, 'err');
    }

    // 结果明细
    out.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'muted mt8';
    const totalOld = rows.reduce((s, r) => s + (r.oldSize || 0), 0);
    const totalNew = rows.reduce((s, r) => s + (r.newSize || 0), 0);
    head.innerHTML = `共 ${rows.length} 张，原始合计 <b>${fmtSize(totalOld)}</b> → 输出合计 <b>${fmtSize(totalNew)}</b>` +
      (totalNew && totalOld ? `（体积约为原来的 ${(totalNew / totalOld * 100).toFixed(0)}%）` : '');
    out.appendChild(head);

    rows.forEach(r => {
      const d = document.createElement('div');
      d.className = 'result-item';
      if (r.error) {
        d.innerHTML = `<div class="info"><div class="nm">${escapeHtml(r.name)}</div><div class="sz grew">处理失败：${escapeHtml(r.error)}</div></div>`;
      } else {
        const delta = r.newSize - r.oldSize;
        const pct = r.oldSize ? (delta / r.oldSize * 100) : 0;
        const cls = delta <= 0 ? 'saving' : 'grew';
        const sign = delta <= 0 ? '↓' : '↑';
        d.innerHTML = `<img src="${escapeHtml(r.src)}" alt="">
          <div class="info">
            <div class="nm">${escapeHtml(r.name)}</div>
            <div class="sz">${r.w}×${r.h} &nbsp;·&nbsp; ${fmtSize(r.oldSize)} → ${fmtSize(r.newSize)}
              &nbsp;<span class="${cls}">${sign}${Math.abs(pct).toFixed(0)}%</span></div>
          </div>`;
      }
      out.appendChild(d);
    });
    toast('处理完成', 'ok');
  }

  /* ---------- 初始化 ---------- */
  function init() {
    bindDrop($('#imgDrop'), $('#imgInput'), addFiles, f => f.type.startsWith('image/'));

    $('#imgClear').addEventListener('click', () => {
      state.items.forEach(i => URL.revokeObjectURL(i.url));
      state.items = [];
      renderThumbs();
      $('#imgResult').innerHTML = '<span class="muted">还没有开始处理。</span>';
    });

    $('#imgQuality').addEventListener('input', e => {
      $('#imgQualityVal').textContent = Math.round(e.target.value * 100) + '%';
    });
    $('#wmOpacity').addEventListener('input', e => {
      $('#wmOpacityVal').textContent = Math.round(e.target.value * 100) + '%';
    });

    const rm = $('#imgResizeMode'), wrap = $('#imgResizeValWrap'), lbl = $('#imgResizeValLabel'), val = $('#imgResizeVal');
    const presets = { width: [1920, '宽度（像素）'], height: [1080, '高度（像素）'], longest: [1600, '最长边（像素）'], percent: [50, '百分比（%）'] };
    rm.addEventListener('change', () => {
      const m = rm.value;
      wrap.hidden = (m === 'none');
      if (presets[m]) { lbl.textContent = presets[m][1]; val.value = presets[m][0]; }
    });

    $('#imgRun').addEventListener('click', run);
  }

  return { init };
})();
