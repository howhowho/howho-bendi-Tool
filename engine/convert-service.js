/* ============================================================
   转换编排层（engine/convert-service.js）
   ------------------------------------------------------------
   职责：把"一个转换请求"翻译成"校验 → 队列 → 引擎调用 → 产物登记"。

   为什么单独一层而不让 HTTP 层直接调 FFmpeg：
     1) HTTP 层关心协议（multipart、Range、CSP），引擎层关心参数与进程；
        混在一起会让"取消/进度/清理"散落各处；
     2) 这一层可以被集成测试直接驱动，不需要起 HTTP 服务；
     3) 沙箱策略（体积上限、超时、并发）集中在此，改一处即全局生效。

   生命周期不变量：
     · 上传文件在任务结束（成功/失败/取消）后立即删除；
     · 输出文件保留到用户下载或超时（默认 30 分钟）；
     · 任何异常路径都必须走 finally 清理，绝不泄漏临时文件。
   ============================================================ */
'use strict';

const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const { TaskQueue, STATUS } = require('./queue');
const { validateFile, detectFile, FileGuardError } = require('../security/file-guard');
const { Workspace, safeDisplayName, withExtension, assertInside } = require('../security/paths');
const { resolveRuntime } = require('./runtime');
const im = require('./imagemagick');
const ff = require('./ffmpeg');
const { IMAGE_FORMATS, VIDEO_FORMATS, isWritable, outputExt, mimeFor } = require('./formats');

/** 默认策略。数值都有明确依据，不是随手拍的 */
const DEFAULTS = {
  maxImageBytes: 512 * 1024 * 1024,   // 512MB：远超常见 RAW/PSB，但能挡住误拖的磁盘镜像
  maxVideoBytes: 8 * 1024 * 1024 * 1024, // 8GB：覆盖 4K 长片，同时避免撑爆磁盘
  imageTimeoutMs: 180 * 1000,         // 5MB 图片 10 秒的基线 × 18 倍余量（含 RAW 解码）
  videoTimeoutMs: 45 * 60 * 1000,     // 1080p 3 分钟基线 × 15 倍余量（含 4K 与慢盘）
  outputTtlMs: 30 * 60 * 1000,        // 产物保留 30 分钟
  maxPixels: 120 * 1000 * 1000        // 1.2 亿像素：挡解码炸弹
};

class ConvertService {
  /**
   * @param {object} [opts]
   * @param {string} [opts.appRoot]  用于定位 vendor 目录
   * @param {string} [opts.tempRoot] 任务临时目录根
   * @param {number} [opts.concurrency]
   * @param {object} [opts.policy]   覆盖 DEFAULTS
   * @param {object} [opts.runtime]  直接注入运行时路径（测试用）
   */
  constructor(opts) {
    const o = opts || {};
    this.policy = Object.assign({}, DEFAULTS, o.policy || {});
    this.workspace = new Workspace({
      baseDir: o.tempRoot,
      fallbackDir: o.fallbackTempRoot,
      appRoot: o.appRoot
    });
    this.queue = new TaskQueue({ concurrency: o.concurrency });
    this.runtime = o.runtime || resolveRuntime({ appRoot: o.appRoot });

    /** 已完成的产物：downloadId → { path, name, mime, size, expiresAt } */
    this.outputs = new Map();
    this._sweeper = null;
  }

  /** 启动后台清扫（服务进程内调用一次） */
  startSweeper(intervalMs) {
    if (this._sweeper) return;
    const every = Math.max(60 * 1000, intervalMs || 10 * 60 * 1000);
    this._sweeper = setInterval(() => {
      this.sweepExpiredOutputs().catch(() => { });
      this.queue.prune(this.policy.outputTtlMs * 2);
    }, every);
    // 后台定时器不应阻止 Node 进程退出
    if (this._sweeper.unref) this._sweeper.unref();
  }

  stopSweeper() {
    if (this._sweeper) { clearInterval(this._sweeper); this._sweeper = null; }
  }

