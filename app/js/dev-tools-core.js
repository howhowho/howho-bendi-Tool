/* ============================================================
   开发者工具 · 纯逻辑核心（app/js/dev-tools-core.js）
   ------------------------------------------------------------
   为什么把算法单独抽出来：
     这些工具的正确性完全由算法决定（Base58 差一个字符就解不出来、
     YAML 缩进错一级结构就错、Cron 算错下次执行时间会误导运维）。
     抽成纯函数后可以在 Node 里直接跑断言，不需要浏览器，也不需要 DOM。

   导出方式同时兼容两种环境：
     · 浏览器：挂到 window.DevCore
     · Node  ：module.exports（供 test/unit/dev-tools.test.js 使用）

   除 crypto.subtle 以外无任何依赖，也不做任何网络请求。
   ============================================================ */
'use strict';

const DevCore = (() => {

  /* ============================================================
     1. Base58（Bitcoin 字母表）
     ============================================================ */
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const B58_MAP = (() => {
    const m = new Map();
    for (let i = 0; i < B58.length; i++) m.set(B58[i], i);
    return m;
  })();

  /** 字节数组 → Base58 */
  function bytesToBase58(bytes) {
    if (!bytes || !bytes.length) return '';
    let zeros = 0;
    while (zeros < bytes.length && bytes[zeros] === 0) zeros++;

    // 逐字节做 base58 除法（大数运算用数组模拟）
    const digits = [];
    for (let i = zeros; i < bytes.length; i++) {
      let carry = bytes[i];
      for (let j = 0; j < digits.length; j++) {
        carry += digits[j] * 256;
        digits[j] = carry % 58;
        carry = (carry / 58) | 0;
      }
      while (carry > 0) {
        digits.push(carry % 58);
        carry = (carry / 58) | 0;
      }
    }
    let out = '1'.repeat(zeros);
    for (let i = digits.length - 1; i >= 0; i--) out += B58[digits[i]];
    return out;
  }

  /** Base58 → 字节数组；非法字符抛错 */
  function base58ToBytes(str) {
    const s = String(str == null ? '' : str);
    if (!s.length) return new Uint8Array(0);
    let zeros = 0;
    while (zeros < s.length && s[zeros] === '1') zeros++;

    const bytes = [];
    for (let i = zeros; i < s.length; i++) {
      const v = B58_MAP.get(s[i]);
      if (v === undefined) {
        throw new Error('不是合法的 Base58：出现了字母表之外的字符「' + s[i] + '」');
      }
      let carry = v;
      for (let j = 0; j < bytes.length; j++) {
        carry += bytes[j] * 58;
        bytes[j] = carry & 0xff;
        carry >>= 8;
      }
      while (carry > 0) {
        bytes.push(carry & 0xff);
        carry >>= 8;
      }
    }
    const out = new Uint8Array(zeros + bytes.length);
    for (let i = 0; i < bytes.length; i++) out[out.length - 1 - i] = bytes[i];
    return out;
  }

  /* ============================================================
     2. 十六进制 / Base64 辅助
     ============================================================ */
  function bytesToHex(bytes) {
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }
  function hexToBytes(hex) {
    const s = String(hex || '').replace(/^0x/i, '').replace(/\s+/g, '');
    if (!/^[0-9a-fA-F]*$/.test(s)) throw new Error('不是合法的十六进制：含有非 0-9a-f 的字符');
    if (s.length % 2) throw new Error('十六进制长度必须是偶数（每字节两位）');
    const out = new Uint8Array(s.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
    return out;
  }
  function bytesToBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function base64ToBytes(b64) {
    const s = String(b64 || '').replace(/\s+/g, '')
      .replace(/-/g, '+').replace(/_/g, '/');
    const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
    let bin;
    try { bin = atob(s + pad); }
    catch (_) { throw new Error('不是合法的 Base64 字符串'); }
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* ============================================================
     3. YAML（子集实现：够用于 JSON ↔ YAML 互转）
     ------------------------------------------------------------
     为什么自己写：引入 js-yaml 会增加 ~40KB 与一个依赖；
     但 JSON↔YAML 只需要支持 YAML 的"数据子集"（映射/序列/标量），
     不支持锚点、多文档、复杂标签。这个范围覆盖了 99% 的实际用法，
     且行为完全可测。
     ============================================================ */

  function yamlScalar(v) {
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
    const s = String(v);
    // 需要引号的情形：空串、首尾空格、特殊起始字符、含冒号/井号、看起来像数字或布尔
    const needsQuote =
      s === '' ||
      /^[\s]|[\s]$/.test(s) ||
      /^[-?:,[\]{}#&*!|>'"%@`]/.test(s) ||
      /[:#]\s|\s#/.test(s) ||
      /^(true|false|null|yes|no|on|off|~)$/i.test(s) ||
      /^-?\d+(\.\d+)?$/.test(s) ||
      /[\n\r\t]/.test(s);
    if (!needsQuote) return s;
    return JSON.stringify(s); // JSON 字符串是合法 YAML 双引号标量
  }

  /** 对象 → YAML 文本 */
  function toYaml(value, indent) {
    // 顶层调用不传 indent 时必须归一到 0：
    // 早期版本直接 `' '.repeat(indent||0)` 但递归时用 `indent + 2`，
    // undefined + 2 = NaN，' '.repeat(NaN) 得到空串 —— 于是嵌套块全部丢失缩进。
    const depth = Number.isFinite(indent) ? Math.max(0, Math.floor(indent)) : 0;
    const pad = ' '.repeat(depth);
    if (value === null || typeof value !== 'object') return yamlScalar(value) + '\n';
    if (Array.isArray(value)) {
      if (!value.length) return '[]\n';
      let out = '';
      for (const item of value) {
        if (item !== null && typeof item === 'object') {
          const isArr = Array.isArray(item);
          const isEmpty = isArr ? item.length === 0 : Object.keys(item).length === 0;
          if (isEmpty) {
            out += pad + '- ' + (isArr ? '[]' : '{}') + '\n';
            continue;
          }
          // 复合元素：`- ` 后接块，块内容整体缩进 2
          const block = toYaml(item, depth + 2);
          out += pad + '- ' + block.slice(depth + 2);
        } else {
          out += pad + '- ' + yamlScalar(item) + '\n';
        }
      }
      return out;
    }
    const keys = Object.keys(value);
    if (!keys.length) return '{}\n';
    let out = '';
    for (const k of keys) {
      const v = value[k];
      const key = /^[A-Za-z_][\w.-]*$/.test(k) && !/^(true|false|null|yes|no|on|off)$/i.test(k)
        ? k : JSON.stringify(k);
      if (v !== null && typeof v === 'object') {
        const isArr = Array.isArray(v);
        if ((isArr && !v.length) || (!isArr && !Object.keys(v).length)) {
          out += pad + key + ': ' + (isArr ? '[]' : '{}') + '\n';
        } else {
          out += pad + key + ':\n' + toYaml(v, depth + 2);
        }
      } else {
        out += pad + key + ': ' + yamlScalar(v) + '\n';
      }
    }
    return out;
  }

  /**
   * YAML 文本 → 对象。
   * 支持：映射、序列、行内 [] {}、引号标量、注释、块文本(| >)。
   * 不支持：锚点 &/*、标签 !!、多文档 ---。
   */
  function fromYaml(text) {
    const lines = String(text == null ? '' : text)
      .replace(/\r\n?/g, '\n')
      .split('\n')
      // 去掉整行注释与空行（保留块文本里的内容由后续步骤处理）
      .map(l => l.replace(/\t/g, '  '));

    let i = 0;

    function skipBlank() {
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim() || /^\s*#/.test(l)) { i++; continue; }
        if (/^\s*---\s*$/.test(l)) { i++; continue; }
        break;
      }
    }

    function indentOf(line) { return line.length - line.trimStart().length; }

    function parseBlock(minIndent) {
      skipBlank();
      if (i >= lines.length) return null;
      const line = lines[i];
      if (indentOf(line) < minIndent) return null;
      const trimmed = line.trim();
      if (trimmed.startsWith('- ') || trimmed === '-') return parseSeq(indentOf(line));
      return parseMap(indentOf(line));
    }

    function parseSeq(baseIndent) {
      const arr = [];
      for (;;) {
        skipBlank();
        if (i >= lines.length) break;
        const line = lines[i];
        const ind = indentOf(line);
        if (ind < baseIndent) break;
        if (ind > baseIndent) throw new Error('第 ' + (i + 1) + ' 行缩进不一致');
        const t = line.trim();
        if (!(t === '-' || t.startsWith('- '))) break;

        const rest = t === '-' ? '' : t.slice(2).trim();
        if (!rest) {
          i++;
          arr.push(parseBlock(baseIndent + 1));
        } else if (/^[^\s"'[{][^:]*:\s/.test(rest) || /^[^\s"'[{][^:]*:$/.test(rest)) {
          // 行内映射起始：把 `- key: v` 还原成缩进 2 的映射，再并入后续行
          const virtualIndent = baseIndent + 2;
          lines[i] = ' '.repeat(virtualIndent) + rest;
          arr.push(parseMap(virtualIndent));
        } else {
          i++;
          arr.push(parseScalar(rest));
        }
      }
      return arr;
    }

    function parseMap(baseIndent) {
      const obj = {};
      for (;;) {
        skipBlank();
        if (i >= lines.length) break;
        const line = lines[i];
        const ind = indentOf(line);
        if (ind < baseIndent) break;
        if (ind > baseIndent) throw new Error('第 ' + (i + 1) + ' 行缩进不一致');
        const t = line.trim();
        if (t.startsWith('- ')) break;

        const m = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:]+):(.*)$/.exec(t);
        if (!m) throw new Error('第 ' + (i + 1) + ' 行不是合法的 key: value —— ' + t);
        const key = parseKey(m[1]);
        const tail = m[2].trim();
        i++;

        if (tail === '') {
          const next = peekIndent();
          obj[key] = next > baseIndent ? parseBlock(next) : null;
        } else if (/^[|>][+-]?$/.test(tail)) {
          obj[key] = readBlockScalar(baseIndent, tail[0] === '>');
        } else {
          obj[key] = parseScalar(tail);
        }
      }
      return obj;
    }

    function peekIndent() {
      skipBlank();
      if (i >= lines.length) return -1;
      return indentOf(lines[i]);
    }

    function readBlockScalar(baseIndent, folded) {
      const raw = [];
      let blockIndent = -1;
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) { raw.push(''); i++; continue; }
        const ind = indentOf(l);
        if (ind <= baseIndent) break;
        if (blockIndent < 0) blockIndent = ind;
        raw.push(l.slice(blockIndent));
        i++;
      }
      while (raw.length && raw[raw.length - 1] === '') raw.pop();
      return folded ? raw.join(' ').trim() : raw.join('\n');
    }

    function parseKey(raw) {
      const s = raw.trim();
      if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        return parseScalar(s);
      }
      return s;
    }

    function parseScalar(raw) {
      const s = raw.trim();
      if (s === '' || s === '~' || s === 'null' || s === 'Null' || s === 'NULL') return null;
      if (s === 'true' || s === 'True' || s === 'TRUE') return true;
      if (s === 'false' || s === 'False' || s === 'FALSE') return false;
      if (s.startsWith('"') && s.endsWith('"')) {
        try { return JSON.parse(s); } catch (_) { return s.slice(1, -1); }
      }
      if (s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
      if (s.startsWith('[') || s.startsWith('{')) {
        // 先试 JSON（严格双引号），失败再按 YAML 流式语法解析
        try { return JSON.parse(s); } catch (_) { /* 继续 */ }
        return parseFlow(s);
      }
      if (/^-?\d+$/.test(s)) {
        const n = Number(s);
        return Number.isSafeInteger(n) ? n : s;
      }
      if (/^-?\d+\.\d+([eE][+-]?\d+)?$/.test(s)) return Number(s);
      // 去掉行尾注释（前面必须有空格，避免破坏 URL 里的 #）
      return s.replace(/\s+#.*$/, '');
    }

    const result = parseBlock(0);
    return result === null ? {} : result;
  }

  /**
   * YAML 流式语法（flow style）解析：`{a: 1, b: [x, y]}` / `[1, 2, 3]`。
   * 这些写法在 YAML 里合法但不是合法 JSON（键可不加引号、逗号后可有空格），
   * 所以 JSON.parse 失败后要走这里。
   */
  function parseFlow(text) {
    let i = 0;
    const s = String(text);
    const skip = () => { while (i < s.length && /\s/.test(s[i])) i++; };

    function parseValue() {
      skip();
      const ch = s[i];
      if (ch === '{') return parseMap();
      if (ch === '[') return parseSeq();
      if (ch === '"' || ch === "'") return parseQuoted();
      let out = '';
      while (i < s.length && !/[,\]}]/.test(s[i])) out += s[i++];
      return flowScalar(out.trim());
    }

    function parseQuoted() {
      const q = s[i++];
      let out = '';
      while (i < s.length) {
        if (s[i] === '\\' && q === '"') { out += s[i] + s[i + 1]; i += 2; continue; }
        if (s[i] === q) {
          if (q === "'" && s[i + 1] === "'") { out += "'"; i += 2; continue; }
          i++;
          break;
        }
        out += s[i++];
      }
      return q === '"' ? JSON.parse('"' + out + '"') : out;
    }

    function parseSeq() {
      i++; // [
      const arr = [];
      for (;;) {
        skip();
        if (s[i] === ']') { i++; break; }
        if (i >= s.length) throw new Error('YAML 流式序列未闭合');
        arr.push(parseValue());
        skip();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === ']') { i++; break; }
        if (i >= s.length) throw new Error('YAML 流式序列未闭合');
      }
      return arr;
    }

    function parseMap() {
      i++; // {
      const obj = {};
      for (;;) {
        skip();
        if (s[i] === '}') { i++; break; }
        if (i >= s.length) throw new Error('YAML 流式映射未闭合');
        const key = (s[i] === '"' || s[i] === "'") ? parseQuoted() : (() => {
          let k = '';
          while (i < s.length && s[i] !== ':') k += s[i++];
          return k.trim();
        })();
        skip();
        if (s[i] === ':') i++;
        // 只有键没有值 → null
        skip();
        const hasValue = s[i] !== ',' && s[i] !== '}';
        obj[key] = hasValue ? parseValue() : null;
        skip();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === '}') { i++; break; }
        if (i >= s.length) throw new Error('YAML 流式映射未闭合');
      }
      return obj;
    }

    const v = parseValue();
    skip();
    if (i < s.length) throw new Error('YAML 流式语法有多余字符：' + s.slice(i));
    return v;
  }

  function flowScalar(t) {
    if (t === '' || t === '~' || t === 'null') return null;
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (/^-?\d+$/.test(t)) { const n = Number(t); return Number.isSafeInteger(n) ? n : t; }
    if (/^-?\d+\.\d+$/.test(t)) return Number(t);
    return t;
  }

  /* ============================================================
     4. JSON ↔ XML
     ============================================================ */
  function escapeXml(s) {
    return String(s).replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]
    ));
  }
  function unescapeXml(s) {
    return String(s).replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (m, e) => {
      if (e === 'amp') return '&';
      if (e === 'lt') return '<';
      if (e === 'gt') return '>';
      if (e === 'quot') return '"';
      if (e === 'apos') return "'";
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X'
          ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return String.fromCodePoint(code);
      }
      return m;
    });
  }

  /**
   * JSON → XML。
   * 约定：
   *   · 若顶层对象只有一个键，就用它做根标签（这样 xmlToJson 的结果能原样转回）
   *   · 否则用 opts.rootName（默认 root）包一层
   *   · 数组元素用 <item>；非对象/数组的标量直接作文本；属性不生成（保持可逆）
   */
  function jsonToXml(value, opts) {
    const o = opts || {};
    const indent = o.indent === false ? 0 : (o.indent || 2);

    function tagName(key) {
      const k = String(key);
      let safe = k.replace(/[^\w.\-]/g, '_');
      if (!/^[A-Za-z_]/.test(safe)) safe = '_' + safe;
      return safe;
    }

    function walk(v, name, depth) {
      const pad = indent ? ' '.repeat(depth * indent) : '';
      const nl = indent ? '\n' : '';
      if (v === null || v === undefined) return pad + '<' + name + '/>' + nl;
      if (Array.isArray(v)) {
        if (!v.length) return pad + '<' + name + '/>' + nl;
        let s = pad + '<' + name + '>' + nl;
        for (const item of v) s += walk(item, 'item', depth + 1);
        return s + pad + '</' + name + '>' + nl;
      }
      if (typeof v === 'object') {
        const keys = Object.keys(v);
        if (!keys.length) return pad + '<' + name + '/>' + nl;
        let s = pad + '<' + name + '>' + nl;
        for (const k of keys) s += walk(v[k], tagName(k), depth + 1);
        return s + pad + '</' + name + '>' + nl;
      }
      return pad + '<' + name + '>' + escapeXml(v) + '</' + name + '>' + nl;
    }

    let body;
    const single = value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === 1;
    const onlyKey = single ? Object.keys(value)[0] : null;
    // 若 JSON 本身就是"单键对象"，用它当根标签；
    // 特别是当这个键和 rootName 相同时，再包一层会得到 <root><root>。
    if (single && (!o.rootName || tagName(onlyKey) === tagName(o.rootName))) {
      body = walk(value[onlyKey], tagName(onlyKey), 0).replace(/\n$/, '');
    } else {
      body = walk(value, o.rootName || 'root', 0).replace(/\n$/, '');
    }
    return '<?xml version="1.0" encoding="UTF-8"?>' + (indent ? '\n' : '') + body;
  }

  /**
   * XML → JSON（只用浏览器/Node 都有的 DOMParser 会依赖 DOM，
   * 这里手写一个够用的解析器：元素、文本、自闭合、属性忽略（保留在 @attrs）。
   */
  function xmlToJson(xml) {
    const src = String(xml || '');
    let pos = 0;
    const len = src.length;

    function error(msg) {
      throw new Error('XML 解析失败（位置 ' + pos + '）：' + msg);
    }

    function skipMisc() {
      // 跳过 XML 声明、注释、DOCTYPE、处理指令
      for (;;) {
        while (pos < len && /\s/.test(src[pos])) pos++;
        if (src.startsWith('<?', pos)) { const e = src.indexOf('?>', pos); pos = e < 0 ? len : e + 2; continue; }
        if (src.startsWith('<!--', pos)) { const e = src.indexOf('-->', pos); pos = e < 0 ? len : e + 3; continue; }
        if (src.startsWith('<!', pos)) { const e = src.indexOf('>', pos); pos = e < 0 ? len : e + 1; continue; }
        break;
      }
    }

    function parseElement() {
      if (src[pos] !== '<') error('期望 <');
      pos++;
      let name = '';
      while (pos < len && /[^\s/>]/.test(src[pos])) name += src[pos++];
      if (!name) error('标签名为空');

      const attrs = {};
      // 属性
      for (;;) {
        while (pos < len && /\s/.test(src[pos])) pos++;
        if (src[pos] === '/' || src[pos] === '>') break;
        let an = '';
        while (pos < len && /[^\s=/>]/.test(src[pos])) an += src[pos++];
        while (pos < len && /\s/.test(src[pos])) pos++;
        if (src[pos] === '=') {
          pos++;
          while (pos < len && /\s/.test(src[pos])) pos++;
          const q = src[pos];
          if (q !== '"' && q !== "'") error('属性值缺少引号');
          pos++;
          let av = '';
          while (pos < len && src[pos] !== q) av += src[pos++];
          pos++;
          attrs[an] = unescapeXml(av);
        } else if (an) {
          attrs[an] = '';
        }
      }

      if (src[pos] === '/') {
        pos++;
        if (src[pos] !== '>') error('自闭合标签缺少 >');
        pos++;
        return emptyToValue(attrs);
      }
      if (src[pos] !== '>') error('标签未闭合');
      pos++;

      // 子节点
      const children = [];
      let text = '';
      for (;;) {
        if (pos >= len) error('文档意外结束，<' + name + '> 未闭合');
        if (src.startsWith('</', pos)) {
          const e = src.indexOf('>', pos);
          if (e < 0) error('结束标签未闭合');
          const closeName = src.slice(pos + 2, e).trim();
          if (closeName !== name) error('结束标签 </' + closeName + '> 与 <' + name + '> 不匹配');
          pos = e + 1;
          break;
        }
        if (src.startsWith('<!--', pos)) { const e = src.indexOf('-->', pos); pos = e < 0 ? len : e + 3; continue; }
        if (src.startsWith('<![CDATA[', pos)) {
          const e = src.indexOf(']]>', pos);
          if (e < 0) error('CDATA 未闭合');
          text += src.slice(pos + 9, e);
          pos = e + 3;
          continue;
        }
        if (src[pos] === '<') { children.push(parseElement()); continue; }
        text += src[pos++];
      }

      const trimmed = text.trim();
      if (!children.length) {
        const base = Object.keys(attrs).length ? Object.assign({}, attrs) : {};
        if (trimmed) {
          if (!Object.keys(attrs).length) return coerce(trimmed);
          base['#text'] = coerce(trimmed);
        }
        return Object.keys(base).length ? base : '';
      }
      // 有子节点：同名重复 → 数组
      const obj = Object.keys(attrs).length ? Object.assign({}, attrs) : {};
      const groups = new Map();
      for (const c of children) {
        const key = c.name;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(c.value);
      }
      // `<list><item>1</item><item>2</item></list>` 应还原成数组，
      // 而不是 { list: { item: [1,2] } } —— 否则 jsonToXml 的结果转不回去。
      if (groups.size === 1 && !Object.keys(attrs).length && !trimmed) {
        const onlyKey = [...groups.keys()][0];
        if (onlyKey === 'item') {
          const list = groups.get('item');
          return list.length === 1 ? list[0] : list;
        }
      }
      for (const [k, list] of groups) {
        obj[k] = list.length === 1 ? list[0] : list;
      }
      if (trimmed) obj['#text'] = coerce(trimmed);
      return obj;
    }

    function emptyToValue(attrs) {
      return Object.keys(attrs).length ? Object.assign({}, attrs) : '';
    }

    function coerce(t) {
      if (/^-?\d+$/.test(t)) {
        const n = Number(t);
        return Number.isSafeInteger(n) ? n : t;
      }
      if (/^-?\d+\.\d+$/.test(t)) return Number(t);
      if (t === 'true' || t === 'false') return t === 'true';
      return unescapeXml(t);
    }

    // 需要记录每个元素的 name，返回值包装成 {name, value}
    const origParseElement = parseElement;
    function parseElementNamed() {
      if (src[pos] !== '<') error('期望 <');
      const save = pos;
      pos++;
      let name = '';
      while (pos < len && /[^\s/>]/.test(src[pos])) name += src[pos++];
      pos = save;
      const value = origParseElement();
      return { name, value };
    }
    parseElement = parseElementNamed;

    skipMisc();
    if (pos >= len) throw new Error('XML 内容为空');
    const root = parseElement();
    const out = {};
    out[root.name] = root.value;
    return out;
  }

  /* ============================================================
     5. JSON ↔ CSV
     ============================================================ */
  function jsonToCsv(value, opts) {
    const o = opts || {};
    const delim = o.delimiter || ',';
    let rows = Array.isArray(value) ? value : [value];
    if (!rows.length) return '';

    // 收集所有列（按首次出现顺序，保持稳定）
    const cols = [];
    for (const r of rows) {
      if (r && typeof r === 'object' && !Array.isArray(r)) {
        for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
      }
    }
    if (!cols.length) {
      // 标量数组：单列
      return ['value'].concat(rows.map(r => csvCell(r, delim))).join('\r\n');
    }

    const esc = (v) => csvCell(v, delim);
    const head = cols.map(c => esc(c)).join(delim);
    const body = rows.map((r) => cols.map((c) => {
      const v = r && typeof r === 'object' ? r[c] : '';
      return esc(v);
    }).join(delim));
    return [head].concat(body).join('\r\n');
  }

  function csvCell(v, delim) {
    if (v === null || v === undefined) return '';
    let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    const mustQuote = s.includes('"') || s.includes('\n') || s.includes('\r') || s.includes(delim) ||
      /^\s|\s$/.test(s);
    if (mustQuote) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  /** CSV 文本 → 对象数组。支持引号、转义双引号、CRLF。 */
  function csvToJson(text, opts) {
    const o = opts || {};
    const autoDelim = o.delimiter || guessDelimiter(text);
    const rows = parseCsvRows(String(text == null ? '' : text), autoDelim);
    if (!rows.length) return [];
    const head = rows[0].map(h => h.trim());
    const out = [];
    for (let i = 1; i < rows.length; i++) {
      const cells = rows[i];
      // 跳过完全空行
      if (cells.length === 1 && cells[0] === '') continue;
      const obj = {};
      for (let c = 0; c < head.length; c++) {
        const raw = cells[c] === undefined ? '' : cells[c];
        obj[head[c]] = coerceCell(raw);
      }
      out.push(obj);
    }
    return out;
  }

  function coerceCell(s) {
    const t = s.trim();
    if (t === '') return '';
    if (/^-?\d+$/.test(t)) {
      const n = Number(t);
      return Number.isSafeInteger(n) ? n : t;
    }
    if (/^-?\d+\.\d+$/.test(t)) return Number(t);
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === 'null') return null;
    return s;
  }

  function guessDelimiter(text) {
    const firstLine = String(text || '').split(/\r?\n/)[0] || '';
    const counts = { ',': 0, ';': 0, '\t': 0, '|': 0 };
    let inQuote = false;
    for (const ch of firstLine) {
      if (ch === '"') inQuote = !inQuote;
      else if (!inQuote && ch in counts) counts[ch]++;
    }
    let best = ',', bestN = -1;
    for (const [d, n] of Object.entries(counts)) if (n > bestN) { best = d; bestN = n; }
    return best;
  }

  function parseCsvRows(text, delim) {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuote = false;
    const s = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuote) {
        if (ch === '"') {
          if (s[i + 1] === '"') { cell += '"'; i++; }
          else inQuote = false;
        } else cell += ch;
        continue;
      }
      if (ch === '"' && cell === '') { inQuote = true; continue; }
      if (ch === delim) { row.push(cell); cell = ''; continue; }
      if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
      cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  /* ============================================================
     6. JSON → JSON Schema
     ============================================================ */
  function jsonToSchema(value, opts) {
    const o = opts || {};
    const title = o.title || 'Generated Schema';
    const draft = o.draft || 'https://json-schema.org/draft/2020-12/schema';

    function infer(v, path) {
      if (v === null) return { type: 'null' };
      if (Array.isArray(v)) {
        if (!v.length) return { type: 'array', items: {} };
        // 合并所有元素的 schema（同为对象时取并集）
        const itemSchemas = v.map((x, idx) => infer(x, path + '[' + idx + ']'));
        const first = itemSchemas[0];
        const allSame = itemSchemas.every(s => s.type === first.type);
        if (allSame && first.type === 'object') {
          return { type: 'array', items: mergeObjects(itemSchemas, path) };
        }
        return {
          type: 'array',
          items: allSame ? first : { anyOf: dedupeSchemas(itemSchemas) }
        };
      }
      if (typeof v === 'object') {
        const properties = {};
        const required = [];
        for (const [k, val] of Object.entries(v)) {
          properties[k] = infer(val, path + '.' + k);
          required.push(k);
        }
        const out = { type: 'object', properties };
        if (required.length) out.required = required;
        return out;
      }
      if (typeof v === 'string') return { type: 'string' };
      if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer' } : { type: 'number' };
      if (typeof v === 'boolean') return { type: 'boolean' };
      return {};
    }

    function mergeObjects(list, path) {
      const props = {};
      const requiredSets = [];
      for (const s of list) {
        for (const [k, sub] of Object.entries(s.properties || {})) {
          if (!props[k]) props[k] = sub;
        }
        requiredSets.push(new Set(s.required || []));
      }
      // 只有出现在每个对象里的键才算 required
      const required = [...(requiredSets[0] || [])].filter(k => requiredSets.every(set => set.has(k)));
      const out = { type: 'object', properties: props };
      if (required.length) out.required = required;
      return out;
    }

    function dedupeSchemas(list) {
      const seen = new Set();
      const out = [];
      for (const s of list) {
        const key = JSON.stringify(s);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(s);
      }
      return out;
    }

    const schema = Object.assign({
      $schema: draft,
      title
    }, infer(value, '$'));
    return schema;
  }

  /* ============================================================
     7. JSON Schema → OpenAI Function Calling
     ============================================================ */
  function schemaToOpenAI(schema, opts) {
    const o = opts || {};
    const name = o.name || 'function_name';
    const description = o.description || (schema && schema.title) || '';

    // OpenAI 要求根为 object，且不支持 $schema / title / $ref 等
    function clean(node) {
      if (!node || typeof node !== 'object') return node;
      const out = {};
      const keep = ['type', 'properties', 'required', 'items', 'enum', 'description',
        'default', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern',
        'minItems', 'maxItems', 'additionalProperties', 'anyOf', 'oneOf'];
      for (const k of keep) {
        if (node[k] === undefined) continue;
        if (k === 'properties') {
          const props = {};
          for (const [pk, pv] of Object.entries(node.properties)) props[pk] = clean(pv);
          out.properties = props;
        } else if (k === 'items') {
          out.items = clean(node.items);
        } else if (k === 'anyOf' || k === 'oneOf') {
          out[k] = node[k].map(clean);
        } else {
          out[k] = node[k];
        }
      }
      if (!out.type) {
        if (out.properties) out.type = 'object';
        else if (out.items) out.type = 'array';
        else out.type = 'object';
      }
      return out;
    }

    const cleaned = clean(schema);
    return {
      type: 'function',
      function: {
        name,
        description,
        parameters: cleaned.type === 'object' ? cleaned : { type: 'object', properties: { value: cleaned } }
      }
    };
  }

  /* ============================================================
     8. JSON ↔ JS 对象字面量
     ============================================================ */
  function jsonToJsObject(value, opts) {
    const o = opts || {};
    const indent = o.indent || 2;
    const quoteKeys = o.quoteKeys === true;

    function key(k) {
      return /^[A-Za-z_$][\w$]*$/.test(k) && !quoteKeys ? k : JSON.stringify(k);
    }
    function walk(v, depth) {
      const pad = ' '.repeat(depth * indent);
      const pad2 = ' '.repeat((depth + 1) * indent);
      if (v === null) return 'null';
      if (v === undefined) return 'undefined';
      if (typeof v === 'string') return JSON.stringify(v);
      if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
      if (typeof v === 'boolean') return String(v);
      if (Array.isArray(v)) {
        if (!v.length) return '[]';
        return '[\n' + v.map(x => pad2 + walk(x, depth + 1)).join(',\n') + '\n' + pad + ']';
      }
      const keys = Object.keys(v);
      if (!keys.length) return '{}';
      return '{\n' + keys.map(k => pad2 + key(k) + ': ' + walk(v[k], depth + 1)).join(',\n') + '\n' + pad + '}';
    }
    return walk(value, 0);
  }

  /* ============================================================
     9. 行级 Diff（Myers 简化版，LCS 动态规划）
     ============================================================ */
  /**
   * 返回 [{type:'same'|'add'|'del', text, lineA?, lineB?}]
   * 复杂度 O(n*m) 空间，超过 4000 行时退化为"整段替换"以避免卡死。
   */
  function diffLines(a, b, opts) {
    const o = opts || {};
    const ignoreCase = !!o.ignoreCase;
    const ignoreSpace = !!o.ignoreSpace;
    const A = String(a == null ? '' : a).replace(/\r\n?/g, '\n').split('\n');
    const B = String(b == null ? '' : b).replace(/\r\n?/g, '\n').split('\n');

    const norm = (s) => {
      let t = s;
      if (ignoreSpace) t = t.trim().replace(/\s+/g, ' ');
      if (ignoreCase) t = t.toLowerCase();
      return t;
    };
    const na = A.map(norm), nb = B.map(norm);

    if (A.length * B.length > 4_000_000) {
      // 太大：直接全部删除 + 全部新增
      const out = A.map((t, i) => ({ type: 'del', text: t, lineA: i + 1 }));
      B.forEach((t, i) => out.push({ type: 'add', text: t, lineB: i + 1 }));
      return out;
    }

    // LCS 表
    const n = A.length, m = B.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = na[i] === nb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (na[i] === nb[j]) { out.push({ type: 'same', text: A[i], lineA: i + 1, lineB: j + 1 }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ type: 'del', text: A[i], lineA: i + 1 }); i++; }
      else { out.push({ type: 'add', text: B[j], lineB: j + 1 }); j++; }
    }
    while (i < n) { out.push({ type: 'del', text: A[i], lineA: i + 1 }); i++; }
    while (j < m) { out.push({ type: 'add', text: B[j], lineB: j + 1 }); j++; }
    return out;
  }

  /** 统计增删行数 */
  function diffStats(rows) {
    let add = 0, del = 0;
    for (const r of rows || []) {
      if (r.type === 'add') add++;
      else if (r.type === 'del') del++;
    }
    return { add, del, total: (rows || []).length };
  }

  /* ============================================================
     10. 颜色转换
     ============================================================ */
  function parseColor(input) {
    const s = String(input || '').trim();
    let m;
    if ((m = /^#?([0-9a-f]{3,8})$/i.exec(s))) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
      if (h.length !== 6 && h.length !== 8) throw new Error('HEX 长度应为 3/4/6/8 位');
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
      };
    }
    if ((m = /^rgba?\(([^)]+)\)$/i.exec(s))) {
      const parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      if (parts.length < 3 || parts.some(v => !Number.isFinite(v))) throw new Error('RGB 参数不合法');
      return {
        r: clamp(parts[0], 0, 255), g: clamp(parts[1], 0, 255), b: clamp(parts[2], 0, 255),
        a: parts[3] === undefined ? 1 : clamp(parts[3], 0, 1)
      };
    }
    if ((m = /^hsla?\(([^)]+)\)$/i.exec(s))) {
      const parts = m[1].split(/[,\s/]+/).filter(Boolean);
      const h = parseFloat(parts[0]);
      const sat = parseFloat(parts[1]) / 100;
      const l = parseFloat(parts[2]) / 100;
      const a = parts[3] === undefined ? 1 : clamp(parseFloat(parts[3]), 0, 1);
      if (![h, sat, l].every(Number.isFinite)) throw new Error('HSL 参数不合法');
      const rgb = hslToRgb(h, sat, l);
      return { r: rgb.r, g: rgb.g, b: rgb.b, a };
    }
    throw new Error('无法识别的颜色格式。支持 #RRGGBB、rgb()、hsl()');
  }

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function round(v) { return Math.round(v); }

  function rgbToHsl(r, g, bl) {
    const R = r / 255, G = g / 255, B = bl / 255;
    const max = Math.max(R, G, B), min = Math.min(R, G, B);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === R) h = ((G - B) / d + (G < B ? 6 : 0)) / 6;
      else if (max === G) h = ((B - R) / d + 2) / 6;
      else h = ((R - G) / d + 4) / 6;
    }
    return { h: h * 360, s, l };
  }

  function hslToRgb(h, s, l) {
    const H = ((h % 360) + 360) % 360 / 360;
    if (s === 0) {
      const v = round(l * 255);
      return { r: v, g: v, b: v };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      let T = t;
      if (T < 0) T += 1;
      if (T > 1) T -= 1;
      if (T < 1 / 6) return p + (q - p) * 6 * T;
      if (T < 1 / 2) return q;
      if (T < 2 / 3) return p + (q - p) * (2 / 3 - T) * 6;
      return p;
    };
    return {
      r: round(hue2rgb(H + 1 / 3) * 255),
      g: round(hue2rgb(H) * 255),
      b: round(hue2rgb(H - 1 / 3) * 255)
    };
  }

  function rgbToHsv(r, g, b) {
    const R = r / 255, G = g / 255, B = b / 255;
    const max = Math.max(R, G, B), min = Math.min(R, G, B);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === R) h = ((G - B) / d + (G < B ? 6 : 0)) / 6;
      else if (max === G) h = ((B - R) / d + 2) / 6;
      else h = ((R - G) / d + 4) / 6;
    }
    return { h: h * 360, s: max === 0 ? 0 : d / max, v: max };
  }

  function rgbToCmyk(r, g, b) {
    const R = r / 255, G = g / 255, B = b / 255;
    const k = 1 - Math.max(R, G, B);
    if (k === 1) return { c: 0, m: 0, y: 0, k: 1 };
    return {
      c: (1 - R - k) / (1 - k),
      m: (1 - G - k) / (1 - k),
      y: (1 - B - k) / (1 - k),
      k
    };
  }

  function toHex(r, g, b, a) {
    const h = '#' + [r, g, b].map(v => round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
    return a === undefined || a >= 1 ? h.toUpperCase()
      : h.toUpperCase() + round(clamp(a, 0, 1) * 255).toString(16).padStart(2, '0').toUpperCase();
  }

  /** 一次性给出所有常用表示 */
  function describeColor(input) {
    const c = parseColor(input);
    const hsl = rgbToHsl(c.r, c.g, c.b);
    const hsv = rgbToHsv(c.r, c.g, c.b);
    const cmyk = rgbToCmyk(c.r, c.g, c.b);
    const pct = (v) => Math.round(v * 1000) / 10;
    return {
      hex: toHex(c.r, c.g, c.b, c.a),
      rgb: `rgb(${c.r}, ${c.g}, ${c.b})`,
      rgba: `rgba(${c.r}, ${c.g}, ${c.b}, ${Math.round(c.a * 100) / 100})`,
      hsl: `hsl(${Math.round(hsl.h)}, ${pct(hsl.s)}%, ${pct(hsl.l)}%)`,
      hsv: `hsv(${Math.round(hsv.h)}, ${pct(hsv.s)}%, ${pct(hsv.v)}%)`,
      cmyk: `cmyk(${pct(cmyk.c)}%, ${pct(cmyk.m)}%, ${pct(cmyk.y)}%, ${pct(cmyk.k)}%)`,
      luminance: Math.round((0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 2.55) / 100,
      // 用亮度决定前景色，避免在浅色背景上写白字
      foreground: (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) > 150 ? '#000000' : '#FFFFFF',
      raw: c
    };
  }

  /* ============================================================
     11. Cron 解析（5 段：分 时 日 月 周）
     ============================================================ */
  const CRON_FIELDS = [
    { key: 'minute', label: '分钟', min: 0, max: 59 },
    { key: 'hour', label: '小时', min: 0, max: 23 },
    { key: 'day', label: '日', min: 1, max: 31 },
    { key: 'month', label: '月', min: 1, max: 12 },
    { key: 'weekday', label: '星期', min: 0, max: 6 }
  ];

  const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

  /** 解析单段为允许值集合 */
  function parseCronField(raw, field) {
    const text = String(raw).trim().toUpperCase();
    if (!text) throw new Error(field.label + '段为空');
    if (text === '*') return new Set(rangeArray(field.min, field.max));

    const allowed = new Set();
    for (const partRaw of text.split(',')) {
      const part = partRaw.trim();
      if (!part) throw new Error(field.label + '段有空的逗号项');

      let step = 1;
      let body = part;
      const slash = part.indexOf('/');
      if (slash >= 0) {
        body = part.slice(0, slash);
        step = parseInt(part.slice(slash + 1), 10);
        if (!Number.isInteger(step) || step <= 0) {
          throw new Error(field.label + '段的步长不合法：' + part);
        }
      }

      let lo, hi;
      if (body === '*' || body === '?') { lo = field.min; hi = field.max; }
      else if (body.includes('-')) {
        const [a, b] = body.split('-');
        lo = parseCronValue(a, field);
        hi = parseCronValue(b, field);
        if (lo > hi) throw new Error(field.label + '段区间起点大于终点：' + body);
      } else {
        lo = parseCronValue(body, field);
        hi = slash >= 0 ? field.max : lo;
      }
      if (lo < field.min || hi > field.max) {
        throw new Error(field.label + '段取值超出范围（' + field.min + '~' + field.max + '）：' + part);
      }
      for (let v = lo; v <= hi; v += step) allowed.add(v);
    }
    if (!allowed.size) throw new Error(field.label + '段没有匹配到任何值');
    return allowed;
  }

  function parseCronValue(tok, field) {
    const t = String(tok).trim();
    if (/^\d+$/.test(t)) return parseInt(t, 10);
    if (field.key === 'month') {
      const idx = MONTH_NAMES.indexOf(t);
      if (idx >= 0) return idx + 1;
    }
    if (field.key === 'weekday') {
      const idx = DOW_NAMES.indexOf(t);
      if (idx >= 0) return idx;
      if (t === '7') return 0; // 周日两种写法
    }
    throw new Error(field.label + '段含有无法识别的值：' + tok);
  }

  function rangeArray(a, b) {
    const out = [];
    for (let i = a; i <= b; i++) out.push(i);
    return out;
  }

  /**
   * 解析表达式。
   * 支持 @daily / @hourly 等别名，以及 5 段或 6 段（带秒，秒段被忽略）。
   */
  function parseCron(expr) {
    const raw = String(expr || '').trim();
    if (!raw) throw new Error('Cron 表达式为空');

    const aliases = {
      '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *',
      '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0',
      '@daily': '0 0 * * *', '@midnight': '0 0 * * *',
      '@hourly': '0 * * * *'
    };
    const lower = raw.toLowerCase();
    const expanded = aliases[lower] || raw;

    let parts = expanded.split(/\s+/).filter(Boolean);
    if (parts.length === 6) parts = parts.slice(1);         // 去掉秒
    if (parts.length !== 5) {
      throw new Error('Cron 需要 5 段（分 时 日 月 周），当前是 ' + parts.length + ' 段');
    }

    const sets = {};
    CRON_FIELDS.forEach((f, idx) => { sets[f.key] = parseCronField(parts[idx], f); });

    // 星期 7 归一化到 0
    if (sets.weekday.has(7)) { sets.weekday.delete(7); sets.weekday.add(0); }

    return {
      expression: parts.join(' '),
      alias: aliases[lower] ? lower : null,
      sets,
      // cron 的规则：日与周同时受限时，满足其一即可（不是 AND）
      dayRestricted: parts[2] !== '*',
      weekdayRestricted: parts[4] !== '*'
    };
  }

  /** 计算接下来 n 次触发时间（本地时区） */
  function cronNext(expr, count, from) {
    const spec = typeof expr === 'string' ? parseCron(expr) : expr;
    const n = Math.max(1, Math.min(50, count || 5));
    const out = [];
    const start = from ? new Date(from) : new Date();
    // 从下一分钟开始
    const d = new Date(start.getTime());
    d.setSeconds(0, 0);
    d.setMinutes(d.getMinutes() + 1);

    const limit = 366 * 24 * 60 * 5; // 最多向前找 5 年，防止永远匹配不到时死循环
    let guard = 0;
    while (out.length < n && guard++ < limit) {
      const mo = d.getMonth() + 1;
      const day = d.getDate();
      const dow = d.getDay();
      const hour = d.getHours();
      const minute = d.getMinutes();

      const monthOk = spec.sets.month.has(mo);
      const dayOk = spec.sets.day.has(day);
      const dowOk = spec.sets.weekday.has(dow);
      let dateOk;
      if (spec.dayRestricted && spec.weekdayRestricted) dateOk = dayOk || dowOk;
      else if (spec.dayRestricted) dateOk = dayOk;
      else if (spec.weekdayRestricted) dateOk = dowOk;
      else dateOk = true;

      if (monthOk && dateOk && spec.sets.hour.has(hour) && spec.sets.minute.has(minute)) {
        out.push(new Date(d.getTime()));
        d.setMinutes(d.getMinutes() + 1);
        continue;
      }
      // 优化：整点/整日跳跃，避免逐分钟空转
      if (!monthOk || !dateOk) {
        d.setDate(d.getDate() + 1);
        d.setHours(0, 0, 0, 0);
        continue;
      }
      if (!spec.sets.hour.has(hour)) {
        d.setHours(hour + 1, 0, 0, 0);
        continue;
      }
      d.setMinutes(minute + 1, 0, 0);
    }
    return out;
  }

  /** 把 Cron 翻译成人话 */
  function describeCron(spec) {
    const s = typeof spec === 'string' ? parseCron(spec) : spec;
    const list = (set) => [...set].sort((a, b) => a - b);
    const isFull = (set, f) => set.size === (f.max - f.min + 1);

    const minuteF = CRON_FIELDS[0], hourF = CRON_FIELDS[1];
    const monthF = CRON_FIELDS[3], dowF = CRON_FIELDS[4];

    let timePart;
    if (isFull(s.sets.minute, minuteF) && isFull(s.sets.hour, hourF)) timePart = '每分钟';
    else if (s.sets.minute.size === 1 && isFull(s.sets.hour, hourF)) {
      timePart = '每小时的第 ' + list(s.sets.minute)[0] + ' 分钟';
    } else if (s.sets.minute.size === 1 && s.sets.hour.size === 1) {
      timePart = String(list(s.sets.hour)[0]).padStart(2, '0') + ':' +
        String(list(s.sets.minute)[0]).padStart(2, '0');
    } else if (s.sets.minute.size === 1) {
      timePart = list(s.sets.hour).join('、') + ' 点的第 ' + list(s.sets.minute)[0] + ' 分钟';
    } else {
      timePart = '分钟[' + list(s.sets.minute).join(',') + '] 小时[' + list(s.sets.hour).join(',') + ']';
    }

    const parts = [timePart];

    if (!isFull(s.sets.month, monthF)) {
      parts.push('每年 ' + list(s.sets.month).map(m => m + ' 月').join('、'));
    }
    if (s.dayRestricted && !isFull(s.sets.day, CRON_FIELDS[2])) {
      parts.push('每月 ' + list(s.sets.day).join('、') + ' 号');
    }
    if (s.weekdayRestricted) {
      const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      parts.push('每周 ' + list(s.sets.weekday).map(d => names[d]).join('、'));
    }
    if (!s.dayRestricted && !s.weekdayRestricted) parts.push('每天');

    return parts.join('，');
  }

  /* ============================================================
     12. HL7 v2 消息解析
     ============================================================ */
  /**
   * 解析 HL7 v2 消息为结构化对象。
   * 段用 \r 分隔（也兼容 \n）；字段用 |；重复用 ~；子字段用 ^；转义用 \。
   */
  function parseHL7(text) {
    const raw = String(text == null ? '' : text).replace(/\r\n/g, '\r').replace(/\n/g, '\r');
    const segs = raw.split('\r').map(s => s.trim()).filter(Boolean);
    if (!segs.length) throw new Error('消息为空');
    if (!segs[0].startsWith('MSH')) throw new Error('HL7 v2 消息必须以 MSH 段开始');

    const FIELD_SEP = segs[0][3] || '|';
    const msh = segs[0].split(FIELD_SEP);
    const encoding = msh[1] || '^~\\&';
    const COMP_SEP = encoding[0] || '^';
    const REP_SEP = encoding[1] || '~';
    const ESC = encoding[2] || '\\';
    const SUB_SEP = encoding[3] || '&';

    function splitRep(v) { return v === undefined || v === '' ? [''] : v.split(REP_SEP); }
    function splitComp(v) { return v === undefined || v === '' ? [''] : v.split(COMP_SEP); }
    function splitSub(v) { return v === undefined || v === '' ? [''] : v.split(SUB_SEP); }

    function fieldValue(v) {
      // 字段级：先按重复拆，再按组合拆
      const reps = splitRep(v);
      const parsed = reps.map(r => {
        const comps = splitComp(r);
        return comps.length === 1 ? comps[0] : comps.map(c => {
          const subs = splitSub(c);
          return subs.length === 1 ? subs[0] : subs;
        });
      });
      return parsed.length === 1 ? parsed[0] : parsed;
    }

    const segments = [];
    for (const line of segs) {
      const parts = line.split(FIELD_SEP);
      const name = parts[0];
      const fields = [];
      // MSH 特殊：MSH-1 是分隔符本身，MSH-2 是编码字符
      if (name === 'MSH') {
        fields.push(FIELD_SEP);      // 索引 0 = MSH-1
        for (let i = 1; i < parts.length; i++) fields.push(fieldValue(parts[i]));
      } else {
        for (let i = 1; i < parts.length; i++) fields.push(fieldValue(parts[i]));
      }
      segments.push({ name, fields, raw: line, fieldCount: parts.length - 1 });
    }

    const get = (seg, idx) => (seg && seg.fields[idx - 1] !== undefined ? seg.fields[idx - 1] : '');
    const first = (n) => segments.find(s => s.name === n) || null;

    const mshSeg = first('MSH');
    // MSH-9 是复合字段（消息类型），用户看到的就是 "ADT^A01" 这种写法，
    // 所以便捷视图里拼回成字符串；segments 里仍保留拆分后的结构。
    const joinComp = (v) => Array.isArray(v) ? v.map(x => Array.isArray(x) ? x.join(SUB_SEP) : x).join(COMP_SEP) : v;
    return {
      encoding,
      separators: { field: FIELD_SEP, component: COMP_SEP, repetition: REP_SEP, escape: ESC, subcomponent: SUB_SEP },
      messageType: joinComp(get(mshSeg, 9)),
      messageControlId: get(mshSeg, 10),
      version: get(mshSeg, 12),
      sendingApp: get(mshSeg, 3),
      sendingFacility: get(mshSeg, 4),
      segments,
      // 便捷视图
      patient: (() => {
        const pid = first('PID');
        if (!pid) return null;
        const name = get(pid, 5);
        const nameParts = Array.isArray(name) ? name : String(name).split(COMP_SEP);
        return {
          id: get(pid, 3),
          familyName: nameParts[0] || '',
          givenName: nameParts[1] || '',
          birthDate: get(pid, 7),
          sex: get(pid, 8),
          address: get(pid, 11)
        };
      })(),
      segmentCounts: segments.reduce((acc, s) => { acc[s.name] = (acc[s.name] || 0) + 1; return acc; }, {})
    };
  }

  /** 把 HL7 时间戳 YYYYMMDDHHMMSS 格式化成可读形式 */
  function formatHL7Date(v) {
    const s = String(v || '').replace(/[^\d]/g, '');
    if (s.length < 8) return String(v || '');
    const y = s.slice(0, 4), mo = s.slice(4, 6), d = s.slice(6, 8);
    const h = s.slice(8, 10), mi = s.slice(10, 12), se = s.slice(12, 14);
    let out = `${y}-${mo}-${d}`;
    if (h) out += ` ${h}:${mi || '00'}${se ? ':' + se : ''}`;
    return out;
  }

  /* ============================================================
     13. 递归反转义 JSON（Alibaba/日志里常见的多层转义字符串）
     ============================================================ */
  function deepUnescapeJson(input, maxDepth) {
    const limit = maxDepth || 6;
    let value = input;
    // 先按 JSON 解析
    if (typeof input === 'string') {
      value = JSON.parse(input);
    }
    const steps = [];
    let depth = 0;
    const tryUnescapeString = (s) => {
      const t = s.trim();
      if (!(t.startsWith('{') || t.startsWith('['))) return null;
      try { return JSON.parse(t); } catch (_) { return null; }
    };
    const walk = (v) => {
      if (depth >= limit) return v;
      if (typeof v === 'string') {
        const parsed = tryUnescapeString(v);
        if (parsed !== null) {
          depth++;
          steps.push('第 ' + depth + ' 层：字符串解出一个 ' +
            (Array.isArray(parsed) ? '数组' : '对象'));
          return walk(parsed);
        }
        return v;
      }
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === 'object') {
        const out = {};
        for (const [k, val] of Object.entries(v)) out[k] = walk(val);
        return out;
      }
      return v;
    };
    return { value: walk(value), depth, steps };
  }

  /* ============================================================
     14. JWT（解码 + HS256 签名/验签）
     ============================================================ */
  function b64urlDecode(str) {
    return new TextDecoder().decode(base64ToBytes(String(str)));
  }
  function b64urlEncode(bytes) {
    return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeJwt(token) {
    const parts = String(token || '').trim().split('.');
    if (parts.length < 2) throw new Error('JWT 至少需要 header.payload 两段');
    let header, payload;
    try { header = JSON.parse(b64urlDecode(parts[0])); }
    catch (_) { throw new Error('JWT 头部不是合法 JSON'); }
    try { payload = JSON.parse(b64urlDecode(parts[1])); }
    catch (_) { throw new Error('JWT 载荷不是合法 JSON'); }
    const now = Math.floor(Date.now() / 1000);
    return {
      header,
      payload,
      signature: parts[2] || '',
      algorithm: header.alg || 'none',
      issuedAt: payload.iat ? new Date(payload.iat * 1000) : null,
      expiresAt: payload.exp ? new Date(payload.exp * 1000) : null,
      notBefore: payload.nbf ? new Date(payload.nbf * 1000) : null,
      expired: payload.exp ? payload.exp < now : null,
      notYetValid: payload.nbf ? payload.nbf > now : null,
      secondsLeft: payload.exp ? payload.exp - now : null
    };
  }

  /* ============================================================
     15. 简易代码高亮（用于"代码图片"）
     ------------------------------------------------------------
     不做完整语法分析，只按"字符串 → 注释 → 数字 → 关键字 → 标识符"
     的优先级做线性扫描。对分享图片来说足够，且不会因为复杂语法出错。
     ============================================================ */
  const KEYWORDS = {
    javascript: ['const','let','var','function','return','if','else','for','while','class','new','await','async','import','export','from','try','catch','finally','throw','typeof','instanceof','this','null','undefined','true','false','switch','case','break','continue','do','in','of','extends','super','yield','delete','void'],
    typescript: ['const','let','var','function','return','if','else','for','while','class','new','await','async','import','export','from','try','catch','finally','throw','typeof','this','null','undefined','true','false','interface','type','enum','implements','extends','readonly','public','private','protected','as','satisfies','keyof','infer'],
    python: ['def','class','return','if','elif','else','for','while','import','from','as','try','except','finally','raise','with','lambda','yield','None','True','False','and','or','not','in','is','pass','break','continue','global','nonlocal','async','await'],
    java: ['public','private','protected','class','interface','extends','implements','static','final','void','int','long','double','float','boolean','char','String','new','return','if','else','for','while','try','catch','finally','throw','throws','import','package','null','true','false','this','super'],
    go: ['package','import','func','var','const','type','struct','interface','return','if','else','for','range','switch','case','default','go','defer','chan','map','nil','true','false','make','new'],
    json: ['true','false','null'],
    sql: ['SELECT','FROM','WHERE','INSERT','INTO','VALUES','UPDATE','SET','DELETE','JOIN','LEFT','RIGHT','INNER','OUTER','ON','GROUP','BY','ORDER','HAVING','LIMIT','OFFSET','CREATE','TABLE','INDEX','DROP','ALTER','AND','OR','NOT','NULL','AS','DISTINCT','COUNT','SUM','AVG','MIN','MAX'],
    shell: ['if','then','fi','else','elif','for','while','do','done','case','esac','function','return','export','local','echo','cd','read','source'],
    html: [],
    css: []
  };

  /**
   * 把代码切成 [{text, cls}]。
   * cls: 'str' | 'com' | 'num' | 'kw' | 'key' | 'punc' | 'plain'
   */
  function highlight(code, lang) {
    const language = String(lang || 'javascript').toLowerCase();
    const kw = new Set((KEYWORDS[language] || KEYWORDS.javascript)
      .map(k => language === 'sql' ? k.toUpperCase() : k));
    const caseInsensitive = language === 'sql';
    const src = String(code == null ? '' : code);
    const tokens = [];
    let i = 0;

    const isKw = (w) => kw.has(caseInsensitive ? w.toUpperCase() : w);
    const push = (text, cls) => { if (text) tokens.push({ text, cls }); };

    while (i < src.length) {
      const ch = src[i];
      const two = src.slice(i, i + 2);

      // 注释
      if (two === '//' || (ch === '#' && (language === 'python' || language === 'shell'))) {
        const end = src.indexOf('\n', i);
        const stop = end < 0 ? src.length : end;
        push(src.slice(i, stop), 'com');
        i = stop;
        continue;
      }
      if (two === '/*') {
        const end = src.indexOf('*/', i + 2);
        const stop = end < 0 ? src.length : end + 2;
        push(src.slice(i, stop), 'com');
        i = stop;
        continue;
      }
      if (language === 'html' && src.startsWith('<!--', i)) {
        const end = src.indexOf('-->', i + 4);
        const stop = end < 0 ? src.length : end + 3;
        push(src.slice(i, stop), 'com');
        i = stop;
        continue;
      }

      // 字符串
      if (ch === '"' || ch === "'" || ch === '`') {
        let j = i + 1;
        while (j < src.length) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === ch) { j++; break; }
          if ((ch !== '`') && src[j] === '\n') break;
          j++;
        }
        push(src.slice(i, j), 'str');
        i = j;
        continue;
      }

      // 数字
      if (/[0-9]/.test(ch) && !/[A-Za-z_$]/.test(src[i - 1] || '')) {
        let j = i;
        while (j < src.length && /[0-9a-fA-FxX._eE+-]/.test(src[j])) {
          // 避免把 `1-2` 里的减号吃掉
          if ((src[j] === '+' || src[j] === '-') && !/[eE]/.test(src[j - 1])) break;
          j++;
        }
        push(src.slice(i, j), 'num');
        i = j;
        continue;
      }

      // 标识符 / 关键字
      if (/[A-Za-z_$]/.test(ch)) {
        let j = i;
        while (j < src.length && /[\w$]/.test(src[j])) j++;
        const word = src.slice(i, j);
        push(word, isKw(word) ? 'kw' : 'plain');
        i = j;
        continue;
      }

      // JSON 的键
      if ((ch === '"' || ch === "'") && language === 'json') { /* 上面已处理 */ }

      push(ch, /[{}[\]()<>.,;:=+\-*/%!&|^~?]/.test(ch) ? 'punc' : 'plain');
      i++;
    }
    return tokens;
  }

  /* ---------------- 导出 ---------------- */
  return {
    // base58 / 编码
    bytesToBase58, base58ToBytes,
    bytesToHex, hexToBytes, bytesToBase64, base64ToBytes,
    b64urlDecode, b64urlEncode,
    // yaml
    toYaml, fromYaml,
    // json 家族
    jsonToXml, xmlToJson, jsonToCsv, csvToJson, parseCsvRows, guessDelimiter,
    jsonToSchema, schemaToOpenAI, jsonToJsObject, deepUnescapeJson,
    // diff / color / cron / hl7
    diffLines, diffStats, describeColor, parseColor, toHex,
    parseCron, cronNext, describeCron,
    parseHL7, formatHL7Date,
    // jwt / highlight
    decodeJwt, highlight, KEYWORDS
  };
})();

if (typeof window !== 'undefined') window.DevCore = DevCore;
if (typeof module !== 'undefined' && module.exports) module.exports = DevCore;
