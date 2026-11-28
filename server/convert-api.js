/* ============================================================
   本地转换 HTTP API（server/convert-api.js）
   ------------------------------------------------------------
   挂载到现有静态服务之上，只增加以下路由（其余请求原样交给静态层）：
     GET  /api/convert/health          引擎与策略状态
     GET  /api/convert/formats         格式清单（UI 直接渲染下拉框）
     POST /api/convert/upload          上传一个文件并立即入队
     GET  /api/convert/jobs            任务列表
     GET  /api/convert/jobs/:id        单任务状态（轮询兜底）
     GET  /api/convert/events          SSE 实时进度
     POST /api/convert/jobs/:id/cancel 取消
     GET  /api/convert/download/:token 下载产物（支持 Range）

   安全设计（逐条对应威胁）：
     1) 仅回环：Host 头白名单已在静态层校验；这里再校验 Origin/Referer
        必须与自身 origin 一致，挡住"用户浏览器里的恶意网页跨站 POST"
        （DNS rebinding + 简单请求绕 CORS 的组合拳）。
     2) CSRF 令牌：服务启动时生成随机 token，页面通过 meta 注入；
        所有写操作要求 `X-Toolbox-Token` 匹配。令牌只存在于本进程内存。
     3) 上传体积：边收边计数，超限立刻 destroy 连接，不写盘。
     4) multipart 解析不依赖第三方库：自己按 boundary 切，只取第一个
        文件字段，文件名只当"展示名"（见 security/paths.js）。
     5) 下载令牌是 128 位随机 hex，且路径必须落在 workspace 内。
   ============================================================ */
'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const { safeDisplayName, assertInside, isInside } = require('../security/paths');
const { FileGuardError } = require('../security/file-guard');
const { listInputFormats, isWritable, outputExt } = require('../engine/formats');

/** multipart 表单的硬上限（含所有字段），防止构造超长 boundary 攻击 */
const MAX_MULTIPART_OVERHEAD = 64 * 1024;

/** 允许的写操作：必须带令牌 + 同源 Origin */
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

class ConvertApi {
  /**
   * @param {object} opts
   * @param {import('../engine/convert-service').ConvertService} opts.service
   * @param {string} opts.origin 本服务 origin（如 http://127.0.0.1:12345）
   * @param {(msg:string, req:object)=>void} [opts.onLog]
   * @param {number} [opts.sseIntervalMs]
   */
  constructor(opts) {
    const o = opts || {};
    this.service = o.service;
    this.origin = o.origin;
    this.onLog = o.onLog || function () { };
    this.sseIntervalMs = o.sseIntervalMs || 350;
    this.token = crypto.randomBytes(24).toString('hex');
    this.clients = new Set();

    // 队列事件 → 广播给所有 SSE 客户端
    this.service.queue.on('progress', (view) => this.broadcast({ type: 'job', job: view }));
    this.service.queue.on('queued', (view) => this.broadcast({ type: 'job', job: view }));
  }

  /** 页面注入用：把令牌写进 HTML（只对本机页面可见） */
  getToken() { return this.token; }

