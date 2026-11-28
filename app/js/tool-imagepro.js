/* ============================================================
   图像增强（js/tool-imagepro.js）· v3 新增
   ------------------------------------------------------------
   EXIF 查看与清除 / Logo 水印 / 马赛克打码 / 主色提取
   / ICO 生成 / Base64 互转
   纯 Canvas 实现，不依赖外部库，不上传任何文件。
   ============================================================ */
'use strict';

const ImagePro = (() => {

  let bound = false;

  /* ---------------- 小工具 ---------------- */
  function bindSubtabs() {
    const nav = document.getElementById('imgpSubtabs');
    if (!nav) return;
    nav.querySelectorAll('.subtab').forEach(btn => {
      btn.addEventListener('click', () => {
        nav.querySelectorAll('.subtab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('#panel-imagepro .subpanel').forEach(p => p.classList.remove('active'));
        const target = document.getElementById('sub-' + btn.dataset.sub);
        if (target) target.classList.add('active');
      });
    });
  }

  function fileLabel(el, files) {
    if (!el) return;
    el.innerHTML = files.map(f =>
      `<div class="row" style="padding:4px 0"><span class="mono" style="font-size:11.5px;color:var(--muted)">${escapeHtml(f.name)}</span><span class="muted" style="margin-left:auto;font-size:11.5px">${fmtSize(f.size)}</span></div>`
    ).join('');
  }

  /* ============================================================
     1. EXIF
     ============================================================ */
  const EXIF_TAGS = {
    0x010e: '图像描述', 0x010f: '相机厂商', 0x0110: '相机型号', 0x0112: '方向',
    0x011a: '水平分辨率', 0x011b: '垂直分辨率', 0x0128: '分辨率单位',
    0x0131: '软件', 0x0132: '修改时间', 0x013b: '作者', 0x8298: '版权',
    0x8769: 'Exif 子区', 0x8825: 'GPS 子区',
    0x829a: '曝光时间', 0x829d: '光圈 F 值', 0x8827: 'ISO', 0x9003: '拍摄时间',
    0x9004: '数字化时间', 0x9201: '快门速度', 0x9202: '光圈', 0x9204: '曝光补偿',
    0x9207: '测光模式', 0x9209: '闪光灯', 0x920a: '焦距', 0xa002: '像素宽',
    0xa003: '像素高', 0xa405: '等效焦距(35mm)', 0xa433: '镜头厂商', 0xa434: '镜头型号',
    0x0001: 'GPS 纬度参考', 0x0002: 'GPS 纬度', 0x0003: 'GPS 经度参考', 0x0004: 'GPS 经度',
    0x0005: 'GPS 高度参考', 0x0006: 'GPS 高度', 0x0007: 'GPS 时间', 0x001d: 'GPS 日期'
  };

  function parseExif(buffer) {
    const dv = new DataView(buffer);
    if (dv.byteLength < 8 || dv.getUint16(0, false) !== 0xffd8) return null;
    let off = 2;
    while (off + 4 <= dv.byteLength) {
      if (dv.getUint8(off) !== 0xff) { off++; continue; }
      const marker = dv.getUint8(off + 1);
      if (marker === 0xda || marker === 0xd9) break;
      const size = dv.getUint16(off + 2, false);
      if (marker === 0xe1) {
        const tagStart = off + 4;
        if (dv.byteLength >= tagStart + 6 &&
          dv.getUint8(tagStart) === 0x45 && dv.getUint8(tagStart + 1) === 0x78 &&
          dv.getUint8(tagStart + 2) === 0x69 && dv.getUint8(tagStart + 3) === 0x66) {
          return readTiff(dv, tagStart + 6);
        }
      }
      if (size <= 0) break;
      off += 2 + size;
    }
    return null;
  }

  function readTiff(dv, base) {
    if (base + 8 > dv.byteLength) return null;
    const bo = dv.getUint16(base, false);
    if (bo !== 0x4949 && bo !== 0x4d4d) return null;
    const le = bo === 0x4949;
    const out = [];
    const seen = new Set();
    const get16 = (o) => dv.getUint16(o, le);
    const get32 = (o) => dv.getUint32(o, le);

    function typeSize(t) {
      return ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 })[t] || 1;
    }

    function readVal(type, count, valueOff) {
      const total = typeSize(type) * count;
      const start = total <= 4 ? valueOff : base + get32(valueOff);
      if (start < 0 || start + total > dv.byteLength) return null;
      const arr = [];
      for (let i = 0; i < count; i++) {
        let v = 0;
        if (type === 1 || type === 6 || type === 7) v = dv.getUint8(start + i);
        else if (type === 2) v = dv.getUint8(start + i);
        else if (type === 3) v = dv.getUint16(start + i * 2, le);
        else if (type === 4) v = dv.getUint32(start + i * 4, le);
        else if (type === 5 || type === 10) {
          const n = dv.getUint32(start + i * 8, le);
          const d = dv.getUint32(start + i * 8 + 4, le);
          v = d ? n / d : 0;
        } else if (type === 8) v = dv.getInt16(start + i * 2, le);
        else if (type === 9) v = dv.getInt32(start + i * 4, le);
        else v = dv.getUint8(start + i);
        arr.push(v);
      }
      if (type === 2) {
        let s = '';
        for (const c of arr) { if (c === 0) break; s += String.fromCharCode(c); }
        return s.trim();
      }
      if (arr.length === 1) {
        return type === 5 || type === 10 ? Number(arr[0].toFixed(4)) : arr[0];
      }
      return arr;
    }

    function readIfd(ifdOff, group, depth) {
      if (depth > 3 || seen.has(ifdOff)) return;
      seen.add(ifdOff);
      const at = base + ifdOff;
      if (at + 2 > dv.byteLength) return;
      const n = get16(at);
      if (n > 512) return;
      for (let i = 0; i < n; i++) {
        const e = at + 2 + i * 12;
        if (e + 12 > dv.byteLength) break;
        const tag = get16(e);
        const type = get16(e + 2);
        const count = get32(e + 4);
        const valOff = e + 8;
        if (tag === 0x8769 || tag === 0x8825) {
          const p = get32(valOff);
          if (p) readIfd(p, tag === 0x8769 ? 'Exif' : 'GPS', depth + 1);
          continue;
        }
        let val = null;
        try { val = readVal(type, count, valOff); } catch (_) { val = null; }
        if (val === null || val === '' || (Array.isArray(val) && !val.length)) continue;
        if (Array.isArray(val) && val.length > 8) val = val.slice(0, 8).join(', ') + ' …';
        else if (Array.isArray(val)) val = val.join(', ');
        const name = EXIF_TAGS[tag] || ('标签 0x' + tag.toString(16));
        if (group === 'GPS' && (tag === 2 || tag === 4) && Array.isArray(val)) val = val.join('/');
        out.push({ group, name, value: String(val) });
      }
    }

    const ifd0 = get32(base + 4);
    if (!ifd0) return null;
    readIfd(ifd0, '主图像', 0);
    return out;
  }

  function gpsText(rows) {
    const get = (n) => { const r = rows.find(x => x.name === n); return r ? r.value : null; };
    const latR = get('GPS 纬度参考'), lat = get('GPS 纬度');
    const lonR = get('GPS 经度参考'), lon = get('GPS 经度');
    if (!lat || !lon) return null;
    const toDec = (s) => {
      if (!s) return null;
      const parts = String(s).split(',').map(x => parseFloat(x));
      if (!parts.length) return null;
      return parts[0] + (parts[1] || 0) / 60 + (parts[2] || 0) / 3600;
    };
    const la = toDec(lat), lo = toDec(lon);
    if (la == null || lo == null) return null;
    const s = (latR && /S/i.test(latR) ? -1 : 1) * la;
    const w = (lonR && /W/i.test(lonR) ? -1 : 1) * lo;
    return `https://www.openstreetmap.org/?mlat=${s.toFixed(6)}&mlon=${w.toFixed(6)}#map=15/${s.toFixed(6)}/${w.toFixed(6)}`;
  }

  function initExif() {
    const drop = document.getElementById('exifDrop');
    const input = document.getElementById('exifInput');
    const list = document.getElementById('exifList');
    const table = document.getElementById('exifTable');
    const cleanBtn = document.getElementById('exifClean');
    const copyBtn = document.getElementById('exifCopy');
    if (!drop) return;
    let current = null;

    bindDrop(drop, input, async (files) => {
      const f = files[0];
      current = f;
      fileLabel(list, [f]);
      if (cleanBtn) cleanBtn.disabled = false;
      if (copyBtn) copyBtn.disabled = false;
      if (table) table.innerHTML = '<tr><td class="same">解析中…</td></tr>';
      let rows = null;
      try {
        const buf = await readAsArrayBuffer(f);
        rows = parseExif(buf);
      } catch (e) { rows = null; }

      const base = [
        { group: '文件', name: '文件名', value: f.name },
        { group: '文件', name: '类型', value: f.type || '未知' },
        { group: '文件', name: '大小', value: fmtSize(f.size) }
      ];
      const all = base.concat(rows || []);
      const gps = rows ? gpsText(rows) : null;
      if (table) {
        table.innerHTML = all.map(r =>
          `<tr><td class="same" style="white-space:nowrap">${escapeHtml(r.group)}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.value)}</td></tr>`
        ).join('') + (rows && rows.length
          ? ''
          : '<tr><td colspan="3" class="same">没有可读的 EXIF（PNG / 已清洗图片通常无元数据）</td></tr>') +
          (gps ? `<tr><td class="same">位置</td><td>GPS 坐标</td><td><a href="${escapeHtml(gps)}" target="_blank" rel="noreferrer">在 OpenStreetMap 打开</a></td></tr>` : '');
        table._text = all.map(r => r.group + ' / ' + r.name + '：' + r.value).join('\n') + (gps ? '\nGPS：' + gps : '');
      }
    });

    if (cleanBtn) cleanBtn.addEventListener('click', async () => {
      if (!current) return;
      try {
        const url = URL.createObjectURL(current);
        const img = await loadImage(url);
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        const isPng = /png/i.test(current.type);
        const blob = await canvasToBlob(c, isPng ? 'image/png' : 'image/jpeg', 0.94);
        downloadBlob(blob, baseName(current.name) + '-clean.' + (isPng ? 'png' : 'jpg'));
        toast('已导出清洗版（重新编码，元数据已丢弃）', 'ok');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });

    if (copyBtn) copyBtn.addEventListener('click', async () => {
      const text = (table && table._text) || '';
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(text);
        else await navigator.clipboard.writeText(text);
        toast('已复制字段', 'ok');
      } catch (_) { toast('复制失败', 'err'); }
    });
  }

  /* ============================================================
     2. Logo 水印
     ============================================================ */
  function initLogo() {
    const drop = document.getElementById('logoDrop');
    const input = document.getElementById('logoImgInput');
    const mdrop = document.getElementById('logoMarkDrop');
    const minput = document.getElementById('logoMarkInput');
    const filesEl = document.getElementById('logoFiles');
    const canvas = document.getElementById('logoCanvas');
    const hint = document.getElementById('logoHint');
    const runBtn = document.getElementById('logoRun');
    const resetBtn = document.getElementById('logoReset');
    if (!drop || !canvas) return;

    let baseImg = null, markImg = null, baseFile = null;

    const refresh = () => {
      const names = [];
      if (baseFile) names.push(baseFile);
      if (markImg) names.push({ name: 'Logo（已载入）', size: 0 });
      fileLabel(filesEl, names);
      if (runBtn) runBtn.disabled = !(baseImg && markImg);
      if (hint) hint.textContent = (baseImg && markImg) ? '参数调好后点「生成水印图」' : '等待选择底图与 Logo';
    };

    bindDrop(drop, input, async (files) => {
      const f = files[0];
      baseFile = f;
      const url = URL.createObjectURL(f);
      baseImg = await loadImage(url).catch(() => null);
      URL.revokeObjectURL(url);
      refresh();
    });

    bindDrop(mdrop, minput, async (files) => {
      const f = files[0];
      const url = URL.createObjectURL(f);
      markImg = await loadImage(url).catch(() => null);
      URL.revokeObjectURL(url);
      refresh();
    });

    const opt = () => ({
      pos: document.getElementById('logoPos').value,
      scale: Number(document.getElementById('logoScale').value) / 100,
      opacity: Number(document.getElementById('logoOpacity').value) / 100,
      margin: Math.max(0, Number(document.getElementById('logoMargin').value) || 0)
    });

    function compose(preview) {
      if (!baseImg || !markImg) return null;
      const o = opt();
      let w = baseImg.naturalWidth, h = baseImg.naturalHeight;
      const maxW = 1400;
      if (preview && w > maxW) { const k = maxW / w; w = Math.round(w * k); h = Math.round(h * k); }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(baseImg, 0, 0, w, h);

      const mw0 = Math.max(8, Math.round(w * o.scale));
      const mh0 = Math.max(8, Math.round(markImg.naturalHeight * (mw0 / markImg.naturalWidth)));
      ctx.globalAlpha = o.opacity;

      if (o.pos === 'tile') {
        const stepX = mw0 * 1.6, stepY = mh0 * 2.2;
        for (let y = o.margin; y < h; y += stepY) {
          for (let x = o.margin; x < w; x += stepX) ctx.drawImage(markImg, x, y, mw0, mh0);
        }
      } else {
        let x = o.margin, y = o.margin;
        if (o.pos === 'tr' || o.pos === 'br') x = w - mw0 - o.margin;
        if (o.pos === 'bl' || o.pos === 'br') y = h - mh0 - o.margin;
        if (o.pos === 'c') { x = (w - mw0) / 2; y = (h - mh0) / 2; }
        ctx.drawImage(markImg, x, y, mw0, mh0);
      }
      ctx.globalAlpha = 1;
      return c;
    }

    if (runBtn) runBtn.addEventListener('click', async () => {
      const c = compose(false);
      if (!c) return;
      const blob = await canvasToBlob(c, 'image/png');
      downloadBlob(blob, baseName(baseFile.name) + '-logo.png');
      toast('已生成水印图', 'ok');
      previewShow();
    });

    function previewShow() {
      const c = compose(true);
      if (!c) return;
      canvas.hidden = false;
      canvas.width = c.width; canvas.height = c.height;
      canvas.getContext('2d').drawImage(c, 0, 0);
      if (hint) hint.textContent = `预览 ${c.width}×${c.height}`;
    }

    ['logoPos', 'logoScale', 'logoOpacity', 'logoMargin'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', previewShow);
      if (el) el.addEventListener('change', previewShow);
    });

    if (resetBtn) resetBtn.addEventListener('click', () => {
      baseImg = null; markImg = null; baseFile = null;
      canvas.hidden = true;
      refresh();
    });
  }

  /* ============================================================
     3. 马赛克打码
     ============================================================ */
  function initMosaic() {
    const drop = document.getElementById('mosDrop');
    const input = document.getElementById('mosInput');
    const canvas = document.getElementById('mosCanvas');
    const hint = document.getElementById('mosHint');
    const undoBtn = document.getElementById('mosUndo');
    const clearBtn = document.getElementById('mosClear');
    const runBtn = document.getElementById('mosRun');
    const modeEl = document.getElementById('mosMode');
    const sizeEl = document.getElementById('mosSize');
    if (!drop || !canvas) return;

    let img = null, file = null, rects = [], drawing = null;

    function redraw() {
      if (!img) return;
      canvas.hidden = false;
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      rects.forEach(r => {
        ctx.save();
        ctx.strokeStyle = '#ccf24d';
        ctx.lineWidth = Math.max(2, canvas.width / 500);
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.restore();
      });
      const on = rects.length > 0;
      if (undoBtn) undoBtn.disabled = !on;
      if (clearBtn) clearBtn.disabled = !on;
      if (runBtn) runBtn.disabled = !on;
      if (hint) hint.textContent = on ? `已框选 ${rects.length} 块区域` : '在图上按住鼠标拖出要打码的区域';
    }

    bindDrop(drop, input, async (files) => {
      file = files[0];
      const url = URL.createObjectURL(file);
      img = await loadImage(url).catch(() => null);
      URL.revokeObjectURL(url);
      rects = [];
      redraw();
    });

    const toCanvas = (e) => {
      const rect = canvas.getBoundingClientRect();
      const k = canvas.width / rect.width;
      return {
        x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * k)),
        y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * k))
      };
    };

    canvas.addEventListener('mousedown', (e) => {
      if (!img) return;
      const p = toCanvas(e);
      drawing = { x0: p.x, y0: p.y, x: p.x, y: p.y, w: 0, h: 0 };
    });
    canvas.addEventListener('mousemove', (e) => {
      if (!drawing) return;
      const p = toCanvas(e);
      drawing.x = Math.min(drawing.x0, p.x);
      drawing.y = Math.min(drawing.y0, p.y);
      drawing.w = Math.abs(p.x - drawing.x0);
      drawing.h = Math.abs(p.y - drawing.y0);
      redraw();
      const ctx = canvas.getContext('2d');
      ctx.strokeStyle = 'rgba(204,242,77,.9)';
      ctx.lineWidth = Math.max(2, canvas.width / 400);
      ctx.setLineDash([6, 5]);
      ctx.strokeRect(drawing.x, drawing.y, drawing.w, drawing.h);
    });
    window.addEventListener('mouseup', () => {
      if (!drawing) return;
      if (drawing.w > 4 && drawing.h > 4) rects.push({ x: drawing.x, y: drawing.y, w: drawing.w, h: drawing.h });
      drawing = null;
      redraw();
    });

    if (undoBtn) undoBtn.addEventListener('click', () => { rects.pop(); redraw(); });
    if (clearBtn) clearBtn.addEventListener('click', () => { rects = []; redraw(); });

    if (runBtn) runBtn.addEventListener('click', async () => {
      if (!img || !rects.length) return;
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const mode = modeEl ? modeEl.value : 'pixel';
      const size = Math.max(4, Number(sizeEl.value) || 14);

      for (const r of rects) {
        if (mode === 'fill') {
          ctx.fillStyle = '#111111';
          ctx.fillRect(r.x, r.y, r.w, r.h);
          continue;
        }
        if (mode === 'blur') {
          ctx.save();
          ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
          const tmp = document.createElement('canvas');
          tmp.width = c.width; tmp.height = c.height;
          tmp.getContext('2d').drawImage(c, 0, 0);
          ctx.filter = `blur(${Math.max(2, size / 2)}px)`;
          ctx.drawImage(tmp, 0, 0);
          ctx.restore();
          continue;
        }
        /* 马赛克：按块取平均色再填充 */
        const sx = r.x, sy = r.y, sw = r.w, sh = r.h;
        const data = ctx.getImageData(sx, sy, sw, sh).data;
        for (let by = 0; by < sh; by += size) {
          for (let bx = 0; bx < sw; bx += size) {
            let r0 = 0, g0 = 0, b0 = 0, n = 0;
            const wEnd = Math.min(size, sw - bx), hEnd = Math.min(size, sh - by);
            for (let y = 0; y < hEnd; y += 2) {
              for (let x = 0; x < wEnd; x += 2) {
                const i = ((by + y) * sw + (bx + x)) * 4;
                r0 += data[i]; g0 += data[i + 1]; b0 += data[i + 2]; n++;
              }
            }
            if (!n) continue;
            ctx.fillStyle = `rgb(${Math.round(r0 / n)},${Math.round(g0 / n)},${Math.round(b0 / n)})`;
            ctx.fillRect(sx + bx, sy + by, wEnd, hEnd);
          }
        }
      }
      const isPng = file && /png/i.test(file.type);
      const blob = await canvasToBlob(c, isPng ? 'image/png' : 'image/jpeg', 0.92);
      downloadBlob(blob, baseName(file.name) + '-masked.' + (isPng ? 'png' : 'jpg'));
      toast('已应用打码并导出', 'ok');
    });
  }

  /* ============================================================
     4. 主色提取
     ============================================================ */
  function initColor() {
    const drop = document.getElementById('colorDrop');
    const input = document.getElementById('colorInput');
    const canvas = document.getElementById('colorCanvas');
    const hint = document.getElementById('colorHint');
    const sw = document.getElementById('colorSwatches');
    const runBtn = document.getElementById('colorRun');
    const cssBtn = document.getElementById('colorCopyCss');
    const countEl = document.getElementById('colorCount');
    if (!drop || !sw) return;

    let img = null, palette = [];

    bindDrop(drop, input, async (files) => {
      const f = files[0];
      const url = URL.createObjectURL(f);
      img = await loadImage(url).catch(() => null);
      URL.revokeObjectURL(url);
      if (runBtn) runBtn.disabled = !img;
      if (canvas && img) {
        canvas.hidden = false;
        canvas.width = Math.min(560, img.naturalWidth);
        canvas.height = Math.round(img.naturalHeight * (canvas.width / img.naturalWidth));
        canvas.style.cursor = 'crosshair';
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      }
      if (hint) hint.textContent = img ? '已载入，点「提取主色」' : '图片解码失败';
    });

    function extract(n) {
      const c = document.createElement('canvas');
      const maxW = 260;
      const k = Math.min(1, maxW / img.naturalWidth);
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      const buckets = new Map();
      let ar = 0, ag = 0, ab = 0, total = 0;
      for (let i = 0; i < d.length; i += 4) {
        const a = d[i + 3];
        if (a < 40) continue;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        ar += r; ag += g; ab += b; total++;
        const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
        const cur = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
        cur.r += r; cur.g += g; cur.b += b; cur.n++;
        buckets.set(key, cur);
      }
      if (!total) return { list: [], avg: null };
      const list = Array.from(buckets.values())
        .map(v => ({ r: Math.round(v.r / v.n), g: Math.round(v.g / v.n), b: Math.round(v.b / v.n), n: v.n }))
        .sort((a, b) => b.n - a.n)
        .slice(0, n)
        .map(v => ({ ...v, hex: '#' + [v.r, v.g, v.b].map(x => x.toString(16).padStart(2, '0')).join('') }));
      return {
        list,
        avg: '#' + [Math.round(ar / total), Math.round(ag / total), Math.round(ab / total)].map(x => x.toString(16).padStart(2, '0')).join('')
      };
    }

    if (runBtn) runBtn.addEventListener('click', () => {
      if (!img) return;
      const n = Number(countEl ? countEl.value : 8) || 8;
      const res = extract(n);
      palette = res.list;
      if (!palette.length) { sw.innerHTML = '<div class="muted">没有可分析的不透明像素</div>'; return; }
      sw.innerHTML = palette.map(c =>
        `<button class="swatch" type="button" data-hex="${c.hex}" title="点击复制 ${c.hex}">
           <i style="background:${c.hex}"></i><span>${c.hex}</span></button>`).join('') +
        (res.avg ? `<div class="muted" style="width:100%;margin-top:4px">平均色 ${res.avg}</div>` : '');
      sw.querySelectorAll('.swatch').forEach(b => b.addEventListener('click', async () => {
        const hex = b.dataset.hex;
        try {
          if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(hex);
          else await navigator.clipboard.writeText(hex);
          toast('已复制 ' + hex, 'ok');
        } catch (_) { toast(hex); }
      }));
      if (cssBtn) cssBtn.disabled = false;
      if (hint) hint.textContent = `共 ${palette.length} 个主色`;
    });

    if (cssBtn) cssBtn.addEventListener('click', async () => {
      const text = palette.map((c, i) => `  --c${i + 1}: ${c.hex};`).join('\n');
      const css = ':root{\n' + text + '\n}';
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(css);
        else await navigator.clipboard.writeText(css);
        toast('CSS 变量已复制', 'ok');
      } catch (_) { toast('复制失败', 'err'); }
    });

    /* 点击画布取单像素颜色 */
    if (canvas) canvas.addEventListener('click', async (e) => {
      if (!img) return;
      const rect = canvas.getBoundingClientRect();
      const x = Math.round((e.clientX - rect.left) / rect.width * img.naturalWidth);
      const y = Math.round((e.clientY - rect.top) / rect.height * img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = 1; c.height = 1;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, x, y, 1, 1, 0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      const hex = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(hex);
        else await navigator.clipboard.writeText(hex);
        toast(`取色 ${hex}（已复制）`, 'ok');
      } catch (_) { toast('取色 ' + hex); }
    });
  }

  /* ============================================================
     5. ICO
     ============================================================ */
  const ICO_SIZES = [16, 32, 48, 64, 128, 256];

  function buildIco(pngBlobs, sizes) {
    /* ICONDIR + ICONDIRENTRY[] + PNG 数据（Vista+ 支持 PNG 载荷） */
    const parts = [];
    const header = new Uint8Array(6);
    header[2] = 1;                        // type = icon
    header[4] = pngBlobs.length & 0xff;   // count
    header[5] = (pngBlobs.length >> 8) & 0xff;
    parts.push(header);

    let offset = 6 + 16 * pngBlobs.length;
    const entries = [];
    pngBlobs.forEach((b, i) => {
      const s = sizes[i];
      const e = new Uint8Array(16);
      e[0] = s >= 256 ? 0 : s;
      e[1] = s >= 256 ? 0 : s;
      e[2] = 0; e[3] = 0;
      e[4] = 1; e[5] = 0;                 // planes
      e[6] = 32; e[7] = 0;                // bit count
      const len = b.byteLength;
      e[8] = len & 0xff; e[9] = (len >> 8) & 0xff; e[10] = (len >> 16) & 0xff; e[11] = (len >> 24) & 0xff;
      e[12] = offset & 0xff; e[13] = (offset >> 8) & 0xff; e[14] = (offset >> 16) & 0xff; e[15] = (offset >> 24) & 0xff;
      offset += len;
      entries.push(e);
    });
    entries.forEach(e => parts.push(e));
    pngBlobs.forEach(b => parts.push(new Uint8Array(b)));
    return new Blob(parts, { type: 'image/x-icon' });
  }

  function initIco() {
    const drop = document.getElementById('icoDrop');
    const input = document.getElementById('icoInput');
    const list = document.getElementById('icoList');
    const runBtn = document.getElementById('icoRun');
    const pngBtn = document.getElementById('icoPngs');
    const preview = document.getElementById('icoPreview');
    if (!drop) return;

    let img = null, file = null;

    bindDrop(drop, input, async (files) => {
      file = files[0];
      fileLabel(list, [file]);
      const url = URL.createObjectURL(file);
      img = await loadImage(url).catch(() => null);
      URL.revokeObjectURL(url);
      if (runBtn) runBtn.disabled = !img;
      if (pngBtn) pngBtn.disabled = !img;
      if (preview && img) {
        /* 各尺寸等比预览 */
        preview.innerHTML = '';
        for (const s of [16, 32, 48, 64, 128]) {
          const c = document.createElement('canvas');
          c.width = s; c.height = s;
          c.getContext('2d').drawImage(img, 0, 0, s, s);
          const wrap = document.createElement('div');
          wrap.style.textAlign = 'center';
          wrap.appendChild(c);
          const label = document.createElement('div');
          label.className = 'mono';
          label.style.cssText = 'font-size:10px;color:var(--muted);margin-top:4px';
          label.textContent = s + 'px';
          wrap.appendChild(label);
          preview.appendChild(wrap);
        }
      }
    });

    function renderSize(s) {
      const c = document.createElement('canvas');
      c.width = s; c.height = s;
      const ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, s, s);
      return c;
    }

    if (runBtn) runBtn.addEventListener('click', async () => {
      if (!img) return;
      const blobs = [];
      for (const s of ICO_SIZES) {
        const c = renderSize(s);
        blobs.push(await canvasToBlob(c, 'image/png'));
      }
      const ico = buildIco(blobs, ICO_SIZES);
      downloadBlob(ico, baseName(file.name) + '.ico');
      toast('已生成 .ico（含 6 种尺寸）', 'ok');
    });

    if (pngBtn) pngBtn.addEventListener('click', async () => {
      if (!img) return;
      const entries = [];
      for (const s of ICO_SIZES) {
        const c = renderSize(s);
        entries.push({ name: `icon-${s}.png`, blob: await canvasToBlob(c, 'image/png') });
      }
      try {
        await downloadAll(entries, baseName(file.name) + '-icons.zip');
        toast('已导出 PNG 套图', 'ok');
      } catch (e) { toast('导出失败：' + e.message, 'err'); }
    });
  }

  /* ============================================================
     6. Base64
     ============================================================ */
  function initBase64() {
    const drop = document.getElementById('b64Drop');
    const input = document.getElementById('b64Input');
    const fmt = document.getElementById('b64Format');
    const out = document.getElementById('b64Out');
    const copyBtn = document.getElementById('b64Copy');
    const saveBtn = document.getElementById('b64Download');
    const inEl = document.getElementById('b64In');
    const decodeBtn = document.getElementById('b64Decode');
    const saveImgBtn = document.getElementById('b64Save');
    const preview = document.getElementById('b64Preview');
    const hint = document.getElementById('b64Hint');
    if (!drop || !out) return;

    let last = null, decodedBlob = null;

    bindDrop(drop, input, async (files) => {
      const f = files[0];
      const b64 = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result).split(',')[1] || '');
        r.onerror = () => rej(r.error);
        r.readAsDataURL(f);
      }).catch(() => '');
      if (!b64) { toast('读取失败', 'err'); return; }
      const mime = f.type || 'image/png';
      const mode = fmt ? fmt.value : 'raw';
      if (mode === 'dataurl') last = `data:${mime};base64,${b64}`;
      else if (mode === 'css') last = `background-image:url("data:${mime};base64,${b64}");`;
      else if (mode === 'html') last = `<img src="data:${mime};base64,${b64}" alt="${escapeHtml(baseName(f.name))}" />`;
      else last = b64;
      out.value = last;
      if (copyBtn) copyBtn.disabled = false;
      if (saveBtn) saveBtn.disabled = false;
    });

    if (fmt) fmt.addEventListener('change', () => { if (last) toast('重新拖入图片以套用新格式'); });

    if (copyBtn) copyBtn.addEventListener('click', async () => {
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(out.value);
        else await navigator.clipboard.writeText(out.value);
        toast('已复制 Base64', 'ok');
      } catch (_) { toast('复制失败', 'err'); }
    });

    if (saveBtn) saveBtn.addEventListener('click', () => {
      if (!last) return;
      downloadBlob(new Blob([last], { type: 'text/plain' }), 'base64.txt');
    });

    if (decodeBtn) decodeBtn.addEventListener('click', () => {
      let s = String(inEl.value || '').trim();
      if (!s) { toast('先粘贴 Base64', 'err'); return; }
      let mime = 'image/png';
      const m = s.match(/^data:([^;]+);base64,/);
      if (m) { mime = m[1]; s = s.slice(m[0].length); }
      s = s.replace(/\s+/g, '');
      try {
        const bin = atob(s);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        decodedBlob = new Blob([bytes], { type: mime });
        const url = URL.createObjectURL(decodedBlob);
        if (preview) { preview.hidden = false; preview.src = url; }
        if (hint) hint.textContent = `${mime} · ${fmtSize(decodedBlob.size)}`;
        if (saveImgBtn) saveImgBtn.disabled = false;
      } catch (e) {
        toast('不是合法的 Base64：' + e.message, 'err');
      }
    });

    if (saveImgBtn) saveImgBtn.addEventListener('click', () => {
      if (!decodedBlob) return;
      const ext = (decodedBlob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      downloadBlob(decodedBlob, 'decoded.' + ext);
    });
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    if (bound) return;
    bound = true;
    bindSubtabs();
    try { initExif(); } catch (e) { console.error('[图像增强] EXIF', e); }
    try { initLogo(); } catch (e) { console.error('[图像增强] Logo', e); }
    try { initMosaic(); } catch (e) { console.error('[图像增强] 马赛克', e); }
    try { initColor(); } catch (e) { console.error('[图像增强] 主色', e); }
    try { initIco(); } catch (e) { console.error('[图像增强] ICO', e); }
    try { initBase64(); } catch (e) { console.error('[图像增强] Base64', e); }
  }

  return { init };
})();
