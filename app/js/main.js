/* ============================================================
   入口（js/main.js）· UI v3
   ------------------------------------------------------------
   · 顶层页签切换（#tabs .tab → main > .panel）
   · 通用子选项卡
   · 依赖自检
   · 初始化各工具模块（新模块用 try/catch 包裹，单个失败不影响其它）
   ============================================================ */
'use strict';

document.addEventListener('DOMContentLoaded', () => {

  /* ---------- 顶层页签 ---------- */
  $$('#tabs .tab').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('#tabs .tab').forEach(b => b.classList.remove('active'));
      $$('main > .panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      const panel = document.getElementById('panel-' + btn.dataset.tab);
      if (panel) panel.classList.add('active');
      const main = document.querySelector('main');
      if (main) main.scrollTo({ top: 0, behavior: 'auto' });
    });
  });

  /* ---------- 通用子选项卡 ---------- */
  function initSubtabs(navSel) {
    const nav = $(navSel);
    if (!nav) return;
    const wrap = nav.parentElement;
    $$('.subtab', nav).forEach(btn => {
      btn.addEventListener('click', () => {
        $$('.subtab', nav).forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const target = document.getElementById('sub-' + btn.dataset.sub);
        if (!target) return;
        $$('.subpanel', wrap).forEach(p => p.classList.remove('active'));
        target.classList.add('active');
      });
    });
  }
  initSubtabs('#imgSubtabs');
  initSubtabs('#fileSubtabs');
  initSubtabs('#pdfproSubtabs');   // PDF 进阶：v2.4 漏绑，导致 4 个子页签点不动

  /* ---------- 打开方式提示 ---------- */
  if (location.protocol === 'file:') {
    const pw = $('#protoWarn');
    if (pw) pw.hidden = false;
  }

  /* ---------- PDF.js 渲染线程 ---------- */
  if (window.pdfjsLib) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';
  } else {
    console.warn('PDF.js 未加载，PDF 渲染相关功能不可用');
  }

  /* ---------- 依赖自检 ---------- */
  const missing = [];
  if (!window.PDFLib) missing.push('pdf-lib');
  if (!window.JSZip) missing.push('JSZip');
  if (!window.pdfjsLib) missing.push('PDF.js');
  if (typeof window.qrcode !== 'function') missing.push('qrcode-generator');
  if (missing.length) {
    toast('组件加载不完整：' + missing.join('、') + '，请确认 libs 目录完整', 'err', 8000);
  }

  /* ---------- 界面缩放（记住上次选择） ---------- */
  try {
    const z = Number(localStorage.getItem('toolbox-zoom') || '1');
    if (window.appAPI && window.appAPI.setZoom && z && z !== 1) window.appAPI.setZoom(z);
  } catch (_) { }

  /* ---------- 初始化各模块 ---------- */
  const mods = [
    ['万能转换中心', () => ConvertCenter.init()],
    ['格式转换', () => FormatConvert.init()],
    ['开发者工具', () => DevTools.init()],
    ['媒体处理', () => MediaTools.init()],
    ['图片压缩水印', () => ImageTool.init()],
    ['图片拼图/切图', () => ImageExtra.init()],
    ['PDF 基础工具', () => PdfTools.init()],
    ['PDF 增强工具', () => PdfExtra.init()],
    ['PDF 进阶', () => PdfPro.init()],
    ['文本工具', () => TextTools.init()],
    ['二维码', () => QrTool.init()],
    ['批量重命名', () => RenameTool.init()],
    ['文件整理', () => OrganizeTool.init()],
    ['随机工具', () => RandomTool.init()],
    /* v3 新增 */
    ['图像增强', () => ImagePro.init()],
    ['文档工坊', () => DocStudio.init()],
    ['表格数据', () => SheetStudio.init()],
    ['效率助手', () => Efficiency.init()]
  ];
  const failed = [];
  mods.forEach(([name, fn]) => {
    try { fn(); }
    catch (e) { console.error(e); failed.push(name); toast(name + ' 初始化失败：' + e.message, 'err'); }
  });
  if (!failed.length) console.log('全部模块初始化成功');
  else console.warn('初始化失败的模块：' + failed.join('、'));

  /* ---------- 未捕获异常提示 ---------- */
  window.addEventListener('unhandledrejection', ev => {
    console.error(ev.reason);
    toast('出错了：' + (ev.reason && ev.reason.message ? ev.reason.message : ev.reason), 'err');
  });

  console.log('%c本地办公工具箱 v3 已就绪', 'color:#ccf24d;background:#111;padding:2px 6px;border-radius:4px;font-weight:bold');
});
