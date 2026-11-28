/* ============================================================
   文档工坊（js/tool-doc.js）· v3 新增
   ------------------------------------------------------------
   · Markdown 实时预览（自写迷你解析器，零依赖）
   · 导出 HTML / Word(.docx，用 JSZip 手工拼 OOXML) / 纯文本
   · 文本转 Word（字体 / 字号 / 行距 / 首行标题）
   · HTML 提取纯文本 / Markdown / 链接 / 表格 → CSV / 图片地址
   ============================================================ */
'use strict';

const DocStudio = (() => {

  let bound = false;
  const XML_ESC = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

  /* ============================================================
     一、Markdown 解析（块级 + 行内）
     ============================================================ */
  function parseBlocks(md) {
    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let i = 0;
    const isBlank = (s) => !s.trim();

    while (i < lines.length) {
      const line = lines[i];

      /* 围栏代码 */
      const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)\s*$/);
      if (fence) {
        const lang = fence[2] || '';
        const buf = [];
        i++;
        while (i < lines.length && !lines[i].match(/^\s*(```|~~~)\s*$/)) { buf.push(lines[i]); i++; }
        i++;
        blocks.push({ type: 'code', lang, text: buf.join('\n') });
        continue;
      }

      if (isBlank(line)) { i++; continue; }

      /* 标题 */
      const h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) { blocks.push({ type: 'h', level: h[1].length, text: h[2].trim() }); i++; continue; }

      /* 分隔线 */
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { blocks.push({ type: 'hr' }); i++; continue; }

      /* 引用 */
      if (/^\s*>\s?/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        blocks.push({ type: 'quote', text: buf.join('\n') });
        continue;
      }

      /* 表格 */
      if (/\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
        const parseRow = (s) => s.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim());
        const head = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && /\|/.test(lines[i]) && !isBlank(lines[i])) { rows.push(parseRow(lines[i])); i++; }
        blocks.push({ type: 'table', head, rows });
        continue;
      }

      /* 列表 */
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const ordered = /^\s*\d+[.)]\s+/.test(line);
        const items = [];
        while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
          const body = lines[i].replace(/^\s*([-*+]|\d+[.)])\s+/, '');
          const task = body.match(/^\[( |x|X)\]\s+(.*)$/);
          items.push(task ? { text: task[2], done: task[1].toLowerCase() === 'x' } : { text: body });
          i++;
        }
        blocks.push({ type: 'list', ordered, items });
        continue;
      }

      /* 段落 */
      const buf = [];
      while (i < lines.length && !isBlank(lines[i]) &&
        !/^(#{1,6})\s|^\s*(```|~~~)|^\s*>\s?|^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        buf.push(lines[i]); i++;
      }
      if (buf.length) blocks.push({ type: 'p', text: buf.join(' ') });
      else i++;
    }
    return blocks;
  }

  function inline(s) {
    let out = escapeHtml(s);
    out = out.replace(/`([^`]+)`/g, (_, c) => '<code>' + c + '</code>');
    out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
      (_, alt, src) => `<img src="${src}" alt="${alt}">`);
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
      (_, txt, href) => `<a href="${href}" target="_blank" rel="noreferrer">${txt}</a>`);
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    out = out.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    return out;
  }

  function blocksToHtml(blocks) {
    return blocks.map(b => {
      switch (b.type) {
        case 'h': return `<h${b.level}>${inline(b.text)}</h${b.level}>`;
        case 'hr': return '<hr>';
        case 'code': return `<pre><code class="lang-${escapeHtml(b.lang || 'text')}">${escapeHtml(b.text)}</code></pre>`;
        case 'quote': return `<blockquote>${inline(b.text).replace(/\n/g, '<br>')}</blockquote>`;
        case 'list': {
          const tag = b.ordered ? 'ol' : 'ul';
          const items = b.items.map(it => it.done === undefined
            ? `<li>${inline(it.text)}</li>`
            : `<li>${it.done ? '☑' : '☐'} ${inline(it.text)}</li>`).join('');
          return `<${tag}>${items}</${tag}>`;
        }
        case 'table': {
          const head = '<tr>' + b.head.map(c => `<th>${inline(c)}</th>`).join('') + '</tr>';
          const body = b.rows.map(r => '<tr>' + b.head.map((_, k) => `<td>${inline(r[k] || '')}</td>`).join('') + '</tr>').join('');
          return `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
        }
        default: return `<p>${inline(b.text)}</p>`;
      }
    }).join('\n');
  }

  function mdToHtmlDoc(md, title) {
    const body = blocksToHtml(parseBlocks(md));
    const t = escapeHtml(title || '文档');
    return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t}</title>
