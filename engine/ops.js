/* ============================================================
   操作型工具注册表（engine/ops.js）
   ------------------------------------------------------------
   与「格式转换」的区别：
     格式转换是"同一种东西换容器/编码"；操作型是"对内容做加工"：
     压缩、合并、裁切、加水印、抽取音轨…… 参数组合远比格式多，
     所以单独抽一层，用"每个操作 = 一个纯函数生成参数"的方式表达。

   为什么参数构造函数是纯函数：
     这样可以在 Node 里直接断言"生成的 argv 对不对"，
     不需要真的跑一次 FFmpeg/ImageMagick。真正的执行交给
     ops-service.js（复用队列与沙箱）。

   安全约束（与 format 路径一致，不能有例外）：
     · 参数一律数组，绝不拼 shell 字符串
     · 所有数值参数先 clamp 到安全区间（防止 -vf 里塞进奇怪的值）
     · 滤镜字符串里只允许出现数字与固定枚举，不插入用户自由文本
       （水印文字走 drawtext 的 textfile，而不是 text=）
   ============================================================ */
'use strict';

const path = require('path');
const fs = require('fs');

/* ------------------------------------------------------------
   字体
   ------------------------------------------------------------
   两个实测结论（必须写进代码，否则会反复踩）：
   1) 随包的 FFmpeg 没有 fontconfig 配置文件，`drawtext=font='Microsoft YaHei'`
      直接报 "Cannot load default config file" —— 只能给 fontfile。
   2) filter 语法用 `:` 分段，所以字体路径里的盘符必须转义成 `C\:`，
      并且整段要用单引号包起来：fontfile='C\:/Windows/Fonts/msyh.ttc'。
      （不包引号时会解析失败，报 "No option name near ..."）

   ImageMagick 的 -font 是普通参数、不走 filter 语法，直接给路径即可，
   但它同样不会自动为中文挑字体（不给 -font 时中文会渲染成空白）。
   ------------------------------------------------------------ */
const FONT_CANDIDATES = [
  'C:/Windows/Fonts/msyh.ttc',     // 微软雅黑，Win7+
  'C:/Windows/Fonts/msyhl.ttc',
  'C:/Windows/Fonts/simhei.ttf',   // 黑体
  'C:/Windows/Fonts/simsun.ttc',   // 宋体
  '/System/Library/Fonts/PingFang.ttc',
  '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
];

let _fontCache;   // undefined = 还没找过；null = 没找到
function resolveFontPath() {
  if (_fontCache !== undefined) return _fontCache;
  for (const p of FONT_CANDIDATES) {
    try { if (fs.existsSync(p)) { _fontCache = p; return p; } } catch (_) { /* 忽略权限异常 */ }
  }
  _fontCache = null;
  return null;
}

/** 给 ffmpeg filter 用的字体片段；没有可用字体时返回空串 */
function filterFontExpr() {
  const p = resolveFontPath();
  if (!p) return '';
  return `fontfile='${p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")}'`;
}

/** 文本里是否有非 ASCII（用来决定是否必须指定 CJK 字体） */
function hasWideChars(s) {
  return /[^\x00-\x7F]/.test(String(s || ''));
}

/** 把用户给的数字夹到安全范围；非法值回落默认 */
function num(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}
function int(v, min, max, dflt) { return Math.round(num(v, min, max, dflt)); }

/** 只允许固定枚举，防止把任意字符串拼进滤镜 */
function pick(v, allowed, dflt) {
  return allowed.includes(v) ? v : dflt;
}

/* ============================================================
   视频 / 音频（FFmpeg）
   ============================================================ */

