/* ============================================================
   模块：万能转换中心 · 本地转换引擎（ConvertCore）
   ------------------------------------------------------------
   纯计算层。不绑定任何界面元素，可在 Node 下单独跑单元测试
   （测试时把 JSZip 挂到 globalThis.__JSZip 即可）。
   全部算法均在本机完成，不发起任何网络请求。
   ============================================================ */
'use strict';

const ConvertCore = (() => {

  /* ============================================================
     0. 基础工具
     ============================================================ */
  const JSZipCtor = () =>
    (typeof JSZip !== 'undefined') ? JSZip
      : (globalThis.__JSZip || null);

  function zip() {
    const Z = JSZipCtor();
    if (!Z) throw new Error('JSZip 未加载，无法打包 Office 文件');
    return new Z();
  }

  /** XML 文本转义 */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  /** XML 文本反转义 */
  function unesc(s) {
    return String(s == null ? '' : s)
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d))
      .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&amp;/g, '&');
  }

  const enc = (s) => new TextEncoder().encode(s);

  /** 统一把 File / Blob / ArrayBuffer / Uint8Array / base64 转成 Uint8Array */
  async function toBytes(input) {
    if (!input) return new Uint8Array(0);
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof input.arrayBuffer === 'function') return new Uint8Array(await input.arrayBuffer());
    if (typeof input === 'string') return dataUrlToBytes(input);
    throw new Error('无法识别的数据来源');
  }
  function dataUrlToBytes(dataUrl) {
    const i = dataUrl.indexOf(',');
    const meta = dataUrl.slice(0, i), body = dataUrl.slice(i + 1);
    if (/;base64/i.test(meta)) {
      const bin = atob(body);
      const out = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
      return out;
    }
    return enc(decodeURIComponent(body));
  }
  function bytesToBlob(bytes, mime) {
    return new Blob([bytes], { type: mime || 'application/octet-stream' });
  }

  /* ============================================================
     1. DOCX 生成（最小 OOXML，Word / WPS / LibreOffice 均可打开）
     ============================================================ */

  /** 排版单位：A4 纵向 11906×16838 twips，左右各 1134 twips 页边距 */
  const DOCX = {
    pageW: 11906, pageH: 16838, margin: 1134,
    get contentPt() { return (this.pageW - this.margin * 2) / 20; },
    get contentEmu() { return Math.round(this.contentPt * 12700); }
  };

  const FONT_ASCII = 'Times New Roman';
  const FONT_EA = '宋体';
  const FONT_EA_HEAD = '黑体';

  function rPrXml(o) {
    o = o || {};
    const r = [];
    // 西文 / 中文分别指定字体，避免中文在 Word 里变成宋体小字
    r.push(`<w:rFonts w:ascii="${o.ascii || FONT_ASCII}" w:hAnsi="${o.ascii || FONT_ASCII}" w:eastAsia="${o.eastAsia || FONT_EA}"/>`);
    if (o.bold) r.push('<w:b/><w:bCs/>');
    if (o.italic) r.push('<w:i/><w:iCs/>');
    if (o.color) r.push(`<w:color w:val="${String(o.color).replace('#', '').toUpperCase()}"/>`);
    if (o.sizePt) {
      const half = Math.round(o.sizePt * 2);
      r.push(`<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`);
    }
    if (o.underline) r.push('<w:u w:val="single"/>');
    if (o.highlight) r.push('<w:highlight w:val="yellow"/>');
    return '<w:rPr>' + r.join('') + '</w:rPr>';
  }

  function pPrXml(o, extra) {
    o = o || {};
    const p = [];
    if (o.style) p.push(`<w:pStyle w:val="${o.style}"/>`);
    if (o.align && o.align !== 'left') {
      p.push(`<w:jc w:val="${o.align === 'center' ? 'center' : o.align === 'right' ? 'right' : 'both'}"/>`);
    }
    if (o.indentTwips) p.push(`<w:ind w:left="${o.indentTwips}"/>`);
    if (o.list) p.push('<w:ind w:left="420" w:hanging="360"/>');
    const before = o.spaceBefore == null ? 60 : o.spaceBefore;
    const after = o.spaceAfter == null ? 60 : o.spaceAfter;
    p.push(`<w:spacing w:before="${before}" w:after="${after}" w:line="${o.line || 300}" w:lineRule="auto"/>`);
    if (extra) p.push(extra);
    return '<w:pPr>' + p.join('') + '</w:pPr>';
  }

  function runXml(text, style) {
    const t = String(text == null ? '' : text);
    if (!t) return `<w:r>${rPrXml(style)}<w:t xml:space="preserve"></w:t></w:r>`;
    return `<w:r>${rPrXml(style)}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
  }

  /** 把一段文字里的 \n 拆成多个 run（用 <w:br/> 换行，保持在同一个段落里） */
  function runsXml(text, style) {
    const parts = String(text == null ? '' : text).split('\n');
    return parts.map((p, i) =>
      (i ? `<w:r>${rPrXml(style)}<w:br/></w:r>` : '') + runXml(p, style)
    ).join('');
  }

  let _docPrId = 1;
  function imageParagraph(relId, cx, cy, name) {
    const id = _docPrId++;
    return `<w:p>${pPrXml({ align: 'center', spaceBefore: 60, spaceAfter: 60 })}
<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">
<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>
<wp:docPr id="${id}" name="Picture ${id}" descr="${esc(name || '')}"/>
<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>
<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
<pic:nvPicPr><pic:cNvPr id="${id}" name="${esc(name || ('image' + id))}"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  }

  function tableXml(rows, opts) {
    opts = opts || {};
    const cols = Math.max(1, ...rows.map(r => r.length));
    const totalTw = DOCX.pageW - DOCX.margin * 2;
    const colW = Math.floor(totalTw / cols);
    const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map(s => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('');
    const out = [`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${totalTw}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${colW}"/>`).join('')}</w:tblGrid>`];
    rows.forEach((row, ri) => {
      const cells = [];
      for (let c = 0; c < cols; c++) {
        const v = row[c] == null ? '' : String(row[c]);
        const isHead = opts.header && ri === 0;
        // 注意：单元格内容必须是块级元素，必须包在 <w:p> 里，否则 Word 会认为文档损坏
        cells.push(`<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/>${isHead ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}</w:tcPr><w:p>${pPrXml({ spaceBefore: 0, spaceAfter: 0, line: 260 })}${runsXml(v, { bold: isHead, sizePt: opts.sizePt || 10.5 })}</w:p></w:tc>`);
      }
      out.push('<w:tr>' + (opts.header && ri === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : '') + cells.join('') + '</w:tr>');
    });
    out.push('</w:tbl>');
    return out.join('');
  }

  function stylesXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT_ASCII}" w:hAnsi="${FONT_ASCII}" w:eastAsia="${FONT_EA}" w:cs="${FONT_ASCII}"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${[1, 2, 3, 4].map(n => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/><w:spacing w:before="${n === 1 ? 240 : 180}" w:after="120" w:line="280" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:eastAsia="${FONT_EA_HEAD}"/><w:b/><w:sz w:val="${[40, 34, 30, 26][n - 1]}"/><w:szCs w:val="${[40, 34, 30, 26][n - 1]}"/></w:rPr></w:style>`).join('')}
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:left w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:right w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="808080"/></w:tblBorders></w:tblPr></w:style>
</w:styles>`;
  }

  /**
   * 生成 .docx
   * blocks: [{type:'h1..h4'|'p'|'img'|'table'|'pagebreak'|'hr', text, align, list, indent, rows, src, w, h}]
   */
  async function makeDocx(blocks, opts) {
    opts = opts || {};
    const z = zip();
    _docPrId = 1;
    const media = [];          // {name, bytes, ext}
    const rels = [];           // 图片关系
    const bodyParts = [];

    const head = { h1: { sizePt: 20, bold: true, ascii: 'Arial', eastAsia: FONT_EA_HEAD }, h2: { sizePt: 17, bold: true, ascii: 'Arial', eastAsia: FONT_EA_HEAD }, h3: { sizePt: 15, bold: true, ascii: 'Arial', eastAsia: FONT_EA_HEAD }, h4: { sizePt: 13, bold: true, ascii: 'Arial', eastAsia: FONT_EA_HEAD } };

    for (const b of (blocks || [])) {
      if (!b) continue;
      const type = b.type || 'p';
      if (type === 'pagebreak') { bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>'); continue; }
      if (type === 'hr') {
        bodyParts.push(`<w:p>${pPrXml({ spaceBefore: 80, spaceAfter: 80 })}<w:r><w:pict><v:rect xmlns:v="urn:schemas-microsoft-com:vml" style="width:0;height:1.5pt" strokecolor="#BBBBBB"/></w:pict></w:r></w:p>`);
        continue;
      }
      if (/^h[1-6]$/.test(type)) {
        const lvl = Math.min(4, parseInt(type.slice(1), 10));
        bodyParts.push(`<w:p>${pPrXml({ style: 'Heading' + lvl, align: b.align, spaceBefore: lvl === 1 ? 240 : 180, spaceAfter: 120, line: 280 })}${runsXml(b.text, head['h' + lvl])}</w:p>`);
        continue;
      }
      if (type === 'table') {
        bodyParts.push(tableXml(b.rows || [], { header: b.header !== false, sizePt: b.sizePt }));
        bodyParts.push(`<w:p>${pPrXml({ spaceBefore: 0, spaceAfter: 60 })}</w:p>`);
        continue;
      }
      if (type === 'img') {
        try {
          let bytes = await toBytes(b.src);
          let ext = (b.ext || 'png').toLowerCase();
          if (ext === 'jpg') ext = 'jpeg';
          if (/^data:image\/(\w+)/.test(b.src || '')) ext = RegExp.$1.toLowerCase();
          const name = `image${media.length + 1}.${ext === 'jpeg' ? 'jpg' : ext}`;
          media.push({ name, bytes, ext });
          const relId = 'rIdImg' + media.length;
          rels.push({ id: relId, target: `media/${name}` });
          // 计算显示尺寸（EMU）：按内容宽度等比缩放，1px = 9525 EMU
          const px = 9525;
          let cx = (b.w || 600) * px, cy = (b.h || 400) * px;
          const maxCx = DOCX.contentEmu;
          if (cx > maxCx) { const k = maxCx / cx; cx = maxCx; cy = Math.round(cy * k); }
          bodyParts.push(imageParagraph(relId, Math.round(cx), Math.round(cy), name));
        } catch (e) {
          bodyParts.push(`<w:p>${pPrXml({})}${runXml('（图片写入失败：' + e.message + '）', { italic: true })}</w:p>`);
        }
        continue;
      }
      // 普通段落
      const style = { sizePt: b.sizePt || 12, bold: !!b.bold, italic: !!b.italic, color: b.color };
      const text = b.list ? ('• ' + b.text) : b.text;
      bodyParts.push(`<w:p>${pPrXml({ align: b.align, indentTwips: b.indent, list: b.list, spaceBefore: b.spaceBefore, spaceAfter: b.spaceAfter })}${runsXml(text, style)}</w:p>`);
    }

    if (!bodyParts.length) bodyParts.push(`<w:p>${pPrXml({})}${runXml('（没有可写入的内容）', { color: '#999999' })}</w:p>`);

    const sectPr = `<w:sectPr><w:pgSz w:w="${DOCX.pageW}" w:h="${DOCX.pageH}"/><w:pgMar w:top="${DOCX.margin}" w:right="${DOCX.margin}" w:bottom="${DOCX.margin}" w:left="${DOCX.margin}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:v="urn:schemas-microsoft-com:vml"><w:body>${bodyParts.join('')}${sectPr}</w:body></w:document>`;

    const imgDefaults = media.map(m => `<Default Extension="${m.ext}" ContentType="image/${m.ext === 'jpeg' ? 'jpeg' : m.ext}"/>`).join('');
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
${imgDefaults}
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

    const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
