/* ============================================================
   文件安全闸门（security/file-guard.js）
   ------------------------------------------------------------
   职责：任何进入转换引擎的字节，都必须先过这里。
     · 魔数（magic bytes）识别真实格式，不信任扩展名与 Content-Type
     · 扩展名与真实格式不一致 → 记为"伪装"，默认拒绝（可显式放行）
     · 多态文件（polyglot，如 GIF+JS）检出后直接拒绝
     · 体积/空文件/截断文件的前置拦截

   为什么把校验和识别放在同一处：
     分离会导致"识别说 PNG、校验放过 JPEG"这类不一致，
     而这种不一致正是解析器差异攻击（parser differential）的入口。

   纯函数 + 注入 fs：单元测试可以只传 Buffer，不触碰真实文件系统。
   ============================================================ */
'use strict';

const fsp = require('fs/promises');
const { MAGIC, EXT_TO_IMAGE, EXT_TO_VIDEO, normalizeExt } = require('../engine/formats');

/** 读取多少字节做签名比对：ftyp brand 位于 4~12 字节，MKV 的 webm 标记在 24 字节 */
const SNIFF_BYTES = 4096;

/* 结构化错误：调用方可以按 code 映射成中文可操作提示（见 ui/error-map.js） */
class FileGuardError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'FileGuardError';
    this.code = code;
    this.detail = detail || null;
  }
}

function asciiMatch(buf, offset, str) {
  if (buf.length < offset + str.length) return false;
  for (let i = 0; i < str.length; i++) {
    if (buf[offset + i] !== str.charCodeAt(i)) return false;
  }
  return true;
}

function bytesMatch(buf, offset, arr) {
  if (buf.length < offset + arr.length) return false;
  for (let i = 0; i < arr.length; i++) {
    if (buf[offset + i] !== arr[i]) return false;
  }
  return true;
}

/**
 * 在缓冲区上做签名匹配。
 * @param {Buffer} buf 文件头部字节
 * @param {{kind?:'image'|'video'}} [opts]
 * @returns {{format:string|null, kind:string|null, hits:Array<{format:string,kind:string}>, confidence:'high'|'medium'|'low'}}
 */
function sniffBuffer(buf, opts) {
  const kindFilter = opts && opts.kind ? opts.kind : null;
  const hits = [];

  if (!Buffer.isBuffer(buf) || buf.length < 4) {
    return { format: null, kind: null, hits, confidence: 'low' };
  }

  for (const rule of MAGIC) {
    if (kindFilter && rule.kind !== kindFilter) continue;
    let ok = false;
    if (rule.bytes) ok = bytesMatch(buf, rule.offset, rule.bytes);
    else if (rule.ascii) ok = asciiMatch(buf, rule.offset, rule.ascii);
    if (!ok) continue;

    // 附加条件：同一文件里另一处也要匹配（区分 RIFF/WEBP、RIFF/AVI、ftyp brand）
    if (rule.and) {
      const a = rule.and;
      const sub = a.bytes ? bytesMatch(buf, a.offset, a.bytes) : asciiMatch(buf, a.offset, a.ascii);
      if (!sub) continue;
    }
    // 反向条件：另一处必须"不"匹配。
    // 用于把"泛化规则"和"具体规则"分开，例如
    //   MKV  = EBML 头，且 offset 24 不是 'webm'
    //   WEBM = EBML 头，且 offset 24 是 'webm'
    // 没有这个条件时，一个正常的 .webm 会同时命中 MKV 与 WEBM，
    // 被误判成"多态文件"而拒收 —— 任何真实 webm 都会中招。
    if (rule.andNot) {
      const a = rule.andNot;
      const sub = a.bytes ? bytesMatch(buf, a.offset, a.bytes) : asciiMatch(buf, a.offset, a.ascii);
      if (sub) continue;
    }
    if (rule.brandIn) {
      // brand 紧跟在 ftyp 之后（offset + 4）
      const brandOffset = rule.offset + 4;
      const brand = buf.slice(brandOffset, brandOffset + 4).toString('latin1');
      if (!rule.brandIn.includes(brand)) continue;
    }
    // 带额外约束的规则更"具体"，优先级更高；泛化规则不参与多态判定
    const priority = rule.priority != null ? rule.priority
      : (rule.and || rule.andNot || rule.brandIn ? 2 : 1);
    hits.push({ format: rule.format, kind: rule.kind, priority });
  }

  // SVG 没有固定魔数：按文本头判定（XML 声明、注释、<svg 都可能开头）
  if ((!kindFilter || kindFilter === 'image') && isLikelySvg(buf)) {
    hits.push({ format: 'SVG', kind: 'image' });
  }

  if (!hits.length) {
    return { format: null, kind: null, hits, confidence: 'low' };
  }
  // 多个规则命中同一格式属正常（如 TIFF 两种字节序）。
  // 关键：先按"具体程度"过滤 —— 只要存在带附加约束的具体命中，
  // 泛化命中就只是它的"上位描述"，不算第二个格式。
  // 否则正常的 .webm（EBML + webm DocType）会被 MKV 规则一起命中，
  // 误报成多态文件；同理 vorbis 的 .ogg 会被 OGV 规则命中。
  const maxPriority = Math.max(...hits.map(h => h.priority || 1));
  const top = hits.filter(h => (h.priority || 1) === maxPriority);
  const unique = [];
  for (const h of top) {
    if (!unique.some(u => u.format === h.format)) unique.push(h);
  }

  // SVG 是文本型，可能是"恰好以 <svg 开头的 XML"，与二进制规则不冲突，
  // 但若已有二进制命中则不应再追加为第二格式。
  return {
    format: unique[0].format,
    kind: unique[0].kind,
    hits: unique,
    confidence: unique.length === 1 ? 'high' : 'medium'
  };
}

