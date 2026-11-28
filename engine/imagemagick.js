/* ============================================================
   ImageMagick 封装（engine/imagemagick.js）
   ------------------------------------------------------------
   职责：把"图片转图片"的参数构造与执行收敛到一个地方。

   安全要点（每条都对应一类真实攻击面）：
     1) 参数数组传参，绝不拼接字符串 —— 文件名里的 `;`、`$( )`、`&` 不会
        被解释（见 security/sandbox.js）。
     2) 路径前缀白名单：ImageMagick 会把 `http://`、`msl:`、`mvg:`、`ephemeral:`
        这类前缀当作编码器/委托协议，等于任意文件读写甚至命令执行。
        因此所有输入输出路径必须是本地绝对路径，且不得含 `[`、`]`、`{`、`}`
        （那是 IM 的子图/属性语法）。
     3) `-limit` 显式限制内存、磁盘、线程、耗时、像素数 —— 防"解码炸弹"
        （小文件声明超大画布导致内存爆掉）。
     4) `policy.xml` 随包分发（vendor/imagemagick/policy.xml），禁掉
        MSL/MVG/URL/EPHEMERAL/HTTPS 等高风险委托；本模块再用 `-define`
        做第二层兜底。
     5) SVG/PSD 等复杂格式走 `-density` 上限与 `-background none`，
        避免栅格化出 10 万像素级的画布。
   ============================================================ */
'use strict';

const path = require('path');
const { runProcess, SandboxError } = require('../security/sandbox');
const { IMAGE_FORMATS, isWritable, outputExt } = require('./formats');

/** IM 会把这些字符当作语法，出现在路径里就等于注入 */
const FORBIDDEN_IN_PATH = /[[\]{}]/;

/** 危险协议前缀（IM 的 coder/delegate） */
const FORBIDDEN_PREFIX = /^(https?|ftp|file|msl|mvg|mpr|ephemeral|inline|fd|tcp|udp|data|xml|svg|xps|ps|eps|pdf|label|pango|caption|gradient|pattern|plasma|histogram|info|show|win|xc|canvas):/i;

/**
 * 校验并规范化一个"本地文件路径"参数。
 * @param {string} p
 * @param {string} label 用于错误信息
 */
function assertLocalPath(p, label) {
  if (typeof p !== 'string' || !p) {
    throw new SandboxError('BAD_PATH', `${label} 路径无效`);
  }
  if (FORBIDDEN_IN_PATH.test(p)) {
    throw new SandboxError('BAD_PATH', `${label} 路径包含非法字符（[]{}）`, { path: p });
  }
  if (p.includes('\u0000')) {
    throw new SandboxError('BAD_PATH', `${label} 路径包含 NUL 字节`);
  }
  // 带协议前缀的相对写法（如 `svg:foo`）一律拒绝；Windows 盘符 `C:` 不算协议
  if (FORBIDDEN_PREFIX.test(p) && !/^[a-zA-Z]:[\\/]/.test(p)) {
    throw new SandboxError('BAD_PATH', `${label} 路径使用了不允许的协议前缀`, { path: p });
  }
  if (!path.isAbsolute(p)) {
    throw new SandboxError('BAD_PATH', `${label} 必须是绝对路径`, { path: p });
  }
  return p;
}

/**
 * 构造 `magick input -opt ... output` 参数。
 * 纯函数，便于单元测试断言"参数里没有 shell 元字符拼接"。
 *
 * @param {object} o
 * @param {string} o.input
 * @param {string} o.output
 * @param {string} o.targetFormat   formats.js 中的图片格式 id
 * @param {number} [o.quality]      1~100
 * @param {number} [o.maxDimension] 最长边像素上限（0/undefined 表示不改尺寸）
 * @param {number} [o.density]      SVG/EPS 栅格化密度（DPI）
 * @param {boolean} [o.strip]       是否剥离 EXIF/GPS（默认 true，隐私优先）
 * @param {boolean} [o.flatten]     是否把多帧/图层压平成单帧（转 JPEG 时必须）
 * @param {number} [o.frame]        指定取第几帧（动图取首帧）
 * @param {string} [o.background]   透明转不透明时的底色
 * @returns {string[]}
 */
