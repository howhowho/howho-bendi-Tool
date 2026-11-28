/* ============================================================
   本地办公工具箱 · 静态文件服务核心（server-core.js）
   ------------------------------------------------------------
   同一个实现同时给三条路用：
     1) 启动工具箱.bat   → server.js 调用它
     2) 桌面安装版(exe)  → Electron 主进程调用它
     3) 转换引擎自检      → 测试直接调用 startServer
   这样"网页版""安装版""测试态"的文件服务行为完全一致。

   安全策略（都是可验证的）：
     · 只监听 127.0.0.1（不回环之外的地址一律不绑定）
     · Host 头白名单：只接受 127.0.0.1 / localhost / [::1]，挡掉 DNS 重绑定
     · 路径穿越：解析后必须落在 root 之内（用 root + 分隔符 比较，避免
       "C:\x\app" 误判 "C:\x\app-其它" 这类同前缀目录）
     · 静态资源只允许 GET / HEAD，其它方法一律 405；
       /api/convert/* 交给转换 API 自行处理（它有独立的令牌与同源校验）
     · 拒绝 NUL 字节与超长 URL
     · 统一的 403 / 404 / 405 响应，不泄漏目录结构（无目录列表）
     · 安全响应头：CSP、nosniff、no-referrer、DENY frame
     · HTML 注入 CSRF 令牌：令牌只在本进程内存，跨站页面拿不到

   2.1 新增（相对 2.0）：
     · opts.api：转换 API 实例（server/convert-api.js），可为空
     · opts.injectHtml：对 .html 响应做一次字符串注入（用于令牌与版本号）
   ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.webm': 'audio/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav'
};

/* 内容安全策略：自用本地应用，尽量收紧，但必须放行 canvas / wasm / worker */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "connect-src 'self' blob: data:",
  "child-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');

const MAX_URL_LEN = 4096;

function securityHeaders(extra) {
  return Object.assign({
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cache-Control': 'no-store'
  }, extra || {});
}

function send(res, code, body, headers, isHead) {
  const buf = Buffer.from(body == null ? '' : String(body), 'utf8');
  res.writeHead(code, securityHeaders(Object.assign({
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': buf.length
  }, headers || {})));
  res.end(isHead ? undefined : buf);
}

/**
 * 创建静态文件服务
 * @param {{root:string, host?:string, api?:object, injectHtml?:(html:string)=>string,
 *          onLog?:(msg:string,req:object)=>void}} opts
 */