/** SVG 判定：跳过 BOM/空白后，前 1KB 内出现 <svg 且没有二进制控制字节 */
function isLikelySvg(buf) {
  const head = buf.slice(0, Math.min(buf.length, 1024));
  // 含 NUL 字节基本可以排除文本型 SVG
  for (let i = 0; i < head.length; i++) {
    if (head[i] === 0x00) return false;
  }
  const text = head.toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (!/^<(\?xml|!--|!DOCTYPE|svg)/i.test(text)) return false;
  return /<svg[\s>]/i.test(text);
}

/**
 * 读取文件头（不整文件加载，2GB 视频也只读 4KB）
 * @returns {Promise<Buffer>}
 */
async function readHead(filePath, bytes) {
  const handle = await fsp.open(filePath, 'r');
  try {
    const size = bytes || SNIFF_BYTES;
    const buf = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buf, 0, size, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    // 无论成败都要释放句柄，否则 Windows 上会锁文件导致后续重命名失败
    await handle.close().catch(() => { });
  }
}

/**
 * 完整校验：存在性 → 空文件 → 体积上限 → 魔数 → 扩展名一致性 → 多态检测
 *
 * @param {string} filePath 待校验文件（服务端临时目录里的副本）
 * @param {object} [opts]
 * @param {string} [opts.declaredName] 用户原始文件名（用于扩展名一致性）
 * @param {'image'|'video'} [opts.expectKind] 期望类别
 * @param {number} [opts.maxBytes] 体积上限
 * @param {boolean} [opts.allowMismatch] 允许扩展名与真实格式不一致（仍返回真实格式）
 * @returns {Promise<{format:string, kind:string, ext:string, size:number, confidence:string, warnings:string[]}>}
 */
