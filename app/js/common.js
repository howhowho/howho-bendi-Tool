/* ============================================================
   通用工具函数
   ============================================================ */
'use strict';

const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ---------- HTML 转义 ----------
   任何用户可控文本（文件名、路径、错误消息、输入内容）拼进 innerHTML 前
   都必须先过这里；文件名里带 <img>/<script> 是真实发生过的攻击面。 */
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- 提示 ---------- */
function toast(msg, type = 'info', ms = 3200) {
  const box = $('#toasts');
  if (!box) { console.log(msg); return; }
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'err' ? ' err' : type === 'ok' ? ' ok' : '');
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, ms);
}

/* ---------- 文件信息 ---------- */
function fmtSize(bytes) {
  if (bytes === 0 || bytes == null) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), u.length - 1);
  const v = bytes / Math.pow(1024, i);
  return (i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + u[i];
}
function baseName(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}
function extName(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}
function extOfMime(mime) {
  return { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[mime] || 'png';
}

/* ---------- 读取 ---------- */
function readAsArrayBuffer(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(file);
  });
}
function readAsDataURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}
function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('图片无法解码'));
    img.src = src;
  });
}

/* ---------- 画布 ---------- */
function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((res, rej) => {
    canvas.toBlob(b => (b ? res(b) : rej(new Error('画布导出失败'))), type, quality);
  });
}

/* ---------- 下载 ---------- */
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/** entries: [{name, blob}] —— 1 个直接下载，多个打包 zip */
async function downloadAll(entries, zipName) {
  if (!entries.length) throw new Error('没有可下载的内容');
  if (entries.length === 1) {
    downloadBlob(entries[0].blob, entries[0].name);
    return;
  }
  const zip = new JSZip();
  const used = {};
  for (const e of entries) {
    let n = e.name;
    if (used[n]) { // 防重名
      const b = baseName(n), x = extName(n);
      used[n]++;
      n = `${b}(${used[n]})${x ? '.' + x : ''}`;
    }
    used[n] = 1;
    zip.file(n, e.blob);
  }
  const out = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  downloadBlob(out, zipName);
}

/* ---------- 拖放绑定 ---------- */
function bindDrop(zoneEl, inputEl, onFiles, accept = () => true) {
  zoneEl.addEventListener('click', () => inputEl.click());
  inputEl.addEventListener('change', () => {
    const files = Array.from(inputEl.files || []).filter(accept);
    if (files.length) onFiles(files);
    inputEl.value = '';
  });
  ['dragenter', 'dragover'].forEach(ev =>
    zoneEl.addEventListener(ev, e => { e.preventDefault(); zoneEl.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev =>
    zoneEl.addEventListener(ev, e => { e.preventDefault(); zoneEl.classList.remove('over'); }));
  zoneEl.addEventListener('drop', e => {
    const files = Array.from(e.dataTransfer.files || []).filter(accept);
    if (files.length) onFiles(files);
    else toast('拖入的文件类型不支持', 'err');
  });
}

/* ---------- 进度条 ---------- */
function makeProgress(container) {
  container.innerHTML = '<div class="bar"><i></i></div><div class="muted mt8" data-txt></div>';
  const bar = container.querySelector('i');
  const txt = container.querySelector('[data-txt]');
  return {
    set(pct, label) {
      bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
      if (label != null) txt.textContent = label;
    }
  };
}

/* ---------- 页码范围解析： "1-3,5,7-9" -> [1,2,3,5,7,8,9] ---------- */
function parsePageRange(str, total) {
  const out = [];
  String(str).split(/[,，\s]+/).filter(Boolean).forEach(part => {
    const m = part.match(/^(\d+)\s*[-~]\s*(\d+)$/);
    if (m) {
      let a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      if (a > b) [a, b] = [b, a];
      for (let i = a; i <= b; i++) if (i >= 1 && i <= total) out.push(i);
    } else if (/^\d+$/.test(part)) {
      const n = parseInt(part, 10);
      if (n >= 1 && n <= total) out.push(n);
    }
  });
  return Array.from(new Set(out)).sort((x, y) => x - y);
}