function createStaticServer(opts) {
  const root = path.resolve(opts.root);
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
  const bindHost = opts.host || '127.0.0.1';
  const onLog = opts.onLog || function () { };
  const api = opts.api || null;
  const injectHtml = typeof opts.injectHtml === 'function' ? opts.injectHtml : null;

  const server = http.createServer((req, res) => {
    const isHead = req.method === 'HEAD';

    const rawUrl = req.url || '/';
    if (rawUrl.length > MAX_URL_LEN) {
      onLog('拒绝超长 URL', req);
      return send(res, 414, '414 URI Too Long', null, isHead);
    }

    /* ---- 0. 先给转换 API 一次机会（它自带方法/令牌/同源校验）---- */
    let urlPath;
    try {
      urlPath = decodeURIComponent(rawUrl.split('?')[0].split('#')[0]);
    } catch (_) {
      return send(res, 400, '400 Bad Request', null, isHead);
    }
    if (urlPath.includes('\0')) return send(res, 400, '400 Bad Request', null, isHead);

    if (api && urlPath.startsWith('/api/convert/')) {
      Promise.resolve()
        .then(() => api.handle(req, res, urlPath))
        .then((handled) => {
          if (!handled && !res.headersSent) send(res, 404, '404 Not Found', null, isHead);
        })
        .catch((err) => {
          onLog('API 处理异常：' + (err && err.message), req);
          if (!res.headersSent) {
            try { api.json(res, 500, { error: 'INTERNAL', message: '服务内部错误' }); }
            catch (_) { send(res, 500, '500 Internal Server Error', null, isHead); }
          } else {
            try { res.destroy(); } catch (_) { }
          }
        });
      return;
    }

    /* ---- 1. 方法与 URL 基本校验 ---- */
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      onLog('拒绝非 GET/HEAD 请求', req);
      return send(res, 405, '405 Method Not Allowed', { Allow: 'GET, HEAD' }, isHead);
    }

    /* ---- 2. Host 头白名单（挡 DNS 重绑定）---- */
    const port = server.address() && server.address().port;
    const allowedHosts = new Set([
      `127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`,
      `127.0.0.1`, `localhost`, `[::1]`
    ]);
    const hostHeader = String(req.headers.host || '').toLowerCase();
    if (!allowedHosts.has(hostHeader)) {
      onLog('拒绝非法 Host: ' + hostHeader, req);
      return send(res, 403, '403 Forbidden（Host 不在白名单内）', null, isHead);
    }

    /* ---- 3. 归一化路径 ---- */
    // 统一成 / 开头的 posix 风格，再交给 path.resolve 处理
    urlPath = urlPath.replace(/\\/g, '/');
    if (urlPath === '/' || urlPath === '') urlPath = '/index.html';

    /* ---- 4. 路径穿越防护 ---- */
    const rel = urlPath.replace(/^\/+/, '');
    const filePath = path.resolve(root, rel);
    if (filePath !== root && !filePath.startsWith(rootPrefix)) {
      onLog('拦截路径穿越尝试: ' + urlPath, req);
      return send(res, 403, '403 Forbidden', null, isHead);
    }
    if (filePath === root) return send(res, 403, '403 Forbidden', null, isHead);

    /* ---- 5. 读文件 ---- */
    fs.stat(filePath, (err, st) => {
      if (err || !st.isFile()) {
        return send(res, 404, '404 Not Found: ' + urlPath, null, isHead);
      }
      const ext = path.extname(filePath).toLowerCase();
      const headers = securityHeaders({
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        // 允许本页用 <canvas> / wasm 线程（Chromium 对同源资源默认就允许，这里显式声明便于审阅）
        'Cross-Origin-Resource-Policy': 'same-origin'
      });

      // HTML 注入：只对 HTML 生效，且注入后必须重算 Content-Length，
      // 否则浏览器会截断页面（表现为"白屏但网络 200"）
      if (injectHtml && (ext === '.html' || ext === '.htm') && st.size < 4 * 1024 * 1024) {
        fs.readFile(filePath, 'utf8', (rerr, html) => {
          if (rerr) return send(res, 500, '500 Internal Server Error', null, isHead);
          let out;
          try { out = injectHtml(html); }
          catch (e) { out = html; }
          const buf = Buffer.from(out, 'utf8');
          const h = Object.assign({}, headers, { 'Content-Length': buf.length });
          res.writeHead(200, h);
          res.end(isHead ? undefined : buf);
        });
        return;
      }

      if (isHead) { res.writeHead(200, headers); return res.end(); }
      res.writeHead(200, headers);
      const stream = fs.createReadStream(filePath);
      stream.on('error', () => { try { res.destroy(); } catch (_) { } });
      stream.pipe(res);
    });
  });

  server.listenHost = bindHost;
  return server;
}

/**
 * 启动服务并等到真的在监听。
 * @returns {Promise<{server:import('http').Server, port:number, origin:string}>}
 */
function startServer(opts) {
  const port = opts.port || 0;
  const server = createStaticServer(opts);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, opts.host || '127.0.0.1', () => {
      const p = server.address().port;
      resolve({ server, port: p, origin: 'http://127.0.0.1:' + p });
    });
  });
}

module.exports = { createStaticServer, startServer, MIME, CSP, securityHeaders };
