/* ============================================================
   PDF 进阶工具集（js/pdf-pro.js）—— 融合自 PDFCraft 的功能
   ------------------------------------------------------------
   15 个工具，全部纯本地：
     页面整理：反转顺序 / 交替合并(正反面扫描) / 合并为单页 /
               N合一拼版 / 添加空白页 / 删除空白页 / 小册子拼版
     内容提取：提取图片 / PDF转Markdown / PDF转JSON
     转换增强：光栅化PDF(可选DPI) / 反转颜色(夜间模式)
     信息与修复：删除注释 / 元数据查看·编辑·清除 / 页面尺寸分析 / 书脊厚度计算
   技术底座：pdf-lib（矢量，无损）+ pdf.js（渲染，经 ConvertCore）
   设计约束（可用、稳定）：
     · 全部输出走 downloadAll（单文件直下、多文件打包 zip）
     · 加密文件显式报错提示，不产出损坏文件
     · 大文件（>80MB）给出体积提示；逐页处理间让出主线程
   ============================================================ */
'use strict';

const PdfPro = (() => {

  const A4 = { w: 595.28, h: 841.89 };
  const MAX_PAGE_PT = 14000;           // pdf-lib 单页边长上限（留余量）
  const BIG_FILE = 80 * 1024 * 1024;

  /* ---------------- 基础工具 ---------------- */
  async function toBytes(file) {
    if (file.size > BIG_FILE) toast('文件较大（' + fmtSize(file.size) + '），处理可能需要一些时间', 'info', 5000);
    return await readAsArrayBuffer(file);
  }

  async function loadDoc(file) {
    try {
      return await PDFLib.PDFDocument.load(await toBytes(file), { ignoreEncryption: true });
    } catch (e) {
      if (/password|encrypted/i.test(String(e && e.message))) {
        throw new Error('该 PDF 已加密，请先在「PDF 工具 → 解密」或输入密码后处理');
      }
      throw new Error('无法解析该 PDF：' + (e && e.message));
    }
  }

  async function openPdf(file) {
    try {
      return await ConvertCore.openPdf(file);
    } catch (e) {
      if (/password/i.test(String(e && e.message))) throw new Error('该 PDF 已加密，无法读取');
      throw e;
    }
  }

  const sleep0 = () => new Promise(r => setTimeout(r, 0));

  /* ============================================================
     页面整理
     ============================================================ */

  /* 反转页面顺序 */
  async function reverse(files, opt, prog) {
    const entries = [];
    for (let f = 0; f < files.length; f++) {
      const file = files[f];
      prog.set((f / files.length) * 90, `${file.name}：读取中`);
      const src = await loadDoc(file);
      const out = await PDFLib.PDFDocument.create();
      const idx = [];
      for (let i = src.getPageCount() - 1; i >= 0; i--) idx.push(i);
      const copied = await out.copyPages(src, idx);
      copied.forEach(p => out.addPage(p));
      const bytes = await out.save();
      entries.push({ name: pBase(file.name) + '_反转.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) });
      await sleep0();
    }
    prog.set(95, '打包下载…');
    await downloadAll(entries, entries.length > 1 ? '反转页面结果.zip' : entries[0].name);
    return entries;
  }

  /* 交替合并：正面/背面两组扫描页交错合并 */
  async function alternate(files, opt, prog) {
    if (!files || files.length < 2) throw new Error('请一次选中两个 PDF：先选【正面】扫描，再选【背面】扫描');
    const a = await loadDoc(files[0]);
    const b = await loadDoc(files[1]);
    const out = await PDFLib.PDFDocument.create();
    const na = a.getPageCount(), nb = b.getPageCount();
    const max = Math.max(na, nb);
    const pa = [], pb = [];
    for (let k = 0; k < max; k++) {
      if (k < na) pa.push(k);
      if (k < nb) pb.push(k);
    }
    prog.set(30, `交错排列 ${na}+${nb} 页…`);
    const ca = await out.copyPages(a, pa);
    const cb = await out.copyPages(b, pb);
    const ia = ca[Symbol.iterator](), ib = cb[Symbol.iterator]();
    for (let k = 0; k < max; k++) {
      if (k < na) out.addPage(ia.next().value);
      if (k < nb) out.addPage(ib.next().value);
    }
    const bytes = await out.save();
    await downloadAll([{ name: '交替合并.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) }], '交替合并.pdf');
    return { pages: na + nb };
  }

  /* 合并为单页（长页）：矢量无损，超过单页上限自动分卷 */
  async function mergeSingle(files, opt, prog) {
    const file = files[0];
    const src = await loadDoc(file);
    const n = src.getPageCount();
    const embedded = await (async () => {
      const out = await PDFLib.PDFDocument.create();   // embedPdf 需要目标 doc
      return out.embedPdf(await src.save(), [...Array(n).keys()]);
    })();
    let widths = 0, heights = [];
    for (let i = 0; i < n; i++) {
      widths = Math.max(widths, embedded[i].width);
      heights.push(embedded[i].height);
    }
    // 分卷：累计高度超过上限就切一卷
    const chunks = [];
    let cur = [], acc = 0;
    for (const h of heights) {
      if (acc + h > MAX_PAGE_PT && cur.length) { chunks.push(cur); cur = []; acc = 0; }
      cur.push(h); acc += h;
    }
    if (cur.length) chunks.push(cur);

    const out = await PDFLib.PDFDocument.create();
    let idx = 0;
    for (const chunk of chunks) {
      const H = chunk.reduce((a, b) => a + b, 0);
      const page = out.addPage([widths, H]);
      let y = H;
      for (const h of chunk) {
        y -= h;
        page.drawPage(embedded[idx], { x: 0, y, width: widths, height: h });
        idx++;
      }
    }
    const bytes = await out.save();
    await downloadAll([{ name: pBase(file.name) + '_长页.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) }], '长页.pdf');
    return { pages: n, volumes: chunks.length };
  }

  /* N 合一拼版（矢量） */
  async function nUp(files, opt, prog) {
    const per = Number(opt.per) || 4;
    const grid = { 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3] }[per];
    if (!grid) throw new Error('不支持的拼版规格');
    const file = files[0];
    const src = await loadDoc(file);
    const n = src.getPageCount();
    const embedded = await (async () => {
      const tmp = await PDFLib.PDFDocument.create();
      return tmp.embedPdf(await src.save(), [...Array(n).keys()]);
    })();
    const [cols, rows] = grid;
    const out = await PDFLib.PDFDocument.create();
    const land = per === 2 || per === 6;      // 2/6 用横向
    const W = land ? A4.h : A4.w, H = land ? A4.w : A4.h;
    const cw = W / cols, ch = H / rows;
    for (let s = 0; s < n; s += per) {
      const page = out.addPage([W, H]);
      for (let k = 0; k < per && s + k < n; k++) {
        const ep = embedded[s + k];
        const sc = Math.min((cw - 6) / ep.width, (ch - 6) / ep.height);
        const w = ep.width * sc, h = ep.height * sc;
        const cx = (k % cols) * cw + (cw - w) / 2;
        const cy = H - (Math.floor(k / cols) + 1) * ch + (ch - h) / 2;
        page.drawPage(ep, { x: cx, y: cy, width: w, height: h });
      }
      prog.set(10 + (s / n) * 80, `拼版 ${Math.min(s + per, n)}/${n} 页`);
      await sleep0();
    }
    const bytes = await out.save();
    await downloadAll([{ name: pBase(file.name) + `_${per}合一.pdf`, blob: new Blob([bytes], { type: 'application/pdf' }) }], '拼版.pdf');
    return { pages: n, sheets: Math.ceil(n / per) };
  }

  /* 添加空白页 */
  async function addBlank(files, opt, prog) {
    const file = files[0];
    const doc = await loadDoc(file);
    const n = doc.getPageCount();
    const size = doc.getPage(0).getSize();
    const mode = opt.mode || 'end';
    const positions = [];
    if (mode === 'end') positions.push(n);
    else if (mode === 'afterEach') { for (let i = 1; i <= n; i++) positions.push(i * 2 - 1); }
    else {
      const pn = parseInt(opt.page, 10);
      if (!(pn >= 0 && pn <= n)) throw new Error(`页码超出范围（1-${n}）`);
      positions.push(pn);
    }
    // 从后往前插入，避免索引位移
    positions.sort((a, b) => b - a).forEach(i => doc.insertPage(i, [size.width, size.height]));
    const bytes = await doc.save();
    await downloadAll([{ name: pBase(file.name) + '_加空白页.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) }], '加空白页.pdf');
    return { added: positions.length };
  }

  /* 删除空白页：pdf.js 低清渲染检测，pdf-lib 矢量重建（保留原矢量质量） */
  async function removeBlank(files, opt, prog) {
    const file = files[0];
    const pdf = await openPdf(file);
    const n = pdf.numPages;
    const keep = [];
    for (let p = 1; p <= n; p++) {
      const cv = await ConvertCore.pdfPageToCanvas(pdf, p, 0.3);
      const ctx = cv.getContext('2d');
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let nonWhite = 0, total = cv.width * cv.height;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] < 246 || d[i + 1] < 246 || d[i + 2] < 246) nonWhite++;
      }
      if (nonWhite / total > 0.004) keep.push(p - 1);
      prog.set(10 + (p / n) * 60, `检测 ${p}/${n} 页`);
      cv.width = cv.height = 0;
      await sleep0();
    }
    await pdf.destroy();
    if (!keep.length) throw new Error('所有页面都被判定为空白，已停止（请检查文件）');
    const removed = n - keep.length;
    const src = await loadDoc(file);
    const out = await PDFLib.PDFDocument.create();
    const copied = await out.copyPages(src, keep);
    copied.forEach(p => out.addPage(p));
    const bytes = await out.save();
    await downloadAll([{ name: pBase(file.name) + '_去空白页.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) }], '去空白页.pdf');
    return { total: n, removed };
  }

  /* 小册子拼版（骑马钉）：重排 + 2-up 横向 A4 */
  async function booklet(files, opt, prog) {
    const file = files[0];
    const src = await loadDoc(file);
    const n = src.getPageCount();
    const sheets4 = Math.ceil(n / 4) * 4;
    // 骑马钉页序：[末,1,2,末-1,末-2,3,4,末-3,...]（不足补空白）
    const order = [];
    let l = 0, r = sheets4 - 1, turn = 0;
    while (l < r) {
      if (turn % 2 === 0) { order.push(r--, l++); }
      else { order.push(l++, r--); }
      turn++;
    }
    const padded = [...Array(sheets4).keys()].map(i => (i < n ? i : null));
    const seq = order.map(i => padded[i]);           // null = 空白位
    const out = await PDFLib.PDFDocument.create();
    const real = seq.filter(i => i !== null);
    const embedded = real.length
      ? await (async () => { const t = await PDFLib.PDFDocument.create(); return t.embedPdf(await src.save(), real); })()
      : [];
    const map = new Map(); real.forEach((v, k) => map.set(v, embedded[k]));
    const W = A4.h, H = A4.w;                        // 横向 A4
    for (let s = 0; s < seq.length; s += 2) {
      const page = out.addPage([W, H]);
      for (let k = 0; k < 2; k++) {
        const pi = seq[s + k];
        if (pi == null) continue;
        const ep = map.get(pi);
        const sc = Math.min((W / 2 - 8) / ep.width, (H - 8) / ep.height);
        const w = ep.width * sc, h = ep.height * sc;
        page.drawPage(ep, {
          x: k === 0 ? (W / 2 - w) / 2 : W / 2 + (W / 2 - w) / 2,
          y: (H - h) / 2, width: w, height: h
        });
      }
      prog.set(10 + (s / seq.length) * 80, `拼版 ${s / 2 + 1}/${seq.length / 2} 面`);
      await sleep0();
    }
    const bytes = await out.save();
    await downloadAll([{ name: pBase(file.name) + '_小册子.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) }], '小册子.pdf');
    return { pages: n, sheets: sheets4 / 4 };
  }

  /* ============================================================
     内容提取
     ============================================================ */

  /* 提取图片：pdf.js 操作流遍历 paintImageXObject */
  async function extractImages(files, opt, prog) {
    const entries = [];
    let found = 0;
    for (let f = 0; f < files.length; f++) {
      const file = files[f];
      const pdf = await openPdf(file);
      const stem = pBase(file.name);
      let serial = 0;
      for (let p = 1; p <= pdf.numPages; p++) {
        prog.set((f + (p / pdf.numPages)) / files.length * 90, `${file.name}：第 ${p}/${pdf.numPages} 页`);
        try {
          const page = await pdf.getPage(p);
          const ops = await page.getOperatorList();
          const { fnArray, argsArray } = ops;
          for (let i = 0; i < fnArray.length; i++) {
            if (fnArray[i] !== pdfjsLib.OPS.paintImageXObject && fnArray[i] !== pdfjsLib.OPS.paintJpegXObject) continue;
            const key = argsArray[i][0];
            if (typeof key !== 'string' || key.startsWith('g_')) continue;   // 跳过内部生成对象
            let obj;
            try { obj = await new Promise((res) => { try { page.objs.get(key, res); } catch (_) { res(null); } }); } catch (_) { continue; }
            if (!obj || !obj.width || !obj.height) continue;
            if (obj.width < 60 || obj.height < 60) continue;                 // 过滤小装饰图
            const cv = document.createElement('canvas');
            cv.width = obj.width; cv.height = obj.height;
            const ctx = cv.getContext('2d');
            if (obj.bitmap) { ctx.drawImage(obj.bitmap, 0, 0); }
            else if (obj.data) {
              const imgData = new ImageData(new Uint8ClampedArray(obj.data), obj.width, obj.height);
              ctx.putImageData(imgData, 0, 0);
            } else { cv.width = cv.height = 0; continue; }
            const blob = await canvasToBlob(cv, 'image/png');
            cv.width = cv.height = 0;
            if (blob.size < 2048) continue;
            entries.push({ name: `${stem}_p${p}_${++serial}.png`, blob });
            found++;
          }
        } catch (_) { /* 单页失败不影响整体 */ }
        await sleep0();
      }
      await pdf.destroy();
    }
    if (!entries.length) throw new Error('没有提取到图片（可能都是文字或矢量内容）');
    prog.set(95, '打包下载…');
    await downloadAll(entries, `提取图片_${entries.length}张.zip`);
    return { found };
  }

  /* PDF → Markdown */
  async function toMarkdown(files, opt, prog) {
    const entries = [];
    for (let f = 0; f < files.length; f++) {
      const file = files[f];
      prog.set((f / files.length) * 85, `${file.name}：解析结构`);
      const { blocks } = await ConvertCore.pdfToBlocks(file);
      const md = [];
      let prevPage = false;
      blocks.forEach(b => {
        if (b.type === 'pagebreak') { md.push('---'); prevPage = true; return; }
        const t = String(b.text || '').trim();
        if (!t) return;
        if (b.type === 'h1') md.push('# ' + t);
        else if (b.type === 'h2') md.push('## ' + t);
        else if (b.type === 'h3') md.push('### ' + t);
        else if (b.list) md.push('- ' + t);
        else md.push(t);
        prevPage = false;
      });
      entries.push({ name: pBase(file.name) + '.md', blob: new Blob([md.join('\n\n')], { type: 'text/markdown' }) });
      await sleep0();
    }
    prog.set(95, '下载…');
    await downloadAll(entries, entries.length > 1 ? 'PDF转Markdown.zip' : entries[0].name);
    return { count: entries.length };
  }

  /* PDF → JSON */
  async function toJson(files, opt, prog) {
    const entries = [];
    for (let f = 0; f < files.length; f++) {
      const file = files[f];
      const pdf = await openPdf(file);
      const pages = [];
      for (let p = 1; p <= pdf.numPages; p++) {
        prog.set((f + p / pdf.numPages) / files.length * 85, `${file.name}：第 ${p}/${pdf.numPages} 页`);
        const page = await pdf.getPage(p);
        const vp = page.getViewport({ scale: 1 });
        const { lines } = await ConvertCore.pdfPageLines(pdf, p);
        pages.push({
          page: p, widthPt: Math.round(vp.width * 100) / 100, heightPt: Math.round(vp.height * 100) / 100,
          lines: lines.map(l => ({ text: l.text, size: Math.round(l.size * 10) / 10, y: Math.round(l.y) }))
        });
        await sleep0();
      }
      await pdf.destroy();
      const payload = { file: file.name, pages };
      entries.push({ name: pBase(file.name) + '.json', blob: new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' }) });
    }
    await downloadAll(entries, entries.length > 1 ? 'PDF转JSON.zip' : entries[0].name);
    return { count: entries.length };
  }

  /* ============================================================
     转换增强
     ============================================================ */

  /* 光栅化 / 反转颜色 共用：逐页渲染 → 图像 PDF */
  async function renderToImagePdf(files, opt, prog, mode) {
    const dpi = Math.max(72, Math.min(300, Number(opt.dpi) || 150));
    const fmt = mode === 'invert' ? 'image/png' : (opt.fmt === 'jpeg' ? 'image/jpeg' : 'image/png');
    const q = fmt === 'image/jpeg' ? 0.86 : undefined;
    const entries = [];
    for (let f = 0; f < files.length; f++) {
      const file = files[f];
      const pdf = await openPdf(file);
      const out = await PDFLib.PDFDocument.create();
      for (let p = 1; p <= pdf.numPages; p++) {
        prog.set((f + (p - 0.5) / pdf.numPages) / files.length * 90, `${file.name}：第 ${p}/${pdf.numPages} 页`);
        const cv = await ConvertCore.pdfPageToCanvas(pdf, p, dpi / 72);
        if (mode === 'invert') {
          const ctx = cv.getContext('2d');
          const img = ctx.getImageData(0, 0, cv.width, cv.height);
          const d = img.data;
          for (let i = 0; i < d.length; i += 4) {
            d[i] = 255 - d[i]; d[i + 1] = 255 - d[i + 1]; d[i + 2] = 255 - d[i + 2];
          }
          ctx.putImageData(img, 0, 0);
        }
        const blob = await canvasToBlob(cv, fmt, q);
        const pt1 = (await pdf.getPage(p)).getViewport({ scale: 1 });
        const page = out.addPage([pt1.width, pt1.height]);
        const bytes = await blob.arrayBuffer();
        const img = fmt === 'image/jpeg'
          ? await out.embedJpg(bytes)
          : await out.embedPng(bytes);
        page.drawImage(img, { x: 0, y: 0, width: pt1.width, height: pt1.height });
        cv.width = cv.height = 0;
        await sleep0();
      }
      await pdf.destroy();
      const outBytes = await out.save();
      const tag = mode === 'invert' ? '_夜间模式' : '_光栅化';
      entries.push({ name: pBase(file.name) + tag + '.pdf', blob: new Blob([outBytes], { type: 'application/pdf' }) });
    }
    prog.set(95, '下载…');
    await downloadAll(entries, entries.length > 1 ? (mode === 'invert' ? '夜间模式.zip' : '光栅化.zip') : entries[0].name);
    return { count: entries.length };
  }

  /* ============================================================
     信息与修复
     ============================================================ */

  /* 删除注释 */
  async function removeAnnots(files, opt, prog) {
    const { PDFName } = PDFLib;
    const entries = [];
    for (let f = 0; f < files.length; f++) {
      const file = files[f];
      const doc = await loadDoc(file);
      let pages = 0;
      doc.getPages().forEach(p => {
        if (p.node.delete(PDFName.of('Annots'))) pages++;
      });
      const bytes = await doc.save();
      entries.push({ name: pBase(file.name) + '_无注释.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) });
      await sleep0();
    }
    await downloadAll(entries, entries.length > 1 ? '删除注释.zip' : entries[0].name);
    return { count: entries.length };
  }

  /* 元数据：查看 / 编辑 / 清除 */
  async function metadata(files, opt, prog) {
    const file = files[0];
    const doc = await loadDoc(file);
    if (opt.action === 'view') {
      const g = (fn) => { try { const v = fn(); return v == null ? '' : String(v); } catch (_) { return ''; } };
      return {
        view: {
          标题: g(() => doc.getTitle()), 作者: g(() => doc.getAuthor()),
          主题: g(() => doc.getSubject()), 关键词: g(() => doc.getKeywords()),
          创建者: g(() => doc.getCreator()), 生成器: g(() => doc.getProducer()),
          页数: doc.getPageCount(), 大小: fmtSize(file.size)
        }
      };
    }
    if (opt.action === 'clear') {
      doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]);
      doc.setCreator(''); doc.setProducer('');
      try { doc.setCreationDate(new Date(0)); doc.setModificationDate(new Date(0)); } catch (_) { }
    } else {
      if (opt.title != null) doc.setTitle(String(opt.title).slice(0, 200));
      if (opt.author != null) doc.setAuthor(String(opt.author).slice(0, 200));
      if (opt.subject != null) doc.setSubject(String(opt.subject).slice(0, 300));
      if (opt.keywords != null) doc.setKeywords(String(opt.keywords).split(/[,，]/).map(s => s.trim()).filter(Boolean).slice(0, 20));
      doc.setModificationDate(new Date());
    }
    const bytes = await doc.save();
    await downloadAll([{ name: pBase(file.name) + '_元数据.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) }], '元数据.pdf');
    return { done: opt.action };
  }

  /* 页面尺寸分析 */
  async function pageDims(files, opt, prog) {
    const file = files[0];
    const doc = await loadDoc(file);
    const rows = doc.getPages().map((p, i) => {
      const s = p.getSize();
      return {
        page: i + 1,
        pt: `${Math.round(s.width)}×${Math.round(s.height)}`,
        mm: `${Math.round(s.width / 72 * 25.4)}×${Math.round(s.height / 72 * 25.4)}`,
        orient: s.width > s.height ? '横向' : s.width < s.height ? '纵向' : '方形'
      };
    });
    return { rows };
  }

  /* 书脊厚度计算 + 生成书脊 PDF */
  async function spineCalc(files, opt, prog) {
    const pages = Math.max(1, parseInt(opt.pages, 10) || 0);
    const thick = Math.max(0.02, Math.min(1, Number(opt.thick) || 0.086));   // 每张纸厚 mm
    const title = String(opt.title || '').slice(0, 40) || '书名';
    const author = String(opt.author || '').slice(0, 24);
    const bookH = Math.max(100, Math.min(320, Number(opt.height) || 210));   // 书高 mm
    const spineMm = Math.round(pages / 2 * thick * 10) / 10;
    if (spineMm < 3) throw new Error(`页数太少（${pages} 页 ≈ 书脊 ${spineMm}mm），通常 100 页以上才需要胶装书脊`);

    // 竖排文字用 canvas 绘制后嵌入（避免 CJK 字体嵌入问题）
    const px = 6;                                     // 1mm = 6px
    const W = Math.max(24, Math.round(spineMm * px));
    const H = Math.round(bookH * px);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#111111';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const fs = Math.min(W * 0.52, 30);
    ctx.font = `bold ${fs}px "Microsoft YaHei",sans-serif`;
    // 竖排：逐字往下画
    const chars = [...title];
    const gap = fs * 1.22;
    let y = H / 2 - ((chars.length - 1) * gap) / 2;
    for (const ch of chars) { ctx.fillText(ch, W / 2, y); y += gap; }
    if (author) {
      ctx.font = `${Math.max(10, fs * 0.55)}px "Microsoft YaHei",sans-serif`;
      ctx.fillStyle = '#333333';
      ctx.fillText(author, W / 2, H - fs * 1.4);
    }
    const blob = await canvasToBlob(cv, 'image/png');
    const out = await PDFLib.PDFDocument.create();
    // PDF 页面用 mm → pt
    const mmPt = 72 / 25.4;
    const page = out.addPage([spineMm * mmPt, bookH * mmPt]);
    const png = await out.embedPng(await blob.arrayBuffer());
    page.drawImage(png, { x: 0, y: 0, width: spineMm * mmPt, height: bookH * mmPt });
    const bytes = await out.save();
    await downloadAll([{ name: `书脊_${pages}页_${spineMm}mm.pdf`, blob: new Blob([bytes], { type: 'application/pdf' }) }], '书脊.pdf');
    return { spineMm, pages };
  }

  /* ---------------- 运行器 ---------------- */
  function pBase(name) { return baseName(name); }

  async function run(toolId, files, opt, prog) {
    const map = {
      reverse, alternate, mergeSingle, nUp, addBlank, removeBlank, booklet,
      extractImages, toMarkdown, toJson,
      rasterize: (f, o, p) => renderToImagePdf(f, o, p, 'raster'),
      invert: (f, o, p) => renderToImagePdf(f, o, p, 'invert'),
      removeAnnots, metadata, pageDims, spineCalc
    };
    const fn = map[toolId];
    if (!fn) throw new Error('未知工具');
    return await fn(files, opt, prog);
  }

  function renderResult(out, res) {
    out.innerHTML = '';
    if (!res) return;
    const box = document.createElement('div');
    box.className = 'summary';
    const parts = [];
    if (res.count != null) parts.push(`完成 ${res.count} 个文件`);
    if (res.pages != null) parts.push(`共 ${res.pages} 页`);
    if (res.sheets != null) parts.push(`拼成 ${res.sheets} 张`);
    if (res.removed != null) parts.push(`删除空白页 ${res.removed} 页`);
    if (res.found != null) parts.push(`提取图片 ${res.found} 张`);
    if (res.added != null) parts.push(`插入 ${res.added} 张空白页`);
    if (res.volumes != null && res.volumes > 1) parts.push(`因页高上限分成 ${res.volumes} 个长页`);
    if (res.spineMm != null) parts.push(`书脊厚度 ${res.spineMm}mm`);
    if (res.done === 'clear') parts.push('元数据已清空');
    if (res.done === 'edit') parts.push('元数据已更新');
    if (res.rows) {
      out.appendChild(box);
      const tb = document.createElement('div');
      tb.className = 'table-wrap mt8';
      const table = document.createElement('table');
      table.className = 'preview-table';
      table.innerHTML = '<thead><tr><th>页</th><th>pt</th><th>mm</th><th>方向</th></tr></thead><tbody>' +
        res.rows.map(r => `<tr><td>${r.page}</td><td>${r.pt}</td><td>${r.mm}</td><td>${r.orient}</td></tr>`).join('') +
        '</tbody>';
      tb.appendChild(table);
      out.appendChild(tb);
      return;
    }
    if (res.view) {
      out.appendChild(box);
      const tb = document.createElement('div');
      tb.className = 'table-wrap mt8';
      const table = document.createElement('table');
      table.className = 'preview-table';
      table.innerHTML = '<tbody>' + Object.entries(res.view).map(([k, v]) =>
        `<tr><th style="width:90px">${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('') + '</tbody>';
      tb.appendChild(table);
      out.appendChild(tb);
      return;
    }
    box.textContent = parts.length ? parts.join(' · ') : '完成';
    out.appendChild(box);
  }

  /* ---------------- 自检（接入 自检页） ----------------
     check: (name, cond, info) => void，由 selftest.js 绑定到对应 section */
  async function selftest(check) {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    async function mkPdf(pages) {
      const d = await PDFLib.PDFDocument.create();
      const font = await d.embedFont(PDFLib.StandardFonts.Helvetica);
      for (let i = 0; i < pages; i++) {
        const pg = d.addPage([595, 842]);
        pg.drawText('Page ' + (i + 1), { x: 60, y: 760, size: 24, font });
      }
      return new File([await d.save()], 't.pdf', { type: 'application/pdf' });
    }
    const fakeProg = { set() { } };
    const dl = [];   // 拦截 downloadAll
    const origDl = window.downloadAll;
    window.downloadAll = async (entries) => { entries.forEach(e => dl.push(e)); };

    try {
      let f5 = await mkPdf(5);
      let dl0 = () => dl[dl.length - 1];
      await reverse([f5], {}, fakeProg);
      const rb = new Uint8Array(await dl0().blob.arrayBuffer());
      const rd = await PDFLib.PDFDocument.load(rb);
      const pdfjs = await ConvertCore.openPdf(new Blob([rb]));
      const firstLine = await ConvertCore.pdfPageLines(pdfjs, 1);
      check('反转页面顺序', rd.getPageCount() === 5 && /Page 5/.test(firstLine.lines[0] ? firstLine.lines[0].text : ''), `${rd.getPageCount()} 页`);
      await pdfjs.destroy();

      dl.length = 0;
      const f2 = await mkPdf(3);
      await alternate([f5, f2], {}, fakeProg);
      const am = await PDFLib.PDFDocument.load(new Uint8Array(await dl[0].blob.arrayBuffer()));
      check('交替合并（3+5 交错）', am.getPageCount() === 8, `${am.getPageCount()} 页`);

      dl.length = 0;
      await mergeSingle([f5], {}, fakeProg);
      const ms = await PDFLib.PDFDocument.load(new Uint8Array(await dl[0].blob.arrayBuffer()));
      check('合并为单页（长页）', ms.getPageCount() === 1, `${ms.getPageCount()} 个长页`);

      dl.length = 0;
      await nUp([f5], { per: 4 }, fakeProg);
      const nu = await PDFLib.PDFDocument.load(new Uint8Array(await dl[0].blob.arrayBuffer()));
      check('4合一拼版', nu.getPageCount() === 2, `${nu.getPageCount()} 张`);

      dl.length = 0;
      await addBlank([f5], { mode: 'end' }, fakeProg);
      const ab = await PDFLib.PDFDocument.load(new Uint8Array(await dl[0].blob.arrayBuffer()));
      check('添加空白页（末尾）', ab.getPageCount() === 6, `${ab.getPageCount()} 页`);

      dl.length = 0;
      await booklet([f5], {}, fakeProg);
      const bk = await PDFLib.PDFDocument.load(new Uint8Array(await dl[0].blob.arrayBuffer()));
      check('小册子拼版（5页→8面）', bk.getPageCount() === 4, `${bk.getPageCount()} 面（2 张纸双面）`);

      dl.length = 0;
      await metadata([f5], { action: 'clear' }, fakeProg);
      const md = await PDFLib.PDFDocument.load(new Uint8Array(await dl[0].blob.arrayBuffer()));
      check('清除元数据', (md.getTitle() || '') === '', `title="${md.getTitle() || ''}"`);

      dl.length = 0;
      await removeAnnots([f5], {}, fakeProg);
      check('删除注释（无注释文档）', dl.length === 1, '流程完成');

      dl.length = 0;
      const rj = await toJson([f5], {}, fakeProg);
      const jt = await dl[0].blob.text();
      check('PDF转JSON', /"lines"/.test(jt) && /Page 1/.test(jt), `${jt.length} 字节`);

      dl.length = 0;
      await toMarkdown([f5], {}, fakeProg);
      const mt = await dl[0].blob.text();
      check('PDF转Markdown', /Page \d/.test(mt), `${mt.length} 字节`);

      dl.length = 0;
      const ri = await renderToImagePdf([f2], { dpi: 96 }, fakeProg, 'invert');
      const iv = await PDFLib.PDFDocument.load(new Uint8Array(await dl[0].blob.arrayBuffer()));
      check('反转颜色（夜间模式）', iv.getPageCount() === 3, `${iv.getPageCount()} 页图像`);

      dl.length = 0;
      const rr = await renderToImagePdf([f2], { dpi: 96, fmt: 'jpeg' }, fakeProg, 'raster');
      check('光栅化PDF', dl.length === 1, '完成');
    } finally {
      window.downloadAll = origDl;
    }
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    /* 每个工具卡片：data-tool + 内部的 drop/input/按钮 */
    document.querySelectorAll('#panel-pdfpro [data-tool]').forEach(card => {
      const tool = card.dataset.tool;
      const drop = card.querySelector('.drop');
      const input = card.querySelector('input[type=file]');
      const btn = null; // 使用多按钮绑定
      const out = card.querySelector('.pp-out');
      const list = card.querySelector('.pp-list');
      let picked = [];
      const multiple = card.dataset.multiple === '1';

      const renderList = () => {
        if (!list) return;
        list.innerHTML = '';
        picked.forEach(f => {
          const li = document.createElement('li');
          li.innerHTML = `<span class="fname">${escapeHtml(f.name)}</span><span class="fsize">${fmtSize(f.size)}</span>`;
          list.appendChild(li);
        });
        const cnt = card.querySelector('.pp-count');
        if (cnt) cnt.textContent = `已选 ${picked.length} 个`;
      };

      if (drop && input) {
        bindDrop(drop, input, fs => {
          picked = multiple ? picked.concat(fs).slice(0, 10) : fs.slice(0, 1);
          renderList();
        }, f => !f.type || /pdf|octet-stream/i.test(f.type) || /\.pdf$/i.test(f.name) || tool === 'spine');
      }

      const opt = () => {
        const o = {};
        card.querySelectorAll('[data-opt]').forEach(el => {
          o[el.dataset.opt] = el.type === 'checkbox' ? el.checked : el.value;
        });
        return o;
      };

      const doRun = async (btn, extra) => {
        if (tool !== 'spine' && !picked.length) { toast('请先选择 PDF 文件', 'err'); return; }
        const progBox = card.querySelector('.pp-prog');
        btn.disabled = true;
        out.innerHTML = '';
        const prog = makeProgress(progBox);
        try {
          const res = await run(tool, picked, Object.assign(opt(), extra || {}), prog);
          prog.set(100, '完成');
          renderResult(out, res);
          toast('处理完成', 'ok');
        } catch (e) {
          prog.set(0, '');
          out.innerHTML = `<div class="summary" style="background:var(--err-weak);color:var(--err)">${escapeHtml(e.message || '处理失败')}</div>`;
          toast(e.message || '处理失败', 'err');
        }
        btn.disabled = false;
      };
      card.querySelectorAll('button.run').forEach(btn => {
        btn.addEventListener('click', () => {
          const extra = tool === 'metadata'
            ? { action: btn.dataset.clear === '1' ? 'clear' : 'edit' }
            : null;
          doRun(btn, extra);
        });
      });

      /* 添加空白页：插入位置联动 */
      const blankMode = card.querySelector('#ppBlankMode');
      if (blankMode) {
        const wrap = card.querySelector('#ppBlankPageWrap');
        const sync = () => { if (wrap) wrap.hidden = blankMode.value !== 'after'; };
        blankMode.addEventListener('change', sync);
        sync();
      }
    });
  }

  return { init, selftest, run };
})();