${rels.map(r => `<Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${r.target}"/>`).join('')}
</Relationships>`;

    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${esc(opts.title || '文档')}</dc:title><dc:creator>本地办公工具箱</dc:creator><cp:lastModifiedBy>本地办公工具箱</cp:lastModifiedBy>
<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`;
    const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
<Application>Local Office Toolbox</Application><AppVersion>1.0</AppVersion></Properties>`;

    z.file('[Content_Types].xml', contentTypes);
    z.folder('_rels').file('.rels', rootRels);
    z.folder('word').file('document.xml', documentXml).file('styles.xml', stylesXml());
    z.folder('word').folder('_rels').file('document.xml.rels', docRels);
    z.file('docProps/core.xml', core).file('docProps/app.xml', app);
    for (const m of media) z.folder('word').folder('media').file(m.name, m.bytes);

    const blob = await z.generateAsync({
      type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      compression: 'DEFLATE', compressionOptions: { level: 6 }
    });
    return blob;
  }

  /* ============================================================
     2. XLSX 生成（内联字符串，Excel / WPS / LibreOffice 通用）
     ============================================================ */
  function colName(n) {                     // 1 -> A, 27 -> AA
    let s = '';
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function sheetXml(rows, opts) {
    opts = opts || {};
    const widths = opts.colWidths || [];
    const cols = widths.length
      ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    const body = rows.map((row, ri) => {
      const cells = row.map((v, ci) => {
        const ref = colName(ci + 1) + (ri + 1);
        const isNum = (typeof v === 'number' && isFinite(v)) ||
          (typeof v === 'string' && v.trim() !== '' && /^-?\d+(\.\d+)?$/.test(v.trim()));
        if (isNum) return `<c r="${ref}"><v>${typeof v === 'number' ? v : v.trim()}</v></c>`;
        const text = v == null ? '' : String(v);
        if (!text) return `<c r="${ref}"/>`;
        const style = (opts.header && ri === 0) ? ' s="1"' : '';
        return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
      }).join('');
      const h = opts.rowHeights && opts.rowHeights[ri] ? ` ht="${opts.rowHeights[ri]}" customHeight="1"` : '';
      return `<row r="${ri + 1}"${h}>${cells}</row>`;
    }).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${body}</sheetData></worksheet>`;
  }

  /**
   * 生成 .xlsx
   * sheets: [{name, rows:[[cell,...]], colWidths?:[], header?:bool}]
   */
  async function makeXlsx(sheets, opts) {
    opts = opts || {};
    if (!sheets || !sheets.length) sheets = [{ name: 'Sheet1', rows: [['（无内容）']] }];
    const z = zip();
    const used = {};
    const safeName = (n, i) => {
      let s = String(n || ('Sheet' + (i + 1))).replace(/[\\\/\?\*\[\]:]/g, '_').slice(0, 31) || ('Sheet' + (i + 1));
      let k = 1, base = s;
      while (used[s]) { s = (base + '_' + (++k)).slice(0, 31); }
      used[s] = 1;
      return s;
    };
    const names = sheets.map((s, i) => safeName(s.name, i));

    const sheetFiles = sheets.map((s, i) => ({ path: `xl/worksheets/sheet${i + 1}.xml`, xml: sheetXml(s.rows || [], { header: s.header !== false, colWidths: s.colWidths }) }));

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

    const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;

    const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}