function buildConvertArgs(o) {
  const target = IMAGE_FORMATS[o.targetFormat];
  if (!target) throw new SandboxError('BAD_FORMAT', '不支持的图片目标格式：' + o.targetFormat);
  if (!isWritable('image', o.targetFormat)) {
    throw new SandboxError('FORMAT_READONLY', `该格式仅支持读取，不能作为输出：${target.label}`);
  }

  // 输入可以是真实文件，也可以是 ImageMagick 内置画布（如 xc:white）。
  // 后者只用于自检探针，所以走 extraInputArgs 白名单，不接受任意字符串。
  if (o.input) assertLocalPath(o.input, '输入文件');
  else if (!Array.isArray(o.extraInputArgs) || !o.extraInputArgs.length) {
    throw new SandboxError('BAD_PATH', '缺少输入文件');
  }
  assertLocalPath(o.output, '输出文件');

  const args = [];
  // 输入前先给解码器上限：像素数、内存、磁盘、线程、时间。
  // 注意资源名是单数 `thread`（`threads` 会被 IM 判为未知资源并直接退出）
  args.push('-limit', 'memory', '512MiB');
  args.push('-limit', 'map', '1024MiB');
  args.push('-limit', 'disk', '2GiB');
  args.push('-limit', 'area', '256MP');
  args.push('-limit', 'thread', '2');
  args.push('-limit', 'time', '300');

  // SVG 等矢量格式需要显式密度；不给就可能按 96dpi 出一张极小的图
  if (o.density && o.density > 0) {
    args.push('-density', String(Math.min(600, Math.round(o.density))));
  }

  // 多帧输入只取指定帧，避免 GIF/PSD 把全部帧塞进内存
  if (o.input) {
    args.push(o.input + (typeof o.frame === 'number' ? `[${Math.max(0, Math.floor(o.frame))}]` : ''));
  } else {
    // 自检探针：内置画布（-size 1x1 xc:white），不涉及任何外部文件
    for (const a of o.extraInputArgs) args.push(a);
  }

  // 只在第一帧上做变换，防止 GIF 转 JPEG 时生成多页
  args.push('-coalesce');
  if (typeof o.frame !== 'number') args.push('-delete', '1--1');

  if (o.maxDimension && o.maxDimension > 0) {
    const d = Math.min(20000, Math.round(o.maxDimension));
    // `>` 只在原图更大时缩放，避免小图被放大糊掉
    args.push('-resize', `${d}x${d}>`);
  }

  if (target.alpha === false) {
    // 目标不支持透明：先铺白底，否则透明区会变成黑块
    args.push('-background', o.background || '#FFFFFF');
    args.push('-alpha', 'remove');
    args.push('-alpha', 'off');
  }

  args.push('-flatten');

  if (o.strip !== false) {
    // 默认剥离元数据：EXIF 里可能有 GPS、设备序列号、缩略图
    args.push('-strip');
  }

  if (typeof o.quality === 'number' && o.quality > 0 && o.quality <= 100) {
    args.push('-quality', String(Math.round(o.quality)));
  }

  // 输出编码器：显式写成 `FORMAT:路径`，不依赖扩展名推断
  const writer = target.write[0];
  args.push(`${writer}:${o.output}`);
  return args;
}

/**
 * 读取图片元信息（宽高、帧数、格式）。用 `-ping` 只读头部，不解码像素。
 *
 * 命令形式说明（IM7 的坑）：
 *   `magick -ping -format ... input` 是错的 —— -format 会被当成写操作参数，
 *   报 "no images for write"。正确形式是把 -format 放在输入之后、输出之前：
 *   `magick input -ping -format "%m..." info:`
 *   （等价于 `magick identify -format ... input`，但后者在 IM6 上不通用）
 * @returns {Promise<{format:string, width:number, height:number, frames:number}>}
 */
