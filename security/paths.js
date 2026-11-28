/* ============================================================
   路径安全与临时工作区（security/paths.js）
   ------------------------------------------------------------
   职责：
     · 生成"每个任务独占"的临时工作目录（上传、输出、中间文件都在里面）
     · 校验任何外部传入路径都落在允许的根目录之内（防路径遍历）
     · 生成安全的输出文件名（保留用户可读性，但不允许控制路径）
     · 任务结束时彻底清理，且清理失败不会掩盖原始错误

   为什么不用 os.tmpdir() + 拼接文件名：
     Windows 上 os.tmpdir() 往往在 %LOCALAPPDATA%\Temp，多个用户/进程
     共享；如果直接用用户文件名拼进去，`..\..\` 就能写到别处。
     所以这里：
       1) 根目录固定为 <base>/jobs，任务目录名由 crypto 随机生成；
       2) 上传文件名只作为"展示名"，磁盘上统一用 in.<ext>；
       3) 任何路径在使用前都用 isInside() 做规范化前缀校验
          （注意：必须比较 root + sep，否则 C:\a 会误判 C:\ab）。
   ============================================================ */
'use strict';

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

/** Windows 保留设备名（含带扩展名的形式，如 CON.txt） */
const RESERVED_NAMES = /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i;

/** 不允许出现在文件名里的字符：路径分隔符 + Windows 非法字符 */
const ILLEGAL_FILENAME = /[\\/:*?"<>|]/g;

/** 不可见字符：控制字符 + 双向覆盖/隔离符（U+202A-202E, U+2066-2069） */
const INVISIBLE_CHARS = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g;

/**
 * 判断 child 是否位于 root 之内（两者都会先 resolve）。
 * 用 root + sep 比较，避免 "C:\app" 误判 "C:\app-evil"。
 */
function isInside(root, child) {
  if (!root || !child) return false;
  const r = path.resolve(root);
  const c = path.resolve(child);
  if (c === r) return true;
  const prefix = r.endsWith(path.sep) ? r : r + path.sep;
  return c.startsWith(prefix);
}

/**
 * 断言 child 在 root 内，否则抛出带 code 的错误。
 * 之所以抛错而不是返回布尔：调用点如果忘了检查返回值就会变成漏洞。
 */
function assertInside(root, child, label) {
  if (!isInside(root, child)) {
    const err = new Error((label || '路径') + ' 超出允许的目录范围');
    err.code = 'PATH_ESCAPE';
    err.detail = { root, child };
    throw err;
  }
  return child;
}

/**
 * 清洗"展示用"文件名：保留中文与可读性，去掉一切可能影响路径的字符。
 * @param {string} name
 * @param {string} [fallback]
 * @param {number} [maxLen] 默认 120（Windows 全路径 260 字符限制下留余量）
 */
function safeDisplayName(name, fallback, maxLen) {
  const limit = maxLen || 120;
  let n = String(name == null ? '' : name)
    // 先删不可见字符：它们是"看不见的伪装"，替换成下划线反而会留下
    // 可疑的 _ 痕迹，直接去掉更符合用户预期
    .replace(INVISIBLE_CHARS, '')
    .replace(ILLEGAL_FILENAME, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '')
    .replace(/[\s.]+$/, '');
  if (!n || n === '.' || n === '..') n = fallback || '未命名文件';
  // 保留设备名：加下划线前缀（Windows 上 CON.txt 也打不开）
  const stem = n.split('.')[0];
  if (RESERVED_NAMES.test(stem)) n = '_' + n;
  if (n.length > limit) {
    const dot = n.lastIndexOf('.');
    if (dot > 0 && n.length - dot <= 10) {
      n = n.slice(0, limit - (n.length - dot)) + n.slice(dot);
    } else {
      n = n.slice(0, limit);
    }
  }
  return n;
}

/**
 * 替换扩展名（只动最后一段，且校验新扩展名是纯字母数字）。
 */
function withExtension(displayName, ext) {
  const cleanExt = String(ext || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const stem = safeDisplayName(displayName).replace(/\.[^.]+$/, '');
  return cleanExt ? `${stem}.${cleanExt}` : stem;
}

/** 生成随机 id（任务目录名、下载令牌都用它） */
function randomId(bytes) {
  return crypto.randomBytes(bytes || 12).toString('hex');
}

/**
 * 临时工作区管理器。
 * 所有方法都是"同步创建目录 + 异步清理"，避免 await 链里丢失错误。
 */
class Workspace {
  /**
   * @param {object} [opts]
   * @param {string} [opts.baseDir] 根目录；默认放在系统临时目录下的工具箱专属子目录
   * @param {string} [opts.fallbackDir] 主目录不可写时的备选根目录
   */
  constructor(opts) {
    const o = opts || {};
    const primary = path.resolve(o.baseDir || path.join(require('os').tmpdir(), 'local-office-toolbox', 'jobs'));
    this.baseDir = primary;
    this.root = primary;
    this.created = new Set();
    /** 实际使用的根目录与是否发生回落（供健康检查与日志使用） */
    this.effectiveDir = null;
    this.verifiedDir = null;
    this.fellBack = false;
    this.fallbackCandidates = [];
    if (o.fallbackDir) this.fallbackCandidates.push(path.resolve(o.fallbackDir));
    // 企业环境里 %TEMP% 常被组策略设为只读；按"成功概率"从高到低回落：
    //   1) 用户主目录下的隐藏目录（普通用户可写，且不污染桌面）
    //   2) 程序自身目录（绿色版放在 U 盘/桌面时通常可写）
    try {
      this.fallbackCandidates.push(path.join(require('os').homedir(), '.local-office-toolbox', 'jobs'));
    } catch (_) { /* homedir 不可用时忽略 */ }
    if (o.appRoot) {
      this.fallbackCandidates.push(path.join(path.resolve(o.appRoot), '.toolbox-temp', 'jobs'));
    }
  }

  /**
   * 选一个"子进程真的能写"的根目录。
   *
   * 为什么不能只检查 Node 能否 mkdir：
   *   Node 进程与它 spawn 的 FFmpeg/ImageMagick 可能受不同策略约束
   *   （容器、AppContainer、组策略、杀软白名单）。只测 Node 会得到
   *   "目录建好了但转换全部 Permission denied"这种误导性结果。
   *
   * 所以支持注入一个 verify 回调：由调用方用真实引擎二进制去写一个
   * 探针文件。verify 返回 false 就换下一个候选目录。
   *
   * @param {(dir:string)=>Promise<boolean>} [verify] 可选的子进程写入验证
   */
  async ensureBaseAsync(verify) {
    // 注意：不能用 this.effectiveDir 直接短路。
    // engineStatus() 可能已经用同步探测把 effectiveDir 定下来了，
    // 但同步探测只证明"Node 能写"，不代表子进程能写。所以带 verify 时
    // 必须至少完整验证一次。
    if (this.verifiedDir) return this.verifiedDir;

    const candidates = [this.baseDir].concat(this.fallbackCandidates);
    const errors = [];
    for (const dir of candidates) {
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        // 真实写入 + 同步落盘，确保不是"缓存里成功"
        const probe = path.join(dir, '.write-probe-' + randomId(6));
        fs.writeFileSync(probe, 'ok', { mode: 0o600 });
        fs.unlinkSync(probe);

        // 第二道：用真实引擎验证（如果调用方提供了验证器）
        if (typeof verify === 'function') {
          const ok = await verify(dir);
          if (!ok) {
            errors.push({ dir, code: 'CHILD_PROCESS_DENIED' });
            continue;
          }
        }

        this.root = dir;
        this.effectiveDir = dir;
        this.verifiedDir = dir;
        this.fellBack = dir !== this.baseDir;
        return dir;
      } catch (err) {
        errors.push({ dir, code: err && err.code });
      }
    }
    // 全部不可写：给出带具体原因的失败，而不是让后续转换随机报错
    const e = new Error('没有可用的临时目录：' + errors.map(x => x.dir + '(' + x.code + ')').join('；'));
    e.code = 'NO_TEMP_DIR';
    e.detail = { errors };
    throw e;
  }

  /** 同步版本（不做子进程验证），供不关心引擎写入的调用方使用 */
  ensureBase() {
    if (this.effectiveDir) return this.effectiveDir;

    const candidates = [this.baseDir].concat(this.fallbackCandidates);
    const errors = [];
    for (const dir of candidates) {
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const probe = path.join(dir, '.write-probe-' + randomId(6));
        fs.writeFileSync(probe, 'ok', { mode: 0o600 });
        fs.unlinkSync(probe);
        this.root = dir;
        this.effectiveDir = dir;
        this.fellBack = dir !== this.baseDir;
        return dir;
      } catch (err) {
        errors.push({ dir, code: err && err.code });
      }
    }
    const e = new Error('没有可用的临时目录：' + errors.map(x => x.dir + '(' + x.code + ')').join('；'));
    e.code = 'NO_TEMP_DIR';
    e.detail = { errors };
    throw e;
  }

  /**
   * 创建任务目录。
   * @returns {{id:string, dir:string, inputDir:string, outputDir:string, workDir:string}}
   */
  createJob() {
    this.ensureBase();
    const id = randomId(12);
    const dir = path.join(this.root, id);
    // recursive:false —— 目录已存在说明 id 撞了（概率极低），直接报错比覆盖安全
    fs.mkdirSync(dir, { recursive: false, mode: 0o700 });
    const inputDir = path.join(dir, 'in');
    const outputDir = path.join(dir, 'out');
    const workDir = path.join(dir, 'work');
    fs.mkdirSync(inputDir, { mode: 0o700 });
    fs.mkdirSync(outputDir, { mode: 0o700 });
    fs.mkdirSync(workDir, { mode: 0o700 });
    this.created.add(id);
    return { id, dir, inputDir, outputDir, workDir };
  }

  /**
   * 在任务目录内生成一个受控路径。
   * @param {string} jobId
   * @param {'in'|'out'|'work'} area
   * @param {string} fileName 只允许单段文件名
   */
  jobPath(jobId, area, fileName) {
    const dir = path.join(this.root, jobId, area);
    const clean = safeDisplayName(fileName, 'file');
    const full = path.join(dir, clean);
    // 即使 safeDisplayName 有 bug，这一步也会兜住
    assertInside(path.join(this.root, jobId), full, '任务文件');
    return full;
  }

  /** 删除单个任务目录；失败只记录不抛出（清理失败不应让转换结果失败） */
  async removeJob(jobId) {
    const dir = path.join(this.root, jobId);
    if (!isInside(this.root, dir)) return false;
    try {
      await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3 });
      this.created.delete(jobId);
      return true;
    } catch (_) {
      return false;
    }
  }

  /** 清理超过 maxAgeMs 的残留目录（上次进程崩溃遗留） */
  async sweep(maxAgeMs) {
    const ttl = typeof maxAgeMs === 'number' ? maxAgeMs : 2 * 60 * 60 * 1000;
    let removed = 0;
    let entries = [];
    try {
      entries = await fsp.readdir(this.root, { withFileTypes: true });
    } catch (_) {
      return 0;
    }
    const now = Date.now();
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const full = path.join(this.root, e.name);
      try {
        const st = await fsp.stat(full);
        if (now - st.mtimeMs > ttl) {
          await fsp.rm(full, { recursive: true, force: true, maxRetries: 2 });
          removed++;
        }
      } catch (_) { /* 单个目录失败不影响整体清扫 */ }
    }
    return removed;
  }
}

module.exports = {
  RESERVED_NAMES,
  ILLEGAL_FILENAME,
  isInside,
  assertInside,
  safeDisplayName,
  withExtension,
  randomId,
  Workspace
};
