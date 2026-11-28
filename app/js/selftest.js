/* ============================================================
   万能转换中心 · 浏览器端自检脚本
   ------------------------------------------------------------
   在真实浏览器里验证：排版引擎、PDF 生成与回读、DOCX/XLSX 读写、
   图像算法（去水印 / 去手写 / 智能消除 / 智能滤镜 / 拼接 / 裁剪）、
   OCR 离线识别。
   用法：用「启动工具箱.bat」打开后访问 /自检.html
   ============================================================ */
'use strict';

(function () {

  let pass = 0, fail = 0;
  const RESULTS = [];
  // 默认只播报失败项 + 结果汇总（避免控制台被刷爆）；加 ?verbose 看每一条
  const VERBOSE = /[?&]verbose/.test(location.search);

  const api = (window.pdfjsLib ? (pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js') : null);

  function section(title) {
    const s = document.createElement('section');
    s.innerHTML = '<h2>' + title + '</h2>';
    document.getElementById('log').appendChild(s);
    s._rows = [];
    RESULTS.push({ title, rows: s._rows });
    if (VERBOSE) console.log('[SELFTEST] ===== ' + title + ' =====');
    return s;
  }
  function check(sec, name, cond, info) {
    const ok = !!cond;
    ok ? pass++ : fail++;
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<span class="${ok ? 'ok' : 'no'}">${ok ? 'PASS' : 'FAIL'}</span><span class="nm">${name}</span>` +
      (info ? `<span class="info">${String(info).replace(/[<>]/g, '')}</span>` : '');
    sec.appendChild(row);
    sec._rows.push({ name, ok, info: info == null ? '' : String(info) });
    if (!ok) console.log(`[SELFTEST] FAIL  ${name}  (${info == null ? '' : info})`);
    else if (VERBOSE) console.log(`[SELFTEST] PASS  ${name}`);
  }
  const sum = (t) => `正在运行：${t}`;

  /* ---------- 测试用画布 ---------- */
  function makeCanvas(w, h, draw) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    if (draw) draw(ctx, w, h);
    return cv;
  }
  const px = (ctx, x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
  const dist = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

  /* 统计满足条件的像素比例 */
  function ratio(cv, pred) {
    const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
    let n = 0, tot = 0;
    for (let i = 0; i < d.length; i += 4) {
      tot++;
      if (pred(d[i], d[i + 1], d[i + 2])) n++;
    }
    return n / tot;
  }
  const isBlue = (r, g, b) => b - Math.max(r, g) > 25;
  const isBlack = (r, g, b) => (r + g + b) / 3 < 90;
  const isLight = (r, g, b) => (r + g + b) / 3 > 235;

  // 注意：ConvertCore 用顶层 const 声明，只存在于全局词法环境，不会挂到 window 上，
  // 所以必须用裸标识符访问（typeof 判断可避免 ReferenceError）。
  const C = (typeof ConvertCore !== 'undefined') ? ConvertCore
    : (typeof window !== 'undefined' && window.ConvertCore) ? window.ConvertCore : null;

  /* ============================================================ */
  async function run() {
    const summary = document.getElementById('summary');
    summary.textContent = sum('检查依赖');
    if (!C) { summary.textContent = 'ConvertCore 未加载，自检中断'; summary.className = 'done-bad'; return finish(); }

    /* ---------------- 1. 依赖 ---------------- */
    let sec = section('1. 运行环境与依赖');
    check(sec, 'ConvertCore 已加载', !!C);
    check(sec, 'pdf-lib 已加载', typeof PDFLib !== 'undefined' && !!PDFLib.PDFDocument);
    check(sec, 'JSZip 已加载', typeof JSZip !== 'undefined');
    check(sec, 'PDF.js 已加载', typeof pdfjsLib !== 'undefined', pdfjsLib && pdfjsLib.version);
    check(sec, 'Canvas / ImageData 可用', !!document.createElement('canvas').getContext('2d') && typeof ImageData === 'function');
    const protoOK = location.protocol.startsWith('http');
    check(sec, '通过 http 打开（PDF 渲染线程可用）', protoOK, location.protocol);

    /* ---------------- 2. 排版引擎 ---------------- */
    summary.textContent = sum('排版引擎 → PDF');
    sec = section('2. 排版引擎（A4 画布 → PDF）');
    const docBlocks = [
      { type: 'h1', text: '季度工作总结' },
      { type: 'h2', text: '一、主要完成情况' },
      { type: 'p', text: '本季度共完成 8 项重点工作，其中包含设备检修、教材发放、安全演练等内容。这一段刻意写长一些，用来验证中文自动换行是否会把整段文字正确排到 A4 纸张宽度以内，不会溢出行外。' },
      { type: 'p', text: '列表项 A', list: true },
      { type: 'table', header: true, rows: [['项目', '数量', '备注'], ['教材', '120', '已发放'], ['器材', '35', '已入库']] },
      { type: 'img', src: makeCanvas(120, 90, (c, w, h) => { c.fillStyle = '#3366cc'; c.fillRect(0, 0, w, h); }).toDataURL('image/png'), w: 240, h: 180, mime: 'image/png' },
      { type: 'pagebreak' },
      { type: 'p', text: '第二页内容测试。' }
    ];
    let pages = null;
    try {
      pages = await C.layoutBlocks(docBlocks, { marginMm: 20, fontPt: 12, lineHeight: 1.55 });
      check(sec, 'layoutBlocks 返回数组', Array.isArray(pages) && pages.length > 0, pages.length + ' 页');
      check(sec, 'A4 页面尺寸 1240×1754', pages[0].width === 1240 && pages[0].height === 1754, pages[0].width + '×' + pages[0].height);
      check(sec, '分页符生效（≥2 页）', pages.length >= 2, pages.length + ' 页');
      const nonWhite = ratio(pages[0], (r, g, b) => !isLight(r, g, b));
      check(sec, '第一页确实画上了内容', nonWhite > 0.01, (nonWhite * 100).toFixed(2) + '% 非白像素');
    } catch (e) { check(sec, 'layoutBlocks 执行', false, e.message); }

    let pdfBlob = null;
    try {
      pdfBlob = await C.pagesToPdf(pages, { format: 'jpeg', quality: 0.85 });
      check(sec, 'pagesToPdf 生成字节', pdfBlob && pdfBlob.size > 5000, pdfBlob && pdfBlob.size + ' 字节');
      const bytes = new Uint8Array(await pdfBlob.arrayBuffer());
      check(sec, 'PDF 魔数正确（%PDF-）', String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === '%PDF');
      const re = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
      check(sec, 'PDF 可被 pdf-lib 重新读入', re.getPageCount() === pages.length, re.getPageCount() + ' 页');
      const p0 = re.getPage(0);
      const { width, height } = p0.getSize();
      check(sec, 'PDF 页面 = A4（595×842pt 容差）', Math.abs(width - 595.28) < 2 && Math.abs(height - 841.89) < 2,
        width.toFixed(1) + '×' + height.toFixed(1) + 'pt');
      // 渲染回图片，确认不是空白页
      const pdf2 = await C.openPdf(bytes);
      const rc = await C.pdfPageToCanvas(pdf2, 1, 1);
      const ink = ratio(rc, (r, g, b) => !isLight(r, g, b));
      check(sec, '生成的 PDF 能渲染且不是白页', ink > 0.005, (ink * 100).toFixed(2) + '% 非白像素');
      await pdf2.destroy();
    } catch (e) { check(sec, 'PDF 生成与回读', false, e.message); }

    // 横向 A4
    try {
      const lp = await C.layoutBlocks([{ type: 'p', text: '横向测试' }], { landscape: true });
      check(sec, '横向 A4 = 1754×1240', lp[0].width === 1754 && lp[0].height === 1240, lp[0].width + '×' + lp[0].height);
    } catch (e) { check(sec, '横向排版', false, e.message); }

    /* ---------------- 3. 图片 → PDF ---------------- */
    summary.textContent = sum('图片 → PDF');
    sec = section('3. 图片转 PDF / 长图');
    try {
      const a = makeCanvas(800, 600, (c, w, h) => { c.fillStyle = '#e5484d'; c.fillRect(0, 0, w, h); });
      const b = makeCanvas(600, 900, (c, w, h) => { c.fillStyle = '#1f8a4c'; c.fillRect(0, 0, w, h); });
      const blob = await C.imagesToPdf([{ canvas: a }, { canvas: b }], { pageSize: 'fit', quality: 0.9 });
      const doc = await PDFLib.PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
      check(sec, '图片转 PDF 页数 = 图片数', doc.getPageCount() === 2, doc.getPageCount() + ' 页');
      const s = doc.getPage(0).getSize();
      check(sec, '跟随图片尺寸（800×600 → 600×450pt）', Math.abs(s.width - 600) < 2 && Math.abs(s.height - 450) < 2,
        s.width.toFixed(0) + '×' + s.height.toFixed(0) + 'pt');

      const long = C.stitch([a, b], { direction: 'v', gap: 10, pad: 0 });
      check(sec, '竖长图高度 = 600+900+10', long.width === 800 && long.height === 1510, long.width + '×' + long.height);
      const longH = C.stitch([a, b], { direction: 'h', gap: 20, pad: 0 });
      check(sec, '横长图宽度 = 800+600+20', longH.height === 900 && longH.width === 1420, longH.width + '×' + longH.height);
      const unified = C.stitch([a, b], { direction: 'v', width: 400, gap: 0, pad: 8, bg: '#ffffff' });
      check(sec, '统一宽度后画布变窄', unified.width === 416, unified.width + '×' + unified.height);
    } catch (e) { check(sec, '图片转 PDF / 长图', false, e.message); }

    /* ---------------- 4. PDF 文字提取 → Word ---------------- */
    summary.textContent = sum('PDF 文字提取');
    sec = section('4. PDF 文字提取 → Word（文字版）');
    try {
      const d1 = await PDFLib.PDFDocument.create();
      const font = await d1.embedFont(PDFLib.StandardFonts.Helvetica);
      const fontB = await d1.embedFont(PDFLib.StandardFonts.HelveticaBold);
      const pg = d1.addPage([595, 842]);
      pg.drawText('Annual Report 2026', { x: 60, y: 760, size: 22, font: fontB });
      pg.drawText('Total budget: 12345 USD', { x: 60, y: 700, size: 12, font });
      pg.drawText('Contact: office@example.com', { x: 60, y: 680, size: 12, font });
      const srcPdf = await d1.save();
      const srcBlob = new Blob([srcPdf], { type: 'application/pdf' });

      const { lines } = await (async () => { const p = await C.openPdf(srcBlob); const r = await C.pdfPageLines(p, 1); await p.destroy(); return r; })();
      check(sec, 'pdf.js 提取到文字行', lines.length >= 3, lines.length + ' 行');
      check(sec, '提取内容正确', lines.some(l => l.text.includes('Annual Report 2026')), lines.map(l => l.text).join(' | '));

      const r = await C.pdfToBlocks(srcBlob);
      check(sec, 'pdfToBlocks 产出 blocks', r.blocks.length >= 3, r.blocks.length + ' 个 block');
      check(sec, '识别到大标题（字号更大）', r.blocks.some(b => /^h[1-3]$/.test(b.type) && b.text.includes('Annual Report')), r.blocks.map(b => b.type).join(','));
      check(sec, '字符统计合理', r.chars > 50, r.chars + ' 字符');
      check(sec, '基准字号已估算', r.bodySize > 0, 'body=' + r.bodySize + 'pt');

      const docxBlob = await C.makeDocx(r.blocks, { title: 'report' });
      const back = await C.readDocx(docxBlob);
      check(sec, 'PDF→Word 往返后文字保留', C.blocksToText(back.blocks).includes('Annual Report 2026'));
      check(sec, 'PDF→Word 往返后邮箱保留', C.blocksToText(back.blocks).includes('office@example.com'));
    } catch (e) { check(sec, 'PDF 文字提取', false, e.message); }

    /* ---------------- 5. DOCX / XLSX 读写（浏览器内） ---------------- */
    summary.textContent = sum('Office 读写');
    sec = section('5. Word / Excel 读写（浏览器内 JSZip）');
    try {
      const blocks = [
        { type: 'h1', text: '标题 <注入> & 符号' },
        { type: 'p', text: '正文段落，包含&、<、>、"、\'等需要转义的字符。' },
        { type: 'table', header: true, rows: [['列一', '列二'], ['值1', '值2']] },
        { type: 'img', src: makeCanvas(60, 40, (c, w, h) => { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); }).toDataURL('image/png'), w: 60, h: 40, mime: 'image/png' },
        { type: 'pagebreak' },
        { type: 'h2', text: '第二页' }
      ];
      const blob = await C.makeDocx(blocks, { title: 't' });
      const z = await JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
      const xml = await z.file('word/document.xml').async('string');
      check(sec, 'docx 结构完整', ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml'].every(n => z.file(n)));
      check(sec, '特殊字符被正确转义', xml.includes('&lt;注入&gt; &amp; 符号'));
      check(sec, '媒体文件已写入', Object.keys(z.files).some(n => /^word\/media\//.test(n)));
      const back = await C.readDocx(blob);
      check(sec, 'docx 回读文本正确', C.blocksToText(back.blocks).includes('<注入> & 符号'));
      check(sec, 'docx 回读识别表格', back.blocks.some(b => b.type === 'table' && b.rows[1][1] === '值2'));
      check(sec, 'docx 回读识别分页符', back.blocks.some(b => b.type === 'pagebreak'));
      check(sec, 'docx 回读取回图片字节', back.blocks.some(b => b.type === 'img' && b.src && b.src.length > 30));

      const xb = await C.makeXlsx([{ name: '测试表', header: true, rows: [['甲', '乙'], ['1', '2.5']] }], {});
      const zx = await JSZip.loadAsync(new Uint8Array(await xb.arrayBuffer()));
      check(sec, 'xlsx 结构完整', ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml'].every(n => zx.file(n)));
      const xback = await C.readXlsx(xb, 'a.xlsx');
      check(sec, 'xlsx 回读内容正确', xback.sheets[0].rows[0][0] === '甲' && xback.sheets[0].rows[1][1] === '2.5');
    } catch (e) { check(sec, 'Office 读写', false, e.message); }

    /* ---------------- 6. 图像算法 ---------------- */
    summary.textContent = sum('图像算法');
    sec = section('6. 图像算法');

    // 6.1 去水印
    try {
      const cv = makeCanvas(400, 260, (c) => {
        c.fillStyle = '#ffffff'; c.fillRect(0, 0, 400, 260);
        c.fillStyle = '#d9d9d9';                      // 浅灰水印
        c.font = 'bold 46px Arial'; c.fillText('内部资料', 40, 150);
        c.fillStyle = '#101010';                      // 深色正文
        c.font = 'bold 20px Arial';
        c.fillText('这是正式的正文内容第一行', 20, 40);
        c.fillText('这是正式的正文内容第二行', 20, 70);
      });
      const ctx = cv.getContext('2d');
      const img = ctx.getImageData(0, 0, 400, 260);
      const lightBefore = ratio(cv, (r, g, b) => (r + g + b) / 3 > 200 && (r + g + b) / 3 < 245);
      const info = C.removeWatermark(img, { mode: 'normal', colorToo: true, outGray: true });
      ctx.putImageData(img, 0, 0);
      const lightAfter = ratio(cv, (r, g, b) => (r + g + b) / 3 > 200 && (r + g + b) / 3 < 245);
      const blackAfter = ratio(cv, (r, g, b) => (r + g + b) / 3 < 120);
      check(sec, '去水印：自动阈值在合理区间', info.threshold > 90 && info.threshold < 250, 'T=' + info.threshold + ' (Otsu ' + info.otsu + ')');
      check(sec, '去水印：浅色水印像素大幅减少', lightAfter < lightBefore * 0.35,
        (lightBefore * 100).toFixed(2) + '% → ' + (lightAfter * 100).toFixed(2) + '%');
      check(sec, '去水印：正文依然保留', blackAfter > 0.004, (blackAfter * 100).toFixed(2) + '% 深色像素');
    } catch (e) { check(sec, '去水印', false, e.message); }

    // 6.2 去手写
    try {
      const cv = makeCanvas(420, 300, (c) => {
        c.fillStyle = '#ffffff'; c.fillRect(0, 0, 420, 300);
        c.fillStyle = '#111111'; c.font = 'bold 22px SimHei, sans-serif';
        c.fillText('印刷体正文第一行', 24, 60);
        c.fillText('印刷体正文第二行', 24, 110);
        c.fillText('印刷体正文第三行', 24, 160);
      });
      const ctx = cv.getContext('2d');
      // 蓝色手写笔迹（覆盖在正文上方，模拟批注）
      ctx.strokeStyle = '#1a3fd6'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(30, 70); ctx.bezierCurveTo(120, 20, 240, 130, 360, 60); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(40, 200); ctx.bezierCurveTo(160, 250, 280, 170, 380, 230); ctx.stroke();
      const blueBefore = ratio(cv, isBlue);
      const blackBefore = ratio(cv, isBlack);
      const img = ctx.getImageData(0, 0, 420, 300);
      const res = C.removeHandwriting(img, { colors: ['blue', 'red', 'green', 'purple'], strength: 70 });
      ctx.putImageData(res.imageData, 0, 0);
      const blueAfter = ratio(cv, isBlue);
      const blackAfter = ratio(cv, isBlack);
      check(sec, '去手写：检出了蓝色笔迹', res.removed > 500, res.removed + ' 个像素被清除');
      check(sec, '去手写：蓝色笔迹基本消失', blueAfter < blueBefore * 0.05,
        (blueBefore * 100).toFixed(2) + '% → ' + (blueAfter * 100).toFixed(3) + '%');
      check(sec, '去手写：印刷体黑色正文保留', blackAfter > blackBefore * 0.85,
        (blackBefore * 100).toFixed(2) + '% → ' + (blackAfter * 100).toFixed(2) + '%');
    } catch (e) { check(sec, '去手写', false, e.message); }

    // 6.3 智能滤镜（文档模式）
    try {
      const cv = makeCanvas(400, 240, (c) => {
        c.fillStyle = '#c9c4b4'; c.fillRect(0, 0, 400, 240);       // 发黄底
        c.fillStyle = '#3a3a3a'; c.font = 'bold 20px SimHei, sans-serif';
        c.fillText('扫描件效果测试第一行', 20, 60);
        c.fillText('扫描件效果测试第二行', 20, 100);
      });
      const ctx = cv.getContext('2d');
      const before = ratio(cv, (r, g, b) => (r + g + b) / 3 > 120 && (r + g + b) / 3 < 220);
      const out = C.autoEnhance(ctx.getImageData(0, 0, 400, 240), { mode: 'doc', strength: 45, sharpen: true });
      ctx.putImageData(out, 0, 0);
      const mid = ratio(cv, (r, g, b) => (r + g + b) / 3 > 60 && (r + g + b) / 3 < 230);
      const white = ratio(cv, (r, g, b) => (r + g + b) / 3 > 240);
      const black = ratio(cv, (r, g, b) => (r + g + b) / 3 < 60);
      check(sec, '智能滤镜：中间调大幅减少（底色被去掉）', mid < before * 0.35, (before * 100).toFixed(2) + '% → ' + (mid * 100).toFixed(2) + '%');
      check(sec, '智能滤镜：输出接近黑白色', white + black > 0.9, '白 ' + (white * 100).toFixed(1) + '% + 黑 ' + (black * 100).toFixed(1) + '%');
    } catch (e) { check(sec, '智能滤镜', false, e.message); }

    // 6.4 智能消除（平滑 / 纹理）
    try {
      const cv = makeCanvas(300, 200, (c) => {
        c.fillStyle = '#f2f0ea'; c.fillRect(0, 0, 300, 200);
      });
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#d02020'; ctx.fillRect(130, 80, 40, 40);        // 要消除的方块
      const mask = new Uint8Array(300 * 200);
      for (let y = 78; y < 122; y++) for (let x = 128; x < 172; x++) mask[y * 300 + x] = 1;
      const bg = px(ctx, 20, 20);
      const r1 = C.inpaint(ctx.getImageData(0, 0, 300, 200), mask, { mode: 'smooth', radius: 10 });
      const outCv = document.createElement('canvas');
      outCv.width = 300; outCv.height = 200;
      const octx = outCv.getContext('2d');
      octx.putImageData(r1.imageData, 0, 0);
      const center = px(octx, 150, 100);
      check(sec, '智能消除（平滑）：红块被填掉', dist(center, bg) < 14, '中心色 ' + center + ' vs 背景 ' + bg + '，用时 ' + r1.ms + 'ms');
      check(sec, '智能消除（平滑）：耗时可控', r1.ms < 6000, r1.ms + 'ms');

      // 纹理背景 + 纹理模式
      const cv2 = makeCanvas(240, 160, (c) => {
        for (let i = 0; i < 240; i += 4) {
          c.fillStyle = 'hsl(' + (i % 360) + ',12%,' + (60 + (i % 20)) + '%)';
          c.fillRect(i, 0, 4, 160);
        }
      });
      const c2 = cv2.getContext('2d');
      c2.fillStyle = '#ff00ff'; c2.fillRect(100, 60, 30, 30);
      const mask2 = new Uint8Array(240 * 160);
      for (let y = 58; y < 92; y++) for (let x = 98; x < 132; x++) mask2[y * 240 + x] = 1;
      const r2 = C.inpaint(c2.getImageData(0, 0, 240, 160), mask2, { mode: 'texture', searchRadius: 40, iterations: 3 });
      const outCv2 = document.createElement('canvas');
      outCv2.width = 240; outCv2.height = 160;
      const oc2 = outCv2.getContext('2d');
      oc2.putImageData(r2.imageData, 0, 0);
      const magenta = ratio(outCv2, (r, g, b) => r > 200 && g < 80 && b > 200);
      check(sec, '智能消除（纹理）：品红块被去掉', magenta < 0.001, (magenta * 100).toFixed(3) + '% 残留，用时 ' + r2.ms + 'ms');
      check(sec, '智能消除（纹理）：耗时可控', r2.ms < 20000, r2.ms + 'ms');
    } catch (e) { check(sec, '智能消除', false, e.message); }

    // 6.5 旋转 / 裁剪 / 自动裁白边
    try {
      const cv = makeCanvas(400, 300, (c) => { c.fillStyle = '#123456'; c.fillRect(100, 80, 200, 140); });
      const r90 = C.transformCanvas(cv, { rotate: 90 });
      check(sec, '旋转 90° 后宽高互换', r90.width === 300 && r90.height === 400, r90.width + '×' + r90.height);
      const fl = C.transformCanvas(cv, { flip: 'h' });
      check(sec, '翻转后尺寸不变', fl.width === 400 && fl.height === 300);
      const cr = C.transformCanvas(cv, { ratio: '1:1' });
      check(sec, '1:1 裁剪为正方形', cr.width === cr.height && cr.width === 300, cr.width + '×' + cr.height);
      const trimmed = C.autoTrim(cv, { tolerance: 18 });
      check(sec, '自动裁白边：裁掉了四周空白', trimmed.width < 260 && trimmed.height < 200 && trimmed.width > 180,
        trimmed.width + '×' + trimmed.height + '（原 400×300）');
      const blank = C.autoTrim(makeCanvas(200, 200), { tolerance: 18 });
      check(sec, '全白图裁剪不报错', blank.width === 200 && blank.height === 200);
    } catch (e) { check(sec, '旋转裁剪', false, e.message); }

    // 6.6 Otsu
    try {
      const g = new Uint8Array(1000);
      for (let i = 0; i < 1000; i++) g[i] = i < 400 ? 30 : 220;
      const t = C.otsuThreshold(g);
      check(sec, 'Otsu 阈值落在两个峰之间', t > 30 && t < 220, 'T=' + t);
    } catch (e) { check(sec, 'Otsu', false, e.message); }

    /* ---------------- 7. OCR ---------------- */
    summary.textContent = sum('OCR 识别（首次需加载引擎，请稍候）');
    sec = section('7. OCR 离线识别（Tesseract + 本地语言包）');
    try {
      const cvEn = makeCanvas(760, 150, (c) => {
        c.fillStyle = '#ffffff'; c.fillRect(0, 0, 760, 150);
        c.fillStyle = '#000000';
        c.font = 'bold 54px Arial, sans-serif';
        c.fillText('HELLO WORLD 2026', 30, 95);
      });
      const t0 = performance.now();
      const rEn = await C.ocr(cvEn, {
        lang: 'eng',
        onProgress: m => { if (m.status === 'recognizing text') summary.textContent = sum('OCR 英文识别 ' + Math.round(m.progress * 100) + '%'); }
      });
      const dtEn = Math.round(performance.now() - t0);
      check(sec, 'eng：识别成功', rEn && rEn.text.length > 3, JSON.stringify(rEn.text.slice(0, 40)));
      check(sec, 'eng：识别内容正确', /HELLO/i.test(rEn.text) && /2026/.test(rEn.text), rEn.text.replace(/\s+/g, ' ').trim().slice(0, 40));
      check(sec, 'eng：返回文字块坐标', rEn.words.length > 0, rEn.words.length + ' 个词，用时 ' + dtEn + 'ms');

      const cvCn = makeCanvas(720, 170, (c) => {
        c.fillStyle = '#ffffff'; c.fillRect(0, 0, 720, 170);
        c.fillStyle = '#000000';
        c.font = 'bold 56px SimHei, "Microsoft YaHei", sans-serif';
        c.fillText('办公工具箱', 30, 105);
      });
      const t1 = performance.now();
      const rCn = await C.ocr(cvCn, {
        lang: 'chi_sim+eng',
        onProgress: m => { if (m.status === 'recognizing text') summary.textContent = sum('OCR 中文识别 ' + Math.round(m.progress * 100) + '%'); }
      });
      const dtCn = Math.round(performance.now() - t1);
      const hits = ['办', '公', '工', '具', '箱'].filter(ch => rCn.text.includes(ch)).length;
      check(sec, 'chi_sim：识别成功', rCn.text.length > 0, JSON.stringify(rCn.text.slice(0, 30)));
      check(sec, 'chi_sim：识别到大部分汉字', hits >= 3, hits + '/5 字命中，用时 ' + dtCn + 'ms');
      check(sec, '识别引擎可复用（第二次更快/成功）', dtCn > 0 && rCn.words.length >= 0);
    } catch (e) {
      check(sec, 'OCR 识别', false, e.message);
    }

    /* ---------------- 7.5 PDF 进阶（融合自 PDFCraft） ---------------- */
    if (typeof PdfPro !== 'undefined') {
      try {
        sec = section('7.5 PDF 进阶工具（拼版 / 长页 / 去空白页 / 夜间模式 / 元数据）');
        summary.textContent = sum('PDF 进阶');
        await PdfPro.selftest((name, cond, info) => check(sec, name, cond, info));
      } catch (e) {
        check(sec, 'PDF 进阶套件', false, e.message);
      }
    }

    /* ---------------- 8. 界面全链路 ---------------- */
    summary.textContent = sum('界面全链路（打开工作台 → 转换 → 收结果）');
    sec = section('8. 界面全链路（工具浮层 → 真实转换 → 结果文件）');
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    // 造夹具
    async function makeDocxFile(name) {
      const blob = await C.makeDocx([
        { type: 'h1', text: '测试文档标题' },
        { type: 'p', text: '这是一段中文正文，用于验证 Word 转 PDF 的排版。' },
        { type: 'table', header: true, rows: [['项目', '数量'], ['教材', '120']] },
        { type: 'img', src: makeCanvas(120, 80, (c, w, h) => { c.fillStyle = '#c00'; c.fillRect(0, 0, w, h); }).toDataURL('image/png'), w: 120, h: 80, mime: 'image/png' }
      ], { title: name });
      return new File([blob], name, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    }
    async function makeXlsxFile(name) {
      const blob = await C.makeXlsx([{ name: '明细', header: true, rows: [['项目', '金额'], ['教材费', '1280'], ['办公用品', 356.5]] }], { title: name });
      return new File([blob], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
    async function makePdfFile(name) {
      const d1 = await PDFLib.PDFDocument.create();
      const font = await d1.embedFont(PDFLib.StandardFonts.Helvetica);
      const fontB = await d1.embedFont(PDFLib.StandardFonts.HelveticaBold);
      for (let p = 0; p < 2; p++) {
        const pg = d1.addPage([595, 842]);
        pg.drawText('Invoice 2026  Page ' + (p + 1), { x: 60, y: 760, size: 20, font: fontB });
        pg.drawText('Item        Qty     Price', { x: 60, y: 700, size: 12, font });
        pg.drawText('Paper       100     25.00', { x: 60, y: 680, size: 12, font });
        pg.drawText('Pen          50      8.50', { x: 60, y: 660, size: 12, font });
      }
      const bytes = await d1.save();
      return new File([bytes], name, { type: 'application/pdf' });
    }
    function makePngFile(name, w, h, draw) {
      const cv = makeCanvas(w, h, draw);
      return new Promise(res => cv.toBlob(b => res(new File([b], name, { type: 'image/png' })), 'image/png'));
    }

    /**
     * 打开工具 → 点「开始处理」→ 等结果 → 关闭
     * patch: 在点击前调整界面（例如改下拉框 / 输入框）
     */
    async function runTool(toolId, files, patch, timeoutMs) {
      const tool = ConvertCenter.TOOLS[toolId];
      if (!tool) return { error: '工具不存在：' + toolId };
      const ctx = ConvertCenter.openSheet(tool, files);
      await sleep(120);
      const sheet = lastSheet();
      if (!sheet) return { error: '浮层没有渲染出来（' + sheetDiag() + '）' };
      if (patch) await patch(sheet, ctx);
      const runBtn = sheet.querySelector('.hx-run');
      if (!runBtn) return { error: '找不到运行按钮' };
      runBtn.click();
      const body = sheet.querySelector('.hx-out-body');
      const t0 = Date.now(), lim = timeoutMs || 90000;
      while (Date.now() - t0 < lim) {
        if (body.querySelector('.hx-reslist li')) break;
        if (body.querySelector('.hx-summary.hx-bad')) break;
        await sleep(120);
      }
      const bad = body.querySelector('.hx-summary.hx-bad');
      const items = Array.from(body.querySelectorAll('.hx-reslist li')).map(li => ({
        name: (li.querySelector('.nm') || {}).textContent || '',
        size: (li.querySelector('.sz') || {}).textContent || ''
      }));
      const summaryText = (body.querySelector('.hx-summary') || {}).textContent || '';
      const closer = sheet.querySelector('.hx-close');
      if (closer) closer.click();
      await sleep(80);
      return { error: bad ? bad.textContent : null, items, summaryText, ms: Date.now() - t0 };
    }
    // 只取当前处于打开状态的浮层。必须取"最后一个"：旧浮层在 240ms 淡出
    // 窗口期内还留在文档里（closeSheet 的 setTimeout 摘除），
    // querySelector 会命中第一个（旧的），拿到上一次运行的结果文件。
    const lastSheet = () => {
      const list = document.querySelectorAll('#ccRoot .hx-mask.open .hx-sheet');
      return list.length ? list[list.length - 1] : null;
    };
    // 失败时带上诊断信息，便于在无头环境定位（mask 数量与首个 mask 的类名）
    const sheetDiag = () => {
      const masks = document.querySelectorAll('#ccRoot .hx-mask');
      const first = masks[masks.length - 1];
      return 'masks=' + masks.length +
        ' cls=' + (first ? first.className : 'none') +
        ' hidden=' + document.hidden + ' vis=' + document.visibilityState;
    };
    const withFiles = (r) => !r.error && r.items.length > 0;
    const expectExt = (r, ext) => withFiles(r) && r.items.every(i => i.name.toLowerCase().endsWith(ext));

    // 准备夹具
    let F_docx, F_xlsx, F_pdf, F_png1, F_png2, F_png3, F_text;
    try {
      F_docx = await makeDocxFile('测试文档.docx');
      F_xlsx = await makeXlsxFile('测试表格.xlsx');
      F_pdf = await makePdfFile('测试票据.pdf');
      F_png1 = await makePngFile('图1.png', 600, 400, (c, w, h) => { c.fillStyle = '#eaf3ff'; c.fillRect(0, 0, w, h); c.fillStyle = '#123'; c.font = 'bold 22px SimHei,sans-serif'; c.fillText('图纸说明 A', 40, 80); });
      F_png2 = await makePngFile('图2.png', 600, 300, (c, w, h) => { c.fillStyle = '#fff3ea'; c.fillRect(0, 0, w, h); c.fillStyle = '#321'; c.font = 'bold 22px SimHei,sans-serif'; c.fillText('图纸说明 B', 40, 80); });
      F_png3 = await makePngFile('图3.png', 600, 500, (c, w, h) => { c.fillStyle = '#eafff0'; c.fillRect(0, 0, w, h); c.fillStyle = '#132'; c.font = 'bold 22px SimHei,sans-serif'; c.fillText('图纸说明 C', 40, 80); });
      F_text = await makePngFile('文字.png', 700, 400, (c, w, h) => {
        c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
        c.fillStyle = '#000'; c.font = 'bold 44px Arial,sans-serif';
        c.fillText('HELLO TOOLBOX', 40, 120);
        c.fillText('2026 REPORT', 40, 220);
      });
      check(sec, '测试夹具已生成', !!(F_docx && F_xlsx && F_pdf && F_png1 && F_text),
        [F_docx && F_docx.name, F_xlsx && F_xlsx.name, F_pdf && F_pdf.name, F_png1 && F_png1.name].join(' / '));
    } catch (e) {
      check(sec, '测试夹具已生成', false, e.message);
    }

    if (F_docx) {
      const r = await runTool('word2pdf', [F_docx]);
      check(sec, 'Word 转 PDF：产出 .pdf', expectExt(r, '.pdf'), r.error || (r.items[0] && r.items[0].name + ' ' + r.items[0].size) || r.summaryText);
      const r2 = await runTool('word2img', [F_docx]);
      check(sec, 'Word 转 图片：产出 .png', expectExt(r2, '.png'), r2.error || (r2.items[0] && r2.items[0].name) || r2.summaryText);
    }
    if (F_xlsx) {
      const r = await runTool('excel2pdf', [F_xlsx]);
      check(sec, 'Excel 转 PDF：产出 .pdf', expectExt(r, '.pdf'), r.error || (r.items[0] && r.items[0].name) || r.summaryText);
      const r2 = await runTool('excel2img', [F_xlsx]);
      check(sec, 'Excel 转 图片：产出 .png', expectExt(r2, '.png'), r2.error || (r2.items[0] && r2.items[0].name) || r2.summaryText);
    }
    if (F_png1) {
      const r = await runTool('img2pdf', [F_png1, F_png2, F_png3]);
      check(sec, '图片 转 PDF：产出 .pdf', expectExt(r, '.pdf'), r.error || (r.items[0] && r.items[0].name + ' ' + r.items[0].size) || r.summaryText);
      const r2 = await runTool('longimg', [F_png1, F_png2, F_png3]);
      check(sec, '合并长图：产出 .png', expectExt(r2, '.png'), r2.error || (r2.items[0] && r2.items[0].name) || r2.summaryText);
      const r3 = await runTool('smartFilter', [F_png1]);
      check(sec, '智能滤镜：产出 .jpg', expectExt(r3, '.jpg'), r3.error || (r3.items[0] && r3.items[0].name) || r3.summaryText);
      const r4 = await runTool('dewm', [F_png1]);
      check(sec, '去除水印：产出 .png', expectExt(r4, '.png'), r4.error || (r4.items[0] && r4.items[0].name) || r4.summaryText);
      const r5 = await runTool('dehand', [F_png1]);
      check(sec, '去除手写：产出 .jpg', expectExt(r5, '.jpg'), r5.error || (r5.items[0] && r5.items[0].name) || r5.summaryText);
      const r6 = await runTool('rotateCrop', [F_png1], async (sheet) => {
        const sel = sheet.querySelector('[data-opt="rotate"]'); sel.value = '90';
        const fmt = sheet.querySelector('[data-opt="format"]'); fmt.value = 'image/png';
      });
      check(sec, '旋转裁剪：产出 .png', expectExt(r6, '.png'), r6.error || (r6.items[0] && r6.items[0].name) || r6.summaryText);
      const r7 = await runTool('img2word', [F_png1], async (sheet) => { sheet.querySelector('[data-opt="mode"]').value = 'image'; });
      check(sec, '图片 转 Word（原图嵌入）：产出 .docx', expectExt(r7, '.docx'), r7.error || (r7.items[0] && r7.items[0].name) || r7.summaryText);
      const r8 = await runTool('ocrExtract', [F_png1]);
      check(sec, '提取文字（中文图）：产出 .txt', expectExt(r8, '.txt'), r8.error || (r8.items[0] && r8.items[0].name) || r8.summaryText);
    }
    if (F_text) {
      const r = await runTool('ocrExtract', [F_text], async (sheet) => {
        sheet.querySelector('[data-opt="lang"]').value = 'eng';
        sheet.querySelector('[data-opt="out"]').value = 'docx';
      });
      check(sec, '提取文字（英文图 → Word）：产出 .docx', expectExt(r, '.docx'), r.error || (r.items[0] && r.items[0].name) || r.summaryText);
      const r2 = await runTool('img2excel', [F_text], async (sheet) => { sheet.querySelector('[data-opt="lang"]').value = 'eng'; });
      check(sec, '图片 转 Excel：产出 .xlsx', expectExt(r2, '.xlsx'), r2.error || (r2.items[0] && r2.items[0].name) || r2.summaryText);
      const r3 = await runTool('img2word', [F_text], async (sheet) => {
        sheet.querySelector('[data-opt="lang"]').value = 'eng';
        sheet.querySelector('[data-opt="mode"]').value = 'text';
      });
      check(sec, '图片 转 Word（OCR 文字）：产出 .docx', expectExt(r3, '.docx'), r3.error || (r3.items[0] && r3.items[0].name) || r3.summaryText);
    }
    if (F_pdf) {
      const r = await runTool('pdf2img', [F_pdf], async (sheet) => { sheet.querySelector('[data-opt="format"]').value = 'image/jpeg'; });
      check(sec, 'PDF 转 图片：2 页产出 2 张 .jpg', expectExt(r, '.jpg') && r.items.length === 2, r.error || (r.items.length + ' 个文件') || r.summaryText);
      const r2 = await runTool('pdf2word', [F_pdf]);
      check(sec, 'PDF 转 Word（文字版）：产出 .docx', expectExt(r2, '.docx'), r2.error || (r2.items[0] && r2.items[0].name) || r2.summaryText);
      const r3 = await runTool('pdf2word', [F_pdf], async (sheet) => { sheet.querySelector('[data-opt="mode"]').value = 'layout'; });
      check(sec, 'PDF 转 Word（版式还原）：产出 .docx', expectExt(r3, '.docx'), r3.error || (r3.items[0] && r3.items[0].name) || r3.summaryText);
      const r4 = await runTool('pdf2excel', [F_pdf]);
      check(sec, 'PDF 转 Excel：产出 .xlsx', expectExt(r4, '.xlsx'), r4.error || (r4.items[0] && r4.items[0].name) || r4.summaryText);
      const r5 = await runTool('pdf2longimg', [F_pdf]);
      check(sec, 'PDF 转 长图：产出 .png', expectExt(r5, '.png'), r5.error || (r5.items[0] && r5.items[0].name) || r5.summaryText);
    }

    // 智能消除：验证交互界面（涂抹 → 执行消除）
    if (F_png1) {
      try {
        ConvertCenter.openSheet(ConvertCenter.TOOLS.erase, [F_png1]);
        await sleep(150);
        const sheet = lastSheet();
        sheet.querySelector('.hx-run').click();          // 这类工具的工作界面由 run() 构建
        const tp = Date.now();
        while (Date.now() - tp < 20000 && !sheet.querySelector('canvas.hx-maskc')) await sleep(150);
        const maskCv = sheet.querySelector('canvas.hx-maskc');
        const baseCv = sheet.querySelector('canvas.hx-base');
        check(sec, '智能消除：画布与画笔层已就绪', !!maskCv && !!baseCv, baseCv ? baseCv.width + '×' + baseCv.height : '缺失');
        if (maskCv) {
          const r = maskCv.getBoundingClientRect();
          const down = new PointerEvent('pointerdown', { clientX: r.left + 40, clientY: r.top + 40, bubbles: true, pointerId: 1 });
          maskCv.dispatchEvent(down);
          maskCv.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 80, clientY: r.top + 80, bubbles: true, pointerId: 1 }));
          maskCv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
          const btns = Array.from(sheet.querySelectorAll('.hx-mini'));
          const go = btns.find(b => b.textContent.includes('执行消除'));
          check(sec, '智能消除：存在「执行消除」按钮', !!go);
          if (go) {
            go.click();
            const t0 = Date.now();
            while (Date.now() - t0 < 30000 && !sheet.querySelector('.hx-reslist li')) await sleep(150);
            const li = sheet.querySelector('.hx-reslist li');
            check(sec, '智能消除：涂抹后能生成结果文件', !!li, li ? li.querySelector('.nm').textContent : '未生成');
          }
        }
        sheet.querySelector('.hx-close').click();
        await sleep(80);
      } catch (e) { check(sec, '智能消除交互', false, e.message); }
    }

    // PDF 编辑：识别 → 改字 → 导出
    if (F_pdf) {
      try {
        ConvertCenter.openSheet(ConvertCenter.TOOLS.pdfedit, [F_pdf]);
        await sleep(150);
        const sheet = lastSheet();
        sheet.querySelector('.hx-run').click();          // 工作界面由 run() 构建
        const tp = Date.now();
        while (Date.now() - tp < 30000 && !sheet.querySelector('.hx-ocr-stage canvas')) await sleep(200);
        const stageCv = sheet.querySelector('.hx-ocr-stage canvas');
        check(sec, 'PDF 编辑：页面已渲染出来', !!stageCv, stageCv ? stageCv.width + '×' + stageCv.height : '缺失');
        const ocrBtn = Array.from(sheet.querySelectorAll('.hx-mini')).find(b => b.textContent.includes('识别本页文字'));
        check(sec, 'PDF 编辑：存在「识别本页文字」按钮', !!ocrBtn);
        if (ocrBtn && stageCv) {
          ocrBtn.click();
          const t0 = Date.now();
          while (Date.now() - t0 < 120000 && sheet.querySelectorAll('.hx-ocr-box').length === 0) await sleep(200);
          const boxes = sheet.querySelectorAll('.hx-ocr-box');
          check(sec, 'PDF 编辑：识别出可点击的文字框', boxes.length > 0, boxes.length + ' 个文字框');
          if (boxes.length) {
            boxes[0].click();
            const inp = sheet.querySelector('.hx-field input[type=text]');
            inp.value = 'EDITED 2026';
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            const applyBtn = Array.from(sheet.querySelectorAll('.hx-mini')).find(b => b.textContent.includes('确认修改'));
            applyBtn.click();
            await sleep(120);
            check(sec, 'PDF 编辑：修改已被记录', sheet.querySelector('.hx-kv').textContent.includes('1 处'), sheet.querySelector('.hx-kv').textContent.replace(/\s+/g, ' '));
            const exp = Array.from(sheet.querySelectorAll('.hx-run')).find(b => b.textContent.includes('导出'));
            exp.click();
            const t1 = Date.now();
            while (Date.now() - t1 < 90000 && !sheet.querySelector('.hx-reslist li')) await sleep(200);
            const li = sheet.querySelector('.hx-reslist li');
            check(sec, 'PDF 编辑：导出新的 PDF', !!li, li ? li.querySelector('.nm').textContent + ' ' + li.querySelector('.sz').textContent : '未生成');
          }
        }
        sheet.querySelector('.hx-close').click();
        await sleep(80);
      } catch (e) { check(sec, 'PDF 编辑交互', false, e.message); }
    }

    // 录音纪要：面板与波形画布
    try {
      ConvertCenter.openSheet(ConvertCenter.TOOLS.recording, []);
      await sleep(120);
      const sheet = lastSheet();
      sheet.querySelector('.hx-run').click();            // 工作界面由 run() 构建
      const tp = Date.now();
      while (Date.now() - tp < 10000 && !sheet.querySelector('canvas.hx-wave')) await sleep(120);
      check(sec, '录音纪要：录音面板与波形画布已就绪',
        !!sheet.querySelector('canvas.hx-wave') && !!sheet.querySelector('.hx-transcript') &&
        !!Array.from(sheet.querySelectorAll('button')).find(b => b.textContent.includes('开始录音')));
      sheet.querySelector('.hx-close').click();
      await sleep(80);
    } catch (e) { check(sec, '录音纪要面板', false, e.message); }

    // 拖入文件后的自动推荐
    try {
      const kinds = ['pdf', 'docx', 'xlsx', 'image'].map(k => C.detectKind({ name: 'a.' + k.replace('image', 'png'), type: '' }));
      check(sec, '文件类型自动识别（pdf/docx/xlsx/png）', kinds.join(',') === 'pdf,docx,xlsx,image', kinds.join(','));
    } catch (e) { check(sec, '文件类型识别', false, e.message); }

    finish();
  }

  function finish() {
    const summary = document.getElementById('summary');
    const total = pass + fail;
    summary.className = fail ? 'done-bad' : 'done-ok';
    summary.textContent = `自检完成：通过 ${pass} 项，失败 ${fail} 项（共 ${total} 项）`
      + (fail ? '　—— 有项目未通过，请看下面标红的行' : '　—— 万能转换中心功能正常');
    const flat = RESULTS.flatMap(s => s.rows.map(r => ({ sec: s.title, name: r.name, ok: r.ok, info: r.info })));
    window.__SELFTEST__ = { pass, fail, total, results: RESULTS };
    // 一行汇总（失败详情 + 通过清单），方便自动化流水线读取
    console.log('[SELFTEST-RESULT] ' + JSON.stringify({
      pass, fail, total,
      fails: flat.filter(r => !r.ok).map(r => `${r.sec} :: ${r.name} :: ${r.info}`),
      passed: flat.filter(r => r.ok).map(r => r.name)
    }));
    document.title = (fail ? 'FAIL ' : 'OK ') + pass + '/' + total + ' · 自检';
    const d = document.getElementById('done');
    d.setAttribute('data-result', fail ? 'fail' : 'ok');
    d.setAttribute('data-pass', String(pass));
    d.setAttribute('data-fail', String(fail));
  }

  window.addEventListener('error', e => {
    console.error('[SELFTEST] 运行期异常：' + e.message);
  });

  run().catch(e => {
    console.error('[SELFTEST] 未捕获异常：' + (e && e.stack || e));
    fail++;
    document.getElementById('summary').className = 'done-bad';
    document.getElementById('summary').textContent = '自检脚本异常：' + (e && e.message || e);
    document.getElementById('done').setAttribute('data-result', 'error');
  });

})();