async function validateFile(filePath, opts) {
  const o = opts || {};
  const warnings = [];

  let st;
  try {
    st = await fsp.stat(filePath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new FileGuardError('FILE_NOT_FOUND', '文件不存在或已被移动', { path: filePath });
    }
    if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
      throw new FileGuardError('FILE_PERMISSION', '没有读取该文件的权限', { path: filePath });
    }
    throw new FileGuardError('FILE_STAT_FAILED', '无法读取文件信息', { reason: String(err && err.message) });
  }

  if (!st.isFile()) {
    throw new FileGuardError('NOT_A_FILE', '目标不是普通文件', { path: filePath });
  }
  if (st.size === 0) {
    throw new FileGuardError('FILE_EMPTY', '文件是空的（0 字节），无法转换', { size: 0 });
  }
  if (typeof o.maxBytes === 'number' && st.size > o.maxBytes) {
    throw new FileGuardError('FILE_TOO_LARGE', '文件超过允许的体积上限', {
      size: st.size, limit: o.maxBytes
    });
  }

  const head = await readHead(filePath);
  if (head.length < 4) {
    throw new FileGuardError('FILE_TRUNCATED', '文件内容不完整（头部不足 4 字节）', { read: head.length });
  }

  // 先不做 kind 过滤：如果只按"期望类别"识别，视频被拖进图片页时
  // 会得到"无法识别"这种误导性提示。先认出真实类别，再给出精确的错误。
  const sniff = sniffBuffer(head);

  if (!sniff.format) {
    throw new FileGuardError('FORMAT_UNRECOGNIZED',
      '无法识别该文件的真实格式，可能已损坏或不是受支持的图片/视频', {
      expectKind: o.expectKind || null,
      declaredName: o.declaredName || null
    });
  }

  if (sniff.hits.length > 1) {
    // 多态文件：同一个文件同时满足多种格式签名，属于典型的绕过手法
    throw new FileGuardError('FORMAT_AMBIGUOUS',
      '该文件同时符合多种格式特征，出于安全考虑已拒绝处理', {
      hits: sniff.hits.map(h => h.format)
    });
  }

  if (o.expectKind && sniff.kind !== o.expectKind) {
    throw new FileGuardError('KIND_MISMATCH',
      o.expectKind === 'image' ? '这个文件不是图片，无法按图片处理' : '这个文件不是视频，无法按视频处理',
      { detected: sniff.kind, expected: o.expectKind });
  }

  const declaredExt = normalizeExt((o.declaredName || filePath).split('.').pop());
  // 音频没有"扩展名 → 格式"的正向索引（容器太杂，且 .mp3/.aac 常互换），
  // 因此对音频跳过扩展名一致性检查，只保留魔数校验本身。
  const extIndex = sniff.kind === 'image' ? EXT_TO_IMAGE
    : sniff.kind === 'video' ? EXT_TO_VIDEO : null;
  const declaredFormat = extIndex ? (extIndex.get(declaredExt) || null) : null;

  if (declaredExt && declaredFormat && declaredFormat !== sniff.format) {
    if (!o.allowMismatch) {
      throw new FileGuardError('EXTENSION_MISMATCH',
        '文件扩展名与实际内容不符（可能被改名或伪装），请确认文件来源', {
        declaredExt, declaredFormat, detected: sniff.format
      });
    }
    warnings.push(`扩展名 .${declaredExt} 与真实格式 ${sniff.format} 不一致，已按真实格式处理`);
  } else if (declaredExt && !declaredFormat) {
    // 未知扩展名但内容合法：允许，但记录
    warnings.push(`扩展名 .${declaredExt} 不在已知列表，已按真实格式 ${sniff.format} 处理`);
  }

  return {
    format: sniff.format,
    kind: sniff.kind,
    ext: declaredExt || null,
    size: st.size,
    confidence: sniff.confidence,
    warnings
  };
}

/**
 * 只做魔数识别（不校验扩展名/体积），供队列预检与 UI 预览使用。
 * 失败不抛错，返回 { format:null } 让调用方决定是否阻断。
 */
async function detectFile(filePath) {
  try {
    const st = await fsp.stat(filePath);
    if (!st.isFile() || st.size === 0) return { format: null, kind: null, size: st.size, reason: 'empty' };
    const head = await readHead(filePath);
    const sniff = sniffBuffer(head);
    return {
      format: sniff.format, kind: sniff.kind, size: st.size,
      confidence: sniff.confidence,
      // format 为 null 时给一个可诊断的 reason，便于调用方区分
      // "文件坏了" 与 "根本不是媒体文件"
      reason: sniff.format ? null : 'unrecognized'
    };
  } catch (err) {
    return { format: null, kind: null, size: 0, reason: String(err && err.code || err) };
  }
}

module.exports = {
  FileGuardError,
  SNIFF_BYTES,
  sniffBuffer,
  isLikelySvg,
  readHead,
  validateFile,
  detectFile
};
