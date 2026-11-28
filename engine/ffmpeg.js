/* ============================================================
   FFmpeg 封装（engine/ffmpeg.js）
   ------------------------------------------------------------
   职责：视频/音频信息探测 + 视频转码参数构造与执行。

   安全与健壮性要点：
     1) 参数数组传参：文件名不进入 shell（见 security/sandbox.js）。
     2) 输入用 `-i <path>`，输出用显式 `-f <container>`，
        不靠扩展名猜容器 —— 扩展名是可被用户伪造的。
     3) 从不使用 `-vf` / `-filter_complex` 里的用户输入；
        缩放比例是数值，先做范围裁剪再拼进滤镜字符串。
     4) `-nostdin` 防止 FFmpeg 读 stdin 阻塞；`-hide_banner -loglevel error`
        防止日志刷爆输出上限。
     5) `-y` 会覆盖输出，但输出路径由服务端生成在独占临时目录里，
        不接受客户端指定（见 server/convert-api.js）。
     6) 进度来自 `-progress pipe:1`，按行解析 out_time_ms，
        对大文件是流式处理，不把视频读进内存。
   ============================================================ */
'use strict';

const path = require('path');
const { runProcess, SandboxError } = require('../security/sandbox');
const { VIDEO_FORMATS, isWritable } = require('./formats');

/** FFmpeg 的 time_base 是微秒；out_time_ms 实际也是微秒（历史命名遗留） */
const US = 1e6;

/**
 * 解析 `-progress pipe:1` 的输出行，回调进度。
 * 设计成纯函数，便于单元测试直接喂文本。
 * @param {string} chunk 增量文本
 * @param {(p:{microseconds:number, frame?:number, speed?:string, done?:boolean})=>void} cb
 */
function parseProgressChunk(chunk, cb) {
  if (!chunk) return;
  for (const raw of String(chunk).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq);
    const val = line.slice(eq + 1);
    if (key === 'out_time_us' || key === 'out_time_ms') {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0) cb({ microseconds: n });
    } else if (key === 'frame') {
      const n = Number(val);
      if (Number.isFinite(n)) cb({ frame: n });
    } else if (key === 'speed') {
      cb({ speed: val });
    } else if (key === 'progress' && val === 'end') {
      cb({ done: true });
    }
  }
}