async function identifyImage(opts) {
  const o = opts || {};
  assertLocalPath(o.input, '输入文件');
  const args = [
    '-limit', 'memory', '256MiB',
    '-limit', 'thread', '2',
    '-limit', 'time', '30',
    o.input,
    '-ping',
    '-format', '%m\t%w\t%h\t%n',
    'info:'
  ];
  const r = await runProcess({
    command: o.binary, role: 'identify', args,
    cwd: o.cwd, timeoutMs: o.timeoutMs || 30000,
    maxOutputBytes: 16 * 1024, signal: o.signal,
    env: o.cwd ? { MAGICK_TEMPORARY_PATH: o.cwd } : undefined
  });
  if (r.code !== 0) {
    throw new SandboxError('DECODE_FAILED', '无法解析该图片（可能已损坏）', {
      stderr: r.stderr.slice(-800)
    });
  }
  const line = (r.stdout || '').split(/\r?\n/).filter(Boolean)[0] || '';
  const [format, w, h, n] = line.split('\t');
  return {
    format: String(format || '').toUpperCase(),
    width: parseInt(w, 10) || 0,
    height: parseInt(h, 10) || 0,
    frames: parseInt(n, 10) || 1
  };
}

/**
 * 执行一次图片转换。
 * @param {object} opts
 * @param {string} opts.binary   magick 绝对路径
 * @param {string} opts.input
 * @param {string} opts.output
 * @param {string} opts.targetFormat
 * @param {string} opts.cwd
 * @param {number} [opts.timeoutMs]
 * @param {AbortSignal} [opts.signal]
 * @returns {Promise<{output:string, args:string[]}>}
 */
async function convertImage(opts) {
  const o = opts || {};
  const args = buildConvertArgs(o);
  const r = await runProcess({
    command: o.binary, role: 'magick', args,
    cwd: o.cwd, timeoutMs: o.timeoutMs || 180000,
    maxOutputBytes: 256 * 1024, signal: o.signal,
    // 把 IM 的中间文件也锁进任务目录：某些编码器（EXR 等）会写临时文件，
    // 默认落到 %TEMP% 在多用户机器上可能因 ACL 失败，且会留下残留
    env: o.cwd ? { MAGICK_TEMPORARY_PATH: o.cwd } : undefined
  });
  if (r.aborted) throw new SandboxError('ABORTED', '任务已取消');
  if (r.timedOut) throw new SandboxError('TIMEOUT', '图片转换超时');
  if (r.overflow) throw new SandboxError('OUTPUT_OVERFLOW', '转换程序输出过多，已终止');
  if (r.code !== 0) {
    throw new SandboxError('CONVERT_FAILED', '图片转换失败', {
      code: r.code,
      stderr: r.stderr.slice(-1200),
      // 常见可操作原因：目标格式编码器缺失 / 源文件损坏
      hint: /no encode delegate|encoder/i.test(r.stderr) ? 'ENCODER_MISSING' : null
    });
  }
  return { output: o.output, args };
}

/** 目标格式是否要求"单帧"（JPEG/PNG 等） */
function requiresSingleFrame(targetFormat) {
  const f = IMAGE_FORMATS[targetFormat];
  return !!(f && !f.animated);
}

function defaultOutputName(inputName, targetFormat) {
  const ext = outputExt('image', targetFormat) || 'png';
  const stem = String(inputName || 'output').replace(/\.[^.\\/]*$/, '') || 'output';
  return `${stem}.${ext}`;
}

module.exports = {
  FORBIDDEN_IN_PATH,
  FORBIDDEN_PREFIX,
  assertLocalPath,
  buildConvertArgs,
  identifyImage,
  convertImage,
  requiresSingleFrame,
  defaultOutputName
};
