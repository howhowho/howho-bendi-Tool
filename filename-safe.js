/* ============================================================
   文件名清洗（下载落盘前统一处理）
   ------------------------------------------------------------
   单独成文件是为了能被单元测试直接 require。
   目标：任何来自页面的"建议文件名"都不能影响落盘路径。
     · 去掉路径分隔符（\ /）与 Windows 非法字符
     · 去掉控制字符、首尾的空格与点（Windows 会静默截断）
     · 规避 Windows 保留设备名（CON/PRN/AUX/NUL/COM1..9/LPT1..9）
     · 限制长度，且保留扩展名
   ============================================================ */
'use strict';

const RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

function sanitizeFilename(name, fallback) {
  let n = String(name == null ? '' : name)
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')  // 控制字符与双向控制符
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .replace(/[\s.]+$/, '');
  if (!n) n = fallback || '下载文件';
  // 保留名（含带扩展名的情况）
  const stem = n.split('.')[0];
  if (RESERVED.test(stem)) n = '_' + n;
  if (n.length > 160) {
    const dot = n.lastIndexOf('.');
    n = dot > 0 && n.length - dot <= 12 ? n.slice(0, 150) + n.slice(dot) : n.slice(0, 160);
  }
  return n;
}

module.exports = { sanitizeFilename };