/** 把 `HH:MM:SS.mmm` 或纯秒数解析成微秒 */
function parseDurationToUs(value) {
  if (value == null) return 0;
  const s = String(value).trim();
  if (!s) return 0;
  const m = s.match(/^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (m) {
    return Math.round((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * US);
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * US) : 0;
}

/**
 * 用 ffprobe 读取媒体信息（JSON 输出，不解析人类可读文本）。
 * @returns {Promise<{format:string, durationUs:number, width:number, height:number,
 *   videoCodec:string|null, audioCodec:string|null, hasAudio:boolean, rotation:number}>}
 */
async function probeMedia(opts) {
  const o = opts || {};
  const args = [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format', '-show_streams',
    '-i', o.input
  ];
  const r = await runProcess({
    command: o.binary, role: 'ffprobe', args,
    cwd: o.cwd, timeoutMs: o.timeoutMs || 60000,
    maxOutputBytes: 512 * 1024, signal: o.signal
  });
  if (r.aborted) throw new SandboxError('ABORTED', '任务已取消');
  if (r.timedOut) throw new SandboxError('TIMEOUT', '读取媒体信息超时');
  if (r.code !== 0) {
    throw new SandboxError('PROBE_FAILED', '无法解析该视频（文件可能已损坏或编码不受支持）', {
      stderr: r.stderr.slice(-800)
    });
  }
  let info;
  try {
    info = JSON.parse(r.stdout);
  } catch (_) {
    throw new SandboxError('PROBE_BAD_OUTPUT', '媒体信息格式异常');
  }
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const video = streams.find(s => s.codec_type === 'video') || null;
  const audio = streams.find(s => s.codec_type === 'audio') || null;

  // 手机竖拍视频通常带 rotate 元数据；转码时必须显式应用，
  // 否则 FFmpeg 会按原始像素方向输出，导致画面躺倒
  let rotation = 0;
  if (video) {
    const tagRotate = video.tags && Number(video.tags.rotate);
    if (Number.isFinite(tagRotate)) rotation = tagRotate;
    const side = (video.side_data_list || []).find(d => d.rotation != null);
    if (side) rotation = Number(side.rotation) || rotation;
  }

  return {
    format: String((info.format && info.format.format_name) || '').split(',')[0].toUpperCase(),
    durationUs: Math.max(0, Math.round(Number(info.format && info.format.duration || 0) * US)),
    width: video ? Number(video.width) || 0 : 0,
    height: video ? Number(video.height) || 0 : 0,
    videoCodec: video ? String(video.codec_name || '') : null,
    audioCodec: audio ? String(audio.codec_name || '') : null,
    hasAudio: !!audio,
    rotation: ((rotation % 360) + 360) % 360
  };
}

/**
 * 构造视频转码参数（纯函数，单元测试直接断言）。
 *
 * @param {object} o
 * @param {string} o.input
 * @param {string} o.output
 * @param {string} o.targetFormat      VIDEO_FORMATS 的 id
 * @param {boolean} [o.hasAudio]       源是否有音轨
 * @param {number} [o.maxDimension]    最长边上限（0 = 保持原分辨率）
 * @param {number} [o.crf]             x264/vpx 质量（越小越好）
 * @param {number} [o.rotation]        需要纠正的旋转角
 * @param {number} [o.durationUs]      源时长（用于进度换算，不进参数）
 * @param {boolean} [o.mute]           丢弃音轨
 * @param {number} [o.fps]             强制帧率（0 = 保持）
 * @param {number} [o.trimStartUs]     裁剪起点
 * @param {number} [o.trimDurationUs]  裁剪时长
 * @param {number} [o.sourceWidth]     源视频宽度（用于估算 openh264 的 maxrate）
 * @param {number} [o.sourceHeight]    源视频高度
 * @returns {string[]}
 */
function buildTranscodeArgs(o) {
  const target = VIDEO_FORMATS[o.targetFormat];
  if (!target) throw new SandboxError('BAD_FORMAT', '不支持的视频目标格式：' + o.targetFormat);
  if (!isWritable('video', o.targetFormat)) {
    throw new SandboxError('FORMAT_READONLY', `该格式仅支持读取：${target.label}`);
  }
  if (typeof o.input !== 'string' || !path.isAbsolute(o.input)) {
    throw new SandboxError('BAD_PATH', '输入文件必须是绝对路径');
  }
  if (typeof o.output !== 'string' || !path.isAbsolute(o.output)) {
    throw new SandboxError('BAD_PATH', '输出文件必须是绝对路径');
  }

  const args = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error'];

  // 输入定位（先 -ss 再 -i 属于快速定位，对长视频更友好）
  if (o.trimStartUs && o.trimStartUs > 0) {
    args.push('-ss', (o.trimStartUs / US).toFixed(3));
  }
  if (o.trimDurationUs && o.trimDurationUs > 0) {
    args.push('-t', (o.trimDurationUs / US).toFixed(3));
  }
  args.push('-i', o.input);

  // 进度走 stdout，便于解析；stderr 只保留错误
  args.push('-progress', 'pipe:1', '-nostats');

  // ---- 视频滤镜：旋转纠正 + 缩放 ----
  const filters = [];
  if (o.rotation && [90, 180, 270].includes(Number(o.rotation))) {
    const r = Number(o.rotation);
    if (r === 90) filters.push('transpose=1');
    else if (r === 180) filters.push('hflip', 'vflip');
    else if (r === 270) filters.push('transpose=2');
  }
  if (o.maxDimension && o.maxDimension > 0) {
    const d = Math.max(16, Math.min(7680, Math.round(o.maxDimension)));
    // 强制偶数：H.264/H.265 的 yuv420p 要求宽高可被 2 整除
    filters.push(`scale='min(${d},iw)':'min(${d},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`);
  }
  if (filters.length) args.push('-vf', filters.join(','));

  if (o.fps && o.fps > 0) {
    args.push('-r', String(Math.max(1, Math.min(120, Math.round(o.fps)))));
  }

  // ---- 编码器 ----
  args.push('-c:v', target.videoCodec);

  const crf = typeof o.crf === 'number' ? Math.max(0, Math.min(51, Math.round(o.crf))) : null;
  if (target.videoCodec === 'libopenh264') {
    // libopenh264 不支持 -crf（会报 Unknown option），只能用 QP 区间表达质量。
    // rc_mode=quality + qmin=qmax 就是"恒定质量"：QP 越小越清晰，
    // 与 x264 的 CRF 语义接近，所以直接把用户选的质量值当 QP 用。
    const qp = crf == null ? 23 : crf;
    args.push('-rc_mode', 'quality', '-qmin', String(qp), '-qmax', String(qp));
    // openh264 的 quality 模式仍要求一个 maxrate 上限，且必须大于它自己
    // 按分辨率估算的 SpatialBitrate，否则编码器初始化直接失败（实测）。
    // 这里按"像素率 × 0.6 bit"给一个宽松上限，既不会限制质量，
    // 又能满足 openh264 的参数校验。
    const w = Math.max(160, Math.min(7680, Math.round(o.sourceWidth || 1280)));
    const h = Math.max(120, Math.min(4320, Math.round(o.sourceHeight || 720)));
    const fps = Math.max(1, Math.min(120, Math.round(o.fps || 30)));
    const kbps = Math.max(2500, Math.round((w * h * fps * 0.6) / 1000));
    args.push('-maxrate', kbps + 'k', '-bufsize', (kbps * 2) + 'k');
    args.push('-pix_fmt', 'yuv420p');
  } else if (target.videoCodec === 'libx264') {
    args.push('-preset', 'medium');
    if (crf != null) args.push('-crf', String(crf));
    // yuv420p 是兼容性最好的像素格式；不加的话高色深源会生成部分播放器打不开的文件
    args.push('-pix_fmt', 'yuv420p');
  } else if (target.videoCodec === 'libvpx-vp9') {
    if (crf != null) args.push('-crf', String(crf));
    // VP9 默认速度极慢，realtime 以上才适合桌面工具
    args.push('-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4');
  } else if (target.videoCodec === 'libtheora') {
    args.push('-q:v', String(Math.max(1, Math.min(10, Math.round((crf == null ? 30 : crf) / 5) || 6))));
  } else if (target.videoCodec === 'mpeg4') {
    args.push('-q:v', String(Math.max(1, Math.min(31, Math.round((crf == null ? 23 : crf) / 2) || 5))));
  } else if (target.videoCodec === 'mpeg2video') {
    args.push('-q:v', String(Math.max(1, Math.min(31, Math.round((crf == null ? 23 : crf) / 2) || 5))));
  } else if (target.videoCodec === 'wmv2') {
    args.push('-q:v', String(Math.max(1, Math.min(31, Math.round((crf == null ? 23 : crf) / 2) || 5))));
  }

  // ---- 音频 ----
  if (o.mute || !o.hasAudio) {
    args.push('-an');
  } else {
    args.push('-c:a', target.audioCodec);
    if (target.audioCodec === 'libvorbis') args.push('-q:a', '5');
    else if (target.audioCodec === 'libopus') args.push('-b:a', '128k');
    else if (target.audioCodec === 'wmav2' || target.audioCodec === 'mp2') args.push('-b:a', '192k');
    else args.push('-b:a', '192k');
    args.push('-ac', '2');
  }

  // ---- 容器 ----
  // mp4/mov 需要 faststart 才能边下边播；mkv 不需要
  if (target.outFormat === 'mp4' || target.outFormat === 'mov') {
    args.push('-movflags', '+faststart');
  }
  args.push('-f', target.outFormat);
  args.push(o.output);
  return args;
}

/**
 * 执行视频转码，流式回报进度。
 *
 * @param {object} o
 * @param {string} o.binary        ffmpeg 绝对路径
 * @param {number} [o.durationUs]  源时长，用于把 out_time 换成百分比
 * @param {(info:{percent:number, microseconds:number, speed?:string})=>void} [o.onProgress]
 * @returns {Promise<{output:string}>}
 */
async function transcodeVideo(o) {
  const args = buildTranscodeArgs(o);
  const durationUs = Math.max(0, Number(o.durationUs) || 0);
  let lastPercent = -1;

  const r = await runProcess({
    command: o.binary, role: 'ffmpeg', args,
    cwd: o.cwd, timeoutMs: o.timeoutMs || 30 * 60 * 1000,
    maxOutputBytes: 512 * 1024, signal: o.signal,
    onStdout: (chunk) => {
      if (!o.onProgress) return;
      parseProgressChunk(chunk, (p) => {
        if (p.microseconds != null) {
          const percent = durationUs > 0
            ? Math.max(0, Math.min(99, Math.round((p.microseconds / durationUs) * 100)))
            : 0;
          // 只在整数百分比变化时回调，避免刷爆 IPC
          if (percent !== lastPercent) {
            lastPercent = percent;
            o.onProgress({ percent, microseconds: p.microseconds });
          }
        } else if (p.speed) {
          o.onProgress({ percent: lastPercent < 0 ? 0 : lastPercent, microseconds: 0, speed: p.speed });
        }
      });
    }
  });

  if (r.aborted) throw new SandboxError('ABORTED', '任务已取消');
  if (r.timedOut) throw new SandboxError('TIMEOUT', '视频转码超时（已超过允许的处理时长）');
  if (r.overflow) throw new SandboxError('OUTPUT_OVERFLOW', '转码程序输出过多，已终止');
  if (r.code !== 0) {
    throw new SandboxError('CONVERT_FAILED', '视频转码失败', {
      code: r.code,
      stderr: r.stderr.slice(-1500),
      hint: /Unknown encoder|Encoder .* not found/i.test(r.stderr) ? 'ENCODER_MISSING' : null
    });
  }
  if (o.onProgress) o.onProgress({ percent: 100, microseconds: durationUs });
  return { output: o.output };
}

module.exports = {
  parseProgressChunk,
  parseDurationToUs,
  probeMedia,
  buildTranscodeArgs,
  transcodeVideo
};
