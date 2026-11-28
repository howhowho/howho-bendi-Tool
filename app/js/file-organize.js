/* ============================================================
   模块：文件整理（按类型自动归档 / 重复文件查找）
   基于 File System Access API。设计原则：
   · 只移动、不删除
   · 必须先预览，再二次确认
   · 每一步都可撤销
   ============================================================ */
'use strict';

const OrganizeTool = (() => {
  const supported = typeof window.showDirectoryPicker === 'function';

  /* ============ 通用：扫描目录 ============ */
  async function walk(dirHandle, prefix, out, recursive, skipNames = []) {
    for await (const [name, h] of dirHandle.entries()) {
      if (name.startsWith('.') || name.startsWith('~$')) continue;
      if (skipNames.includes(name)) continue;
      if (h.kind === 'file') {
        let size = 0;
        try { size = (await h.getFile()).size; } catch (_) { }
        out.push({ name, handle: h, path: prefix + name, size });
      } else if (h.kind === 'directory' && recursive) {
        await walk(h, prefix + name + '/', out, true, skipNames);
      }
    }
  }

  /* ============ 通用：把文件移入子目录 ============ */
  async function moveInto(fileHandle, targetDir, newName, parentDir) {
    if (typeof fileHandle.move === 'function') {
      try { await fileHandle.move(targetDir, newName); return; } catch (_) { /* 退回手工方式 */ }
    }
    const f = await fileHandle.getFile();
    let finalName = newName, n = 2;
    while (true) {
      try { await targetDir.getFileHandle(finalName); finalName = newName.replace(/(\.[^.]*)?$/, `(${n})$1`); n++; }
      catch (_) { break; }
    }
    const nh = await targetDir.getFileHandle(finalName, { create: true });
    const w = await nh.createWritable();
    await w.write(f);
    await w.close();
    if (parentDir) await parentDir.removeEntry(fileHandle.name);
  }

  /* ============================================================
     一、按类型归档
     ============================================================ */
  const CATS = [
    ['图片', 'jpg jpeg png gif webp bmp svg heic tif tiff ico raw'],
    ['文档', 'doc docx pdf txt md rtf odt wps pages'],
    ['表格', 'xls xlsx csv et ods numbers'],
    ['演示', 'ppt pptx dps odp key'],
    ['视频', 'mp4 mov avi mkv wmv flv webm m4v mpg mpeg'],
    ['音频', 'mp3 wav flac aac m4a ogg wma ape'],
    ['压缩包', 'zip rar 7z tar gz bz2 xz iso'],
    ['安装程序', 'exe msi apk dmg pkg deb rpm'],
    ['代码', 'js ts jsx tsx py java c cpp h hpp cs go rs php rb swift kt sql'],
    ['网页', 'html htm css scss less xml json yml yaml toml'],
    ['字体', 'ttf otf woff woff2 eot'],
    ['电子书', 'epub mobi azw3 txt']
  ];
  const AUTO_MAP = (() => {
    const m = {};
    CATS.forEach(([folder, exts]) => exts.split(/\s+/).forEach(e => { m[e] = folder; }));
    return m;
  })();

  let ogDir = null, ogFiles = [], ogPlan = [], ogApplied = [];

  function parseCustom(text) {
    const m = {};
    text.split(/\r?\n/).forEach(line => {
      const t = line.trim();
      if (!t) return;
      const parts = t.split(/→|->|=>|=|\|/);
      if (parts.length < 2) return;
      const exts = parts[0].split(/[,，\s]+/).filter(Boolean).map(s => s.replace(/^\./, '').toLowerCase());
      const folder = parts[1].trim().replace(/[\\/:*?"<>|]/g, '_');
      if (!folder) return;
      exts.forEach(e => { m[e] = folder; });
    });
    return m;
  }

  async function ogPick() {
    try {
      ogDir = await window.showDirectoryPicker({ mode: 'readwrite', id: 'wb-organize' });
    } catch (e) { if (e.name !== 'AbortError') toast('选择失败：' + e.message, 'err'); return; }
    ogFiles = [];
    await walk(ogDir, '', ogFiles, false);
    $('#ogDirName').textContent = `已选择：${ogDir.name}（${ogFiles.length} 个文件）`;
    $('#ogPreview').disabled = false;
    ogPlan = []; ogApplied = [];
    $('#ogApply').disabled = true;
    $('#ogTable tbody').innerHTML = '';
  }

  function ogCompute() {
    const mode = $('#ogMode').value;
    const map = mode === 'custom' ? parseCustom($('#ogCustom').value) : AUTO_MAP;
    ogPlan = [];
    ogFiles.forEach(f => {
      const folder = map[extName(f.name)];
      if (!folder) return;
      ogPlan.push({ file: f, folder });
    });

    const tb = $('#ogTable tbody');
    tb.innerHTML = '';
    const counts = {};
    ogPlan.forEach(p => { counts[p.folder] = (counts[p.folder] || 0) + 1; });
    ogPlan.forEach(p => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${escapeHtml(p.file.path)}</td><td class="new">${escapeHtml(p.folder)}/</td>`;
      tb.appendChild(tr);
    });
    const sum = Object.entries(counts).map(([k, v]) => `${k}（${v}）`).join('　');
    $('#ogApply').disabled = ogPlan.length === 0;
    if (ogPlan.length) toast(`计划移动 ${ogPlan.length} 个文件：${sum}`, 'ok', 4000);
    else toast('没有匹配到任何文件', 'err');
  }

  async function ogApply() {
    if (!ogPlan.length) { toast('请先预览归档计划', 'err'); return; }
    const ok = window.confirm(
      `即将把 ${ogPlan.length} 个文件移动到对应的子文件夹中。\n\n` +
      `这是「移动」不是「删除」，执行后仍可用「撤销上次归档」还原。\n确认继续吗？`
    );
    if (!ok) return;

    const prog = makeProgress($('#ogProg'));
    ogApplied = [];
    const dirCache = {};
    for (let i = 0; i < ogPlan.length; i++) {
      const p = ogPlan[i];
      prog.set((i / ogPlan.length) * 100, `移动 ${i + 1}/${ogPlan.length}：${p.file.name}`);
      try {
        if (!dirCache[p.folder]) dirCache[p.folder] = await ogDir.getDirectoryHandle(p.folder, { create: true });
        await moveInto(p.file.handle, dirCache[p.folder], p.file.name, ogDir);
        ogApplied.push({ folder: p.folder, name: p.file.name });
      } catch (e) {
        toast(`「${p.file.name}」移动失败：${e.message}`, 'err');
      }
    }
    prog.set(100, `完成：移动 ${ogApplied.length} 个文件`);
    $('#ogUndo').disabled = ogApplied.length === 0;
    ogFiles = [];
    await walk(ogDir, '', ogFiles, false);
    $('#ogDirName').textContent = `已选择：${ogDir.name}（${ogFiles.length} 个文件）`;
    ogPlan = [];
    $('#ogApply').disabled = true;
    toast(`归档完成，移动了 ${ogApplied.length} 个文件`, 'ok');
  }

  async function ogUndo() {
    if (!ogApplied.length) { toast('没有可撤销的操作', 'err'); return; }
    if (!window.confirm(`将把 ${ogApplied.length} 个文件移回原位置，继续吗？`)) return;
    const prog = makeProgress($('#ogProg'));
    let n = 0;
    for (let i = ogApplied.length - 1; i >= 0; i--) {
      const a = ogApplied[i];
      prog.set((i / ogApplied.length) * 100, `还原 ${ogApplied.length - i}/${ogApplied.length}`);
      try {
        const d = await ogDir.getDirectoryHandle(a.folder);
        const h = await d.getFileHandle(a.name);
        await moveInto(h, ogDir, a.name, d);
        n++;
      } catch (e) { toast(`还原「${a.name}」失败：${e.message}`, 'err'); }
    }
    prog.set(100, `已还原 ${n} 个文件`);
    ogApplied = [];
    $('#ogUndo').disabled = true;
    ogFiles = [];
    await walk(ogDir, '', ogFiles, false);
    $('#ogDirName').textContent = `已选择：${ogDir.name}（${ogFiles.length} 个文件）`;
    toast(`已还原 ${n} 个文件`, 'ok');
  }

  /* ============================================================
     二、重复文件查找
     ============================================================ */
  const DUP_FOLDER = '_重复文件';
  let dpDir = null, dpGroups = [], dpApplied = [];

  async function sha256(file) {
    const buf = await file.arrayBuffer();
    const h = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function dpPick() {
    try {
      dpDir = await window.showDirectoryPicker({ mode: 'readwrite', id: 'wb-dup' });
    } catch (e) { if (e.name !== 'AbortError') toast('选择失败：' + e.message, 'err'); return; }
    $('#dpDirName').textContent = '已选择：' + dpDir.name;
    $('#dpScan').disabled = false;
  }

  async function dpScan() {
    if (!dpDir) { toast('请先选择文件夹', 'err'); return; }
    const recursive = $('#dpRecursive').checked;
    const skipSmall = $('#dpSkipSmall').checked;
    const prog = makeProgress($('#dpProg'));
    prog.set(3, '扫描文件列表…');

    const all = [];
    await walk(dpDir, '', all, recursive, [DUP_FOLDER]);

    // 第一轮：按大小分组
    const bySize = {};
    all.forEach(f => {
      if (f.size === 0) return;
      if (skipSmall && f.size < 1024) return;
      (bySize[f.size] = bySize[f.size] || []).push(f);
    });
    const cands = Object.values(bySize).filter(g => g.length > 1).flat();
    prog.set(10, `共 ${all.length} 个文件，其中 ${cands.length} 个需要比对内容…`);

    // 第二轮：按内容哈希分组
    const byHash = {};
    for (let i = 0; i < cands.length; i++) {
      const f = cands[i];
      prog.set(10 + (i / Math.max(1, cands.length)) * 85, `比对内容 ${i + 1}/${cands.length}：${f.name}`);
      await new Promise(r => setTimeout(r, 0));
      try {
        const file = await f.handle.getFile();
        const h = await sha256(file);
        (byHash[h] = byHash[h] || []).push(f);
      } catch (e) { /* 读取失败的文件跳过 */ }
    }

    dpGroups = Object.values(byHash).filter(g => g.length > 1);
    prog.set(100, `扫描完成，找到 ${dpGroups.length} 组重复`);
    renderDup(all.length);
    toast(`扫描完成：${dpGroups.length} 组重复文件`, 'ok');
  }

  function renderDup(total) {
    const box = $('#dpResult');
    box.innerHTML = '';
    const wasted = dpGroups.reduce((s, g) => s + g[0].size * (g.length - 1), 0);
    $('#dpStat').textContent = `（扫描 ${total} 个文件，${dpGroups.length} 组重复，可释放约 ${fmtSize(wasted)}）`;

    if (!dpGroups.length) {
      box.innerHTML = '<div class="muted">没有发现内容完全相同的文件。</div>';
      $('#dpMove').disabled = true;
      return;
    }

    const head = document.createElement('div');
    head.className = 'row space-between';
    head.innerHTML = `<div class="muted">勾选要移走的副本（默认每组保留第一个）。文件会被<b>移动</b>到「${DUP_FOLDER}」子文件夹，不是删除。</div>`;
    const sel = document.createElement('button');
    sel.className = 'ghost';
    sel.textContent = '自动勾选（每组保留第一个）';
    sel.onclick = () => {
      $$('#dpResult input[type=checkbox][data-keep="0"]').forEach(c => { c.checked = true; });
      $('#dpMove').disabled = false;
    };
    head.appendChild(sel);
    box.appendChild(head);

    dpGroups.forEach((g, gi) => {
      const d = document.createElement('div');
      d.className = 'dupgroup';
      const h = document.createElement('div');
      h.className = 'head';
      h.innerHTML = `<span>第 ${gi + 1} 组 · ${g.length} 个文件 · 每个 ${fmtSize(g[0].size)}</span>
        <span class="badge-warn">可释放 ${fmtSize(g[0].size * (g.length - 1))}</span>`;
      d.appendChild(h);
      g.forEach((f, fi) => {
        const row = document.createElement('div');
        row.className = 'rowf';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.dataset.g = String(gi);
        cb.dataset.i = String(fi);
        cb.dataset.keep = fi === 0 ? '1' : '0';
        cb.addEventListener('change', () => {
          $('#dpMove').disabled = $$('#dpResult input[type=checkbox]:checked').length === 0;
        });
        const p = document.createElement('span');
        p.className = 'path';
        p.textContent = f.path;
        p.title = f.path;
        const tag = document.createElement('span');
        tag.className = fi === 0 ? 'badge-mini' : 'badge-warn';
        tag.textContent = fi === 0 ? '保留' : '副本';
        row.append(cb, p, tag);
        d.appendChild(row);
      });
      box.appendChild(d);
    });
    $('#dpMove').disabled = true;
  }

  async function dpMove() {
    const picked = $$('#dpResult input[type=checkbox]:checked').map(c => dpGroups[+c.dataset.g][+c.dataset.i]);
    if (!picked.length) { toast('请先勾选要移走的文件', 'err'); return; }
    const ok = window.confirm(
      `即将把 ${picked.length} 个文件移动到「${DUP_FOLDER}」子文件夹。\n\n` +
      `不会删除任何文件，执行后可用「撤销上次移动」还原。\n确认继续吗？`
    );
    if (!ok) return;

    const prog = makeProgress($('#dpProg'));
    let dir;
    try { dir = await dpDir.getDirectoryHandle(DUP_FOLDER, { create: true }); }
    catch (e) { toast('无法创建目录：' + e.message, 'err'); return; }

    dpApplied = [];
    for (let i = 0; i < picked.length; i++) {
      const f = picked[i];
      prog.set((i / picked.length) * 100, `移动 ${i + 1}/${picked.length}：${f.name}`);
      try {
        const parts = f.path.split('/');
        const parentName = parts.length > 1 ? parts[parts.length - 2] : null;
        let parent = dpDir;
        if (parentName) {
          try { parent = await dpDir.getDirectoryHandle(parentName); } catch (_) { parent = dpDir; }
        }
        const newName = parts.length > 1 ? parentName + '__' + f.name : f.name;
        await moveInto(f.handle, dir, newName, parent);
        dpApplied.push({ name: newName, origName: f.name, parent: parentName, path: f.path });
      } catch (e) {
        toast(`「${f.name}」移动失败：${e.message}`, 'err');
      }
    }
    prog.set(100, `完成：移动 ${dpApplied.length} 个文件`);
    $('#dpUndo').disabled = dpApplied.length === 0;
    toast(`已移动 ${dpApplied.length} 个重复文件到「${DUP_FOLDER}」`, 'ok');
    await dpScan();
  }

  async function dpUndo() {
    if (!dpApplied.length) { toast('没有可撤销的操作', 'err'); return; }
    if (!window.confirm(`将把 ${dpApplied.length} 个文件移回原位置，继续吗？`)) return;
    const prog = makeProgress($('#dpProg'));
    let dir;
    try { dir = await dpDir.getDirectoryHandle(DUP_FOLDER); } catch (e) { toast('找不到「' + DUP_FOLDER + '」目录', 'err'); return; }
    let n = 0;
    for (let i = dpApplied.length - 1; i >= 0; i--) {
      const a = dpApplied[i];
      prog.set((i / dpApplied.length) * 100, `还原 ${dpApplied.length - i}/${dpApplied.length}`);
      try {
        const h = await dir.getFileHandle(a.name);
        let parent = dpDir;
        if (a.parent) { try { parent = await dpDir.getDirectoryHandle(a.parent); } catch (_) { parent = dpDir; } }
        await moveInto(h, parent, a.origName, dir);
        n++;
      } catch (e) { toast(`还原「${a.name}」失败：${e.message}`, 'err'); }
    }
    prog.set(100, `已还原 ${n} 个文件`);
    dpApplied = [];
    $('#dpUndo').disabled = true;
    toast(`已还原 ${n} 个文件`, 'ok');
  }

  /* ============ 初始化 ============ */
  function init() {
    const ogSup = $('#ogSupport'), dpSup = $('#dpSupport');
    if (!supported) {
      const msg = '当前环境不支持文件夹操作（需要用最新版 Chrome / Edge，并通过「启动工具箱.bat」打开）。';
      ogSup.textContent = msg; ogSup.style.color = '#c2410c';
      dpSup.textContent = msg; dpSup.style.color = '#c2410c';
      ['#ogPick', '#ogPreview', '#dpPick', '#dpScan'].forEach(s => { const el = $(s); if (el) el.disabled = true; });
      return;
    }
    ogSup.textContent = '环境检测通过，可以安全使用。';
    dpSup.textContent = '环境检测通过，可以安全使用。';

    // 归档
    const mk = (host, id) => {
      if (!host) return;
      const d = document.createElement('div'); d.id = id; d.className = 'mt12';
      host.appendChild(d);
    };
    mk($('#sub-file-organize .card:last-child'), 'ogProg');
    // 重复查找：进度条放在结果区上方，避免覆盖结果
    const dpProgHost = document.createElement('div');
    dpProgHost.id = 'dpProg';
    dpProgHost.className = 'mt12';
    $('#dpResult').parentElement.insertBefore(dpProgHost, $('#dpResult'));

    $('#ogPick').onclick = ogPick;
    $('#ogMode').onchange = e => { $('#ogCustomWrap').hidden = e.target.value !== 'custom'; };
    $('#ogPreview').onclick = ogCompute;
    $('#ogApply').onclick = ogApply;
    $('#ogUndo').onclick = ogUndo;

    // 重复文件
    $('#dpPick').onclick = dpPick;
    $('#dpScan').onclick = dpScan;
    $('#dpMove').onclick = dpMove;
    $('#dpUndo').onclick = dpUndo;
  }

  return { init };
})();