const VIDEO_OPS = {
  /* ---------- 视频压缩 ---------- */
  'video-compress': {
    kind: 'video',
    multiple: false,
    label: '视频压缩',
    desc: '按分辨率与质量重新编码，显著减小体积',
    build({ input, output, params }) {
      const crf = int(params.crf, 18, 34, 26);
      const maxDim = int(params.maxDimension, 0, 2160, 0);
      const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', input];
      const filters = [];
      if (maxDim > 0) {
        filters.push(`scale='min(${maxDim},iw)':'min(${maxDim},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
      }
      if (filters.length) args.push('-vf', filters.join(','));
      // 统一用 OpenH264（LGPL，见 formats.js 的许可说明）
      args.push('-c:v', 'libopenh264',
        '-rc_mode', 'quality', '-qmin', String(crf), '-qmax', String(crf));
      // openh264 的 quality 模式仍需要一个足够大的 maxrate 上限
      const kbps = Math.max(2500, Math.round((1920 * 1080 * 30 * 0.6) / 1000));
      args.push('-maxrate', kbps + 'k', '-bufsize', (kbps * 2) + 'k', '-pix_fmt', 'yuv420p');
      args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2');
      args.push('-movflags', '+faststart', '-f', 'mp4', output);
      return { cmd: 'ffmpeg', args, timeoutMs: 45 * 60 * 1000 };
    }
  },

  /* ---------- 去掉音轨 ---------- */
  'video-remove-audio': {
    kind: 'video',
    multiple: false,
    label: '视频去音轨',
    desc: '移除声音，只保留画面（体积更小，且视频流直接复制不重编码）',
    build({ input, output, params }) {
      const copy = params.copyVideo !== false;
      const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', input, '-an'];
      if (copy) {
        // 直接复制视频流：快且无损；容器必须兼容源编码
        args.push('-c:v', 'copy');
      } else {
        args.push('-c:v', 'libopenh264', '-pix_fmt', 'yuv420p');
      }
      args.push('-f', 'mp4', output);
      return { cmd: 'ffmpeg', args, timeoutMs: 20 * 60 * 1000 };
    }
  },

  /* ---------- 视频转 GIF ---------- */
  'video-to-gif': {
    kind: 'video',
    multiple: false,
    label: '视频转 GIF',
    desc: '截取一段转换成 GIF，可调帧率、宽度与起止时间',
    build({ input, output, params }) {
      const fps = int(params.fps, 5, 30, 12);
      const width = int(params.width, 120, 960, 480);
      const start = num(params.start, 0, 86400, 0);
      const duration = num(params.duration, 0.2, 60, 5);
      const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error'];
      if (start > 0) args.push('-ss', start.toFixed(2));
      args.push('-t', duration.toFixed(2), '-i', input);
      // 两段式调色板：不生成调色板的话，GIF 颜色会明显发灰
      const vf = `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=200[p];[s1][p]paletteuse=dither=sierra2_4a`;
      args.push('-filter_complex', vf, '-loop', '0', '-f', 'gif', output);
      return { cmd: 'ffmpeg', args, timeoutMs: 15 * 60 * 1000 };
    }
  },

  /* ---------- 视频文字水印 ---------- */
  'video-watermark': {
    kind: 'video',
    multiple: false,
    label: '视频加水印',
    desc: '在画面上叠加文字，可调位置、字号、颜色与透明度',
    build({ input, output, params, workDir }) {
      const position = pick(params.position, ['br', 'bl', 'tr', 'tl', 'center'], 'br');
      const fontSize = int(params.fontSize, 12, 120, 32);
      const opacity = num(params.opacity, 0.05, 1, 0.6);
      const color = /^#[0-9a-fA-F]{6}$/.test(String(params.color || '')) ? params.color : '#FFFFFF';
      const margin = int(params.margin, 0, 400, 24);

      // drawtext 的 text= 里出现 : ' \ % 会被当成滤镜语法，导致失败甚至注入。
      // 用 textfile= 规避；但路径里的盘符冒号同样要转义，而转义规则在不同
      // FFmpeg 版本上表现不一致（实测 Windows 上仍会解析失败）。
      // 最稳的做法：文本文件就写在 cwd（workDir）里，滤镜里只引用相对文件名，
      // 这样完全没有盘符与反斜杠。
      const textFile = 'watermark.txt';
      const x = position === 'bl' || position === 'tl' ? `${margin}`
        : position === 'center' ? '(w-text_w)/2' : `w-text_w-${margin}`;
      const y = position === 'tl' || position === 'tr' ? `${margin}`
        : position === 'center' ? '(h-text_h)/2' : `h-text_h-${margin}`;

      const dt = [
        filterFontExpr(),
        `textfile=${textFile}`,
        `fontsize=${fontSize}`,
        `fontcolor=${color}@${opacity.toFixed(2)}`,
        `x=${x}`, `y=${y}`,
        'shadowcolor=black@0.4', 'shadowx=2', 'shadowy=2'
      ].filter(Boolean).join(':');

      const args = [
        '-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
        '-i', input,
        '-vf', `drawtext=${dt}`,
        '-c:v', 'libopenh264', '-pix_fmt', 'yuv420p',
        '-rc_mode', 'quality', '-qmin', '24', '-qmax', '24',
        '-maxrate', '8000k', '-bufsize', '16000k',
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart', '-f', 'mp4', output
      ];
      return {
        cmd: 'ffmpeg', args, timeoutMs: 45 * 60 * 1000,
        textFile: path.join(workDir, textFile),
        text: String(params.text || '水印')
      };
    }
  },

  /* ---------- 视频合并（拼接） ---------- */
  'video-merge': {
    kind: 'video',
    multiple: true,
    label: '视频合并',
    desc: '把多个视频首尾拼接成一个（支持不同分辨率，统一重编码）',
    build({ inputs, output, params, workDir }) {
      const width = int(params.width, 0, 3840, 0);
      const height = int(params.height, 0, 2160, 0);
      const listFile = path.join(workDir, 'concat.txt');
      // concat demuxer 的列表文件里，单引号需要转义成 '\''
      const lines = inputs.map(p => `file '${p.replace(/'/g, "'\\''")}'`);
      const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
        '-f', 'concat', '-safe', '0', '-i', listFile];

      if (width > 0 && height > 0) {
        args.push('-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`);
      } else {
        // 不指定尺寸时也要 setsar，否则不同 DAR 的视频拼在一起会变形
        args.push('-vf', 'setsar=1');
      }
      args.push('-c:v', 'libopenh264', '-pix_fmt', 'yuv420p',
        '-rc_mode', 'quality', '-qmin', '24', '-qmax', '24',
        '-maxrate', '8000k', '-bufsize', '16000k',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
        '-movflags', '+faststart', '-f', 'mp4', output);
      return { cmd: 'ffmpeg', args, timeoutMs: 60 * 60 * 1000, listFile, listContent: lines.join('\n') + '\n' };
    }
  },

  /* ---------- 音频提取 ---------- */
  'audio-extract': {
    kind: 'video',
    multiple: false,
    label: '提取音频',
    desc: '从视频中抽出音轨，可转成 MP3 / WAV / OGG / AAC / FLAC',
    build({ input, output, params }) {
      const fmt = pick(params.format, ['mp3', 'wav', 'ogg', 'aac', 'flac'], 'mp3');
      const bitrate = int(params.bitrate, 64, 320, 192);
      const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', input, '-vn'];
      if (fmt === 'mp3') {
        args.push('-c:a', 'libmp3lame', '-b:a', bitrate + 'k');
      } else if (fmt === 'wav') {
        args.push('-c:a', 'pcm_s16le', '-ar', '44100');
      } else if (fmt === 'ogg') {
        args.push('-c:a', 'libvorbis', '-q:a', '5');
      } else if (fmt === 'aac') {
        args.push('-c:a', 'aac', '-b:a', bitrate + 'k');
      } else {
        args.push('-c:a', 'flac');
      }
      args.push('-f', fmt === 'aac' ? 'adts' : fmt, output);
      return { cmd: 'ffmpeg', args, timeoutMs: 30 * 60 * 1000 };
    }
  },

  /* ---------- 音频转码 ---------- */
  'audio-convert': {
    kind: 'audio',
    multiple: false,
    label: '音频转码',
    desc: 'MP3 / WAV / OGG / AAC / FLAC / M4A 互转',
    build({ input, output, params }) {
      const fmt = pick(params.format, ['mp3', 'wav', 'ogg', 'aac', 'flac', 'm4a'], 'mp3');
      const bitrate = int(params.bitrate, 64, 320, 192);
      const sampleRate = pick(String(params.sampleRate || '44100'), ['22050', '44100', '48000'], '44100');
      const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', input, '-vn'];
      if (fmt === 'mp3') args.push('-c:a', 'libmp3lame', '-b:a', bitrate + 'k');
      else if (fmt === 'wav') args.push('-c:a', 'pcm_s16le');
      else if (fmt === 'ogg') args.push('-c:a', 'libvorbis', '-q:a', '5');
      else if (fmt === 'aac') args.push('-c:a', 'aac', '-b:a', bitrate + 'k');
      else if (fmt === 'flac') args.push('-c:a', 'flac');
      else args.push('-c:a', 'aac', '-b:a', bitrate + 'k');
      if (fmt !== 'wav' && fmt !== 'flac') args.push('-ar', sampleRate);
      args.push('-f', { mp3: 'mp3', wav: 'wav', ogg: 'ogg', aac: 'adts', flac: 'flac', m4a: 'ipod' }[fmt], output);
      return { cmd: 'ffmpeg', args, timeoutMs: 20 * 60 * 1000 };
    }
  },

  /* ---------- 音频压缩 ---------- */
  'audio-compress': {
    kind: 'audio',
    multiple: false,
    label: '音频压缩',
    desc: '降低码率或转单声道，明显减小体积',
    build({ input, output, params }) {
      const bitrate = int(params.bitrate, 32, 192, 96);
      const mono = params.mono === true;
      const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-i', input, '-vn',
        '-c:a', 'libmp3lame', '-b:a', bitrate + 'k'];
      if (mono) args.push('-ac', '1');
      args.push('-f', 'mp3', output);
      return { cmd: 'ffmpeg', args, timeoutMs: 20 * 60 * 1000 };
    }
  },

  /* ---------- 音视频合并（换音轨） ---------- */
  'audio-video-merge': {
    kind: 'mixed',
    multiple: true,
    label: '音视频合并',
    desc: '给视频换上新的背景音乐/解说，以视频长度为准',
    build({ inputs, output, params }) {
      // inputs[0] 必须是视频，inputs[1] 是音频
      const video = inputs[0], audio = inputs[1];
      const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
        '-i', video, '-i', audio,
        '-map', '0:v:0', '-map', '1:a:0',
        '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '160k',
        '-shortest', '-movflags', '+faststart', '-f', 'mp4', output];
      return { cmd: 'ffmpeg', args, timeoutMs: 30 * 60 * 1000 };
    }
  }
};

