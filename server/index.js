/* ============================================================
   工具箱服务入口（server/index.js）
   ------------------------------------------------------------
   职责：把静态服务 + 转换 API 装配起来，并处理进程级生命周期。
     · 生成 CSRF 令牌并注入 HTML（<meta name="toolbox-token">）
     · 转换 API 的引擎状态挂到 /api/convert/health
     · 退出时清理临时目录（SIGINT/SIGTERM/beforeExit）

   启动参数（都可用环境变量覆盖，便于打包与运维）：
     --port=8765        监听端口，0 表示随机（安装版用 0）
     --no-open          不自动打开浏览器（安装版由 Electron 开窗）
     --app-root=<dir>   静态资源根目录，默认 ../app
   ============================================================ */
'use strict';

const path = require('path');
const { startServer } = require('./server-core');
const { ConvertService } = require('../engine/convert-service');
const { ConvertApi } = require('./convert-api');

function parseArgs(argv) {
  const out = { port: 8765, open: true, appRoot: path.join(__dirname, '..', 'app') };
  for (const a of argv.slice(2)) {
    if (a === '--no-open') out.open = false;
    else if (a.startsWith('--port=')) out.port = parseInt(a.slice(7), 10) || 0;
    else if (a.startsWith('--app-root=')) out.appRoot = path.resolve(a.slice(11));
  }
  if (process.env.TOOLBOX_PORT) out.port = parseInt(process.env.TOOLBOX_PORT, 10) || 0;
  if (process.env.TOOLBOX_NO_OPEN === '1') out.open = false;
  return out;
}

/** 注入 CSRF 令牌与引擎状态占位；只改 <head> 里的一行，不触碰既有 DOM */
function makeInjector(token) {
  const meta = `<meta name="toolbox-token" content="${token}">`;
  return (html) => {
    if (html.includes('name="toolbox-token"')) return html;
    return html.replace(/<head[^>]*>/i, (m) => m + '\n' + meta);
  };
}

async function boot(opts) {
  const o = Object.assign({
    port: 8765, open: true, appRoot: path.join(__dirname, '..', 'app'),
    tempRoot: undefined, onLog: null, standalone: false
  }, opts || {});
  const log = typeof o.onLog === 'function' ? o.onLog : (m) => console.log(m);

  const service = new ConvertService({
    appRoot: path.join(__dirname, '..'),
    tempRoot: o.tempRoot || process.env.TOOLBOX_TEMP_ROOT || undefined
  });
  service.startSweeper();

  // 先创建一个占位 API 拿到令牌，再用它构造静态服务；
  // 因为 origin 依赖实际端口，端口为 0 时需要在 listen 之后回填。
  const api = new ConvertApi({
    service,
    origin: 'http://127.0.0.1:' + (o.port || 0),
    onLog: log
  });

  const info = await startServer({
    root: o.appRoot,
    host: '127.0.0.1',
    port: o.port,
    api,
    injectHtml: makeInjector(api.getToken()),
    onLog: log
  });

  // 端口为 0 时真实端口只有 listen 后才知道，这里回填给同源校验使用
  api.origin = info.origin;
  log('[SHELL] 本地服务已启动：' + info.origin);
  log('[SHELL] 转换引擎：' + (service.engineStatus().ok ? '就绪' : '缺失 ' + service.engineStatus().missing.join(',')));

  // 注意：shutdown 不能无条件 process.exit —— 在 Electron 主进程里那会
  // 直接杀掉整个应用。所以只在 standalone 模式（命令行启动）才退出进程。
  let disposed = false;
  const shutdown = async () => {
    if (disposed) return;
    disposed = true;
    try { await service.dispose(); } catch (_) { }
    await new Promise((resolve) => {
      try { info.server.close(() => resolve()); } catch (_) { resolve(); }
      // 兜底：若有 keep-alive 连接不关闭，1.5 秒后强制返回
      setTimeout(resolve, 1500).unref?.();
    });
    if (o.standalone) process.exit(0);
  };

  if (o.standalone) {
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    process.on('beforeExit', () => { service.stopSweeper(); });
  }

  return { ...info, service, api, shutdown };
}

module.exports = { boot, parseArgs, makeInjector };

if (require.main === module) {
  const args = parseArgs(process.argv);
  boot({ port: args.port, appRoot: args.appRoot, standalone: true })
    .then(({ origin }) => {
      console.log('  地址：' + origin + '/');
      console.log('  浏览器会自动打开。用完直接关闭本窗口即可。');
      if (args.open) {
        // 用系统默认浏览器打开；失败不影响服务
        const { exec } = require('child_process');
        const cmd = process.platform === 'win32' ? `start "" "${origin}/"`
          : process.platform === 'darwin' ? `open "${origin}/"` : `xdg-open "${origin}/"`;
        exec(cmd, () => { });
      }
    })
    .catch((err) => {
      console.error('启动失败：' + (err && err.message));
      process.exit(1);
    });
}
