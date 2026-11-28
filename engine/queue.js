/* ============================================================
   任务队列与并发控制（engine/queue.js）
   ------------------------------------------------------------
   为什么需要独立队列：
     视频转码是 CPU/磁盘密集任务，用户一次拖 20 个文件进来时，
     并发跑 20 个 FFmpeg 会把机器打死（每个 FFmpeg 默认吃满所有核）。
     队列在这里承担三件事：
       1) 限流：同一时刻最多 N 个任务（默认按 CPU 核数推导）
       2) 公平：按提交顺序 FIFO，但允许"小图优先"这类显式优先级
       3) 可取消：每个任务持有自己的 AbortController

   设计取舍：
     · 不引入 Bull/Bee-Queue 之类依赖 —— 单机进程内队列足够，
       引入外部 broker 会让"绿色免安装"目标落空；
     · 任务状态只存在内存里，进程重启即丢 —— 与"转换结果是临时文件"
       的语义一致，不假装支持断点续传；
     · 所有状态变化都通过 EventEmitter 广播，UI 只订阅不轮询。
   ============================================================ */
'use strict';

const os = require('os');
const { EventEmitter } = require('events');
const crypto = require('crypto');

/** 依据 CPU 核数推导默认并发：转码吃多核，图片转换吃单核 */
function defaultConcurrency() {
  const cores = os.cpus() ? os.cpus().length : 4;
  // 至少 1，最多 4；留一核给 UI 与主进程
  return Math.max(1, Math.min(4, Math.floor(cores / 2) || 1));
}

const STATUS = {
  QUEUED: 'queued',
  RUNNING: 'running',
  DONE: 'done',
  FAILED: 'failed',
  CANCELLED: 'cancelled'
};

class TaskQueue extends EventEmitter {
  /**
   * @param {object} [opts]
   * @param {number} [opts.concurrency] 同时运行的任务数
   * @param {number} [opts.maxQueueLength] 队列上限，防止内存被任务对象撑爆
   * @param {()=>number} [opts.now] 时间源（测试可注入）
   */
  constructor(opts) {
    super();
    const o = opts || {};
    this.concurrency = Math.max(1, Math.min(16, Number(o.concurrency) || defaultConcurrency()));
    this.maxQueueLength = Math.max(1, Number(o.maxQueueLength) || 200);
    this.now = typeof o.now === 'function' ? o.now : Date.now;

    /** @type {Map<string, object>} */
    this.tasks = new Map();
    /** 等待运行的任务 id（按优先级+提交序排序） */
    this.pending = [];
    this.running = 0;
    this.seq = 0;
  }