  broadcast(payload) {
    if (!this.clients.size) return;
    const frame = `data: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.clients) {
      try { res.write(frame); } catch (_) { this.clients.delete(res); }
    }
  }

  /** 判断请求是否同源（Origin 缺失时回退到 Referer；两者都缺失视为同源，见下方注释） */
  isSameOrigin(req) {
    const origin = req.headers.origin;
    const referer = req.headers.referer;
    if (origin) return origin === this.origin;
    if (referer) {
      try { return new URL(referer).origin === this.origin; } catch (_) { return false; }
    }
    // 同源导航/直接访问不带 Origin；此时已有 Host 白名单 + 令牌双重保护，
    // 且浏览器发起跨站写请求必然会带 Origin，所以这里放行是安全的。
    return true;
  }

  /**
   * 入口。返回 true 表示已处理（调用方不要再走静态文件逻辑）。
   * @returns {Promise<boolean>}
   */
  async handle(req, res, urlPath) {
    if (!urlPath.startsWith('/api/convert/')) return false;

    // 所有 API 响应都不缓存
    res.setHeader('Cache-Control', 'no-store');

    if (WRITE_METHODS.has(req.method)) {
      if (!this.isSameOrigin(req)) {
        return this.json(res, 403, { error: 'CROSS_ORIGIN', message: '拒绝来自其他站点的请求' });
      }
      const sent = String(req.headers['x-toolbox-token'] || '');
      // timingSafeEqual 需要等长缓冲，长度不同直接判失败
      const a = Buffer.from(sent);
      const b = Buffer.from(this.token);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return this.json(res, 403, { error: 'BAD_TOKEN', message: '请求令牌无效，请刷新页面后重试' });
      }
    }

    const route = urlPath.slice('/api/convert/'.length);

    if (req.method === 'GET' && route === 'health') {
      return this.json(res, 200, {
        ok: true,
        engine: this.service.engineStatus(),
        policy: {
          maxImageBytes: this.service.policy.maxImageBytes,
          maxVideoBytes: this.service.policy.maxVideoBytes,
          imageTimeoutMs: this.service.policy.imageTimeoutMs,
          videoTimeoutMs: this.service.policy.videoTimeoutMs,
          maxPixels: this.service.policy.maxPixels,
          outputTtlMs: this.service.policy.outputTtlMs
        },
        queue: this.service.queue.stats()
      });
    }

    if (req.method === 'GET' && route === 'formats') {
      return this.json(res, 200, this.formatCatalog());
    }

    if (req.method === 'POST' && route === 'upload') {
      return this.handleUpload(req, res);
    }

    // 操作型工具的清单：界面直接按它渲染，服务端加一个操作前端自动出现
    if (req.method === 'GET' && route === 'ops') {
      const { listOps } = require('../engine/ops');
      return this.json(res, 200, { ops: listOps() });
    }

    if (req.method === 'POST' && route === 'op') {
      return this.handleOp(req, res);
    }

    if (req.method === 'GET' && route === 'jobs') {
      return this.json(res, 200, { jobs: this.service.listJobs(), stats: this.service.queue.stats() });
    }

    const jobMatch = route.match(/^jobs\/([A-Za-z0-9_]+)(\/cancel)?$/);
    if (jobMatch) {
      const id = jobMatch[1];
      if (jobMatch[2] && req.method === 'POST') {
        const ok = this.service.cancelJob(id);
        return this.json(res, ok ? 200 : 409, {
          ok, job: this.service.getJob(id),
          message: ok ? '已请求取消' : '任务不存在或已结束'
        });
      }
      if (req.method === 'GET') {
        const job = this.service.getJob(id);
        return job ? this.json(res, 200, { job }) : this.json(res, 404, { error: 'NOT_FOUND', message: '任务不存在' });
      }
    }

    if (req.method === 'GET' && route === 'events') {
      return this.handleEvents(req, res);
    }

    const dl = route.match(/^download\/([a-f0-9]{32})$/);
    if (dl && (req.method === 'GET' || req.method === 'HEAD')) {
      return this.handleDownload(req, res, dl[1]);
    }

    return this.json(res, 404, { error: 'NOT_FOUND', message: '接口不存在' });
  }

  formatCatalog() {
    const map = (list) => list.map(f => ({
      id: f.id,
      label: f.label,
      ext: f.ext.slice(),
      mime: f.mime,
      writable: isWritable(f.kind === 'video' ? 'video' : 'image', f.id),
      alpha: !!f.alpha,
      animated: !!f.animated,
      risk: f.risk
    }));
    // listInputFormats 不带 kind 字段，这里按类别分别取
    return {
      image: listInputFormats('image').map(f => ({
        id: f.id, label: f.label, ext: f.ext.slice(), mime: f.mime,
        writable: isWritable('image', f.id), alpha: !!f.alpha,
        animated: !!f.animated, risk: f.risk, outExt: outputExt('image', f.id)
      })),
      video: listInputFormats('video').map(f => ({
        id: f.id, label: f.label, ext: f.ext.slice(), mime: f.mime,
        writable: isWritable('video', f.id), alpha: false,
        animated: true, risk: f.risk, outExt: outputExt('video', f.id)
      })),
      limits: {
        maxImageBytes: this.service.policy.maxImageBytes,
        maxVideoBytes: this.service.policy.maxVideoBytes
      }
    };
  }

  /* ---------------- 操作型请求（压缩 / 合并 / 裁剪 / 水印 …） ---------------- */

  /**
   * 与 handleUpload 的区别：
   *   · 可以带多个文件（合并类操作）
   *   · 目标不是"格式"而是"操作 id + 参数对象"
   * 安全要求完全一致：CSRF 令牌、同源、魔数校验、体积上限、落盘名固定。
   */
  async handleOp(req, res) {
    const ctype = String(req.headers['content-type'] || '');
    const boundaryMatch = ctype.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!/^multipart\/form-data/i.test(ctype) || !boundaryMatch) {
      return this.json(res, 400, { error: 'BAD_CONTENT_TYPE', message: '上传格式不正确（需要 multipart/form-data）' });
    }
    const boundary = (boundaryMatch[1] || boundaryMatch[2] || '').trim();
    if (!boundary || boundary.length > 200) {
      return this.json(res, 400, { error: 'BAD_BOUNDARY', message: '上传边界无效' });
    }

    const opId = String(req.headers['x-op'] || '');
    const { getOp } = require('../engine/ops');
    const op = getOp(opId);
    if (!op) return this.json(res, 400, { error: 'BAD_OP', message: '未知的操作' });

    const targetExt = String(req.headers['x-target-ext'] || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    if (!/^[a-z0-9]{2,5}$/.test(targetExt)) {
      return this.json(res, 400, { error: 'BAD_TARGET', message: '输出扩展名不合法' });
    }

    const maxBytes = op.kind === 'image' ? this.service.policy.maxImageBytes : this.service.policy.maxVideoBytes;
    const maxFiles = op.multiple ? 12 : 1;

    try {
      await this.service.prepareWorkspace();
    } catch (err) {
      return this.errorResponse(res, err);
    }

    const job = this.service.workspace.createJob();
    try {
      const parsed = await this.receiveMultipartMany(req, job, maxBytes * maxFiles, boundary, maxFiles);
      const parts = parsed.files;
      if (!op.multiple && parts.length > 1) throw makeErr('TOO_MANY_FILES', '这个操作一次只能处理一个文件');
      if (op.multiple && parts.length < 2) throw makeErr('TOO_FEW_FILES', '这个操作至少需要两个文件');

      // 参数优先取表单字段（可含中文），头里的值只作为兼容回退
      let params = {};
      const bodyParams = parsed.fields && parsed.fields.params;
      const rawParams = bodyParams || req.headers['x-op-params'];
      if (rawParams) {
        if (String(rawParams).length > 8192) {
          return this.json(res, 400, { error: 'BAD_PARAMS', message: '参数过大' });
        }
        try {
          const obj = JSON.parse(String(rawParams));
          if (obj && typeof obj === 'object' && !Array.isArray(obj)) params = obj;
          else return this.json(res, 400, { error: 'BAD_PARAMS', message: '参数必须是对象' });
        } catch (_) {
          return this.json(res, 400, { error: 'BAD_PARAMS', message: '参数不是合法 JSON' });
        }
      }

      const files = [];
      for (let i = 0; i < parts.length; i++) {
        const displayName = safeDisplayName(parts[i].filename, op.kind === 'image' ? '图片' : '媒体');
        const ext = (displayName.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';
        // 落盘名固定为 in<i>.<ext>，用户文件名只用于展示 —— 路径注入在此失效
        const filePath = path.join(job.inputDir, `in${i}.${ext}`);
        assertInside(job.inputDir, filePath, '上传文件');
        await fsp.writeFile(filePath, parts[i].data, { mode: 0o600 });
        files.push({ path: filePath, name: displayName });
      }

      const { id, meta } = await this.service.createOpJob({
        opId, files, params, targetExt
      });

      return this.json(res, 202, {
        ok: true, jobId: id, op: opId,
        meta: meta.map(m => ({ format: m.format, kind: m.kind, size: m.size }))
      });
    } catch (err) {
      return this.errorResponse(res, err);
    }
  }

  /**
   * 一次收多个文件。
   * 为什么不复用 receiveMultipart：那个函数按"只有一个 part"的假设写的，
   * 合并类操作必须拿全部 part；但两者的上限、错误码、销毁逻辑保持一致。
   */
  receiveMultipartMany(req, job, maxBytes, boundary, maxFiles) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      let settled = false;
      const limit = maxBytes + MAX_MULTIPART_OVERHEAD;

      const fail = (err) => {
        if (settled) return;
        settled = true;
        try { req.destroy(); } catch (_) { }
        reject(err);
      };

      req.on('data', (chunk) => {
        if (settled) return;
        total += chunk.length;
        if (total > limit) {
          return fail(makeErr('UPLOAD_TOO_LARGE', '文件总大小超过上限', { maxBytes }));
        }
        chunks.push(chunk);
      });
      req.on('error', (err) => fail(makeErr('UPLOAD_ABORTED', '上传中断', { reason: String(err && err.message) })));
      req.on('aborted', () => fail(makeErr('UPLOAD_ABORTED', '上传被取消')));

      req.on('end', () => {
        if (settled) return;
        settled = true;
        try {
          const buf = Buffer.concat(chunks, total);
          const parsed = extractAllFileParts(buf, boundary, maxFiles);
          if (!parsed.files.length) throw makeErr('NO_FILE', '没有收到文件内容');
          resolve(parsed);
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  /* ---------------- 上传 ---------------- */

  async handleUpload(req, res) {
    const ctype = String(req.headers['content-type'] || '');
    const boundaryMatch = ctype.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
    if (!/^multipart\/form-data/i.test(ctype) || !boundaryMatch) {
      return this.json(res, 400, {
        error: 'BAD_CONTENT_TYPE',
        message: '上传格式不正确（需要 multipart/form-data）'
      });
    }
    const boundary = (boundaryMatch[1] || boundaryMatch[2] || '').trim();
    if (!boundary || boundary.length > 200) {
      return this.json(res, 400, { error: 'BAD_BOUNDARY', message: '上传边界无效' });
    }

    const kind = req.headers['x-file-kind'] === 'video' ? 'video' : 'image';
    const targetFormat = String(req.headers['x-target-format'] || '').toUpperCase();
    if (!/^[A-Z0-9]{2,8}$/.test(targetFormat) || !isWritable(kind, targetFormat)) {
      return this.json(res, 400, { error: 'BAD_TARGET', message: '目标格式不受支持' });
    }

    const maxBytes = kind === 'image' ? this.service.policy.maxImageBytes : this.service.policy.maxVideoBytes;

    // 落盘前先确认"引擎真的能写这个目录"。企业策略/沙箱下 Node 可写
    // 而子进程不可写是真实存在的组合，等到转换时才失败会让人误以为
    // 是文件本身有问题。
    try {
      await this.service.prepareWorkspace();
    } catch (err) {
      return this.errorResponse(res, err);
    }

    const job = this.service.workspace.createJob();
    let uploadPath = null;

    try {
      const parsed = await this.receiveMultipart(req, job, maxBytes, kind);
      uploadPath = parsed.filePath;

      const options = parseOptions(req.headers['x-convert-options']);
      const { id } = await this.service.createJob({
        sourcePath: parsed.filePath,
        displayName: parsed.displayName,
        kind,
        targetFormat,
        options
      });

      return this.json(res, 202, {
        ok: true,
        jobId: id,
        meta: parsed.meta
      });
    } catch (err) {
      // 失败路径必须清掉任务目录，否则坏文件会堆在临时目录里
      await this.service.workspace.removeJob(job.id);
      return this.errorResponse(res, err);
    }
  }

  /**
   * 流式解析 multipart，只接受第一个 file 字段。
   * 为什么自己写：引入 busboy/multer 会带来额外依赖与 CVE 面，
   * 而这里的需求极窄（单文件、已知上限、无嵌套字段）。
   */
  receiveMultipart(req, job, maxBytes, kind) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      let settled = false;
      const limit = maxBytes + MAX_MULTIPART_OVERHEAD;

      const fail = (err) => {
        if (settled) return;
        settled = true;
        try { req.destroy(); } catch (_) { }
        reject(err);
      };

      req.on('data', (chunk) => {
        if (settled) return;
        total += chunk.length;
        if (total > limit) {
          return fail(makeErr('UPLOAD_TOO_LARGE',
            `文件超过体积上限（${Math.round(maxBytes / 1024 / 1024)}MB）`, { maxBytes }));
        }
        chunks.push(chunk);
      });
      req.on('error', (err) => fail(makeErr('UPLOAD_ABORTED', '上传中断', { reason: String(err && err.message) })));
      req.on('aborted', () => fail(makeErr('UPLOAD_ABORTED', '上传被取消')));

      req.on('end', async () => {
        if (settled) return;
        settled = true;
        try {
          const buf = Buffer.concat(chunks, total);
          const boundary = String(req.headers['content-type']).match(/boundary=(?:"([^"]+)"|([^;]+))/i);
          const b = ((boundary && (boundary[1] || boundary[2])) || '').trim();
          const part = extractFirstFilePart(buf, b);
          if (!part) throw makeErr('NO_FILE', '没有收到文件内容');

          const displayName = safeDisplayName(part.filename, kind === 'image' ? '图片' : '视频');
          // 磁盘名固定为 in.<ext>，用户文件名只做展示 —— 路径注入在此失效
          const ext = (displayName.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';
          const filePath = path.join(job.inputDir, 'in.' + ext);
          assertInside(job.inputDir, filePath, '上传文件');

          await fsp.writeFile(filePath, part.data, { mode: 0o600 });

          resolve({
            filePath,
            displayName,
            meta: { size: part.data.length, filename: displayName }
          });
        } catch (err) {
          reject(err);
        }
      });
    });
  }

  /* ---------------- SSE ---------------- */

  handleEvents(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write(`retry: 2000\n\n`);
    res.write(`data: ${JSON.stringify({ type: 'hello', stats: this.service.queue.stats() })}\n\n`);
    this.clients.add(res);

    const ping = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (_) { cleanup(); }
    }, 15000);
    if (ping.unref) ping.unref();

    const cleanup = () => {
      clearInterval(ping);
      this.clients.delete(res);
      try { res.end(); } catch (_) { }
    };
    req.on('close', cleanup);
    req.on('error', cleanup);
    return true;
  }

  /* ---------------- 下载 ---------------- */

  async handleDownload(req, res, token) {
    const rec = this.service.getOutput(token);
    if (!rec) {
      return this.json(res, 404, {
        error: 'DOWNLOAD_EXPIRED',
        message: '文件已过期或已被清理，请重新转换'
      });
    }
    if (!isInside(this.service.workspace.root, rec.path)) {
      this.onLog('拒绝越界下载路径', req);
      return this.json(res, 403, { error: 'PATH_ESCAPE', message: '拒绝访问' });
    }

    let stat;
    try {
      stat = await fsp.stat(rec.path);
    } catch (_) {
      return this.json(res, 404, { error: 'FILE_GONE', message: '文件已被移动或删除' });
    }

    const encodedName = encodeURIComponent(rec.name);
    const headers = {
      'Content-Type': rec.mime || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${asciiFallback(rec.name)}"; filename*=UTF-8''${encodedName}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Accept-Ranges': 'bytes'
    };

    // Range 支持：大视频下载中断后可以续传
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        let start = m[1] === '' ? null : parseInt(m[1], 10);
        let end = m[2] === '' ? null : parseInt(m[2], 10);
        if (start == null && end == null) {
          return this.json(res, 416, { error: 'BAD_RANGE', message: '下载范围无效' });
        }
        if (start == null) { start = Math.max(0, stat.size - end); end = stat.size - 1; }
        else if (end == null || end >= stat.size) end = stat.size - 1;
        if (start > end || start >= stat.size) {
          res.writeHead(416, Object.assign({ 'Content-Range': `bytes */${stat.size}` }, headers));
          return res.end();
        }
        res.writeHead(206, Object.assign({
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': end - start + 1
        }, headers));
        if (req.method === 'HEAD') return res.end();
        return pipeFile(rec.path, res, start, end);
      }
    }

    res.writeHead(200, Object.assign({ 'Content-Length': stat.size }, headers));
    if (req.method === 'HEAD') return res.end();
    return pipeFile(rec.path, res, 0, stat.size - 1);
  }

  /* ---------------- 响应工具 ---------------- */

  json(res, code, body) {
    const buf = Buffer.from(JSON.stringify(body), 'utf8');
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(buf);
    return true;
  }

  /** 把内部错误码翻译成用户能照做的中文提示（不泄漏堆栈与绝对路径） */
  errorResponse(res, err) {
    const code = (err && err.code) || 'UNKNOWN';
    const map = {
      FILE_NOT_FOUND: [404, '找不到上传的文件，请重新选择'],
      FILE_PERMISSION: [403, '没有读取该文件的权限，请检查文件是否被其他程序占用'],
      NOT_A_FILE: [400, '请选择一个文件，而不是文件夹'],
      FILE_EMPTY: [400, '这个文件是空的（0 字节），无法转换'],
      FILE_TOO_LARGE: [413, '文件体积超过上限，请先压缩或裁剪后再转换'],
      FILE_TRUNCATED: [400, '文件内容不完整，可能下载中断或已被损坏'],
      FORMAT_UNRECOGNIZED: [415, '无法识别这个文件的真实格式。请确认它是图片或视频，必要时用原软件另存一份再试'],
      FORMAT_AMBIGUOUS: [415, '这个文件同时符合多种格式特征，出于安全考虑已拒绝处理'],
      KIND_MISMATCH: [415, '文件类型与所选功能不匹配，请切换到对应的转换页'],
      EXTENSION_MISMATCH: [415, '文件扩展名与实际内容不一致（可能被改名）。请确认来源后再试'],
      IMAGE_TOO_LARGE: [413, '图片像素尺寸过大，请先缩小尺寸再转换'],
      NO_VIDEO_STREAM: [415, '这个文件里没有视频轨道（可能只有音频）'],
      ENCODER_MISSING: [500, '当前转换引擎缺少该格式的编码器，请换一种目标格式'],
      DECODE_FAILED: [415, '无法解码该文件，可能已损坏或使用了不支持的编码'],
      PROBE_FAILED: [415, '无法读取视频信息，文件可能已损坏'],
      CONVERT_FAILED: [500, '转换失败。请尝试换一种目标格式，或检查文件是否完整'],
      TIMEOUT: [504, '处理超时。请尝试降低分辨率或缩短片段后重试'],
      ABORTED: [499, '任务已取消'],
      ENGINE_MISSING: [503, '转换引擎组件缺失，请重新安装完整版本'],
      FORMAT_READONLY: [400, '该格式仅支持读取，不能作为输出格式'],
      BAD_TARGET: [400, '目标格式不受支持'],
      BAD_PATH: [400, '文件路径无效'],
      UPLOAD_TOO_LARGE: [413, '文件体积超过上限'],
      NO_FILE: [400, '没有收到文件内容'],
      NO_TEMP_DIR: [503, '系统临时目录不可写。请检查磁盘空间，或以管理员身份重新启动工具箱'],
      QUEUE_FULL: [429, '任务队列已满，请等待当前任务完成'],
      PATH_ESCAPE: [403, '拒绝访问该路径']
    };
    const entry = map[code] || [500, '处理失败，请稍后重试'];
    const payload = { error: code, message: entry[1] };
    // 仅在有诊断价值时附带 detail，且剔除绝对路径
    if (err && err.detail) payload.detail = sanitizeDetail(err.detail);
    this.json(res, entry[0], payload);
    return true;
  }
}

/* ---------------- 辅助函数 ---------------- */

function makeErr(code, message, detail) {
  const e = new Error(message);
  e.code = code;
  e.detail = detail || null;
  return e;
}

/**
 * 从原始 multipart 中切出所有带 filename 的 part，同时收集普通文本字段。
 * 返回 { files, fields } —— files 按出现顺序，fields 是 name -> utf8 文本。
 *
 * 为什么要额外收字段：参数 JSON 里可能含中文（水印文字、占位图文字），
 * 而 HTTP 头只能承载 Latin-1，把中文塞进 X-Op-Params 会让 fetch 直接抛
 * "Cannot convert argument to a ByteString"。改走表单字段就没有这个限制。
 */
function extractAllFileParts(buf, boundary, maxFiles) {
  const limit = Math.min(32, Math.max(1, maxFiles || 1));
  const delim = Buffer.from('--' + boundary);
  const files = [];
  const fields = {};
  let pos = 0;
  let guard = 0;
  while (guard++ < 64) {
    const start = buf.indexOf(delim, pos);
    if (start < 0) break;
    let cursor = start + delim.length;
    if (buf[cursor] === 0x2d && buf[cursor + 1] === 0x2d) break;   // 结束标记 --
    if (buf[cursor] === 0x0d && buf[cursor + 1] === 0x0a) cursor += 2;

    const headerEnd = buf.indexOf('\r\n\r\n', cursor);
    if (headerEnd < 0) break;
    const headerText = buf.slice(cursor, headerEnd).toString('utf8');
    const fileMatch = /filename="([^"]*)"/i.exec(headerText);
    const nameMatch = /name="([^"]*)"/i.exec(headerText);
    const bodyStart = headerEnd + 4;
    const nextDelim = buf.indexOf(Buffer.from('\r\n--' + boundary), bodyStart);
    if (nextDelim < 0) break;

    if (fileMatch) {
      if (files.length < limit) {
        files.push({ filename: fileMatch[1], data: buf.slice(bodyStart, nextDelim) });
      }
    } else if (nameMatch) {
      fields[nameMatch[1]] = buf.slice(bodyStart, nextDelim).toString('utf8');
    }
    pos = nextDelim + 2;
  }
  return { files, fields };
}

/** 从原始 multipart 中切出第一个文件体 */
function extractFirstFilePart(buf, boundary) {
  const delim = Buffer.from('--' + boundary);
  let start = buf.indexOf(delim);
  if (start < 0) return null;
  start += delim.length;
  // 结束标记
  if (buf.slice(start, start + 2).toString() === '--') return null;
  // 跳过 CRLF
  if (buf[start] === 0x0d && buf[start + 1] === 0x0a) start += 2;

  const headerEnd = buf.indexOf('\r\n\r\n', start);
  if (headerEnd < 0) return null;
  const headerText = buf.slice(start, headerEnd).toString('utf8');
  const nameMatch = /name="([^"]*)"/i.exec(headerText);
  const fileMatch = /filename="([^"]*)"/i.exec(headerText);
  if (!nameMatch) return null;

  const bodyStart = headerEnd + 4;
  const nextDelim = buf.indexOf(Buffer.from('\r\n--' + boundary), bodyStart);
  if (nextDelim < 0) return null;

  // 非文件字段（没有 filename）跳过，继续找下一个 part —— 这里简化为返回 null，
  // 因为前端只会提交一个 file 字段
  if (!fileMatch) return null;

  return {
    name: nameMatch[1],
    filename: fileMatch[1],
    data: buf.slice(bodyStart, nextDelim)
  };
}

function parseOptions(raw) {
  if (!raw) return {};
  if (String(raw).length > 2048) return {};
  try {
    const obj = JSON.parse(String(raw));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    // 只保留白名单字段，避免把任意键透传到引擎层
    const allowed = ['quality', 'maxDimension', 'density', 'frame', 'crf', 'mute', 'fps'];
    const out = {};
    for (const k of allowed) if (k in obj) out[k] = obj[k];
    return out;
  } catch (_) {
    return {};
  }
}

function asciiFallback(name) {
  const s = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return s || 'download';
}

function sanitizeDetail(detail) {
  const out = {};
  for (const [k, v] of Object.entries(detail || {})) {
    if (typeof v === 'string') {
      // 去掉 Windows 绝对路径与类 Unix 绝对路径，避免泄漏本机目录结构
      out[k] = v.replace(/[A-Za-z]:\\[^\s"']+/g, '<path>').replace(/(^|\s)\/[^\s"']+/g, '$1<path>').slice(0, 500);
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return out;
}

function pipeFile(filePath, res, start, end) {
  const stream = fs.createReadStream(filePath, { start, end });
  stream.on('error', () => { try { res.destroy(); } catch (_) { } });
  stream.pipe(res);
  res.on('close', () => { try { stream.destroy(); } catch (_) { } });
}

module.exports = { ConvertApi, extractFirstFilePart, extractAllFileParts, parseOptions, sanitizeDetail, asciiFallback };
