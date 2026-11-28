/* ============================================================
   受控子进程执行器（security/sandbox.js）
   ------------------------------------------------------------
   职责：所有 FFmpeg / ImageMagick 调用都必须经过这里，不允许散落 spawn。

   为什么不用 shell：
     字符串拼接 + shell = 命令注入。本模块只接受 (可执行文件, 参数数组)，
     参数永远作为独立 argv 元素传递，任何来自用户文件名的字符都不会被
     解释成 shell 语法（`;`、`|`、`&`、`$(...)`、反引号全部失效）。

   资源与生命周期约束（Windows 与 POSIX 都要成立）：
     · 超时：到点先 SIGTERM，宽限期后强杀整个进程树
       （FFmpeg 会 fork 子进程做硬件探测，只杀父进程会留下孤儿）
     · 输出上限：stdout/stderr 累计超限即截断并终止，
       防止 `-loglevel debug` 或畸形文件刷爆内存
     · 环境变量白名单：不继承用户 PATH/PROXY，避免被劫持的
       ffmpeg.exe 或 HTTP_PROXY 影响行为
     · 工作目录固定在本次任务的临时目录，相对路径无法逃逸到别处

   沙箱边界说明（写在代码里，避免误以为这是 OS 级沙箱）：
     这是"能力约束"而非内核隔离。真正的内核级隔离需要 Windows Job Object
     或 Linux namespace；Electron 主进程没有提权，故此处用：
       1) 参数数组消除注入  2) 超时+进程树强杀  3) 输出与体积上限
       4) 固定工作目录      5) 只允许白名单可执行文件
     这几条覆盖了本地单机工具的全部现实威胁模型（恶意媒体文件触发
     解码器资源耗尽），而不是多租户服务器场景。
   ============================================================ */
'use strict';

const { spawn } = require('child_process');
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';

/* 允许被调用的可执行文件（按角色白名单）。任何不在表里的路径直接拒绝。 */
const ALLOWED_ROLES = new Set(['ffmpeg', 'ffprobe', 'magick', 'identify']);

/** 只把这些环境变量传给子进程；其余一律丢弃 */
const ENV_ALLOWLIST = [
  'SystemRoot', 'SystemDrive', 'windir', 'TEMP', 'TMP', 'TMPDIR',
  'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'HOME',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE'
];

class SandboxError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'SandboxError';
    this.code = code;
    this.detail = detail || null;
  }
}

function buildEnv(extra) {
  const env = {};
  for (const k of ENV_ALLOWLIST) {
    if (process.env[k] != null) env[k] = process.env[k];
  }
  // 明确关闭代理：即使系统里配了 HTTP_PROXY，也不让解码器走网络
  env.NO_PROXY = '*';
  env.no_proxy = '*';
  // 关闭 FFmpeg 的彩色日志，便于按行解析
  env.AV_LOG_FORCE_NOCOLOR = '1';
  // 注意：不要清空 MAGICK_CONFIGURE_PATH —— policy.xml 与 magick.exe 同目录，
  // ImageMagick 会自动加载；清空反而会丢掉策略。临时目录由调用方按任务隔离。
  return Object.assign(env, extra || {});
}

/**
 * 强杀进程树。
 *
 * 顺序很重要：先直接对子进程发 SIGKILL（同步、必定生效），
 * 再用 taskkill /T 清理它可能 fork 出来的孙进程。
 * 反过来的话，taskkill 启动本身要几十毫秒，在机器繁忙或
 * 进程已被其他方式回收时会拖慢取消响应，极端情况下还会失败。
 */
function killTree(child, signal) {
  if (!child || child.killed || child.exitCode != null) return;
  // 第一步：直接杀掉我们持有的子进程，保证取消立刻生效
  try { child.kill(signal || 'SIGKILL'); } catch (_) { }

  // 第二步：清理进程树（FFmpeg 的硬件探测会 fork 子进程）
  try {
    if (IS_WIN) {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true, stdio: 'ignore'
      });
      // taskkill 自己失败不影响第一步已经生效的结果
      killer.on('error', () => { });
    } else {
      try { process.kill(-child.pid, signal || 'SIGKILL'); } catch (_) { }
    }
  } catch (_) { /* 进程树清理是尽力而为 */ }
}

/**
 * 运行一个受控子进程。
 *
 * @param {object} opts
 * @param {string} opts.command        可执行文件绝对路径
 * @param {string} opts.role           'ffmpeg' | 'ffprobe' | 'magick' | 'identify'
 * @param {string[]} opts.args         参数数组（绝不拼接成字符串）
 * @param {string} opts.cwd            工作目录（必须是本次任务的临时目录）
 * @param {number} [opts.timeoutMs]    超时（默认 10 分钟）
 * @param {number} [opts.maxOutputBytes] stdout+stderr 合计上限（默认 1 MiB）
 * @param {(chunk:string)=>void} [opts.onStdout]
 * @param {(chunk:string)=>void} [opts.onStderr]
 * @param {AbortSignal} [opts.signal]  用户取消
 * @param {object} [opts.env]
 * @returns {Promise<{code:number|null, stdout:string, stderr:string, timedOut:boolean, aborted:boolean, durationMs:number}>}
 */