<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${esc(opts.title || '表格')}</dc:title><dc:creator>本地办公工具箱</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
    const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Local Office Toolbox</Application></Properties>`;

    z.file('[Content_Types].xml', contentTypes);
    z.folder('_rels').file('.rels', rootRels);
    z.folder('xl').file('workbook.xml', workbook).file('styles.xml', styles);
    z.folder('xl').folder('_rels').file('workbook.xml.rels', wbRels);
    for (const f of sheetFiles) z.file(f.path, f.xml);
    z.file('docProps/core.xml', core).file('docProps/app.xml', app);

    return await z.generateAsync({
      type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      compression: 'DEFLATE', compressionOptions: { level: 6 }
    });
  }

  /* ============================================================
     3. DOCX / XLSX 读取（正则解析 OOXML，浏览器与 Node 均可用）
     ============================================================ */
  async function unzip(input) {
    const bytes = await toBytes(input);
    const Z = JSZipCtor();
    if (!Z) throw new Error('JSZip 未加载');
    return await Z.loadAsync(bytes);
  }
  async function zipText(z, path) {
    const f = z.file(path);
    if (!f) return null;
    return await f.async('string');
  }
  function allMatches(str, re) {
    const out = []; let m;
    re.lastIndex = 0;
    while ((m = re.exec(str)) !== null) { out.push(m); if (!re.global) break; }
    return out;
  }
  function attr(tag, name) {
    const m = tag.match(new RegExp(name.replace(':', '\\:') + '\\s*=\\s*"([^"]*)"'));
    return m ? unesc(m[1]) : null;
  }

  /** 读取 .docx → blocks（含图片位置还原） */
  async function readDocx(input) {
    const z = await unzip(input);
    let xml = await zipText(z, 'word/document.xml');
    if (!xml) {
      const names = Object.keys(z.files).filter(n => /^word\/document\d*\.xml$/.test(n));
      if (names.length) xml = await zipText(z, names[0]);
    }
    if (!xml) throw new Error('这不是有效的 .docx 文件（缺少 word/document.xml）');

    // 图片关系：rIdN -> word/media/xxx
    const relsXml = (await zipText(z, 'word/_rels/document.xml.rels')) || '';
    const imgRel = {};
    allMatches(relsXml, /<Relationship\b[^>]*\/?>/g).forEach(m => {
      const id = attr(m[0], 'Id'), t = attr(m[0], 'Target'), type = attr(m[0], 'Type') || '';
      if (id && t && /image/i.test(type)) {
        imgRel[id] = 'word/' + t.replace(/^\.\//, '').replace(/^\//, '');
      }
    });

    const blocks = [];
    const pendingImgs = [];   // 需要异步取字节的图片占位

    // 先把表格抽出来（并从正文里剔除，避免重复解析）
    const tables = [];
    xml = xml.replace(/<w:tbl(?:\s[^>]*)?>[\s\S]*?<\/w:tbl>/g, (tbl) => {
      const rows = [];
      allMatches(tbl, /<w:tr(?:\s[^>]*)?>[\s\S]*?<\/w:tr>/g).forEach(tr => {
        const cells = [];
        allMatches(tr[0], /<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/g).forEach(tc => {
          const txt = allMatches(tc[0], /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g).map(m => unesc(m[1])).join('');
          cells.push(txt.replace(/\s+/g, ' ').trim());
        });
        if (cells.some(c => c !== '')) rows.push(cells);
      });
      if (rows.length) tables.push({ type: 'table', header: true, rows });
      return '\u0000TBL' + (tables.length - 1) + '\u0000';
    });

    const bodyMatch = xml.match(/<w:body>([\s\S]*)<\/w:body>/);
    const body = bodyMatch ? bodyMatch[1] : xml;

    const chunkRe = /<w:p(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:p>)|<w:br\s+w:type="page"\s*\/>|\u0000TBL(\d+)\u0000/g;
    allMatches(body, chunkRe).forEach(m => {
      const chunk = m[0];
      if (chunk.startsWith('\u0000TBL')) { blocks.push(tables[+m[1]]); return; }
      if (chunk.startsWith('<w:br')) { blocks.push({ type: 'pagebreak' }); return; }

      const pPr = (chunk.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/) || [, ''])[1];
      // 按出现顺序收集文字与换行（<w:br/> 普通换行、<w:br w:type="page"/> 分页）
      const parts = [];
      const innerRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br(?:\s[^>]*)?\/>/g;
      let im;
      while ((im = innerRe.exec(chunk))) {
        if (im[1] !== undefined) parts.push(unesc(im[1]));
        else parts.push(/w:type="page"/.test(im[0]) ? '\f' : '\n');
      }
      const joined = parts.join('');
      const embeds = allMatches(chunk, /<a:blip[^>]*r:(?:embed|link)="([^"]+)"/g).map(x => x[1]);
      const extents = allMatches(chunk, /<wp:extent[^>]*cx="(\d+)"[^>]*cy="(\d+)"/g).map(x => [+x[1], +x[2]]);

      if (embeds.length) {
        embeds.forEach((rid, bi) => {
          const path = imgRel[rid];
          const ex = extents[bi] || extents[0];
          const idx = pendingImgs.push({ path, cx: ex ? ex[0] : 0, cy: ex ? ex[1] : 0 }) - 1;
          blocks.push({ type: '__img', idx });
        });
      }

      // 分页符：整段只有分页 → 一个 pagebreak；段落中间有分页 → 拆成两段
      const text = joined.replace(/\f/g, '');
      if (/\f/.test(joined)) {
        const segs = joined.split('\f');
        segs.forEach((seg, si) => {
          if (si > 0) blocks.push({ type: 'pagebreak' });
          if (seg.trim()) blocks.push({ type: 'p', text: seg.trim() });
        });
        return;
      }
      if (!text.trim()) return;

      const styleVal = (pPr.match(/<w:pStyle w:val="([^"]*)"/) || [, ''])[1];
      let type = 'p';
      const hm = styleVal.match(/(?:Heading|标题)\s*([1-6])/i);
      if (hm) type = 'h' + Math.min(6, +hm[1]);
      else if (/^(Title|Subtitle)$/i.test(styleVal)) type = 'h1';

      const szM = pPr.match(/<w:sz w:val="(\d+)"/) || chunk.match(/<w:sz w:val="(\d+)"/);
      const szPt = szM ? +szM[1] / 2 : null;
      const bold = /<w:b\/>|<w:b\s+w:val="(?:1|true)"/.test(chunk);
      if (type === 'p' && bold && szPt && szPt >= 15) type = 'h3';
      if (type === 'p' && szPt && szPt >= 20) type = 'h2';

      const jc = (pPr.match(/<w:jc w:val="([^"]*)"/) || [, ''])[1];
      const align = jc === 'center' ? 'center' : (jc === 'right' ? 'right' : undefined);
      const isList = /<w:numPr>/.test(pPr) || /^[•·▪\u2022\u25cf]\s*/.test(text);

      blocks.push({ type, text: text.replace(/\u0000/g, ''), align, bold: bold && type === 'p', list: isList, sizePt: szPt });
    });

    // 解析图片字节
    let imgCount = 0;
    for (const b of blocks) {
      if (b.type !== '__img') continue;
      const p = pendingImgs[b.idx];
      try {
        const f = p.path ? z.file(p.path) : null;
        if (!f) throw new Error('媒体文件缺失');
        const bytes = await f.async('uint8array');
        const ext = (p.path.split('.').pop() || 'png').toLowerCase();
        const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', emf: 'image/emf', wmf: 'image/wmf', tiff: 'image/tiff' }[ext] || 'image/png';
        b.type = 'img';
        b.src = bytes;
        b.mime = mime;
        // EMU → px（1px = 9525 EMU），再按 96dpi→150dpi 折算排版尺寸
        if (p.cx) { b.w = Math.round(p.cx / 9525); b.h = Math.round(p.cy / 9525); }
        imgCount++;
      } catch (_) {
        b.type = 'p';
        b.text = '（这里有一张图片，未能解析）';
        b.italic = true;
      }
    }
    for (let i = blocks.length - 1; i >= 0; i--) if (blocks[i].type === '__img') blocks.splice(i, 1);

    const mediaAll = Object.keys(z.files).filter(n => /^word\/media\//.test(n));
    return { blocks, images: mediaAll, hasImages: mediaAll.length > 0, parsedImages: imgCount };
  }

  /** 读取 .xlsx / .csv → sheets */
  async function readXlsx(input, filename) {
    if (/\.csv$/i.test(filename || '')) {
      const bytes = await toBytes(input);
      let text = new TextDecoder('utf-8').decode(bytes);
      if (/^\uFEFF/.test(text)) text = text.slice(1);
      return { sheets: [{ name: 'Sheet1', rows: parseCsv(text), header: false }] };
    }
    const z = await unzip(input);
    const wbXml = await zipText(z, 'xl/workbook.xml');
    if (!wbXml) throw new Error('这不是有效的 .xlsx 文件（缺少 xl/workbook.xml）');

    const relsXml = (await zipText(z, 'xl/_rels/workbook.xml.rels')) || '';
    const relMap = {};
    allMatches(relsXml, /<Relationship\b[^>]*\/?>/g).forEach(m => {
      const id = attr(m[0], 'Id'), t = attr(m[0], 'Target');
      if (id && t) relMap[id] = t.replace(/^\/?xl\//, '').replace(/^\//, '');
    });

    let shared = [];
    const ssXml = await zipText(z, 'xl/sharedStrings.xml');
    if (ssXml) {
      allMatches(ssXml, /<si>([\s\S]*?)<\/si>/g).forEach(si => {
        shared.push(allMatches(si[1], /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g).map(x => unesc(x[1])).join(''));
      });
    }

    const sheets = [];
    const sheetTags = allMatches(wbXml, /<sheet\b[^>]*\/?>/g);
    for (let i = 0; i < sheetTags.length; i++) {
      const tag = sheetTags[i][0];
      const name = attr(tag, 'name') || ('Sheet' + (i + 1));
      const rid = attr(tag, 'r:id') || attr(tag, 'id');
      let path = relMap[rid] || ('worksheets/sheet' + (i + 1) + '.xml');
      if (!/^xl\//.test(path)) path = 'xl/' + path.replace(/^\.\//, '');
      const sXml = await zipText(z, path);
      if (!sXml) { sheets.push({ name, rows: [], header: false }); continue; }

      const rows = [];
      allMatches(sXml, /<row\b[^>]*>[\s\S]*?<\/row>|<row\b[^>]*\/>/g).forEach(rm => {
        const cells = [];
        allMatches(rm[0], /<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g).forEach(cm => {
          const cTag = cm[0].match(/<c\b[^>]*>/)[0];
          const ref = attr(cTag, 'r');
          const t = attr(cTag, 't');
          let value = '';
          if (t === 'inlineStr') {
            value = allMatches(cm[0], /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g).map(x => unesc(x[1])).join('');
          } else {
            const vm = cm[0].match(/<v>([\s\S]*?)<\/v>/);
            const raw = vm ? unesc(vm[1]) : '';
            if (t === 's') value = shared[+raw] != null ? shared[+raw] : '';
            else if (t === 'str') value = raw;
            else value = raw;
          }
          let idx = cells.length;
          if (ref) {
            const lm = ref.match(/^([A-Z]+)/);
            if (lm) idx = colIndex(lm[1]);
          }
          cells[idx] = value;
        });
        if (cells.some(c => c != null && c !== '')) rows.push(cells.map(c => (c == null ? '' : c)));
      });
      sheets.push({ name, rows, header: false });
    }
    if (!sheets.length) sheets.push({ name: 'Sheet1', rows: [], header: false });
    return { sheets };
  }
  function colIndex(letters) {
    let n = 0;
    for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }
  /** 简易 CSV 解析（支持引号包裹与转义） */
  function parseCsv(text) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\r') { /* skip */ }
      else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  /* ============================================================
     4. 排版引擎：blocks → A4 画布页 → PDF / 图片
     ============================================================ */
  const PAGE = { w: 1240, h: 1754 };       // A4 @150dpi
  const PT2PX = 150 / 72;                  // 1pt = 2.0833px

  const FONT_BODY = '"Times New Roman","SimSun","宋体",serif';
  const FONT_HEAD = '"Arial","Microsoft YaHei","PingFang SC","Heiti SC",sans-serif';

  function wrapText(ctx, text, maxW) {
    const lines = [];
    String(text == null ? '' : text).split('\n').forEach(para => {
      if (!para) { lines.push(''); return; }
      const tokens = para.match(/[A-Za-z0-9@#$%&'"()\[\]{}<>\/\\=+*~^`|:;,.!?_\-–—]+|\s+|[\s\S]/g) || [];
      let cur = '';
      for (const t of tokens) {
        if (!cur.length && /^\s+$/.test(t)) continue;
        const test = cur + t;
        if (ctx.measureText(test).width > maxW && cur.trim().length) { lines.push(cur.replace(/\s+$/, '')); cur = t.replace(/^\s+/, ''); }
        else cur = test;
      }
      if (cur.length) lines.push(cur.replace(/\s+$/, ''));
    });
    return lines;
  }

  /**
   * 把 blocks 排到 A4 画布上（含图片时需要 await）。
   * opts: {marginMm, fontPt, lineHeight, landscape}
   */
  async function layoutBlocks(blocks, opts) {
    opts = opts || {};
    const marginMm = opts.marginMm == null ? 20 : opts.marginMm;
    const margin = Math.round(marginMm / 25.4 * 150);
    const landscape = !!opts.landscape;
    const PW = landscape ? PAGE.h : PAGE.w;
    const PH = landscape ? PAGE.w : PAGE.h;
    const contentW = PW - margin * 2;
    const basePt = opts.fontPt || 12;
    const lh = opts.lineHeight || 1.55;

    const pages = [];
    let cv = null, ctx = null, y = 0;
    const newPage = () => { cv = document.createElement('canvas'); cv.width = PW; cv.height = PH; ctx = cv.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, PW, PH); ctx.textBaseline = 'alphabetic'; pages.push(cv); y = margin; };
    newPage();
    const bottom = PH - margin;

    const styleOf = (t) => {
      switch (t) {
        case 'h1': return { size: 20 * PT2PX, font: FONT_HEAD, weight: 'bold', spaceBefore: 10 * PT2PX, spaceAfter: 8 * PT2PX, rule: true };
        case 'h2': return { size: 16.5 * PT2PX, font: FONT_HEAD, weight: 'bold', spaceBefore: 9 * PT2PX, spaceAfter: 6 * PT2PX, rule: false };
        case 'h3': return { size: 14.5 * PT2PX, font: FONT_HEAD, weight: 'bold', spaceBefore: 8 * PT2PX, spaceAfter: 5 * PT2PX, rule: false };
        case 'h4': return { size: 13 * PT2PX, font: FONT_HEAD, weight: 'bold', spaceBefore: 6 * PT2PX, spaceAfter: 4 * PT2PX, rule: false };
        case 'h5': case 'h6': return { size: 12.5 * PT2PX, font: FONT_HEAD, weight: 'bold', spaceBefore: 6 * PT2PX, spaceAfter: 4 * PT2PX, rule: false };
        default: return { size: basePt * PT2PX, font: FONT_BODY, weight: 'normal', spaceBefore: 0, spaceAfter: 6 * PT2PX, rule: false };
      }
    };

    const drawTable = (b) => {
      const rows = (b.rows || []).filter(r => r && r.length);
      if (!rows.length) return;
      const cols = Math.max(...rows.map(r => r.length));
      const size = Math.max(8, Math.min(basePt - 1.5, 10.5)) * PT2PX;
      ctx.font = `${size}px ${FONT_BODY}`;
      // 列宽：按内容测量后归一化
      const raw = [];
      for (let c = 0; c < cols; c++) {
        let w = 0;
        rows.forEach(r => { w = Math.max(w, ctx.measureText(String(r[c] == null ? '' : r[c])).width); });
        raw.push(Math.min(w + 16, contentW * 0.6));
      }
      const sum = raw.reduce((a, b2) => a + b2, 0) || 1;
      const widths = raw.map(w => Math.max(28, w / sum * contentW));
      const scale = contentW / widths.reduce((a, b2) => a + b2, 0);
      for (let i = 0; i < widths.length; i++) widths[i] *= scale;

      const padX = 6, padY = 5, lineH = size * 1.35;
      rows.forEach((row, ri) => {
        const wrapped = [];
        for (let c = 0; c < cols; c++) {
          ctx.font = `${ri === 0 && b.header !== false ? 'bold ' : ''}${size}px ${FONT_BODY}`;
          wrapped.push(wrapText(ctx, row[c] == null ? '' : String(row[c]), widths[c] - padX * 2));
        }
        const hgt = Math.max(lineH, ...wrapped.map(w => w.length * lineH)) + padY * 2;
        if (y + hgt > bottom) newPage();
        if (ri === 0 && b.header !== false) { ctx.fillStyle = '#f0f0f0'; ctx.fillRect(margin, y, contentW, hgt); }
        ctx.strokeStyle = '#999999'; ctx.lineWidth = 1;
        let x = margin;
        for (let c = 0; c < cols; c++) {
          ctx.strokeRect(x + 0.5, y + 0.5, widths[c], hgt);
          ctx.font = `${ri === 0 && b.header !== false ? 'bold ' : ''}${size}px ${FONT_BODY}`;
          ctx.fillStyle = '#111111';
          wrapped[c].forEach((ln, li) => ctx.fillText(ln, x + padX, y + padY + size * 0.95 + li * lineH));
          x += widths[c];
        }
        y += hgt;
      });
      y += 8;
    };

    const drawImage = async (b) => {
      const bytes = await toBytes(b.src);
      const mime = b.mime || (bytes[0] === 0x89 ? 'image/png' : 'image/jpeg');
      const blob = new Blob([bytes], { type: mime });
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('图片解码失败')); im.src = url; });
        let w, h;
        if (b.w && b.h) {
          // b.w / b.h 约定为 CSS px（96dpi 显示尺寸）→ 换算到 150dpi 画布像素
          const k = 150 / 96;
          w = b.w * k; h = b.h * k;
          if (w > contentW) { const s = contentW / w; w = contentW; h *= s; }
        } else {
          w = contentW; h = img.naturalHeight * (contentW / img.naturalWidth);
        }
        const maxH = bottom - margin;
        if (h > maxH) { const k2 = maxH / h; h = maxH; w = w * k2; }
        if (y + h > bottom) newPage();
        const x = b.align === 'left' ? margin : b.align === 'right' ? margin + contentW - w : margin + (contentW - w) / 2;
        ctx.drawImage(img, x, y, w, h);
        y += h + 6;
      } finally { URL.revokeObjectURL(url); }
    };

    for (const b of blocks) {
      if (!b) continue;
      if (b.type === 'pagebreak') { if (y > margin + 2) newPage(); continue; }
      if (b.type === 'hr') {
        if (y + 12 > bottom) newPage();
        ctx.strokeStyle = '#cccccc'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(margin, y + 6); ctx.lineTo(margin + contentW, y + 6); ctx.stroke();
        y += 14; continue;
      }
      if (b.type === 'table') { drawTable(b); continue; }
      if (b.type === 'img') { await drawImage(b); continue; }

      const st = styleOf(b.type || 'p');
      const size = (b.sizePt ? b.sizePt * PT2PX : st.size);
      const font = `${st.weight === 'bold' || b.bold ? 'bold ' : ''}${size}px ${st.font}`;
      ctx.font = font;
      const indent = b.indent ? b.indent * PT2PX : 0;
      const text = b.list ? '• ' + String(b.text || '').replace(/^[•·▪\u2022\u25cf]\s*/, '') : String(b.text == null ? '' : b.text);
      const lines = wrapText(ctx, text, contentW - indent);
      const lineH = size * lh;

      if (st.spaceBefore) {
        if (y + st.spaceBefore > bottom - lineH) newPage(); else y += st.spaceBefore;
      }
      if (b.type !== 'p' && y > margin + 4 && st.spaceBefore === 0) y += 4;

      for (const ln of lines) {
        if (y + lineH > bottom) {
          newPage(); ctx.font = font;
        }
        ctx.fillStyle = b.color || '#111111';
        let x = margin + indent;
        if (b.align === 'center') x = margin + (contentW - ctx.measureText(ln).width) / 2;
        else if (b.align === 'right') x = margin + contentW - ctx.measureText(ln).width;
        ctx.fillText(ln, x, y + size * 0.98);
        y += lineH;
      }
      y += st.spaceAfter;

      if (st.rule && y + 8 < bottom) {
        ctx.strokeStyle = '#bbbbbb'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(margin, y); ctx.lineTo(margin + contentW, y); ctx.stroke();
        y += 8;
      }
    }
    return pages;
  }

  /** 画布页 → PDF（可选 JPEG 压缩以减小体积） */
  async function pagesToPdf(canvases, opts) {
    opts = opts || {};
    const { PDFDocument } = (typeof PDFLib !== 'undefined' ? PDFLib : globalThis.__PDFLib) || {};
    if (!PDFDocument) throw new Error('pdf-lib 未加载');
    const doc = await PDFDocument.create();
    const fmt = opts.format || 'jpeg';
    const quality = opts.quality == null ? 0.85 : opts.quality;
    for (const cv of canvases) {
      let embed;
      if (fmt === 'png') {
        embed = await doc.embedPng(dataUrlToBytes(cv.toDataURL('image/png')));
      } else {
        embed = await doc.embedJpg(dataUrlToBytes(cv.toDataURL('image/jpeg', quality)));
      }
      // 画布按 150dpi 排版，1px = 72/150 pt；页面尺寸直接取画布，纵横比永远正确
      const pw = opts.pageWidth || cv.width * (72 / 150);
      const ph = opts.pageHeight || cv.height * (72 / 150);
      const page = doc.addPage([pw, ph]);
      const k = Math.min(pw / cv.width, ph / cv.height);
      const w = cv.width * k, h = cv.height * k;
      page.drawImage(embed, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    }
    const out = await doc.save();
    return bytesToBlob(out, 'application/pdf');
  }

  /** 多张图片 → PDF（每图一页，自动缩放，支持"跟随图片尺寸"） */
  async function imagesToPdf(items, opts) {
    opts = opts || {};
    const { PDFDocument } = (typeof PDFLib !== 'undefined' ? PDFLib : globalThis.__PDFLib) || {};
    if (!PDFDocument) throw new Error('pdf-lib 未加载');
    const doc = await PDFDocument.create();
    for (const it of items) {
      const cv = await toJpegCanvas(it.canvas || it.image || it.bytes, it);
      const bytes = dataUrlToBytes(cv.toDataURL('image/jpeg', opts.quality == null ? 0.9 : opts.quality));
      const embed = await doc.embedJpg(bytes);
      let pw, ph;
      if (opts.pageSize === 'fit' || !opts.pageSize) { pw = cv.width * 0.75; ph = cv.height * 0.75; }
      else if (opts.pageSize === 'a4l') { pw = 841.89; ph = 595.28; }
      else { pw = 595.28; ph = 841.89; }
      const page = doc.addPage([pw, ph]);
      const m = (opts.marginMm || 0) / 25.4 * 72;
      const availW = pw - m * 2, availH = ph - m * 2;
      const k = Math.min(availW / embed.width, availH / embed.height);
      const w = embed.width * k, h = embed.height * k;
      page.drawImage(embed, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    }
    const out = await doc.save();
    return bytesToBlob(out, 'application/pdf');
  }

  /** 任意图片 → 白底 JPEG 画布（顺带统一处理透明与尺寸） */
  async function toJpegCanvas(src, opts) {
    opts = opts || {};
    let cv;
    if (src instanceof HTMLCanvasElement) cv = src;
    else {
      let blob, url;
      if (typeof src === 'string') url = src;
      else { blob = (src instanceof Blob) ? src : new Blob([await toBytes(src)]); url = URL.createObjectURL(blob); }
      try {
        const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('图片解码失败')); im.src = url; });
        cv = document.createElement('canvas');
        cv.width = img.naturalWidth; cv.height = img.naturalHeight;
        const c = cv.getContext('2d');
        c.fillStyle = opts.bg || '#ffffff'; c.fillRect(0, 0, cv.width, cv.height);
        c.drawImage(img, 0, 0);
      } finally { if (blob) URL.revokeObjectURL(url); }
    }
    return cv;
  }

  /* ============================================================
     5. PDF 读取（PDF.js）
     ============================================================ */
  function pdfjs() {
    const L = (typeof pdfjsLib !== 'undefined') ? pdfjsLib : globalThis.pdfjsLib;
    if (!L) throw new Error('PDF.js 未加载，PDF 相关功能不可用');
    return L;
  }
  const PDF_OPTS = { cMapUrl: 'libs/cmaps/', cMapPacked: true, standardFontDataUrl: 'libs/standard_fonts/' };

  async function openPdf(input) {
    const bytes = await toBytes(input);
    const task = pdfjs().getDocument(Object.assign({ data: bytes }, PDF_OPTS));
    return await task.promise;
  }

  async function pdfPageToCanvas(pdf, n, scale) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: scale || 2 });
    const cv = document.createElement('canvas');
    cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return cv;
  }

  /**
   * 取一页的文本行：{lines:[{text, y, x, size, cells:[{x,w,text}]}], width, height}
   */
  async function pdfPageLines(pdf, n) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const raw = [];
    for (const it of tc.items) {
      if (typeof it.str !== 'string') continue;
      const t = it.transform;
      raw.push({
        str: it.str,
        x: t[4],
        y: Math.round(t[5]),
        size: Math.abs(it.height || t[3] || 12),
        w: it.width || 0
      });
    }
    // 按 y 聚行
    const groups = [];
    raw.sort((a, b) => b.y - a.y || a.x - b.x);
    for (const it of raw) {
      let g = groups.find(g2 => Math.abs(g2.y - it.y) <= 3.2);
      if (!g) { g = { y: it.y, items: [] }; groups.push(g); }
      g.items.push(it);
    }
    const lines = groups
      .sort((a, b) => b.y - a.y)
      .map(g => {
        g.items.sort((a, b) => a.x - b.x);
        let text = '', prev = null;
        const cells = [];
        for (const p of g.items) {
          if (prev && p.x - (prev.x + prev.w) > 1.6 && text && !/\s$/.test(text) && !/^\s/.test(p.str)) text += ' ';
          text += p.str;
          cells.push({ x: p.x, w: p.w, text: p.str });
          prev = p;
        }
        const size = g.items.reduce((a, b) => a + b.size, 0) / g.items.length;
        return { text: text.replace(/\s+$/, ''), y: g.y, x: g.items[0].x, size, cells };
      })
      .filter(l => l.text.trim() !== '');
    return { lines, width: vp.width, height: vp.height };
  }

  const CHAPTER_RE = /^\s*(第[一二三四五六七八九十百零〇\d]+[章节讲部分篇]|Chapter\s+\d+|\d+(\.\d+){0,2}\s+\S)/;
  const BULLET_RE = /^\s*([•·▪◦‣∙\u2022\u25cf\u25cb\u25a0\u25aa\-–—*]|\(?\d+[\.\)、]|[（(][一二三四五六七八九十\d]+[)）]|[①-⑳])\s*/;

  /** PDF → docx blocks（文字版，自动识别标题/列表/分页） */
  async function pdfToBlocks(input, onProgress) {
    const pdf = await openPdf(input);
    const blocks = [];
    const n = pdf.numPages;
    let totalChars = 0;
    const allLines = [];
    for (let p = 1; p <= n; p++) {
      const { lines } = await pdfPageLines(pdf, p);
      allLines.push(lines);
      totalChars += lines.reduce((a, l) => a + l.text.length, 0);
      if (onProgress) onProgress(p / n);
      await new Promise(r => setTimeout(r, 0));
    }
    // 正文基准字号 = 出现最多的字号区间
    const sizeHist = {};
    allLines.flat().forEach(l => { const k = Math.round(l.size * 2) / 2; sizeHist[k] = (sizeHist[k] || 0) + 1; });
    const bodySize = +Object.keys(sizeHist).sort((a, b) => sizeHist[b] - sizeHist[a])[0] || 12;

    allLines.forEach((lines, pi) => {
      if (pi > 0) blocks.push({ type: 'pagebreak' });
      lines.forEach(l => {
        const t = l.text.trim();
        if (!t) return;
        let type = 'p', align, list = false;
        const isBig = l.size >= bodySize * 1.18;
        const short = t.length <= 40;
        if (isBig && (short || CHAPTER_RE.test(t)) && t.length <= 60) {
          const ratio = l.size / bodySize;
          type = ratio >= 1.6 ? 'h1' : ratio >= 1.35 ? 'h2' : 'h3';
          if (Math.abs(l.x - 60) < 400 && l.x > 0) align = undefined;
        } else if (CHAPTER_RE.test(t) && short) {
          type = 'h2';
        }
        const m = t.match(BULLET_RE);
        if (type === 'p' && m && t.length < 200) { list = true; }
        // 居中判断：整行起点明显偏右且在页面中部
        blocks.push({ type, text: list ? t.replace(BULLET_RE, '') : t, list, align });
      });
    });
    await pdf.destroy();
    return { blocks, pages: n, chars: totalChars, bodySize };
  }

  /** PDF 每页文字 → 表格数据（按 x 间隙切列） */
  function linesToTable(lines, gapFactor) {
    const gf = gapFactor == null ? 1.6 : gapFactor;
    const rows = [];
    lines.forEach(l => {
      const cells = [];
      let buf = '', prev = null;
      const items = (l.cells || [{ x: l.x, w: 0, text: l.text }]);
      // 计算本行平均字符宽度用于判断列间隙
      let sumW = 0, sumC = 0;
      items.forEach(i => { sumW += i.w; sumC += Math.max(1, i.text.length); });
      const avg = sumC ? sumW / sumC : 6;
      items.forEach(i => {
        if (prev) {
          const gap = i.x - (prev.x + prev.w);
          const endsSpace = /\s$/.test(buf) || /^\s/.test(i.text);
          if (gap > avg * gf || endsSpace) { cells.push(buf.replace(/\s+/g, ' ').trim()); buf = ''; }
        }
        buf += i.text;
        prev = i;
      });
      cells.push(buf.replace(/\s+/g, ' ').trim());
      if (cells.some(c => c !== '')) rows.push(cells);
    });
    return rows;
  }

  async function pdfToTableSheets(input, onProgress) {
    const pdf = await openPdf(input);
    const sheets = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const { lines } = await pdfPageLines(pdf, p);
      const rows = linesToTable(lines, 1.6);
      sheets.push({ name: '第' + p + '页', rows, header: false });
      if (onProgress) onProgress(p / pdf.numPages);
      await new Promise(r => setTimeout(r, 0));
    }
    await pdf.destroy();
    return sheets;
  }

  /* ============================================================
     6. 图像算法（全部基于 ImageData，纯本地）
     ============================================================ */

  /** Otsu 自动阈值（平坦谷底时取谷底中点，更接近肉眼分界） */
  function otsuThreshold(gray) {
    const hist = new Array(256).fill(0);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length;
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = -1, bestStart = -1, bestEnd = -1;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; bestStart = bestEnd = t; }
      else if (between === best && bestStart >= 0) { bestEnd = t; }
    }
    if (bestStart < 0) return 128;
    return Math.round((bestStart + bestEnd) / 2);
  }
  function toGray(data) {
    const g = new Uint8Array(data.length / 4);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      g[p] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000 | 0;
    }
    return g;
  }

  /**
   * 去水印：把"浅色"的内容压成白，同时把暗色内容拉黑（相当于自动色阶 + 阈值）
   * opts: {mode:'light'|'normal'|'strong', colorToo:bool, outGray:bool, threshold:0-255}
   */
  function removeWatermark(imageData, opts) {
    opts = opts || {};
    const d = imageData.data;
    const gray = toGray(d);
    const auto = otsuThreshold(gray);
    const strengthK = { light: 1.15, normal: 1.0, strong: 0.85 }[opts.mode || 'normal'];
    // 阈值：低于 T 视为内容，高于 T 视为背景（含水印）
    const T = opts.threshold != null ? opts.threshold : Math.min(235, Math.max(120, Math.round(auto * strengthK)));
    const black = Math.max(0, Math.min(90, T * 0.45));
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) {
      if (v > T) lut[v] = 255;
      else lut[v] = Math.max(0, Math.min(255, Math.round((v - black) * 255 / (T - black))));
    }
    const removeColor = opts.colorToo !== false;
    // 彩色水印（红章/彩色印章式水印）：饱和且不算太暗的像素直接抹白
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const sat = mx === 0 ? 0 : (mx - mn) / mx;
      const lum = (r * 299 + g * 587 + b * 114) / 1000;
      let out;
      if (removeColor && sat > 0.18 && lum > 90 && lum < T + 20) out = 255;
      else out = lut[(lum | 0)] != null ? lut[lum | 0] : 255;
      if (opts.outGray === false) {
        // 保留颜色：按亮度比例缩放
        const k = lum > 0 ? out / lum : 1;
        d[i] = Math.min(255, r * k); d[i + 1] = Math.min(255, g * k); d[i + 2] = Math.min(255, b * k);
      } else {
        d[i] = d[i + 1] = d[i + 2] = out;
      }
      d[i + 3] = 255;
    }
    return { threshold: T, otsu: auto };
  }

  /**
   * 去手写：按墨迹颜色识别手写笔迹（蓝/红/绿），用周围纸张底色替换
   * opts: {colors:['blue','red','green'], strength:0-100, pickPencil:bool}
   */
  function removeHandwriting(imageData, opts) {
    opts = opts || {};
    const W = imageData.width, H = imageData.height;
    const d = imageData.data;
    const colors = opts.colors || ['blue', 'red', 'green'];
    const strength = opts.strength == null ? 60 : opts.strength;   // 越大越激进
    const satMin = 0.34 - strength / 100 * 0.22;                   // 0.34 → 0.12
    const diffMin = 26 - strength / 100 * 16;                      // 26 → 10
    const mask = new Uint8Array(W * H);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const sat = mx === 0 ? 0 : (mx - mn) / mx;
        let hit = false;
        if (sat >= satMin) {
          if (colors.includes('blue') && b - Math.max(r, g) >= diffMin) hit = true;
          else if (colors.includes('red') && r - Math.max(g, b) >= diffMin) hit = true;
          else if (colors.includes('green') && g - Math.max(r, b) >= diffMin) hit = true;
          else if (colors.includes('purple') && (r - g) >= diffMin && (b - g) >= diffMin) hit = true;
        }
        if (!hit && opts.pickPencil) {
          // 浅灰铅笔字：亮度中等偏亮且不是纯黑印刷体
          const lum = (r * 299 + g * 587 + b * 114) / 1000;
          if (lum > 120 && lum < 210 && sat < 0.12) hit = true;
        }
        if (hit) mask[y * W + x] = 1;
      }
    }
    return fillMaskWithPaper(imageData, mask, { radius: Math.round(2 + strength / 25) });
  }

  /** 用掩膜周边"纸张像素"填充掩膜区域（保持纸张底色与噪点感） */
  function fillMaskWithPaper(imageData, mask, opts) {
    opts = opts || {};
    const W = imageData.width, H = imageData.height, d = imageData.data;
    const radius = Math.max(1, Math.min(6, opts.radius || 3));
    // 先膨胀一圈，避免留下描边
    const grown = new Uint8Array(mask);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!mask[y * W + x]) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < W && ny < H) grown[ny * W + nx] = 1;
      }
    }
    const out = new Uint8ClampedArray(d);
    let removed = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!grown[y * W + x]) continue;
        removed++;
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          const ny = y + dy; if (ny < 0 || ny >= H) continue;
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = x + dx; if (nx < 0 || nx >= W) continue;
            if (grown[ny * W + nx]) continue;
            const j = (ny * W + nx) * 4;
            // 纸张像素：偏亮的优先（避免把邻近黑字当成底色）
            const lum = (d[j] * 299 + d[j + 1] * 587 + d[j + 2] * 114) / 1000;
            const w = lum > 150 ? 2 : 0.4;
            r += d[j] * w; g += d[j + 1] * w; b += d[j + 2] * w; n += w;
          }
        }
        const i = (y * W + x) * 4;
        if (n > 0) {
          out[i] = r / n; out[i + 1] = g / n; out[i + 2] = b / n;
        } else {
          out[i] = out[i + 1] = out[i + 2] = 255;
        }
        out[i + 3] = 255;
      }
    }
    return { imageData: new ImageData(out, W, H), removed };
  }

  /**
   * 智能消除（内容感知填充）
   * mode 'smooth': 邻域加权平均，适合纯色/纸张背景
   * mode 'texture': 块匹配（PatchMatch 简化版），适合有纹理的照片
   */
  function inpaint(imageData, mask, opts) {
    opts = opts || {};
    const mode = opts.mode || 'smooth';
    const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    const res = mode === 'texture' ? inpaintTexture(imageData, mask, opts) : inpaintSmooth(imageData, mask, opts);
    const t1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    return { imageData: res, ms: Math.round(t1 - t0) };
  }

  /**
   * 平滑填充：由掩膜边界向内部逐层推进。
   * 每一轮只用"已经确定"的像素做加权平均（越亮权重越高，避免把邻近的深色文字糊进来），
   * 填好一层就把这一层从待填队列里移除，下一轮用它继续往里推。
   */
  function inpaintSmooth(imageData, mask, opts) {
    const W = imageData.width, H = imageData.height, d = imageData.data;
    const radius = Math.max(2, Math.min(40, opts.radius || 10));
    const out = new Uint8ClampedArray(d);
    let cur = new Uint8Array(mask);
    let pending = 0;
    for (let i = 0; i < cur.length; i++) if (cur[i]) pending++;
    if (!pending) return new ImageData(out, W, H);

    const maxPass = 400;
    for (let it = 0; it < maxPass && pending > 0; it++) {
      const next = new Uint8Array(W * H);
      let filledNow = 0, leftNow = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const idx = y * W + x;
          if (!cur[idx]) continue;
          let r = 0, g = 0, b = 0, wsum = 0;
          const y0 = Math.max(0, y - radius), y1 = Math.min(H - 1, y + radius);
          const x0 = Math.max(0, x - radius), x1 = Math.min(W - 1, x + radius);
          for (let ny = y0; ny <= y1; ny++) {
            for (let nx = x0; nx <= x1; nx++) {
              const nIdx = ny * W + nx;
              if (cur[nIdx]) continue;                 // 还没确定的一概不用
              const dy = ny - y, dx = nx - x;
              const d2 = dx * dx + dy * dy;
              if (d2 > radius * radius) continue;
              const j = nIdx * 4;
              const lum = (out[j] * 299 + out[j + 1] * 587 + out[j + 2] * 114) / 1000;
              const w = (1 / (d2 + 1)) * (lum > 140 ? 1.6 : 0.5);
              r += out[j] * w; g += out[j + 1] * w; b += out[j + 2] * w; wsum += w;
            }
          }
          const i = idx * 4;
          if (wsum > 0) {
            out[i] = r / wsum; out[i + 1] = g / wsum; out[i + 2] = b / wsum; out[i + 3] = 255;
            filledNow++;
          } else {
            next[idx] = 1; leftNow++;
          }
        }
      }
      cur = next;
      pending = leftNow;
      if (!filledNow) break;
    }
    // 极端情况（掩膜顶到画布边缘且无法取样）兜底：用整幅图的平均色
    if (pending) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < W * H; i++) {
        if (mask[i]) continue;
        const j = i * 4;
        r += d[j]; g += d[j + 1]; b += d[j + 2]; n++;
      }
      const ar = n ? r / n : 255, ag = n ? g / n : 255, ab = n ? b / n : 255;
      for (let i = 0; i < W * H; i++) {
        if (!cur[i]) continue;
        const j = i * 4;
        out[j] = ar; out[j + 1] = ag; out[j + 2] = ab; out[j + 3] = 255;
      }
    }
    return new ImageData(out, W, H);
  }

  function inpaintTexture(imageData, mask, opts) {
    const W = imageData.width, H = imageData.height;
    // 先用平滑填充做初值，块匹配再在初值上找纹理，避免把待消除内容当成参照
    const seedCv = inpaintSmooth(imageData, mask, { radius: Math.max(4, Math.min(30, opts.radius || 12)) });
    const d = seedCv.data;
    const half = 3;
    const search = Math.max(16, Math.min(160, opts.searchRadius || 60));
    const iters = opts.iterations || 4;

    // 已知掩膜
    const known = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) known[i] = mask[i] ? 0 : 1;

    // 待填像素列表
    const targets = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!known[y * W + x]) targets.push(y * W + x);
    if (!targets.length) return new ImageData(new Uint8ClampedArray(d), W, H);

    const src = new Uint8ClampedArray(d);
    const srcKnown = known;                       // 源图已知掩膜（不变）
    const offX = new Int32Array(W * H), offY = new Int32Array(W * H);

    const inImg = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
    const patchDist = (px, py, sx, sy) => {
      let sum = 0, n = 0;
      for (let dy = -half; dy <= half; dy++) {
        const ty = py + dy, sy2 = sy + dy;
        if (ty < 0 || ty >= H || sy2 < 0 || sy2 >= H) continue;
        for (let dx = -half; dx <= half; dx++) {
          const tx = px + dx, sx2 = sx + dx;
          if (tx < 0 || tx >= W || sx2 < 0 || sx2 >= W) continue;
          // 目标侧：只用"已填/已确定"的像素参与比较
          const ti = ty * W + tx;
          if (!(srcKnown[ti] || filled[ti])) continue;
          const sj = sy2 * W + sx2;
          if (!srcKnown[sj]) continue;
          const a = ti * 4, b = sj * 4;
          const dr = src[a] - src[b], dg = src[a + 1] - src[b + 1], db = src[a + 2] - src[b + 2];
          sum += dr * dr + dg * dg + db * db; n++;
        }
      }
      return n ? sum / n : Infinity;
    };

    const filled = new Uint8Array(W * H);
    for (const idx of targets) filled[idx] = 1;      // 先当作"已填"，配合 srcKnown 判断

    // 初始化偏移：随机取已知像素
    let seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (const idx of targets) {
      const x = idx % W, y = (idx / W) | 0;
      for (let k = 0; k < 30; k++) {
        const nx = Math.max(half, Math.min(W - 1 - half, x + Math.round((rnd() - .5) * 2 * search)));
        const ny = Math.max(half, Math.min(H - 1 - half, y + Math.round((rnd() - .5) * 2 * search)));
        if (srcKnown[ny * W + nx]) { offX[idx] = nx - x; offY[idx] = ny - y; break; }
      }
    }

    const order = targets.slice();
    for (let it = 0; it < iters; it++) {
      const radius = Math.max(3, Math.round(search * (1 - it / (iters + 0.5))));
      for (let pass = 0; pass < 2; pass++) {
        const list = pass ? order.slice().reverse() : order;
        for (const idx of list) {
          const x = idx % W, y = (idx / W) | 0;
          let bx = x + offX[idx], by = y + offY[idx];
          let best = inImg(bx, by) && srcKnown[by * W + bx] ? patchDist(x, y, bx, by) : Infinity;
          // 传播：借鉴左/上/右/下邻居的偏移
          const nb = [[-1, 0], [0, -1], [1, 0], [0, 1]];
          for (const [dx, dy] of nb) {
            const nx = x + dx, ny = y + dy;
            if (!inImg(nx, ny)) continue;
            const nIdx = ny * W + nx;
            const cx = nx + offX[nIdx], cy = ny + offY[nIdx];
            if (!inImg(cx, cy) || !srcKnown[cy * W + cx]) continue;
            const dd = patchDist(x, y, cx, cy);
            if (dd < best) { best = dd; bx = cx; by = cy; }
          }
          // 随机搜索
          let rad = radius;
          while (rad > 1) {
            const cx = Math.max(half, Math.min(W - 1 - half, bx + Math.round((rnd() - .5) * 2 * rad)));
            const cy = Math.max(half, Math.min(H - 1 - half, by + Math.round((rnd() - .5) * 2 * rad)));
            if (srcKnown[cy * W + cx]) {
              const dd = patchDist(x, y, cx, cy);
              if (dd < best) { best = dd; bx = cx; by = cy; }
            }
            rad = Math.round(rad / 2);
          }
          offX[idx] = bx - x; offY[idx] = by - y;
        }
      }
      // 用当前偏移把已知像素写进掩膜区（保留结构，避免全糊）
      const snapshot = new Uint8ClampedArray(src);
      for (const idx of targets) {
        const x = idx % W, y = (idx / W) | 0;
        const sx = x + offX[idx], sy = y + offY[idx];
        if (!inImg(sx, sy)) continue;
        const si = (sy * W + sx) * 4, ti = idx * 4;
        // 综合估计：源块中心 + 邻近已填像素的均值
        snapshot[ti] = src[si]; snapshot[ti + 1] = src[si + 1]; snapshot[ti + 2] = src[si + 2];
      }
      for (let k = 0; k < src.length; k++) src[k] = snapshot[k];
    }
    // 最后做一次 3×3 平滑，去掉块缝
    const fin = new Uint8ClampedArray(src);
    for (const idx of targets) {
      const x = idx % W, y = (idx / W) | 0;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (!inImg(nx, ny)) continue;
        const j = (ny * W + nx) * 4;
        r += src[j]; g += src[j + 1]; b += src[j + 2]; n++;
      }
      const i = idx * 4;
      fin[i] = r / n; fin[i + 1] = g / n; fin[i + 2] = b / n; fin[i + 3] = 255;
    }
    return new ImageData(fin, W, H);
  }

  /**
   * 智能滤镜 / 扫描件增强
   * opts: {mode:'doc'|'photo'|'gray', contrast, sharpen, denoise, keepColor, strength}
   */
  function autoEnhance(imageData, opts) {
    opts = opts || {};
    const W = imageData.width, H = imageData.height;
    let d = imageData.data;
    const mode = opts.mode || 'doc';

    if (opts.denoise) d = median3(d, W, H);

    if (mode === 'doc') {
      // 自适应阈值（Bradley）：局部窗口均值 - k
      const gray = new Uint8Array(W * H);
      for (let i = 0, p = 0; i < d.length; i += 4, p++) gray[p] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      const integral = new Float64Array((W + 1) * (H + 1));
      for (let y = 0; y < H; y++) {
        let rowSum = 0;
        for (let x = 0; x < W; x++) {
          rowSum += gray[y * W + x];
          integral[(y + 1) * (W + 1) + (x + 1)] = integral[y * (W + 1) + (x + 1)] + rowSum;
        }
      }
      const rad = Math.max(8, Math.round(Math.min(W, H) / 16));
      const k = opts.strength == null ? 0.15 : 0.05 + (1 - opts.strength / 100) * 0.2;
      const out = new Uint8ClampedArray(d.length);
      for (let y = 0; y < H; y++) {
        const y1 = Math.max(0, y - rad), y2 = Math.min(H - 1, y + rad);
        for (let x = 0; x < W; x++) {
          const x1 = Math.max(0, x - rad), x2 = Math.min(W - 1, x + rad);
          const area = (x2 - x1 + 1) * (y2 - y1 + 1);
          const sum = integral[(y2 + 1) * (W + 1) + (x2 + 1)] - integral[y1 * (W + 1) + (x2 + 1)]
            - integral[(y2 + 1) * (W + 1) + x1] + integral[y1 * (W + 1) + x1];
          const T = (sum / area) * (1 - k);
          const i = (y * W + x) * 4;
          const g = gray[y * W + x];
          const dark = g <= T;
          if (opts.keepColor && dark) {
            const r = d[i], gg = d[i + 1], b = d[i + 2];
            const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
            if (mx > 0 && (mx - mn) / mx > 0.22) { out[i] = r * 0.75; out[i + 1] = gg * 0.75; out[i + 2] = b * 0.75; out[i + 3] = 255; continue; }
          }
          out[i] = out[i + 1] = out[i + 2] = dark ? 0 : 255;
          out[i + 3] = 255;
        }
      }
      let res = out;
      if (opts.sharpen) res = unsharp(res, W, H, 0.6);
      return new ImageData(res, W, H);
    }

    // photo / gray：自动色阶 + 可选锐化、去色
    const gray = toGray(d);
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length, clip = Math.max(1, Math.round(total * (opts.clip || 0.005)));
    let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > clip) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > clip) { hi = v; break; } }
    if (hi - lo < 12) { lo = Math.max(0, lo - 12); hi = Math.min(255, hi + 12); }
    const k2 = 255 / (hi - lo);
    const lut = new Uint8Array(256);
    for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, Math.round((v - lo) * k2)));
    const out = new Uint8ClampedArray(d.length);
    const contrast = opts.contrast == null ? 1 : opts.contrast;
    for (let i = 0; i < d.length; i += 4) {
      let r = lut[d[i]], g = lut[d[i + 1]], b = lut[d[i + 2]];
      r = Math.max(0, Math.min(255, (r - 128) * contrast + 128));
      g = Math.max(0, Math.min(255, (g - 128) * contrast + 128));
      b = Math.max(0, Math.min(255, (b - 128) * contrast + 128));
      if (mode === 'gray') { const v = (r * 299 + g * 587 + b * 114) / 1000; out[i] = out[i + 1] = out[i + 2] = v; }
      else { out[i] = r; out[i + 1] = g; out[i + 2] = b; }
      out[i + 3] = 255;
    }
    let res = out;
    if (opts.sharpen) res = unsharp(res, W, H, 0.6);
    return new ImageData(res, W, H);
  }

  function median3(d, W, H) {
    const out = new Uint8ClampedArray(d.length);
    const buf = new Uint8Array(9);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      for (let ch = 0; ch < 3; ch++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = Math.min(W - 1, Math.max(0, x + dx)), ny = Math.min(H - 1, Math.max(0, y + dy));
          buf[n++] = d[(ny * W + nx) * 4 + ch];
        }
        const arr = Array.prototype.slice.call(buf).sort((a, b) => a - b);
        out[(y * W + x) * 4 + ch] = arr[4];
      }
      out[(y * W + x) * 4 + 3] = 255;
    }
    return out;
  }
  function unsharp(d, W, H, amount) {
    const out = new Uint8ClampedArray(d.length);
    const K = [0, -1, 0, -1, 5, -1, 0, -1, 0];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      let r = 0, g = 0, b = 0;
      for (let ky = -1; ky <= 1; ky++) for (let kx = -1; kx <= 1; kx++) {
        const nx = Math.min(W - 1, Math.max(0, x + kx)), ny = Math.min(H - 1, Math.max(0, y + ky));
        const k = K[(ky + 1) * 3 + (kx + 1)], j = (ny * W + nx) * 4;
        r += d[j] * k; g += d[j + 1] * k; b += d[j + 2] * k;
      }
      out[i] = d[i] + (r - d[i]) * amount;
      out[i + 1] = d[i + 1] + (g - d[i + 1]) * amount;
      out[i + 2] = d[i + 2] + (b - d[i + 2]) * amount;
      out[i + 3] = 255;
    }
    return out;
  }

  /** 自动裁剪白边（自动裁剪外框） */
  function autoTrim(canvas, opts) {
    opts = opts || {};
    const tol = opts.tolerance == null ? 18 : opts.tolerance;
    const W = canvas.width, H = canvas.height;
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, W, H).data;
    // 背景色取四角平均
    const corners = [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1]];
    let br = 0, bg = 0, bb = 0;
    corners.forEach(([x, y]) => { const j = (y * W + x) * 4; br += data[j]; bg += data[j + 1]; bb += data[j + 2]; });
    br /= 4; bg /= 4; bb /= 4;
    let minX = W, minY = H, maxX = -1, maxY = -1;
    const step = Math.max(1, Math.round(Math.min(W, H) / 900));
    for (let y = 0; y < H; y += step) {
      for (let x = 0; x < W; x += step) {
        const j = (y * W + x) * 4;
        if (Math.abs(data[j] - br) > tol || Math.abs(data[j + 1] - bg) > tol || Math.abs(data[j + 2] - bb) > tol) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return canvas;
    const pad = opts.pad || Math.round(Math.min(W, H) * 0.01);
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(W - 1, maxX + pad); maxY = Math.min(H - 1, maxY + pad);
    const w = maxX - minX + 1, h = maxY - minY + 1;
    if (w >= W * 0.995 && h >= H * 0.995) return canvas;
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    const c2 = out.getContext('2d');
    c2.fillStyle = opts.bg || `rgb(${br | 0},${bg | 0},${bb | 0})`;
    c2.fillRect(0, 0, w, h);
    c2.drawImage(canvas, minX, minY, w, h, 0, 0, w, h);
    return out;
  }

  /** 旋转 / 翻转 / 裁剪 */
  function transformCanvas(canvas, o) {
    o = o || {};
    let cv = canvas;
    if (o.crop && o.crop.w > 0 && o.crop.h > 0) {
      const c = document.createElement('canvas');
      c.width = Math.round(o.crop.w); c.height = Math.round(o.crop.h);
      c.getContext('2d').drawImage(cv, Math.round(o.crop.x), Math.round(o.crop.y), c.width, c.height, 0, 0, c.width, c.height);
      cv = c;
    }
    if (o.ratio && o.ratio !== 'none') {
      const [a, b] = String(o.ratio).split(':').map(Number);
      const target = a / b, cur = cv.width / cv.height;
      let w, h;
      if (cur > target) { h = cv.height; w = Math.round(h * target); } else { w = cv.width; h = Math.round(w / target); }
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(cv, Math.round((cv.width - w) / 2), Math.round((cv.height - h) / 2), w, h, 0, 0, w, h);
      cv = c;
    }
    const rot = ((o.rotate || 0) % 360 + 360) % 360;
    const flip = o.flip || 'none';
    if (rot || flip !== 'none') {
      const swap = rot === 90 || rot === 270;
      const c = document.createElement('canvas');
      c.width = swap ? cv.height : cv.width;
      c.height = swap ? cv.width : cv.height;
      const ctx = c.getContext('2d');
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(rot * Math.PI / 180);
      ctx.scale(flip === 'h' ? -1 : 1, flip === 'v' ? -1 : 1);
      ctx.drawImage(cv, -cv.width / 2, -cv.height / 2);
      cv = c;
    }
    return cv;
  }

  /** 长图拼接 */
  function stitch(canvases, opts) {
    opts = opts || {};
    const dir = opts.direction || 'v';
    const gap = opts.gap || 0, pad = opts.pad || 0;
    const bg = opts.bg || '#ffffff';
    const radius = opts.radius || 0;
    const unitW = opts.width || 0;
    const list = canvases.filter(Boolean);
    if (!list.length) throw new Error('没有可拼接的图片');
    let scaled = list;
    if (unitW > 0) {
      scaled = list.map(cv => {
        if (Math.abs(cv.width - unitW) < 1) return cv;
        const c = document.createElement('canvas');
        c.width = unitW; c.height = Math.max(1, Math.round(cv.height * unitW / cv.width));
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(cv, 0, 0, c.width, c.height);
        return c;
      });
    }
    let W, H;
    if (dir === 'v') {
      W = Math.max(...scaled.map(c => c.width)) + pad * 2;
      H = scaled.reduce((a, c) => a + c.height, 0) + gap * (scaled.length - 1) + pad * 2;
    } else {
      W = scaled.reduce((a, c) => a + c.width, 0) + gap * (scaled.length - 1) + pad * 2;
      H = Math.max(...scaled.map(c => c.height)) + pad * 2;
    }
    const MAX = 32000;                     // 浏览器画布上限保护
    const shrink = Math.max(W / MAX, H / MAX, 1);
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(W / shrink));
    out.height = Math.max(1, Math.round(H / shrink));
    const ctx = out.getContext('2d');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, out.width, out.height);
    ctx.scale(1 / shrink, 1 / shrink);
    let x = pad, y = pad;
    for (const c of scaled) {
      const cx = dir === 'v' ? pad + (W - pad * 2 - c.width) / 2 : x;
      const cy = dir === 'h' ? pad + (H - pad * 2 - c.height) / 2 : y;
      if (radius > 0) {
        const r = Math.min(radius, c.width / 2, c.height / 2);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx + r, cy);
        ctx.arcTo(cx + c.width, cy, cx + c.width, cy + c.height, r);
        ctx.arcTo(cx + c.width, cy + c.height, cx, cy + c.height, r);
        ctx.arcTo(cx, cy + c.height, cx, cy, r);
        ctx.arcTo(cx, cy, cx + c.width, cy, r);
        ctx.closePath(); ctx.clip();
        ctx.drawImage(c, cx, cy);
        ctx.restore();
      } else {
        ctx.drawImage(c, cx, cy);
      }
      if (dir === 'v') y += c.height + gap; else x += c.width + gap;
    }
    return out;
  }

  /** 画布 -> 灰度/对比度等直方图统计（用于界面显示） */
  function imageStats(canvas) {
    const ctx = canvas.getContext('2d');
    const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const g = toGray(d);
    return { otsu: otsuThreshold(g), size: canvas.width + '×' + canvas.height };
  }

  /* ============================================================
     7. OCR（Tesseract.js，本地加载 worker 与语言包）
     ============================================================ */
  let _ocrWorker = null, _ocrLang = null, _ocrLoading = null;

  function loadScriptOnce(src) {
    return new Promise((res, rej) => {
      const exist = Array.from(document.scripts).find(s => s.src.endsWith(src));
      if (exist) { exist.dataset.loaded ? res() : exist.addEventListener('load', () => res()); exist.addEventListener('error', () => rej(new Error('脚本加载失败：' + src))); return; }
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => { s.dataset.loaded = '1'; res(); };
      s.onerror = () => rej(new Error('脚本加载失败：' + src + '（请用「启动工具箱.bat」打开）'));
      document.head.appendChild(s);
    });
  }

  async function ensureOcrEngine() {
    if (typeof Tesseract !== 'undefined') return Tesseract;
    if (!_ocrLoading) _ocrLoading = loadScriptOnce('libs/tesseract.min.js').then(() => window.Tesseract);
    return await _ocrLoading;
  }

  async function ocrInit(lang, onProgress) {
    const T = await ensureOcrEngine();
    if (!T) throw new Error('OCR 引擎未就绪');
    lang = lang || 'chi_sim+eng';
    if (_ocrWorker && _ocrLang === lang) return _ocrWorker;
    if (_ocrWorker) { try { await _ocrWorker.terminate(); } catch (_) { } _ocrWorker = null; }
    // tesseract.js 默认用 Blob URL 创建 worker：worker 内部再 importScripts 时
    // 相对路径会以 blob: 为基准解析，必然报 "URL is invalid"。
    // 必须把三个路径都换成绝对 URL（见自检报告的 OCR 失败项）。
    const abs = (p) => new URL(p, location.href).href;
    _ocrWorker = await T.createWorker(lang, 1, {
      workerPath: abs('libs/tesseract-worker.min.js'),
      corePath: abs('libs/tesseract-core-simd.wasm.js'),
      langPath: abs('libs/tessdata'),
      gzip: true,
      legacyCore: false,
      legacyLang: false,
      logger: m => { if (onProgress) onProgress(m); }
    });
    _ocrLang = lang;
    return _ocrWorker;
  }

  /**
   * 识别图片文字
   * 返回 { text, words:[{text,bbox:{x0,y0,x1,y1},conf}], lines:[...] }
   */
  async function ocr(image, opts) {
    opts = opts || {};
    const worker = await ocrInit(opts.lang, opts.onProgress);
    const out = { text: true, blocks: true, tsv: true };
    const { data } = await worker.recognize(image, opts.params || {}, out);
    let words = [];
    if (data && Array.isArray(data.blocks)) {
      data.blocks.forEach(b => (b.paragraphs || []).forEach(p => (p.lines || []).forEach(l => (l.words || []).forEach(w => {
        if (w && w.text && w.text.trim()) words.push({ text: w.text, bbox: w.bbox, conf: w.confidence });
      }))));
    }
    if (!words.length && data && data.tsv) words = wordsFromTsv(data.tsv);
    const lines = [];
    words.forEach(w => {
      const cy = (w.bbox.y0 + w.bbox.y1) / 2;
      let ln = lines.find(l => Math.abs(l.cy - cy) < Math.max(6, (w.bbox.y1 - w.bbox.y0) * 0.6));
      if (!ln) { ln = { cy, words: [] }; lines.push(ln); }
      ln.words.push(w);
    });
    lines.sort((a, b) => a.cy - b.cy);
    lines.forEach(l => {
      l.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
      l.text = l.words.map(w => w.text).join(' ').replace(/\s+/g, ' ').trim();
      l.bbox = {
        x0: Math.min(...l.words.map(w => w.bbox.x0)), y0: Math.min(...l.words.map(w => w.bbox.y0)),
        x1: Math.max(...l.words.map(w => w.bbox.x1)), y1: Math.max(...l.words.map(w => w.bbox.y1))
      };
    });
    return {
      text: (data && data.text) ? data.text.replace(/\n{3,}/g, '\n\n').trim() : lines.map(l => l.text).join('\n'),
      words, lines, confidence: data ? data.confidence : null
    };
  }

  function wordsFromTsv(tsv) {
    const words = [];
    String(tsv).split('\n').forEach(line => {
      const c = line.split('\t');
      if (c.length < 12) return;
      if (c[0] !== '5') return;                     // 5 = word 行
      const text = c.slice(11).join('\t').trim();
      if (!text) return;
      const left = +c[6], top = +c[7], w = +c[8], h = +c[9];
      words.push({ text, bbox: { x0: left, y0: top, x1: left + w, y1: top + h }, conf: +c[10] });
    });
    return words;
  }

  async function ocrTerminate() {
    if (_ocrWorker) { try { await _ocrWorker.terminate(); } catch (_) { } }
    _ocrWorker = null; _ocrLang = null;
  }
  const ocrReady = () => !!_ocrWorker;

  /* ============================================================
     8. 其它
     ============================================================ */
  function blocksToText(blocks) {
    return (blocks || []).map(b => {
      if (!b) return '';
      if (b.type === 'pagebreak') return '';
      if (b.type === 'table') return (b.rows || []).map(r => r.join('\t')).join('\n');
      if (b.type === 'img') return '';
      return b.text || '';
    }).filter(t => t !== '').join('\n');
  }

  function markdownFromBlocks(blocks, title) {
    const out = [];
    if (title) out.push('# ' + title + '\n');
    (blocks || []).forEach(b => {
      if (!b) return;
      if (b.type === 'pagebreak') { out.push('\n---\n'); return; }
      if (b.type === 'table') { out.push((b.rows || []).map(r => '| ' + r.join(' | ') + ' |').join('\n')); return; }
      if (b.type === 'img') { out.push('（图片）'); return; }
      if (/^h[1-6]$/.test(b.type)) { out.push('#'.repeat(+b.type[1]) + ' ' + b.text); return; }
      out.push((b.list ? '- ' : '') + (b.text || ''));
    });
    return out.join('\n\n').replace(/\n{3,}/g, '\n\n');
  }

  function timestampName(prefix, ext) {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${prefix}_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
  }

  function detectKind(file) {
    const n = (file.name || '').toLowerCase();
    const t = file.type || '';
    if (/\.pdf$/.test(n) || t === 'application/pdf') return 'pdf';
    if (/\.docx$/.test(n)) return 'docx';
    if (/\.doc$/.test(n)) return 'doc-legacy';
    if (/\.xlsx$/.test(n)) return 'xlsx';
    if (/\.xls$/.test(n)) return 'xls-legacy';
    if (/\.csv$/.test(n)) return 'csv';
    if (/\.(png|jpe?g|webp|gif|bmp)$/.test(n) || /^image\//.test(t)) return 'image';
    if (/\.(mp3|wav|m4a|aac|ogg|flac|webm)$/.test(n) || /^audio\//.test(t)) return 'audio';
    return 'other';
  }

  return {
    // 基础
    toBytes, dataUrlToBytes, bytesToBlob, zip, esc, unesc, toJpegCanvas, timestampName, detectKind,
    // Office 生成 / 读取
    makeDocx, makeXlsx, readDocx, readXlsx, parseCsv,
    // 排版 → PDF / 图片
    PAGE, layoutBlocks, pagesToPdf, imagesToPdf, wrapText,
    // PDF 读取
    openPdf, pdfPageToCanvas, pdfPageLines, pdfToBlocks, linesToTable, pdfToTableSheets,
    // 图像算法
    otsuThreshold, toGray, removeWatermark, removeHandwriting, fillMaskWithPaper,
    inpaint, inpaintSmooth, inpaintTexture, autoEnhance, median3, unsharp,
    autoTrim, transformCanvas, stitch, imageStats,
    // OCR
    ocr, ocrInit, ocrTerminate, ocrReady, ensureOcrEngine,
    // 文本
    blocksToText, markdownFromBlocks
  };
})();