  /** 引擎可用性（用于 UI 顶部状态条与启动自检） */
  engineStatus() {
    let tempOk = true;
    let tempDir = null;
    let tempFellBack = false;
    let tempError = null;
    try {
      tempDir = this.workspace.ensureBase();
      tempFellBack = this.workspace.fellBack;
    } catch (e) {
      tempOk = false;
      tempError = (e && e.code) || String(e && e.message);
    }
    return {
      ok: this.runtime.ok && tempOk,
      vendorDir: this.runtime.vendorDir,
      missing: this.runtime.missing.slice(),
      policyPresent: this.runtime.detail.policyPresent,
      // 临时目录不可写时，转换必然失败；提前暴露比让用户看到一堆
      // "Permission denied" 更有用
      temp: { ok: tempOk, dir: tempDir, fellBack: tempFellBack, error: tempError },
      paths: {
        ffmpeg: !!this.runtime.paths.ffmpeg,
        ffprobe: !!this.runtime.paths.ffprobe,
        magick: !!this.runtime.paths.magick
      }
    };
  }

  /**
   * 用真实引擎验证某个目录"子进程可写"。
   * 只让 ImageMagick 生成一张 1×1 的 PNG —— 成本约 50ms，
   * 但能挡住"Node 能写、引擎不能写"这类最难排查的部署问题。
   */
  async _verifyEngineWritable(dir) {
    if (!this.runtime.paths.magick) return true;
    const probe = path.join(dir, '.engine-probe-' + require('crypto').randomBytes(4).toString('hex') + '.png');
    try {
      await im.convertImage({
        binary: this.runtime.paths.magick,
        // ImageMagick 需要一个输入；用内置的 xc: 画布（不需要真实文件）
        input: null,
        output: probe,
        targetFormat: 'PNG',
        cwd: dir,
        timeoutMs: 20000,
        extraInputArgs: ['-size', '1x1', 'xc:white']
      });
      const st = await fsp.stat(probe);
      await fsp.unlink(probe).catch(() => { });
      return st.size > 0;
    } catch (_) {
      await fsp.unlink(probe).catch(() => { });
      return false;
    }
  }

  /** 首次转换前调用一次：把工作区切换到引擎真的能写的目录 */
  async prepareWorkspace() {
    if (this._workspaceReady) return this.workspace.root;
    const dir = await this.workspace.ensureBaseAsync((d) => this._verifyEngineWritable(d));
    this._workspaceReady = true;
    if (this.workspace.fellBack) {
      console.warn('[转换] 系统临时目录对引擎不可写，已切换到：' + dir);
    }
    return dir;
  }

  /** 探测版本（只在设置页/自检里点按触发，避免每次启动都起进程） */
  async probeEngines() {
    const { runProcess } = require('../security/sandbox');
    const out = { ffmpeg: null, magick: null };
    if (this.runtime.paths.ffmpeg) {
      const r = await runProcess({
        command: this.runtime.paths.ffmpeg, role: 'ffmpeg',
        args: ['-hide_banner', '-version'], timeoutMs: 15000, maxOutputBytes: 32 * 1024
      }).catch(e => ({ code: -1, stdout: '', stderr: String(e && e.message) }));
      out.ffmpeg = { ok: r.code === 0, text: String(r.stdout || '').split('\n')[0] };
    }
    if (this.runtime.paths.magick) {
      const r = await runProcess({
        command: this.runtime.paths.magick, role: 'magick',
        args: ['-version'], timeoutMs: 15000, maxOutputBytes: 32 * 1024
      }).catch(e => ({ code: -1, stdout: '', stderr: String(e && e.message) }));
      out.magick = { ok: r.code === 0, text: String(r.stdout || r.stderr || '').split('\n')[0] };
    }
    return out;
  }

