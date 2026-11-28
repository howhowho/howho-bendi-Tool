/* ============================================================
   模块：文件夹批量重命名
   基于浏览器 File System Access API —— 全程需要用户手动授权，
   且必须先预览、再确认，支持一键撤销。
   ============================================================ */
'use strict';

const RenameTool = (() => {
  let dir = null;          // 目录句柄
  let files = [];          // [{handle, name, size}]
  let plan = [];           // [{handle, from, to}]
  let applied = [];        // 已执行记录，用于撤销 [{from, to}]

  const supported = typeof window.showDirectoryPicker === 'function';

  /* ---------- 选择目录并扫描 ---------- */
  async function pick() {
    if (!supported) { toast('当前浏览器不支持文件夹操作，请用最新版 Chrome / Edge', 'err'); return; }
    try {
      dir = await window.showDirectoryPicker({ mode: 'readwrite', id: 'wb-rename' });
    } catch (e) {
      if (e.name !== 'AbortError') toast('选择文件夹失败：' + e.message, 'err');
      return;
    }
    $('#rnDirName').textContent = '已选择：' + dir.name;
    await scan();
    $('#rnPreview').disabled = false;
  }

  async function scan() {
    files = [];
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== 'file') continue;
      if (name.startsWith('~$') || name.startsWith('.')) continue; // 跳过临时/隐藏文件
      let size = 0;
      try { size = (await handle.getFile()).size; } catch (_) { }
      files.push({ handle, name, size });
    }
    files.sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }));
    $('#rnDirName').textContent = `已选择：${dir.name}（${files.length} 个文件）`;
  }

  /* ---------- 计算新文件名 ---------- */
  function compute() {
    const mode = $('#rnMode').value;
    const extFilter = $('#rnExts').value.split(/[,，\s]+/).filter(Boolean)
      .map(s => s.replace(/^\./, '').toLowerCase());
    const pass = f => !extFilter.length || extFilter.includes(extName(f.name));

    const find = $('#rnFind').value;
    const repl = $('#rnRepl').value;
    const prefix = $('#rnPrefixVal').value;
    const suffix = $('#rnSuffixVal').value;
    const tpl = $('#rnSerialTpl').value || '{n}';
    const start = parseInt($('#rnSerialStart').value, 10) || 0;
    const pad = Math.max(1, parseInt($('#rnSerialPad').value, 10) || 1);

    plan = [];
    let n = start;
    for (const f of files) {
      if (!pass(f)) { plan.push({ handle: f.handle, from: f.name, to: f.name, skip: true }); continue; }
      const base = baseName(f.name);
      const ext = extName(f.name);
      let nb = base;

      if (mode === 'replace') {
        if (find) nb = base.split(find).join(repl);
      } else if (mode === 'prefix') {
        nb = prefix + base;
      } else if (mode === 'suffix') {
        nb = base + suffix;
      } else if (mode === 'serial') {
        nb = tpl.replace(/\{n\}/g, String(n).padStart(pad, '0'));
        n++;
      }

      if (!nb.trim()) nb = base; // 防止改成空名
      plan.push({ handle: f.handle, from: f.name, to: ext ? `${nb}.${ext}` : nb });
    }
    renderTable();
  }

  /* ---------- 冲突检测 ---------- */
  function conflicts() {
    const changes = plan.filter(p => !p.skip && p.from !== p.to);
    const targets = {};
    const bad = new Set();
    changes.forEach(p => {
      if (targets[p.to]) { bad.add(p.to); }
      targets[p.to] = 1;
    });
    // 目标名与某个未参与改名/已存在的文件名相同
    const existing = new Set(files.map(f => f.name));
    const changingFrom = new Set(changes.map(p => p.from));
    changes.forEach(p => {
      if (existing.has(p.to) && !changingFrom.has(p.to)) bad.add(p.to);
    });
    return { changes, bad };
  }

  function renderTable() {
    const tb = $('#rnTable tbody');
    tb.innerHTML = '';
    let changed = 0;
    plan.forEach(p => {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      td1.textContent = p.from;
      const td2 = document.createElement('td');
      td2.textContent = p.to;
      if (p.skip) { td2.className = 'same'; td2.textContent = '（类型不匹配，跳过）'; }
      else if (p.from === p.to) { td2.className = 'same'; td2.textContent = '（无变化）'; }
      else { td2.className = 'new'; changed++; }
      tr.append(td1, td2);
      tb.appendChild(tr);
    });

    const { bad } = conflicts();
    const applyBtn = $('#rnApply');
    applyBtn.disabled = changed === 0 || bad.size > 0;
    if (bad.size) {
      toast(`存在 ${bad.size} 个重名冲突，请调整规则`, 'err');
    }
    return changed;
  }

  /* ---------- 执行重命名 ---------- */
  async function moveFile(handle, newName) {
    if (typeof handle.move === 'function') {
      await handle.move(newName);
      return;
    }
    // 回退方案：复制内容到新文件，再删除旧文件
    const file = await handle.getFile();
    const nh = await dir.getFileHandle(newName, { create: true });
    const w = await nh.createWritable();
    await w.write(file);
    await w.close();
    await dir.removeEntry(handle.name);
  }

  async function apply() {
    const { changes, bad } = conflicts();
    if (!changes.length) { toast('没有需要改名的文件', 'err'); return; }
    if (bad.size) { toast('存在重名冲突，已中止', 'err'); return; }

    const ok = window.confirm(
      `即将重命名 ${changes.length} 个文件。\n\n` +
      `此操作直接作用于你选择的文件夹，请确认预览结果无误。\n` +
      `（执行后可用「撤销上次重命名」还原）`
    );
    if (!ok) return;

    // 判断是否需要两阶段（目标名与其它待改名文件的原名相撞）
    const fromSet = new Set(changes.map(c => c.from));
    const needTwoPhase = changes.some(c => fromSet.has(c.to) && c.to !== c.from);

    const done = [];
    try {
      if (needTwoPhase) {
        const temp = new Map();
        for (let i = 0; i < changes.length; i++) {
          const c = changes[i];
          const t = `__wb_tmp_${Date.now()}_${i}__`;
          await moveFile(c.handle, t);
          temp.set(c, t);
          done.push({ from: c.from, to: t, tmp: true });
        }
        for (const [c, t] of temp) {
          const h = await dir.getFileHandle(t);
          await moveFile(h, c.to);
          done.push({ from: t, to: c.to });
        }
      } else {
        for (const c of changes) {
          await moveFile(c.handle, c.to);
          done.push({ from: c.from, to: c.to });
        }
      }
    } catch (e) {
      toast('重命名中断：' + e.message, 'err');
    }

    // 记录可撤销的最终映射（忽略临时名）
    applied = done.filter(d => !d.tmp);
    $('#rnUndo').disabled = applied.length === 0;
    await scan();
    compute();
    toast(`完成：${applied.length} 个文件已重命名`, 'ok');
  }

  /* ---------- 撤销 ---------- */
  async function undo() {
    if (!applied.length) { toast('没有可撤销的操作', 'err'); return; }
    const ok = window.confirm(`将把 ${applied.length} 个文件改回原来的名字，继续吗？`);
    if (!ok) return;

    let okCount = 0;
    for (let i = applied.length - 1; i >= 0; i--) {
      const r = applied[i];
      try {
        const h = await dir.getFileHandle(r.to);
        await moveFile(h, r.from);
        okCount++;
      } catch (e) {
        toast(`还原「${r.to}」失败：${e.message}`, 'err');
      }
    }
    applied = [];
    $('#rnUndo').disabled = true;
    await scan();
    compute();
    toast(`已还原 ${okCount} 个文件`, 'ok');
  }

  /* ---------- 初始化 ---------- */
  function init() {
    const supEl = $('#rnSupport');
    if (!supported) {
      supEl.innerHTML = '当前环境不支持文件夹直接重命名（需要用最新版 Chrome / Edge，并通过「启动工具箱.bat」打开）。';
      supEl.style.color = '#c2410c';
      $('#rnPick').disabled = true;
      $('#rnPreview').disabled = true;
      return;
    }
    supEl.textContent = '环境检测通过，可以安全使用。';

    $('#rnPick').onclick = pick;
    $('#rnPreview').onclick = () => { if (dir) compute(); };
    $('#rnApply').onclick = apply;
    $('#rnUndo').onclick = undo;

    $('#rnMode').onchange = e => {
      const m = e.target.value;
      $('#rnReplace').hidden = m !== 'replace';
      $('#rnPrefix').hidden = m !== 'prefix';
      $('#rnSuffix').hidden = m !== 'suffix';
      $('#rnSerial').hidden = m !== 'serial';
      if (dir) compute();
    };
  }

  return { init };
})();