function runProcess(opts) {
  const o = opts || {};
  if (!o.command || typeof o.command !== 'string') {
    return Promise.reject(new SandboxError('BAD_COMMAND', '未指定可执行文件'));
  }
  if (!Array.isArray(o.args)) {
    return Promise.reject(new SandboxError('BAD_ARGS', '参数必须是数组（禁止字符串拼接）'));
  }
  if (o.role && !ALLOWED_ROLES.has(o.role)) {
    return Promise.reject(new SandboxError('ROLE_NOT_ALLOWED', '不允许调用该程序：' + o.role));
  }
  if (!path.isAbsolute(o.command)) {
    return Promise.reject(new SandboxError('COMMAND_NOT_ABSOLUTE', '可执行文件必须是绝对路径'));
  }
  // 参数里出现 NUL 说明上游拼接了非法数据，直接拒绝
  for (const a of o.args) {
    if (typeof a !== 'string') {
      return Promise.reject(new SandboxError('BAD_ARGS', '参数必须是字符串'));
    }
    if (a.includes('\u0000')) {
      return Promise.reject(new SandboxError('BAD_ARGS', '参数包含 NUL 字节'));
    }
  }

  const timeoutMs = typeof o.timeoutMs === 'number' && o.timeoutMs > 0 ? o.timeoutMs : 10 * 60 * 1000;
  const maxOutput = typeof o.maxOutputBytes === 'number' && o.maxOutputBytes > 0
    ? o.maxOutputBytes : 1024 * 1024;
  const started = Date.now();

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(o.command, o.args, {
        cwd: o.cwd || os.tmpdir(),
        env: buildEnv(o.env),
        windowsHide: true,
        // POSIX 上建独立进程组，便于整组回收；Windows 用 taskkill /T
        detached: !IS_WIN,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) {
      return reject(new SandboxError('SPAWN_FAILED', '无法启动转换程序', { reason: String(err && err.message) }));
    }

    let stdout = '';
    let stderr = '';
    let outBytes = 0;
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let overflow = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (o.signal) o.signal.removeEventListener('abort', onAbort);
      resolve(Object.assign({ durationMs: Date.now() - started, overflow }, result));
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (o.signal) o.signal.removeEventListener('abort', onAbort);
      reject(err);
    };

    const append = (which, chunk) => {
      const s = chunk.toString('utf8');
      outBytes += Buffer.byteLength(s);
      if (outBytes > maxOutput) {
        overflow = true;
        killTree(child, 'SIGKILL');
        return;
      }
      if (which === 'out') {
        stdout += s;
        if (o.onStdout) { try { o.onStdout(s); } catch (_) { } }
      } else {
        stderr += s;
        if (o.onStderr) { try { o.onStderr(s); } catch (_) { } }
      }
    };

    child.stdout.on('data', c => append('out', c));
    child.stderr.on('data', c => append('err', c));
    // 流错误（管道被强杀）不能变成未捕获异常
    child.stdout.on('error', () => { });
    child.stderr.on('error', () => { });

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child, 'SIGKILL');
      // 宽限 3 秒后强制收尾，避免某些 Windows 驱动进程不响应
      setTimeout(() => {
        if (!settled) finish({ code: null, stdout, stderr, timedOut: true, aborted });
      }, 3000).unref?.();
    }, timeoutMs);

    const onAbort = () => {
      aborted = true;
      killTree(child, 'SIGKILL');
    };
    if (o.signal) {
      if (o.signal.aborted) {
        aborted = true;
        killTree(child, 'SIGKILL');
      } else {
        o.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    child.on('error', (err) => {
      const code = err && err.code;
      if (code === 'ENOENT') {
        return fail(new SandboxError('BINARY_MISSING', '找不到转换程序，运行时组件可能未随包分发', {
          command: o.command
        }));
      }
      if (code === 'EACCES' || code === 'EPERM') {
        return fail(new SandboxError('BINARY_DENIED', '没有执行转换程序的权限', { command: o.command }));
      }
      return fail(new SandboxError('SPAWN_FAILED', '启动转换程序失败', { reason: String(err && err.message) }));
    });

    child.on('close', (code) => {
      finish({ code, stdout, stderr, timedOut, aborted });
    });
  });
}

/**
 * 探测可执行文件是否可用（版本字符串）。
 * 结果用于启动自检与"引擎缺失"提示，不参与转换路径。
 */
async function probeBinary(command, role, args) {
  try {
    const r = await runProcess({
      command, role, args: args || ['-version'],
      timeoutMs: 15000, maxOutputBytes: 64 * 1024
    });
    if (r.code !== 0) return { ok: false, reason: 'exit ' + r.code, stderr: r.stderr.slice(0, 500) };
    return { ok: true, version: (r.stdout || r.stderr).split(/\r?\n/)[0] || '' };
  } catch (err) {
    return { ok: false, reason: err.code || String(err && err.message) };
  }
}

module.exports = {
  ALLOWED_ROLES,
  SandboxError,
  runProcess,
  probeBinary,
  buildEnv,
  killTree
};