  /**
   * 创建一次转换任务。
   *
   * @param {object} req
   * @param {string} req.sourcePath   已落盘的上传文件（必须位于 workspace 内）
   * @param {string} req.displayName  用户原始文件名（只用于展示与扩展名一致性校验）
   * @param {'image'|'video'} req.kind
   * @param {string} req.targetFormat 目标格式 id
   * @param {object} [req.options]    quality / maxDimension / mute / crf 等
   * @returns {Promise<{id:string}>}
   */
  async createJob(req) {
    const o = req || {};
    if (!this.runtime.ok) {
      const err = new Error('转换引擎组件缺失，无法执行转换');
      err.code = 'ENGINE_MISSING';
      err.detail = this.engineStatus();
      throw err;
    }
    if (o.kind !== 'image' && o.kind !== 'video') {
      throw makeError('BAD_KIND', '未知的转换类别');
    }
    if (!isWritable(o.kind, o.targetFormat)) {
      throw makeError('FORMAT_READONLY', '该目标格式不支持写入');
    }
    if (!o.sourcePath || !path.isAbsolute(o.sourcePath)) {
      throw makeError('BAD_PATH', '源文件路径无效');
    }
    // 源文件必须落在本服务的工作区里：挡住"让服务去转 D:\私人\任意文件"
    assertInside(this.workspace.root, o.sourcePath, '源文件');

    const maxBytes = o.kind === 'image' ? this.policy.maxImageBytes : this.policy.maxVideoBytes;

    // 校验在入队前同步完成：坏文件不该占用队列名额
    const meta = await validateFile(o.sourcePath, {
      declaredName: o.displayName,
      expectKind: o.kind,
      maxBytes
    });

    const jobId = path.basename(path.dirname(path.dirname(o.sourcePath))); // <root>/<jobId>/in/file
    const outDir = path.join(this.workspace.root, jobId, 'out');
    const ext = outputExt(o.kind, o.targetFormat) || 'bin';
    const baseName = safeDisplayName(o.displayName || 'output').replace(/\.[^.]+$/, '');
    // 输出文件名由服务端决定，客户端不能指定目录
    const outName = `${baseName}_${o.targetFormat.toLowerCase()}.${ext}`;
    const outPath = path.join(outDir, outName);
    assertInside(outDir, outPath, '输出文件');

    const label = safeDisplayName(o.displayName || path.basename(o.sourcePath));

    const { id } = this.queue.submit({
      kind: o.kind,
      label,
      priority: o.kind === 'image' ? 10 : 0, // 小图先跑：用户感知更"跟手"
      run: async (ctx) => {
        const startedAt = Date.now();
        try {
          let out;
          if (o.kind === 'image') {
            out = await this._runImage(o, meta, ctx, { outPath, outName });
          } else {
            out = await this._runVideo(o, meta, ctx, { outPath, outName });
          }
          // 如实回报耗时，界面可据此提示"下次可调低分辨率"
          if (out && typeof out === 'object') out.elapsedMs = Date.now() - startedAt;
          return out;
        } finally {
          // 无论成败，上传副本都不再需要；产物留在 out 目录等下载
          await fsp.unlink(o.sourcePath).catch(() => { });
        }
      }
    });

    return { id, meta };
  }

  /* ============================================================
     操作型任务（压缩 / 合并 / 裁剪 / 加水印 …）
     ------------------------------------------------------------
     与 createJob 共用队列、工作区、沙箱与产物登记，
     区别只在于参数由 engine/ops.js 的纯函数生成。
     ============================================================ */

