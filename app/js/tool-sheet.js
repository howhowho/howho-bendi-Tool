/* ============================================================
   表格数据（js/tool-sheet.js）· v3 新增
   ------------------------------------------------------------
   · CSV / TSV 导入（引号、内嵌换行、分隔符自动识别）
   · 可编辑表格（单击单元格直接改）
   · 筛选 / 排序 / 去重 / 去空格 / 列汇总
   · 导出 CSV / TSV / JSON / Markdown / HTML / SQL / Excel(.xlsx)
   · 多表纵向合并（表头对齐 / 并集 / 去重）
   纯前端，xlsx 用 JSZip 手工拼 OOXML。
   ============================================================ */
'use strict';

const SheetStudio = (() => {

  let bound = false;

  /* ============================================================
     一、CSV 解析 / 序列化
     ============================================================ */
  function detectSep(text) {
    const head = text.split(/\r?\n/).slice(0, 12).join('\n');
    const cands = [
      { s: ',', name: '逗号' },
      { s: '\t', name: '制表符' },
      { s: ';', name: '分号' },
      { s: '|', name: '竖线' }
    ];
    let best = { s: ',', score: -1 };
    for (const c of cands) {
      const score = head.split(c.s).length - 1;
      if (score > best.score) best = { s: c.s, score };
    }
    return best.s;
  }

  function parseCsv(text, sep) {
    const rows = [];
    let row = [], cell = '', i = 0, inQ = false;
    const s = String(text || '').replace(/^\uFEFF/, '');
    while (i < s.length) {
      const ch = s[i];
      if (inQ) {
        if (ch === '"') {
          if (s[i + 1] === '"') { cell += '"'; i += 2; continue; }
          inQ = false; i++; continue;
        }
        cell += ch; i++; continue;
      }
      if (ch === '"') { inQ = true; i++; continue; }
      if (ch === sep) { row.push(cell); cell = ''; i++; continue; }
      if (ch === '\r') { i++; continue; }
      if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; continue; }
      cell += ch; i++;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    /* 丢掉完全空白的尾行 */
    while (rows.length && rows[rows.length - 1].every(c => c === '')) rows.pop();
    return rows;
  }

  function toCsv(rows, sep) {
    const s = sep || ',';
    const esc = (v) => {
      const t = v == null ? '' : String(v);
      return (new RegExp('["\\n\\r' + (s === '\t' ? '\\t' : s) + ']')).test(t)
        ? '"' + t.replace(/"/g, '""') + '"' : t;
    };
    return rows.map(r => r.map(esc).join(s)).join('\r\n');
  }

  /* ============================================================
     二、模型
     ============================================================ */
  const state = {
    rows: [],          // 含表头（若 hasHeader）
    hasHeader: true,
    sep: ',',
    sourceName: ''
  };

  const header = () => state.hasHeader ? (state.rows[0] || []) : (state.rows[0] || []).map((_, i) => '列' + (i + 1));
  const body = () => state.hasHeader ? state.rows.slice(1) : state.rows.slice(0);
  const colCount = () => Math.max(0, ...state.rows.map(r => r.length));

  function normalize() {
    const n = colCount();
    state.rows = state.rows.map(r => {
      const c = r.slice(0, n);
      while (c.length < n) c.push('');
      return c;
    });
  }

  /* ============================================================
     三、渲染
     ============================================================ */
  function render() {
    const table = document.getElementById('sheetTable');
    const info = document.getElementById('sheetInfo');
    const expInfo = document.getElementById('sheetExpInfo');
    if (!table) return;

    if (!state.rows.length) {
      table.innerHTML = '<tbody><tr><td style="padding:18px;color:var(--muted)">还没有数据：先导入 CSV 或粘贴内容</td></tr></tbody>';
      if (info) info.textContent = '0 行 × 0 列';
      if (expInfo) expInfo.textContent = '0 行 × 0 列';
      renderStats();
      renderPreview();
      fillSortCols();
      return;
    }

    normalize();
    const n = colCount();
    const head = header();
    let html = '<thead><tr><th class="rn">#</th>';
    for (let c = 0; c < n; c++) html += `<th>${escapeHtml(head[c] == null ? '列' + (c + 1) : head[c])}</th>`;
    html += '</tr></thead><tbody>';
    const rows = body();
    rows.forEach((r, ri) => {
      html += `<tr><td class="rn">${ri + 1}</td>`;
      for (let c = 0; c < n; c++) {
        const v = r[c] == null ? '' : r[c];
        const num = v !== '' && /^-?\d+(\.\d+)?$/.test(String(v).trim());
        html += `<td contenteditable="true" class="${num ? 'num' : ''}" data-r="${ri}" data-c="${c}">${escapeHtml(v)}</td>`;
      }
      html += '</tr>';
    });
    html += '</tbody>';
    table.innerHTML = html;

    table.querySelectorAll('td[contenteditable]').forEach(td => {
      td.addEventListener('blur', () => {
        const r = Number(td.dataset.r), c = Number(td.dataset.c);
        const target = state.hasHeader ? state.rows[r + 1] : state.rows[r];
        if (target) target[c] = td.textContent;
        renderStats(); renderPreview();
      });
      td.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); td.blur(); }
      });
    });

    if (info) info.textContent = `${rows.length} 行 × ${n} 列` + (state.sourceName ? ` · ${state.sourceName}` : '');
    if (expInfo) expInfo.textContent = `${rows.length} 行 × ${n} 列`;
    renderStats();
    renderPreview();
    fillSortCols();
  }

  function fillSortCols() {
    const sel = document.getElementById('sheetSortCol');
    if (!sel) return;
    const head = header();
    const n = colCount();
    const cur = sel.value;
    sel.innerHTML = '<option value="">不排序</option>' +
      Array.from({ length: n }, (_, i) => `<option value="${i}">${escapeHtml(head[i] || '列' + (i + 1))}</option>`).join('');
    sel.value = cur && Number(cur) < n ? cur : '';
  }

  function numberAt(v) {
    if (v === '' || v == null) return NaN;
    const n = Number(String(v).replace(/[,，\s%]/g, ''));
    return Number.isFinite(n) ? n : NaN;
  }

  function renderStats() {
    const tb = document.getElementById('sheetStats');
    if (!tb) return;
    if (!state.rows.length) {
      tb.innerHTML = '<tr><td colspan="7" class="same">暂无数据</td></tr>';
      return;
    }
    const head = header();
    const rows = body();
    const n = colCount();
    let html = '';
    for (let c = 0; c < n; c++) {
      let nonEmpty = 0, nums = 0, sum = 0, min = Infinity, max = -Infinity;
      for (const r of rows) {
        const v = r[c];
        if (v !== '' && v != null) nonEmpty++;
        const num = numberAt(v);
        if (!Number.isNaN(num)) { nums++; sum += num; if (num < min) min = num; if (num > max) max = num; }
      }
      html += `<tr><td>${escapeHtml(head[c] || '列' + (c + 1))}</td><td>${nonEmpty}</td><td>${nums}</td>` +
        `<td>${nums ? fmtNum(sum) : '—'}</td><td>${nums ? fmtNum(sum / nums) : '—'}</td>` +
        `<td>${nums ? fmtNum(min) : '—'}</td><td>${nums ? fmtNum(max) : '—'}</td></tr>`;
    }
    tb.innerHTML = html;
  }

  function fmtNum(n) {
    if (!Number.isFinite(n)) return '—';
    return Math.abs(n) >= 1000 ? n.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) : String(Math.round(n * 100) / 100);
  }

  /* ============================================================
     四、导出格式
     ============================================================ */
  function toJson() {
    const head = header();
    const rows = body();
    const arr = rows.map(r => {
      const o = {};
      head.forEach((h, i) => { o[h || '列' + (i + 1)] = r[i] == null ? '' : r[i]; });
      return o;
    });
    return JSON.stringify(arr, null, 2);
  }

  function toMarkdown() {
    const head = header();
    const rows = body();
    const esc = (v) => String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\n/g, ' ');
    const line = (arr) => '| ' + arr.map(esc).join(' | ') + ' |';
    return [line(head), '| ' + head.map(() => '---').join(' | ') + ' |']
      .concat(rows.map(line)).join('\n');
  }

  function toHtmlTable() {
    const head = header();
    const rows = body();
    return '<table border="1" cellspacing="0" cellpadding="6">\n<thead><tr>' +
      head.map(h => `<th>${escapeHtml(h)}</th>`).join('') + '</tr></thead>\n<tbody>\n' +
      rows.map(r => '<tr>' + head.map((_, i) => `<td>${escapeHtml(r[i] || '')}</td>`).join('') + '</tr>').join('\n') +
      '\n</tbody>\n</table>';
  }

  function toSql(tableName) {
    const head = header();
    const rows = body();
    const tbl = (tableName || 'sheet1').replace(/[^\w\u4e00-\u9fa5]/g, '_');
    const cols = head.map(h => '`' + String(h || '').replace(/`/g, '') + '`').join(', ');
    const q = (v) => {
      const t = v == null ? '' : String(v);
      return /^-?\d+(\.\d+)?$/.test(t.trim()) ? t.trim() : "'" + t.replace(/'/g, "''") + "'";
    };
    return rows.map(r => `INSERT INTO \`${tbl}\` (${cols}) VALUES (${head.map((_, i) => q(r[i])).join(', ')});`).join('\n');
  }

  function toXlsx() {
    const head = header();
    const rows = body();
    const all = [head].concat(rows);

    const colName = (i) => {
      let s = '';
      i++;
      while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
      return s;
    };
    const esc = (v) => String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

    const sheetRows = all.map((r, ri) => {
      const cells = r.map((v, ci) => {
        const ref = colName(ci) + (ri + 1);
        const t = v == null ? '' : String(v);
        const isNum = /^-?\d+(\.\d+)?$/.test(t.trim()) && (ri > 0);
        if (isNum) return `<c r="${ref}"><v>${t.trim()}</v></c>`;
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>`;
      }).join('');
      return `<row r="${ri + 1}">${cells}</row>`;
    }).join('');

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`;

    const zip = new JSZip();
    zip.file('[Content_Types].xml', contentTypes);
    zip.folder('_rels').file('.rels', rootRels);
    const xl = zip.folder('xl');
    xl.file('workbook.xml', workbookXml);
    xl.folder('_rels').file('workbook.xml.rels', wbRels);
    xl.folder('worksheets').file('sheet1.xml', sheetXml);
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  }

  /* ============================================================
     五、预览
     ============================================================ */
  function renderPreview() {
    const el = document.getElementById('sheetPreview');
    if (!el) return;
    if (!state.rows.length) { el.textContent = '还没有数据'; return; }
    const mode = (document.getElementById('sheetPreviewMode') || {}).value || 'csv';
    if (mode === 'csv') el.textContent = toCsv([header()].concat(body()), ',');
    else if (mode === 'json') el.textContent = toJson();
    else if (mode === 'md') el.textContent = toMarkdown();
    else el.textContent = toSql();
  }

  /* ============================================================
     六、操作
     ============================================================ */
  function applyFilter() {
    const q = (document.getElementById('sheetFilter') || {}).value || '';
    if (!q.trim()) return;
    const needle = q.trim().toLowerCase();
    const keepHead = state.hasHeader ? [state.rows[0]] : [];
    const rows = body().filter(r => r.some(c => String(c == null ? '' : c).toLowerCase().includes(needle)));
    state.rows = keepHead.concat(rows);
    render();
  }

  function sortBy(colIdx, dir) {
    const head = state.hasHeader ? [state.rows[0]] : [];
    const rows = body().slice();
    rows.sort((a, b) => {
      const av = a[colIdx] == null ? '' : a[colIdx];
      const bv = b[colIdx] == null ? '' : b[colIdx];
      const an = numberAt(av), bn = numberAt(bv);
      if (!Number.isNaN(an) && !Number.isNaN(bn)) return dir === 'asc' ? an - bn : bn - an;
      const r = String(av).localeCompare(String(bv), 'zh-CN', { numeric: true });
      return dir === 'asc' ? r : -r;
    });
    state.rows = head.concat(rows);
    render();
  }

  function dedup() {
    const head = state.hasHeader ? [state.rows[0]] : [];
    const seen = new Set();
    const rows = [];
    for (const r of body()) {
      const key = JSON.stringify(r);
      if (seen.has(key)) continue;
      seen.add(key); rows.push(r);
    }
    state.rows = head.concat(rows);
    render();
    toast(`去重后剩 ${rows.length} 行`, 'ok');
  }

  function trimCells() {
    state.rows = state.rows.map(r => r.map(c => String(c == null ? '' : c).trim()));
    render();
    toast('已去除首尾空格', 'ok');
  }

  function loadText(text, sep) {
    const s = sep && sep !== 'auto' ? sep : detectSep(text);
    state.sep = s;
    const rows = parseCsv(text, s);
    state.rows = rows;
    render();
    toast(`已导入 ${Math.max(0, rows.length - (state.hasHeader ? 1 : 0))} 行（分隔符 ${s === '\t' ? 'Tab' : s}）`, 'ok');
  }

  /* ============================================================
     七、界面绑定
     ============================================================ */
  function bindSubtabs() {
    const nav = document.getElementById('sheetSubtabs');
    if (!nav) return;
    nav.querySelectorAll('.subtab').forEach(btn => {
      btn.addEventListener('click', () => {
        nav.querySelectorAll('.subtab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('#panel-sheet .subpanel').forEach(p => p.classList.remove('active'));
        const t = document.getElementById('sub-' + btn.dataset.sub);
        if (t) t.classList.add('active');
      });
    });
  }

  const SAMPLE = `城市,品类,一月,二月,三月
上海,办公用品,12800,14300,15100
北京,办公用品,11600,12100,13400
广州,耗材,8600,9100,9750
深圳,耗材,10200,10800,11300
杭州,设备,24100,25600,27000
成都,设备,17300,16900,18200`;

  function initEdit() {
    const drop = document.getElementById('sheetDrop');
    const input = document.getElementById('sheetInput');
    const sepEl = document.getElementById('sheetSep');
    const headerEl = document.getElementById('sheetHeader');
    if (!drop) return;

    bindDrop(drop, input, async (files) => {
      const f = files[0];
      const text = await f.text();
      state.sourceName = f.name;
      loadText(text, sepEl ? sepEl.value : 'auto');
    });

    if (sepEl) sepEl.addEventListener('change', () => { /* 下次导入生效 */ });
    if (headerEl) headerEl.addEventListener('change', () => { state.hasHeader = headerEl.checked; render(); });

    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };

    on('sheetPasteBtn', async () => {
      try {
        let text = '';
        if (window.appAPI && window.appAPI.readClipboard) text = await window.appAPI.readClipboard();
        else text = await navigator.clipboard.readText();
        if (!text || !text.trim()) { toast('剪贴板是空的', 'err'); return; }
        state.sourceName = '剪贴板粘贴';
        loadText(text, sepEl ? sepEl.value : 'auto');
      } catch (e) { toast('读取剪贴板失败：' + e.message, 'err'); }
    });

    on('sheetSample', () => { state.sourceName = '示例数据'; loadText(SAMPLE, ','); });

    const filterEl = document.getElementById('sheetFilter');
    if (filterEl) filterEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyFilter(); });

    on('sheetSortAsc', () => {
      const sel = document.getElementById('sheetSortCol');
      if (!sel || sel.value === '') { toast('先选一列', 'err'); return; }
      sortBy(Number(sel.value), 'asc');
    });
    on('sheetSortDesc', () => {
      const sel = document.getElementById('sheetSortCol');
      if (!sel || sel.value === '') { toast('先选一列', 'err'); return; }
      sortBy(Number(sel.value), 'desc');
    });
    on('sheetDedup', dedup);
    on('sheetTrim', trimCells);
    on('sheetClear', () => {
      state.rows = []; state.sourceName = '';
      render();
    });

    const sortSel = document.getElementById('sheetSortCol');
    const previewMode = document.getElementById('sheetPreviewMode');
    if (previewMode) previewMode.addEventListener('change', renderPreview);

    /* 筛选按钮：借用「列操作」里的筛选输入回车 + 一个显式按钮 */
    const opsCard = filterEl ? filterEl.closest('.card') : null;
    if (opsCard && filterEl) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini';
      btn.textContent = '应用筛选';
      btn.addEventListener('click', applyFilter);
      const row = filterEl.parentElement;
      if (row) row.appendChild(btn);
    }
  }

  function initExport() {
    const dl = (blob, name) => downloadBlob(blob, name);
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    const guard = () => { if (!state.rows.length) { toast('还没有数据', 'err'); return false; } return true; };

    on('sheetExpCsv', () => { if (guard()) dl(new Blob([toCsv([header()].concat(body()), ',')], { type: 'text/csv;charset=utf-8' }), 'sheet.csv'); });
    on('sheetExpTsv', () => { if (guard()) dl(new Blob([toCsv([header()].concat(body()), '\t')], { type: 'text/tab-separated-values;charset=utf-8' }), 'sheet.tsv'); });
    on('sheetExpJson', () => { if (guard()) dl(new Blob([toJson()], { type: 'application/json' }), 'sheet.json'); });
    on('sheetExpMd', () => { if (guard()) dl(new Blob([toMarkdown()], { type: 'text/markdown;charset=utf-8' }), 'sheet.md'); });
    on('sheetExpHtml', () => { if (guard()) dl(new Blob([toHtmlTable()], { type: 'text/html;charset=utf-8' }), 'sheet.html'); });
    on('sheetExpSql', () => {
      if (!guard()) return;
      const name = prompt('表名？', 'sheet1');
      if (name === null) return;
      dl(new Blob([toSql(name)], { type: 'text/plain;charset=utf-8' }), 'sheet.sql');
    });
    on('sheetExpXlsx', async () => {
      if (!guard()) return;
      try {
        const blob = await toXlsx();
        dl(blob, 'sheet.xlsx');
        toast('已生成 Excel 文件', 'ok');
      } catch (e) { toast('生成失败：' + e.message, 'err'); }
    });
    on('sheetPreviewCopy', async () => {
      const el = document.getElementById('sheetPreview');
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(el.textContent);
        else await navigator.clipboard.writeText(el.textContent);
        toast('已复制', 'ok');
      } catch (_) { toast('复制失败', 'err'); }
    });
  }

  function initMerge() {
    const drop = document.getElementById('mergeDrop');
    const input = document.getElementById('mergeInput');
    const list = document.getElementById('mergeList');
    const runBtn = document.getElementById('mergeRun');
    const expBtn = document.getElementById('mergeExport');
    const hint = document.getElementById('mergeHint');
    if (!drop) return;

    let parsed = [];   // [{name, head, rows}]
    let merged = null;

    const paint = () => {
      if (list) {
        list.innerHTML = parsed.map(p =>
          `<div class="row" style="padding:5px 0"><span class="mono" style="font-size:11.5px">${escapeHtml(p.name)}</span>
           <span class="muted" style="margin-left:auto;font-size:11.5px">${p.rows.length} 行 · ${p.head.length} 列</span></div>`).join('');
      }
      if (runBtn) runBtn.disabled = parsed.length === 0;
      if (expBtn) expBtn.disabled = !merged;
      if (hint) hint.textContent = parsed.length ? `已载入 ${parsed.length} 个文件` : '选择文件后点「合并」';
    };

    bindDrop(drop, input, async (files) => {
      parsed = [];
      for (const f of files) {
        const text = await f.text();
        const sep = detectSep(text);
        const rows = parseCsv(text, sep);
        if (!rows.length) continue;
        parsed.push({ name: f.name, head: rows[0], rows: rows.slice(1) });
      }
      merged = null;
      paint();
    });

    if (runBtn) runBtn.addEventListener('click', () => {
      if (!parsed.length) return;
      const mode = (document.getElementById('mergeMode') || {}).value || 'append';
      let head;
      if (mode === 'append') {
        head = parsed[0].head.slice();
      } else {
        head = [];
        parsed.forEach(p => p.head.forEach(h => { if (!head.includes(h)) head.push(h); }));
      }
      let rows = [];
      parsed.forEach(p => {
        for (const r of p.rows) {
          const o = head.map(h => {
            const i = p.head.indexOf(h);
            return i >= 0 ? (r[i] == null ? '' : r[i]) : '';
          });
          rows.push(o);
        }
      });
      if (mode === 'dedup') {
        const seen = new Set(); const out = [];
        for (const r of rows) { const k = JSON.stringify(r); if (!seen.has(k)) { seen.add(k); out.push(r); } }
        rows = out;
      }
      merged = [head].concat(rows);
      state.rows = merged; state.hasHeader = true; state.sourceName = '合并结果';
      render();
      if (hint) hint.textContent = `合并完成：${rows.length} 行 × ${head.length} 列`;
      if (expBtn) expBtn.disabled = false;
      toast('已合并，结果已同步到「表格编辑」', 'ok');
    });

    if (expBtn) expBtn.addEventListener('click', () => {
      if (!merged) return;
      downloadBlob(new Blob([toCsv(merged, ',')], { type: 'text/csv;charset=utf-8' }), 'merged.csv');
    });
  }

  function init() {
    if (bound) return;
    bound = true;
    bindSubtabs();
    try { initEdit(); } catch (e) { console.error('[表格数据] 编辑', e); }
    try { initExport(); } catch (e) { console.error('[表格数据] 导出', e); }
    try { initMerge(); } catch (e) { console.error('[表格数据] 合并', e); }
    render();
  }

  return { init, parseCsv, toCsv, toXlsx };
})();