<style>
:root{color-scheme:light dark}
body{max-width:820px;margin:48px auto;padding:0 22px;font:16px/1.75 system-ui,"Segoe UI","Microsoft YaHei",sans-serif;color:#16161a;background:#fff}
h1,h2,h3,h4,h5,h6{line-height:1.3;margin:1.6em 0 .6em;letter-spacing:-.3px}
h1{font-size:2em;border-bottom:1px solid #e6e6e0;padding-bottom:.3em}
h2{font-size:1.5em}h3{font-size:1.22em}
p{margin:0 0 1em}ul,ol{margin:0 0 1em;padding-left:1.6em}li{margin:.2em 0}
code{font:.9em ui-monospace,Consolas,monospace;background:#f4f4ef;padding:.15em .4em;border-radius:4px}
pre{background:#f4f4ef;padding:14px 16px;border-radius:10px;overflow:auto}
pre code{background:none;padding:0}
blockquote{margin:0 0 1em;padding:.2em 1em;border-left:3px solid #ccf24d;color:#5a5a52}
table{border-collapse:collapse;margin:0 0 1em;width:100%}
th,td{border:1px solid #e0e0d8;padding:.5em .7em;text-align:left}
th{background:#f7f7f2}
img{max-width:100%;border-radius:8px}
a{color:#1f5df2}
hr{border:0;border-top:1px solid #e6e6e0;margin:2em 0}
@media (prefers-color-scheme:dark){
 body{background:#0f0f0e;color:#f0f0ea}
 h1{border-color:#26262a}code,pre{background:#1a1a19}
 th,td{border-color:#26262a}th{background:#1a1a19}
 blockquote{color:#a9a9a0}
 a{color:#7aa2ff}
 hr{border-color:#26262a}
}
</style></head>
<body>
${body}
</body></html>`;
  }

  /* ============================================================
     二、docx 生成（JSZip 手工拼 OOXML）
     ============================================================ */
  function buildDocx(opts) {
    const { paragraphs, font, size, line, title } = opts;
    const wFont = font || '宋体';
    const wSize = Math.round((size || 12) * 2);           // half-points
    const spacing = Math.round((line || 1.5) * 240);      // 240 = 单倍

    const run = (text, bold) =>
      `<w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:rFonts w:ascii="${XML_ESC(wFont)}" w:hAnsi="${XML_ESC(wFont)}" w:eastAsia="${XML_ESC(wFont)}"/><w:sz w:val="${wSize}"/><w:szCs w:val="${wSize}"/></w:rPr><w:t xml:space="preserve">${XML_ESC(text)}</w:t></w:r>`;

    const para = (runsXml, extraPPr) =>
      `<w:p><w:pPr>${extraPPr || ''}<w:spacing w:line="${spacing}" w:lineRule="auto"/><w:rPr><w:rFonts w:ascii="${XML_ESC(wFont)}" w:hAnsi="${XML_ESC(wFont)}" w:eastAsia="${XML_ESC(wFont)}"/><w:sz w:val="${wSize}"/></w:rPr></w:pPr>${runsXml}</w:p>`;

    let body = '';
    if (title) {
      body += para(run(String(title), true),
        '<w:jc w:val="center"/><w:spacing w:before="240" w:after="240"/>');
    }
    for (const p of paragraphs) {
      if (!p || !p.text) { body += para(''); continue; }
      if (p.type === 'h') {
        const sz = Math.max(wSize, (wSize * (p.level === 1 ? 1.6 : p.level === 2 ? 1.35 : 1.15)));
        body += `<w:p><w:pPr><w:spacing w:before="240" w:after="120" w:line="${spacing}" w:lineRule="auto"/></w:pPr>` +
          `<w:r><w:rPr><w:b/><w:rFonts w:ascii="${XML_ESC(wFont)}" w:hAnsi="${XML_ESC(wFont)}" w:eastAsia="${XML_ESC(wFont)}"/><w:sz w:val="${Math.round(sz)}"/></w:rPr>` +
          `<w:t xml:space="preserve">${XML_ESC(p.text)}</w:t></w:r></w:p>`;
        continue;
      }
      if (p.type === 'list') {
        body += para(run('• ' + p.text),
          '<w:ind w:left="420" w:hanging="240"/>');
        continue;
      }
      if (p.type === 'quote') {
        body += para(run(p.text), '<w:ind w:left="420"/><w:pBdr><w:left w:val="single" w:sz="12" w:color="CCF24D"/></w:pBdr>');
        continue;
      }
      if (p.type === 'code') {
        body += `<w:p><w:pPr><w:spacing w:line="240" w:lineRule="auto"/><w:pBdr><w:top w:val="single" w:sz="4" w:color="DDDDDD"/><w:left w:val="single" w:sz="4" w:color="DDDDDD"/><w:bottom w:val="single" w:sz="4" w:color="DDDDDD"/><w:right w:val="single" w:sz="4" w:color="DDDDDD"/></w:pBdr></w:pPr>` +
          `<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="${Math.max(16, wSize - 2)}"/></w:rPr><w:t xml:space="preserve">${XML_ESC(p.text)}</w:t></w:r></w:p>`;
        continue;
      }
      if (p.type === 'table') {
        body += tableXml(p.head, p.rows, wFont, wSize);
        continue;
      }
      body += para(run(p.text, false), '');
    }

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr></w:body>
</w:document>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

    const zip = new JSZip();
    zip.file('[Content_Types].xml', contentTypes);
    zip.folder('_rels').file('.rels', rels);
    zip.folder('word').file('document.xml', documentXml);
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  }

  function tableXml(head, rows, font, size) {
    const cell = (txt, bold) =>
      `<w:tc><w:tcPr><w:tcBorders><w:top w:val="single" w:sz="4" w:color="999999"/><w:left w:val="single" w:sz="4" w:color="999999"/><w:bottom w:val="single" w:sz="4" w:color="999999"/><w:right w:val="single" w:sz="4" w:color="999999"/></w:tcBorders></w:tcPr>` +
      `<w:p><w:pPr><w:spacing w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:rFonts w:ascii="${XML_ESC(font)}" w:hAnsi="${XML_ESC(font)}" w:eastAsia="${XML_ESC(font)}"/><w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${XML_ESC(txt)}</w:t></w:r></w:p></w:tc>`;
    const headRow = '<w:tr>' + head.map(h => cell(h, true)).join('') + '</w:tr>';
    const bodyRows = rows.map(r => '<w:tr>' + head.map((_, i) => cell(r[i] || '', false)).join('') + '</w:tr>').join('');
    return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr>${headRow}${bodyRows}</w:tbl>` +
      '<w:p><w:pPr><w:spacing w:line="120" w:lineRule="auto"/></w:pPr></w:p>';
  }

  /* ============================================================
     三、HTML 提取
     ============================================================ */
  function parseHtml(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return doc;
  }

  function htmlToBlocks(doc) {
    const out = [];
    doc.body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,table').forEach(el => {
      const tag = el.tagName.toLowerCase();
      if (el.closest('table') && tag !== 'table') return;
      if (el.closest('pre') && tag !== 'pre') return;
      if (el.closest('li') && tag !== 'li') return;
      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
        out.push({ type: 'h', level: Number(tag[1]), text: el.textContent.trim() });
      } else if (tag === 'p') {
        const t = el.textContent.trim();
        if (t) out.push({ type: 'p', text: t });
      } else if (tag === 'li') {
        out.push({ type: 'list', text: el.textContent.trim() });
      } else if (tag === 'blockquote') {
        out.push({ type: 'quote', text: el.textContent.trim() });
      } else if (tag === 'pre') {
        out.push({ type: 'code', text: el.textContent });
      } else if (tag === 'table') {
        const rows = Array.from(el.querySelectorAll('tr')).map(tr =>
          Array.from(tr.querySelectorAll('th,td')).map(td => td.textContent.trim()));
        if (rows.length) out.push({ type: 'table', head: rows[0], rows: rows.slice(1) });
      }
    });
    return out.filter(b => b.text || b.head);
  }

  function blocksToMarkdown(blocks) {
    return blocks.map(b => {
      if (b.type === 'h') return '#'.repeat(b.level) + ' ' + b.text;
      if (b.type === 'list') return '- ' + b.text;
      if (b.type === 'quote') return '> ' + b.text;
      if (b.type === 'code') return '```\n' + b.text + '\n```';
      if (b.type === 'table') {
        const head = '| ' + b.head.join(' | ') + ' |';
        const sep = '| ' + b.head.map(() => '---').join(' | ') + ' |';
        const rows = b.rows.map(r => '| ' + b.head.map((_, i) => r[i] || '').join(' | ') + ' |');
        return [head, sep, ...rows].join('\n');
      }
      return b.text;
    }).join('\n\n');
  }

  /* ============================================================
     四、界面绑定
     ============================================================ */
  function bindSubtabs() {
    const nav = document.getElementById('docSubtabs');
    if (!nav) return;
    nav.querySelectorAll('.subtab').forEach(btn => {
      btn.addEventListener('click', () => {
        nav.querySelectorAll('.subtab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('#panel-doc .subpanel').forEach(p => p.classList.remove('active'));
        const t = document.getElementById('sub-' + btn.dataset.sub);
        if (t) t.classList.add('active');
      });
    });
  }

  const SAMPLE = `# 会议纪要 · 产品评审

> 时间：2026-11-27　地点：三号会议室　记录：小李

## 一、结论

1. **Q4 主版本**按原计划 12 月 18 日发布；
2. 转换中心的 OCR 需要补一版中文纠错；
3. 托盘常驻功能本周内完成验收。

## 二、待办

- [x] 输出评审意见汇总
- [ ] 补齐 OCR 中文训练集
- [ ] 托盘图标换成高清 PNG

## 三、数据

| 模块 | 本周 | 上周 | 变化 |
| --- | --- | --- | --- |
| 转换中心 | 1280 | 1105 | +15.8% |
| PDF 工具 | 860 | 902 | -4.6% |
| 图像增强 | 412 | — | 新增 |

\`\`\`js
// 示例代码块
const tools = ['convert', 'pdf', 'image'];
console.log(tools.length);
\`\`\`

写文档时记得先写结论，再写过程。
`;

  function initMd() {
    const input = document.getElementById('mdIn');
    const preview = document.getElementById('mdPreview');
    const stat = document.getElementById('mdStat');
    if (!input || !preview) return;

    const render = () => {
      const md = input.value;
      preview.innerHTML = blocksToHtml(parseBlocks(md)) || '<p class="muted">预览区</p>';
      if (stat) {
        const chars = md.replace(/\s/g, '').length;
        const lines = md ? md.split('\n').length : 0;
        const mins = Math.max(1, Math.round(chars / 400));
        stat.textContent = `${chars} 字 · ${lines} 行 · 预计阅读 ${mins} 分钟`;
      }
    };
    input.addEventListener('input', render);
    render();

    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };

    on('mdSample', () => { input.value = SAMPLE; render(); });
    on('mdClear', () => { input.value = ''; render(); input.focus(); });

    const copy = async (text, okMsg) => {
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(text);
        else await navigator.clipboard.writeText(text);
        toast(okMsg, 'ok');
      } catch (_) { toast('复制失败', 'err'); }
    };

    on('mdCopyMd', () => copy(input.value, 'Markdown 已复制'));
    on('mdCopyHtml', () => copy(blocksToHtml(parseBlocks(input.value)), 'HTML 片段已复制'));

    on('mdExportHtml', () => {
      const html = mdToHtmlDoc(input.value, '文档');
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), 'document.html');
      toast('已导出 HTML', 'ok');
    });

    on('mdExportDocx', async () => {
      const blocks = parseBlocks(input.value);
      const paragraphs = blocks.map(b => {
        if (b.type === 'table' || b.type === 'table') return b;
        if (b.type === 'list') return { type: 'list', text: b.items.map(i => i.text).join('；') };
        if (b.type === 'quote') return { type: 'quote', text: b.text };
        if (b.type === 'code') return { type: 'code', text: b.text };
        if (b.type === 'h') return { type: 'h', level: b.level, text: b.text };
        if (b.type === 'hr') return { type: 'p', text: '—' };
        return { type: 'p', text: b.text || '' };
      });
      try {
        const blob = await buildDocx({ paragraphs, font: '宋体', size: 12, line: 1.5 });
        downloadBlob(blob, 'document.docx');
        toast('已生成 Word 文档', 'ok');
      } catch (e) { toast('生成失败：' + e.message, 'err'); }
    });
  }

  function initText2Doc() {
    const input = document.getElementById('t2dIn');
    const runBtn = document.getElementById('t2dRun');
    const previewBtn = document.getElementById('t2dPreviewBtn');
    const preview = document.getElementById('t2dPreview');
    if (!input || !runBtn) return;

    const collect = () => {
      const font = document.getElementById('t2dFont').value;
      const size = Number(document.getElementById('t2dSize').value) || 12;
      const line = Number(document.getElementById('t2dLine').value) || 1.5;
      const asTitle = document.getElementById('t2dTitle').checked;
      const asList = document.getElementById('t2dList').checked;
      const raw = input.value.replace(/\r\n?/g, '\n');
      const lines = raw.split('\n');
      let title = '';
      if (asTitle && lines.length && lines[0].trim()) title = lines.shift().trim();
      const paragraphs = [];
      let buf = [];
      const flush = () => { if (buf.length) { paragraphs.push({ type: 'p', text: buf.join(' ') }); buf = []; } };
      for (const line of lines) {
        const t = line.trim();
        if (!t) { flush(); continue; }
        const h = t.match(/^(#{1,4})\s+(.*)$/);
        if (h) { flush(); paragraphs.push({ type: 'h', level: h[1].length, text: h[2] }); continue; }
        if (asList && /^([-*+]|\d+[.)])\s+/.test(t)) {
          flush();
          paragraphs.push({ type: 'list', text: t.replace(/^([-*+]|\d+[.)])\s+/, '') });
          continue;
        }
        if (/^>\s?/.test(t)) { flush(); paragraphs.push({ type: 'quote', text: t.replace(/^>\s?/, '') }); continue; }
        buf.push(t);
      }
      flush();
      return { font, size, line, title, paragraphs };
    };

    if (previewBtn) previewBtn.addEventListener('click', () => {
      const d = collect();
      preview.textContent = (d.title ? '［标题］' + d.title + '\n' : '') +
        d.paragraphs.map(p => (p.type === 'list' ? '· ' : p.type === 'h' ? '#'.repeat(p.level) + ' ' : '') + p.text).join('\n');
    });

    runBtn.addEventListener('click', async () => {
      const d = collect();
      if (!d.paragraphs.length && !d.title) { toast('先粘贴要转换的文字', 'err'); return; }
      try {
        const blob = await buildDocx(d);
        downloadBlob(blob, (d.title ? d.title.slice(0, 24) : 'document') + '.docx');
        toast('已生成 .docx', 'ok');
      } catch (e) { toast('生成失败：' + e.message, 'err'); }
    });
  }

  function initHtmlExtract() {
    const input = document.getElementById('htmlIn');
    const outEl = document.getElementById('htmlOut');
    const mode = document.getElementById('htmlMode');
    const runBtn = document.getElementById('htmlRun');
    const copyBtn = document.getElementById('htmlCopy');
    if (!input || !outEl) return;

    const run = () => {
      const html = input.value;
      if (!html.trim()) { outEl.textContent = '先粘贴 HTML 源码'; return; }
      const doc = parseHtml(html);
      const m = mode ? mode.value : 'text';
      let result = '';
      if (m === 'text') {
        result = doc.body.innerText.replace(/\n{3,}/g, '\n\n').trim();
      } else if (m === 'md') {
        result = blocksToMarkdown(htmlToBlocks(doc));
      } else if (m === 'links') {
        result = Array.from(doc.querySelectorAll('a[href]')).map(a => a.getAttribute('href')).join('\n');
      } else if (m === 'images') {
        result = Array.from(doc.querySelectorAll('img[src]')).map(i => i.getAttribute('src')).join('\n');
      } else if (m === 'tables') {
        const table = doc.querySelector('table');
        if (!table) result = '没有找到表格';
        else {
          const rows = Array.from(table.querySelectorAll('tr')).map(tr =>
            Array.from(tr.querySelectorAll('th,td')).map(td => td.textContent.trim()));
          result = rows.map(r => r.map(c => /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c).join(',')).join('\n');
        }
      }
      outEl.textContent = result || '（空）';
    };

    if (runBtn) runBtn.addEventListener('click', run);
    if (mode) mode.addEventListener('change', run);
    if (copyBtn) copyBtn.addEventListener('click', async () => {
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(outEl.textContent);
        else await navigator.clipboard.writeText(outEl.textContent);
        toast('已复制', 'ok');
      } catch (_) { toast('复制失败', 'err'); }
    });
  }

  function init() {
    if (bound) return;
    bound = true;
    bindSubtabs();
    try { initMd(); } catch (e) { console.error('[文档工坊] Markdown', e); }
    try { initText2Doc(); } catch (e) { console.error('[文档工坊] 文本转 Word', e); }
    try { initHtmlExtract(); } catch (e) { console.error('[文档工坊] HTML', e); }
  }

  return { init, mdToHtmlDoc, buildDocx };
})();