  /**
   * @param {object} req
   * @param {string} req.opId                       操作 id（engine/ops.js）
   * @param {{path:string,name:string}[]} req.files 已落盘的上传文件
   * @param {object} [req.params]
   * @param {string} [req.targetExt]
   */
  async createOpJob(req) {
    const o = req || {};
    if (!this.runtime.ok) {
      const err = new Error('转换引擎组件缺失，无法执行该操作');
      err.code = 'ENGINE_MISSING';
      err.detail = this.engineStatus();
      throw err;
    }
    const { getOp } = require('./ops');
    const op = getOp(o.opId);
    if (!op) throw makeError('BAD_OP', '未知的操作');

    const files = Array.isArray(o.files) ? o.files : [];
    if (!files.length) throw makeError('NO_FILE', '没有收到文件');
    if (!op.multiple && files.length > 1) throw makeError('TOO_MANY_FILES', '这个操作一次只能处理一个文件');
    if (op.multiple && files.length < 2) throw makeError('TOO_FEW_FILES', '这个操作至少需要两个文件');

    // 每个输入都要过魔数校验；任一不合法就整体拒绝（避免"部分成功"的含糊结果）
    const metas = [];
    for (const f of files) {
      assertInside(this.workspace.root, f.path, '源文件');
      const expectKind = op.kind === 'image' ? 'image'
        : op.kind === 'video' ? 'video'
          : null;   // audio / mixed 没有统一魔数，交给 ffprobe 判定
      const meta = await validateFile(f.path, {
        declaredName: f.name,
        expectKind,
        maxBytes: op.kind === 'image' ? this.policy.maxImageBytes : this.policy.maxVideoBytes
      });
      metas.push(meta);
    }

    const jobId = path.basename(path.dirname(path.dirname(files[0].path))); // <root>/<jobId>/in/x
    const outDir = path.join(this.workspace.root, jobId, 'out');
    const workDir = path.join(this.workspace.root, jobId, 'work');
    const ext = String(o.targetExt || 'bin').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
    const base = safeDisplayName(files[0].name || 'output').replace(/\.[^.]+$/, '') || 'output';
    // 用 o.opId 而不是 op.id —— 注册表是以 id 为键的对象，op 本身没存 id 字段
    const outName = `${base}_${o.opId}.${ext}`;
    const outPath = path.join(outDir, outName);
    assertInside(outDir, outPath, '输出文件');

    const label = files.length === 1
      ? safeDisplayName(files[0].name || path.basename(files[0].path))
      : `${safeDisplayName(files[0].name || '文件')} 等 ${files.length} 个`;

    const { id } = this.queue.submit({
      kind: op.kind === 'image' ? 'image' : 'video',
      label,
      priority: op.kind === 'image' ? 10 : 0,
      run: async (ctx) => {
        const startedAt = Date.now();
        try {
          ctx.onProgress(15, { phase: '准备参数' });
          const spec = op.build({
            input: files[0].path,
            inputs: files.map(f => f.path),
            output: outPath,
            params: o.params || {},
            workDir
          });

          // 需要预先写盘的辅助文件（滤镜文字、concat 列表）
          if (spec.textFile && spec.text != null) {
            await fsp.writeFile(spec.textFile, String(spec.text), 'utf8');
          }
          if (spec.listFile && spec.listContent) {
            await fsp.writeFile(spec.listFile, spec.listContent, 'utf8');
          }

          ctx.onProgress(25, { phase: '处理中' });
          const { runProcess } = require('../security/sandbox');
          const binary = spec.cmd === 'magick' ? this.runtime.paths.magick : this.runtime.paths.ffmpeg;

          const r = await runProcess({
            command: binary,
            role: spec.cmd === 'magick' ? 'magick' : 'ffmpeg',
            args: spec.args,
            cwd: workDir,
            timeoutMs: spec.timeoutMs || this.policy.videoTimeoutMs,
            maxOutputBytes: 512 * 1024,
            signal: ctx.signal,
            env: spec.cmd === 'magick' ? { MAGICK_TEMPORARY_PATH: workDir } : undefined
          });

          if (r.aborted) throw makeError('ABORTED', '任务已取消');
          if (r.timedOut) throw makeError('TIMEOUT', '处理超时');
          if (r.overflow) throw makeError('OUTPUT_OVERFLOW', '处理程序输出过多，已终止');
          if (r.code !== 0) {
            throw makeError('CONVERT_FAILED', '处理失败', {
              code: r.code,
              stderr: String(r.stderr || '').slice(-1200),
              hint: /font|drawtext|No such file/i.test(r.stderr) ? 'FONT_MISSING' : null
            });
          }

          ctx.onProgress(92, { phase: '校验产物' });
          const stat = await fsp.stat(outPath).catch(() => null);
          if (!stat || stat.size === 0) throw makeError('EMPTY_OUTPUT', '没有产生有效文件');

          const mime = mimeForOp(ext);
          const downloadId = this._registerOutput(outPath, outName, mime, stat.size);
          return {
            downloadId, fileName: outName, size: stat.size, mime,
            kind: op.kind, opId: o.opId,
            source: metas.length === 1
              ? { format: metas[0].format, size: metas[0].size }
              : { count: metas.length },
            elapsedMs: Date.now() - startedAt
          };
        } finally {
          // 原始上传副本用完即删，产物保留到下载或过期
          for (const f of files) await fsp.unlink(f.path).catch(() => { });
        }
      }
    });

    return { id, meta: metas };
  }