  /**
   * 提交任务。
   * @param {object} spec
   * @param {'image'|'video'} spec.kind
   * @param {string} spec.label 展示用文件名
   * @param {number} [spec.priority] 数字越大越先跑（默认 0）
   * @param {(ctx:{signal:AbortSignal, onProgress:(p:number, extra?:object)=>void, task:object})=>Promise<any>} spec.run
   * @returns {{id:string}}
   */
  submit(spec) {
    if (!spec || typeof spec.run !== 'function') {
      throw new Error('任务必须提供 run 函数');
    }
    if (this.pending.length + this.running >= this.maxQueueLength) {
      const err = new Error('队列已满，请等待当前任务完成后再提交');
      err.code = 'QUEUE_FULL';
      throw err;
    }
    const id = 'job_' + crypto.randomBytes(9).toString('hex');
    const task = {
      id,
      kind: spec.kind || 'image',
      label: String(spec.label || '').slice(0, 200),
      priority: Number(spec.priority) || 0,
      seq: ++this.seq,
      status: STATUS.QUEUED,
      progress: 0,
      phase: '排队中',
      createdAt: this.now(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      controller: new AbortController()
    };
    // run 存成不可枚举属性：publicView 只挑白名单字段，
    // 但不可枚举能额外保证 JSON.stringify(task) 也不会带出闭包引用
    Object.defineProperty(task, 'run', {
      value: spec.run, enumerable: false, writable: false, configurable: false
    });
    this.tasks.set(id, task);
    this.pending.push(task);
    this.pending.sort((a, b) => (b.priority - a.priority) || (a.seq - b.seq));
    this.emit('queued', this.publicView(task));
    // 用 microtask 启动，保证 submit 的返回值先回到调用方
    queueMicrotask(() => this._drain());
    return { id };
  }

  /** 对外暴露的任务视图（不含 AbortController 与 run 闭包） */
  publicView(task) {
    return {
      id: task.id,
      kind: task.kind,
      label: task.label,
      status: task.status,
      progress: task.progress,
      phase: task.phase,
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      finishedAt: task.finishedAt,
      result: task.result,
      error: task.error
    };
  }

  get(id) {
    const t = this.tasks.get(id);
    return t ? this.publicView(t) : null;
  }

  list() {
    return Array.from(this.tasks.values())
      .sort((a, b) => a.seq - b.seq)
      .map(t => this.publicView(t));
  }

  stats() {
    let queued = 0, running = 0, done = 0, failed = 0, cancelled = 0;
    for (const t of this.tasks.values()) {
      if (t.status === STATUS.QUEUED) queued++;
      else if (t.status === STATUS.RUNNING) running++;
      else if (t.status === STATUS.DONE) done++;
      else if (t.status === STATUS.FAILED) failed++;
      else if (t.status === STATUS.CANCELLED) cancelled++;
    }
    return { queued, running, done, failed, cancelled, concurrency: this.concurrency };
  }

  /** 取消：排队中直接出队；运行中触发 AbortSignal */
  cancel(id) {
    const task = this.tasks.get(id);
    if (!task) return false;
    if (task.status === STATUS.QUEUED) {
      this.pending = this.pending.filter(t => t.id !== id);
      this._settle(task, STATUS.CANCELLED, null, { code: 'CANCELLED', message: '任务已取消' });
      return true;
    }
    if (task.status === STATUS.RUNNING) {
      task.phase = '正在取消…';
      this.emit('progress', this.publicView(task));
      try { task.controller.abort(); } catch (_) { }
      return true;
    }
    return false;
  }

  /** 清理已结束任务（服务端定时调用，避免 Map 无限增长） */
  prune(maxAgeMs) {
    const cutoff = this.now() - (maxAgeMs || 30 * 60 * 1000);
    let removed = 0;
    for (const [id, t] of this.tasks) {
      if (t.finishedAt && t.finishedAt < cutoff) {
        this.tasks.delete(id);
        removed++;
      }
    }
    return removed;
  }

  _settle(task, status, result, error) {
    task.status = status;
    task.result = result || null;
    task.error = error || null;
    task.finishedAt = this.now();
    if (status === STATUS.DONE) task.progress = 100;
    const view = this.publicView(task);
    this.emit('progress', view);
    this.emit('settled', view);
  }

  _drain() {
    while (this.running < this.concurrency && this.pending.length) {
      const task = this.pending.shift();
      if (task.status !== STATUS.QUEUED) continue;
      this._start(task);
    }
  }

  async _start(task) {
    this.running++;
    task.status = STATUS.RUNNING;
    task.startedAt = this.now();
    task.phase = '准备中';
    this.emit('progress', this.publicView(task));

    const onProgress = (percent, extra) => {
      if (task.status !== STATUS.RUNNING) return;
      const p = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
      // 进度只允许前进，避免多阶段任务出现"回退"观感
      if (p > task.progress) task.progress = p;
      if (extra && extra.phase) task.phase = String(extra.phase).slice(0, 60);
      this.emit('progress', this.publicView(task));
    };

    try {
      const result = await task.run({
        signal: task.controller.signal,
        onProgress,
        task: this.publicView(task)
      });
      if (task.controller.signal.aborted) {
        this._settle(task, STATUS.CANCELLED, null, { code: 'CANCELLED', message: '任务已取消' });
      } else {
        this._settle(task, STATUS.DONE, result, null);
      }
    } catch (err) {
      if (task.controller.signal.aborted || (err && err.code === 'ABORTED')) {
        this._settle(task, STATUS.CANCELLED, null, { code: 'CANCELLED', message: '任务已取消' });
      } else {
        this._settle(task, STATUS.FAILED, null, {
          code: (err && err.code) || 'UNKNOWN',
          message: (err && err.message) || '转换失败',
          detail: (err && err.detail) || null
        });
      }
    } finally {
      this.running = Math.max(0, this.running - 1);
      queueMicrotask(() => this._drain());
    }
  }
}

module.exports = { TaskQueue, STATUS, defaultConcurrency };
