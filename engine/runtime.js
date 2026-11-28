/* ============================================================
   运行时组件定位（engine/runtime.js）
   ------------------------------------------------------------
   职责：找到随包分发的 FFmpeg / ImageMagick，并给出可诊断的缺失原因。

   为什么需要专门的定位层：
     Electron 打包后，代码在 app.asar 里，但 .exe 不能从 asar 内执行。
     所以原生组件必须放在 asar 之外（asarUnpack / extraResources），
     于是"同一份代码在开发态和安装态的相对路径不同"。
     把这段差异集中在这里，业务代码只拿到绝对路径。

   查找顺序（先命中先用）：
     1. TOOLBOX_VENDOR_DIR 环境变量（便于运维替换版本、便于测试注入）
     2. Electron 的 app.asar.unpacked/vendor
     3. Electron 的 resourcesPath/vendor
     4. 项目根目录/vendor（开发态、免安装版、绿色版）
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const WIN = process.platform === 'win32';
const EXE = WIN ? '.exe' : '';

/** 相对 vendor 根目录的可执行文件布局（两种组件各自独立目录，便于单独升级） */
const LAYOUT = {
  ffmpeg: ['ffmpeg', 'bin', 'ffmpeg' + EXE],
  ffprobe: ['ffmpeg', 'bin', 'ffprobe' + EXE],
  magick: ['imagemagick', 'magick' + EXE],
  identify: ['imagemagick', 'magick' + EXE] // ImageMagick 7 统一用 magick 子命令
};

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch (_) { return false; }
}

/** 候选 vendor 根目录（去重、保序） */
function vendorCandidates(appRoot) {
  const list = [];
  if (process.env.TOOLBOX_VENDOR_DIR) list.push(process.env.TOOLBOX_VENDOR_DIR);
  if (process.resourcesPath) {
    list.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'vendor'));
    list.push(path.join(process.resourcesPath, 'vendor'));
  }
  if (appRoot) {
    list.push(path.join(appRoot, 'vendor'));
    list.push(path.join(path.dirname(appRoot), 'vendor'));
  }
  list.push(path.join(__dirname, '..', 'vendor'));
  const seen = new Set();
  return list.filter(p => {
    const k = path.resolve(p).toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * 解析运行时。
 * @param {{appRoot?:string, requireAll?:boolean}} [opts]
 * @returns {{ok:boolean, vendorDir:string|null, paths:object, missing:string[], detail:object}}
 */
function resolveRuntime(opts) {
  const o = opts || {};
  const missing = [];
  const detail = {};
  let vendorDir = null;
  let paths = {};

  // 显式指定的目录（环境变量）必须是"唯一真相"：
  // 如果运维把 TOOLBOX_VENDOR_DIR 指到一个空目录，继续回落到内置 vendor
  // 会让人以为替换生效了，实际跑的仍是旧组件 —— 这种静默回落比直接报错更危险。
  const explicit = process.env.TOOLBOX_VENDOR_DIR ? path.resolve(process.env.TOOLBOX_VENDOR_DIR) : null;
  const candidates = explicit ? [explicit] : vendorCandidates(o.appRoot);

  for (const root of candidates) {
    if (!fs.existsSync(root)) continue;
    const candidate = {};
    let allFound = true;
    for (const [name, parts] of Object.entries(LAYOUT)) {
      const p = path.join(root, ...parts);
      if (isFile(p)) candidate[name] = p;
      else allFound = false;
    }
    // 记录第一个"至少有一个组件"的目录，便于给出精确的缺失报告
    if (Object.keys(candidate).length && !vendorDir) {
      vendorDir = root;
      paths = candidate;
      for (const name of Object.keys(LAYOUT)) {
        if (!candidate[name]) missing.push(name);
      }
    }
    if (allFound) {
      vendorDir = root;
      paths = candidate;
      missing.length = 0;
      break;
    }
  }

  if (!vendorDir) {
    for (const name of Object.keys(LAYOUT)) missing.push(name);
  }

  // ImageMagick 的配置文件目录：policy.xml 必须随包分发，否则默认策略允许
  // 外部委托（MSL/MVG/URL），历史上是 ImageTragick 类 RCE 的入口。
  const magickDir = paths.magick ? path.dirname(paths.magick) : null;
  const policyPath = magickDir ? path.join(magickDir, 'policy.xml') : null;

  detail.policyPath = policyPath;
  detail.policyPresent = !!(policyPath && isFile(policyPath));

  const ok = !missing.length;
  return { ok, vendorDir, paths, missing, detail };
}

module.exports = { LAYOUT, vendorCandidates, resolveRuntime };