  async _runImage(req, meta, ctx, files) {
    ctx.onProgress(10, { phase: '解析图片信息' });
    const opts = req.options || {};

    // 先探测：拿到真实宽高，做像素炸弹拦截，也给 UI 显示"1920×1080 → 1280×720"
    const info = await im.identifyImage({
      binary: this.runtime.paths.magick,
      input: req.sourcePath,
      cwd: path.dirname(req.sourcePath),
      signal: ctx.signal,
      timeoutMs: Math.min(this.policy.imageTimeoutMs, 60000)
    }).catch(() => null);

    if (info && info.width && info.height) {
      const pixels = info.width * info.height;
      if (pixels > this.policy.maxPixels) {
        throw makeError('IMAGE_TOO_LARGE',
          `图片尺寸过大（${info.width}×${info.height}），超过安全上限，请先缩小后再转换`,
          { width: info.width, height: info.height, maxPixels: this.policy.maxPixels });
      }
    }

    ctx.onProgress(30, { phase: '转换中' });

    const quality = clampInt(opts.quality, 1, 100, 88);
    const maxDimension = clampInt(opts.maxDimension, 0, 20000, 0);
    const density = clampInt(opts.density, 0, 600, 0);
    const frame = clampInt(opts.frame, 0, 100000, 0);

    await im.convertImage({
      binary: this.runtime.paths.magick,
      input: req.sourcePath,
      output: files.outPath,
      targetFormat: req.targetFormat,
      quality,
      maxDimension,
      density,
      frame,
      cwd: path.dirname(req.sourcePath),
      timeoutMs: this.policy.imageTimeoutMs,
      signal: ctx.signal
    });

    ctx.onProgress(90, { phase: '校验产物' });
    const stat = await fsp.stat(files.outPath).catch(() => null);
    if (!stat || stat.size === 0) {
      throw makeError('EMPTY_OUTPUT', '转换没有产生有效文件，请检查源文件是否完整');
    }

    const downloadId = this._registerOutput(files.outPath, files.outName, mimeFor('image', req.targetFormat), stat.size);
    return {
      downloadId,
      fileName: files.outName,
      size: stat.size,
      mime: mimeFor('image', req.targetFormat),
      kind: 'image',
      targetFormat: req.targetFormat,
      source: info ? { width: info.width, height: info.height, frames: info.frames } : null,
      elapsedMs: 0
    };
  }