/* ============================================================
   图片（ImageMagick）
   ============================================================ */

function magickBase() {
  return ['-limit', 'memory', '512MiB', '-limit', 'map', '1024MiB',
    '-limit', 'disk', '2GiB', '-limit', 'area', '256MP',
    '-limit', 'thread', '2', '-limit', 'time', '300'];
}

const IMAGE_OPS = {
  /* ---------- 灰度 ---------- */
  'img-grayscale': {
    kind: 'image',
    multiple: false,
    label: '图片黑白',
    desc: '转成灰度图，可选中性灰或棕褐色调',
    build({ input, output, params }) {
      const tone = pick(params.tone, ['gray', 'sepia', 'saturate0'], 'gray');
      const args = magickBase().concat([input, '-colorspace', 'Gray']);
      if (tone === 'sepia') args.push('-sepia-tone', '80%');
      args.push('-strip', `PNG:${output}`);
      return { cmd: 'magick', args, timeoutMs: 180000 };
    }
  },

  /* ---------- 加边距 ---------- */
  'img-expand': {
    kind: 'image',
    multiple: false,
    label: '加边距',
    desc: '在四周扩出留白或纯色边框，适合打印/排版',
    build({ input, output, params }) {
      const top = int(params.margin, 0, 2000, 40);
      const color = /^#[0-9a-fA-F]{6}$/.test(String(params.color || '')) ? params.color : '#FFFFFF';
      const args = magickBase().concat([
        input, '-bordercolor', color, '-border', `${top}x${top}`, '-strip', `PNG:${output}`
      ]);
      return { cmd: 'magick', args, timeoutMs: 180000 };
    }
  },

  /* ---------- 圆形裁剪 ---------- */
  'img-circle-crop': {
    kind: 'image',
    multiple: false,
    label: '圆形裁剪',
    desc: '裁成圆形头像，输出带透明背景的 PNG',
    build({ input, output, params }) {
      const size = int(params.size, 32, 4096, 512);
      const args = magickBase().concat([
        input, '-resize', `${size}x${size}^`, '-gravity', 'center',
        '-crop', `${size}x${size}+0+0`, '+repage',
        // 用一个圆形蒙版做 alpha 遮罩
        '(', '-size', `${size}x${size}`, 'xc:none', '-fill', 'white',
        '-draw', `circle ${size / 2},${size / 2} ${size / 2},0`, ')',
        '-alpha', 'off', '-compose', 'CopyOpacity', '-composite',
        '-strip', `PNG:${output}`
      ]);
      return { cmd: 'magick', args, timeoutMs: 180000 };
    }
  },

  /* ---------- 背景色替换 ---------- */
  'img-bgcolor': {
    kind: 'image',
    multiple: false,
    label: '换背景色',
    desc: '把透明区域填成指定底色，或把接近白色的底替换成彩色',
    build({ input, output, params }) {
      const color = /^#[0-9a-fA-F]{6}$/.test(String(params.color || '')) ? params.color : '#FFFFFF';
      const mode = pick(params.mode, ['fill-alpha', 'replace-white'], 'fill-alpha');
      const tolerance = int(params.tolerance, 0, 100, 12);
      let args = magickBase().concat([input]);
      if (mode === 'replace-white') {
        args = args.concat(['-fuzz', tolerance + '%', '-fill', color, '-opaque', '#FFFFFF']);
      } else {
        args = args.concat(['-background', color, '-alpha', 'remove', '-alpha', 'off']);
      }
      args.push('-strip', `PNG:${output}`);
      return { cmd: 'magick', args, timeoutMs: 180000 };
    }
  },

  /* ---------- JFIF 转换 ---------- */
  'img-jfif': {
    kind: 'image',
    multiple: false,
    label: 'JFIF 转换',
    desc: '在 JFIF 与标准 JPEG 之间转换（兼容老设备）',
    build({ input, output, params }) {
      const quality = int(params.quality, 40, 100, 90);
      // IM 写 JPEG 时默认就是 JFIF 结构；这里显式指定 define 以覆盖非 JFIF 的 JPEG
      const args = magickBase().concat([
        input, '-define', 'jpeg:extent=none', '-quality', String(quality),
        '-sampling-factor', '4:2:0', '-strip', `JPEG:${output}`
      ]);
      return { cmd: 'magick', args, timeoutMs: 180000 };
    }
  },

  /* ---------- 证件照排版 ---------- */
  'img-id-photo': {
    kind: 'image',
    multiple: false,
    label: '证件照排版',
    desc: '把一张照片按 1 寸/2 寸规格排版，方便直接打印',
    build({ input, output, params }) {
      const spec = pick(params.spec, ['1inch', '2inch', 'passport'], '1inch');
      const count = int(params.count, 1, 8, 8);
      // 300dpi 下的常用像素尺寸
      const SPECS = {
        '1inch': { w: 295, h: 413 },
        '2inch': { w: 413, h: 579 },
        passport: { w: 413, h: 531 }
      };
      const s = SPECS[spec];
      const gap = int(params.gap, 0, 60, 20);
      const cols = Math.min(count, 4);
      const rows = Math.ceil(count / cols);
      const sheetW = cols * s.w + (cols + 1) * gap;
      const sheetH = rows * s.h + (rows + 1) * gap;

      // 先做一张规格尺寸的单张（裁剪填满，不变形），再按行列拼到白底上。
      // 早期版本用了 -tile/MPR，实际只输出了一张很小的图 —— 这条路径不成立，
      // 改成"白底 + 多次 -repage 定位 + -flatten"，行为确定且可验证。
      const args = magickBase().concat([
        '-size', `${sheetW}x${sheetH}`, 'xc:white',
        '(', input, '-resize', `${s.w}x${s.h}^`, '-gravity', 'center',
        '-extent', `${s.w}x${s.h}`, ')'
      ]);
      // 第 1 张放在 (gap, gap)，其余用同一张图重复定位
      const first = `+${gap}+${gap}`;
      args.push('-repage', first, '-flatten');
      // 继续叠加剩余的位置：每次重新读入原图并缩放到规格
      for (let i = 1; i < count; i++) {
        const cx = i % cols;
        const cy = Math.floor(i / cols);
        const px = gap + cx * (s.w + gap);
        const py = gap + cy * (s.h + gap);
        args.push('(', input, '-resize', `${s.w}x${s.h}^`, '-gravity', 'center',
          '-extent', `${s.w}x${s.h}`, '-repage', `+${px}+${py}`, ')');
      }
      if (count > 1) args.push('-flatten');
      args.push('-strip', `PNG:${output}`);
      return { cmd: 'magick', args, timeoutMs: 240000 };
    }
  },

  /* ---------- 局部涂黑/马赛克 ---------- */
  'img-redact': {
    kind: 'image',
    multiple: false,
    label: '涂黑遮挡',
    desc: '框选区域做纯色遮挡或马赛克，用于隐藏敏感信息',
    build({ input, output, params }) {
      const x = int(params.x, 0, 20000, 0);
      const y = int(params.y, 0, 20000, 0);
      const w = int(params.w, 1, 20000, 100);
      const h = int(params.h, 1, 20000, 40);
      const mode = pick(params.mode, ['black', 'mosaic', 'blur'], 'black');
      const args = magickBase().concat([input]);
      if (mode === 'black') {
        args.push('-fill', 'black', '-draw', `rectangle ${x},${y} ${x + w},${y + h}`);
      } else if (mode === 'mosaic') {
        // 先缩小再放大 = 马赛克；只对选中区域做，需要"原图 + 打了马赛克的局部"两张再合成。
        // 两个坑都踩过：
        //   1) ImageMagick 的括号必须是独立 argv 元素，写成 '( mpr:base' 会被当文件名；
        //   2) 写完 mpr: 之后如果 +delete 清空了图像序列，-composite 会报
        //      "image sequence is required"。所以不能用 +delete。
        const block = int(params.block, 2, 64, 10);
        args.length = 0;
        args.push(...magickBase(), input, '+repage', '-write', 'mpr:base');
        // 用 -scale 而不是 -resize：-resize 默认走 Lanczos 插值，
        // 缩小再放大得到的是"糊一片"，只有 -scale 的盒式采样才会出方块感。
        args.push('(', 'mpr:base', '-crop', `${w}x${h}+${x}+${y}`, '+repage',
          '-scale', `${Math.max(1, Math.round(w / block))}x${Math.max(1, Math.round(h / block))}!`,
          '-scale', `${w}x${h}!`, ')');
        args.push('-geometry', `+${x}+${y}`, '-composite', '-strip', `PNG:${output}`);
        return { cmd: 'magick', args, timeoutMs: 180000 };
      } else {
        args.push('-region', `${w}x${h}+${x}+${y}`, '-blur', '0x8', '+region');
      }
      args.push('-strip', `PNG:${output}`);
      return { cmd: 'magick', args, timeoutMs: 180000 };
    }
  },

  /* ---------- 生成占位图 ---------- */
  'img-placeholder': {
    kind: 'image',
    multiple: false,
    label: '生成占位图',
    desc: '指定尺寸与颜色生成纯色/网格占位图，可写字',
    build({ input, output, params, workDir }) {
      const w = int(params.width, 16, 8192, 800);
      const h = int(params.height, 16, 8192, 600);
      const color = /^#[0-9a-fA-F]{6}$/.test(String(params.color || '')) ? params.color : '#E5E8EE';
      const style = pick(params.style, ['solid', 'grid'], 'solid');
      const text = String(params.text || '');
      const args = magickBase().concat(['-size', `${w}x${h}`, `xc:${color}`]);
      if (style === 'grid') {
        args.push('-fill', 'none', '-stroke', '#00000022', '-strokewidth', '1');
        const step = int(params.step, 8, 400, 40);
        for (let x = step; x < w; x += step) args.push('-draw', `line ${x},0 ${x},${h}`);
        for (let y = step; y < h; y += step) args.push('-draw', `line 0,${y} ${w},${y}`);
        args.push('-stroke', 'none');
      }
      let textFile = null;
      if (text) {
        // 不能写成 @文件：随包策略禁用了 @ 文件列表语法（防"把参数文件当输入"）。
        // -annotate 直接收字符串参数，不经过滤镜解析，因此特殊字符是安全的；
        // 只有 % 会被 IM 当作转义前缀，双写即可。
        const safeText = text.replace(/%/g, '%%').replace(/^@/, ' @');
        // 中文必须显式给字体，否则 IM 用默认字体渲染出空白（不是乱码，是空白，更难发现）
        const font = hasWideChars(text) ? resolveFontPath() : null;
        if (font) args.push('-font', font);
        args.push('-gravity', 'center',
          '-pointsize', String(Math.max(12, Math.round(Math.min(w, h) / 12))),
          '-fill', '#5C6773', '-annotate', '+0+0', safeText);
      }
      args.push('-strip', `PNG:${output}`);
      return { cmd: 'magick', args, timeoutMs: 180000, textFile, text };
    }
  },

  /* ---------- 图片旋转/翻转 ---------- */
  'img-orient': {
    kind: 'image',
    multiple: false,
    label: '旋转翻转',
    desc: '90/180/270 度旋转，或水平/垂直翻转',
    build({ input, output, params }) {
      const action = pick(params.action, ['rotate90', 'rotate180', 'rotate270', 'flipH', 'flipV'], 'rotate90');
      const args = magickBase().concat([input]);
      if (action === 'rotate90') args.push('-rotate', '90');
      else if (action === 'rotate180') args.push('-rotate', '180');
      else if (action === 'rotate270') args.push('-rotate', '270');
      else if (action === 'flipH') args.push('-flop');
      else args.push('-flip');
      args.push('-strip', `PNG:${output}`);
      return { cmd: 'magick', args, timeoutMs: 180000 };
    }
  }
};

/* ============================================================
   对外接口
   ============================================================ */

const OPS = Object.assign({}, VIDEO_OPS, IMAGE_OPS);

/** 给 ffmpeg 滤镜用的路径转义（冒号、反斜杠在滤镜语法里是分隔符） */
function escapeFilterPath(p) {
  // Windows 盘符里的 C: 必须转义成 C\:
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function getOp(id) {
  return OPS[id] || null;
}

function listOps() {
  return Object.entries(OPS).map(([id, o]) => ({
    id, kind: o.kind, multiple: !!o.multiple, label: o.label, desc: o.desc
  }));
}

module.exports = { OPS, getOp, listOps, escapeFilterPath, num, int, pick };