  async _runVideo(req, meta, ctx, files) {
    ctx.onProgress(5, { phase: '读取视频信息' });
    const probe = await ff.probeMedia({
      binary: this.runtime.paths.ffprobe,
      input: req.sourcePath,
      cwd: path.dirname(req.sourcePath),
      signal: ctx.signal,
      timeoutMs: 120000
    });

    if (!probe.width || !probe.height) {
      throw makeError('NO_VIDEO_STREAM', '这个文件里没有可用的视频轨道，无法转换');
    }

    const opts = req.options || {};
    const maxDimension = clampInt(opts.maxDimension, 0, 7680, 0);
    const crf = clampInt(opts.crf, 0, 51, 23);
    const mute = !!opts.mute;
    const fps = clampInt(opts.fps, 0, 120, 0);

    ctx.onProgress(10, { phase: '开始转码' });

    await ff.transcodeVideo({
      binary: this.runtime.paths.ffmpeg,
      input: req.sourcePath,
      output: files.outPath,
      targetFormat: req.targetFormat,
      hasAudio: probe.hasAudio,
      durationUs: probe.durationUs,
      maxDimension,
      crf,
      mute,
      fps,
      rotation: probe.rotation,
      // openh264 的 maxrate 需要按分辨率估算，这里把源尺寸传下去
      sourceWidth: probe.width,
      sourceHeight: probe.height,
      cwd: path.dirname(req.sourcePath),
      timeoutMs: this.policy.videoTimeoutMs,
      signal: ctx.signal,
      onProgress: (p) => {
        // 转码占 10%~95% 的进度区间，留出收尾与校验
        const mapped = 10 + Math.round((p.percent / 100) * 85);
        ctx.onProgress(mapped, { phase: p.speed ? `转码中 · ${p.speed}` : '转码中' });
      }
    });

    ctx.onProgress(96, { phase: '校验产物' });
    const stat = await fsp.stat(files.outPath).catch(() => null);
    if (!stat || stat.size === 0) {
      throw makeError('EMPTY_OUTPUT', '转码没有产生有效文件，请检查源视频是否完整');
    }

    const downloadId = this._registerOutput(files.outPath, files.outName, mimeFor('video', req.targetFormat), stat.size);
    return {
      downloadId,
      fileName: files.outName,
      size: stat.size,
      mime: mimeFor('video', req.targetFormat),
      kind: 'video',
      targetFormat: req.targetFormat,
      source: {
        width: probe.width, height: probe.height,
        durationUs: probe.durationUs,
        videoCodec: probe.videoCodec, audioCodec: probe.audioCodec
      },
      elapsedMs: 0
    };
  }

  _registerOutput(filePath, fileName, mime, size) {
    const downloadId = crypto.randomBytes(16).toString('hex');
    this.outputs.set(downloadId, {
      path: filePath,
      name: fileName,
      mime,
      size,
      expiresAt: Date.now() + this.policy.outputTtlMs
    });
    return downloadId;
  }

  /** 取产物元信息（下载前校验过期与存在性） */
  getOutput(downloadId) {
    if (typeof downloadId !== 'string' || !/^[a-f0-9]{32}$/.test(downloadId)) return null;
    const rec = this.outputs.get(downloadId);
    if (!rec) return null;
    if (rec.expiresAt < Date.now()) {
      this.outputs.delete(downloadId);
      return null;
    }
    return rec;
  }

  async sweepExpiredOutputs() {
    const now = Date.now();
    let removed = 0;
    for (const [id, rec] of this.outputs) {
      if (rec.expiresAt >= now) continue;
      this.outputs.delete(id);
      await fsp.unlink(rec.path).catch(() => { });
      removed++;
    }
    await this.workspace.sweep(this.policy.outputTtlMs);
    return removed;
  }

  getJob(id) { return this.queue.get(id); }
  listJobs() { return this.queue.list(); }
  cancelJob(id) { return this.queue.cancel(id); }

  async dispose() {
    this.stopSweeper();
    for (const rec of this.outputs.values()) {
      await fsp.unlink(rec.path).catch(() => { });
    }
    this.outputs.clear();
    await this.workspace.sweep(0);
  }
}

function clampInt(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function makeError(code, message, detail) {
  const err = new Error(message);
  err.code = code;
  err.detail = detail || null;
  return err;
}

/** 操作型产物的 MIME（扩展名由调用方决定，这里只做映射） */
function mimeForOp(ext) {
  const map = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
    gif: 'image/gif', mp4: 'video/mp4', mp3: 'audio/mpeg', wav: 'audio/wav',
    ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', m4a: 'audio/mp4'
  };
  return map[String(ext).toLowerCase()] || 'application/octet-stream';
}

module.exports = { ConvertService, DEFAULTS, clampInt };
