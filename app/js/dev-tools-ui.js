/* ============================================================
   开发者工具 · 界面（app/js/dev-tools-ui.js）
   ------------------------------------------------------------
   22 个纯本地工具，全部在浏览器里算，不发任何网络请求。

   为什么把这些做成"一个页签 + 左侧列表"：
     它们的使用频次低但种类多（哈希、UUID、时间戳、JSON 转换…），
     平铺成 22 张卡片会让主导航变长。左侧列表能容纳增长，
     且切换成本比滚动低。

   与既有模块的关系：
     只使用 #dtRoot 容器，不碰其他面板；算法全部来自
     dev-tools-core.js（可在 Node 里单测），这里只负责交互与展示。
   ============================================================ */
'use strict';

const DevTools = (() => {
  const C = window.DevCore;

  /* ---------------- 小工具 ---------------- */
  /**
   * 创建元素。
   * 第三个及之后的参数可以是：HTML 字符串、DOM 节点、节点数组。
   * 早期版本只接受字符串（走 innerHTML），导致 `el('div', {}, btnA, btnB)`
   * 把按钮当成 [object HTMLButtonElement] 拼进 HTML 而全部丢失 ——
   * 这类错误只有真的点一下按钮才会暴露。
   */
  function el(tag, attrs) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k === 'html') n.innerHTML = v;
        else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
        else if (v === true) n.setAttribute(k, '');
        else n.setAttribute(k, String(v));
      }
    }
    for (let i = 2; i < arguments.length; i++) {
      const c = arguments[i];
      if (c == null || c === false) continue;
      if (Array.isArray(c)) {
        for (const x of c) if (x != null) n.appendChild(x);
      } else if (typeof c === 'string' || typeof c === 'number') {
        n.appendChild(document.createTextNode(String(c)));
      } else {
        n.appendChild(c);
      }
    }
    return n;
  }

  /** 需要一个容器把若干节点装起来时用 */
  function div(attrs) {
    const n = document.createElement('div');
    for (let i = 1; i < arguments.length; i++) {
      const c = arguments[i];
      if (c == null) continue;
      if (typeof c === 'string') n.insertAdjacentHTML('beforeend', c);
      else n.appendChild(c);
    }
    if (attrs && attrs.class) n.className = attrs.class;
    if (attrs && attrs.style) n.setAttribute('style', attrs.style);
    return n;
  }
  const icon = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  const ICON = {
    copy: icon('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>'),
    play: icon('<path d="m6 3 14 9-14 9V3z"/>'),
    trash: icon('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>'),
    swap: icon('<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>'),
    check: icon('<path d="M20 6 9 17l-5-5"/>')
  };

  function copyText(text) {
    if (!text) return;
    // navigator.clipboard 在 http://127.0.0.1 属于安全上下文，可用；
    // 退化路径用 textarea + execCommand，兼容极端情况。
    const done = () => toast('已复制', 'ok', 1400);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();

    function fallback() {
      const ta = el('textarea', { style: 'position:fixed;left:-9999px' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (_) { toast('复制失败，请手动选择', 'err'); }
      ta.remove();
    }
  }

  function field(label, node, hint) {
    const w = el('div', { class: 'dt-field' });
    if (label) {
      // 标签文本来自本模块常量，但仍然转义一次：避免以后有人把用户输入
      // 传进来时变成 XSS 入口（这是"默认安全"的写法，不是多余）
      w.appendChild(el('div', {
        class: 'dt-label',
        html: `<span>${esc(label)}</span>` + (hint ? `<span class="hint">${esc(hint)}</span>` : '')
      }));
    }
    w.appendChild(node);
    return w;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function out(placeholder) {
    const pre = el('pre', { class: 'dt-out', text: placeholder || '' });
    return pre;
  }
  function setOut(pre, text, kind) {
    pre.textContent = text == null ? '' : String(text);
    pre.className = 'dt-out' + (kind ? ' ' + kind : '');
  }
  function fail(pre, err) {
    setOut(pre, '出错：' + (err && err.message ? err.message : err), 'err');
  }

  function textarea(value, rows) {
    const ta = el('textarea', { class: 'dt-textarea', spellcheck: 'false' });
    ta.value = value || '';
    if (rows) ta.rows = rows;
    return ta;
  }

  function btn(label, onclick, cls) {
    return el('button', { type: 'button', class: 'dt-btn' + (cls ? ' ' + cls : ''), onclick }, label);
  }

  /* ============================================================
     工具定义
     ============================================================ */

  /* 1. 哈希 */
  function buildHash() {
    const wrap = el('div');
    const ta = textarea('', 6);
    ta.placeholder = '输入要计算哈希的文本…';
    const algs = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'];
    const selected = new Set(['SHA-256']);
    const chips = el('div', { class: 'dt-chips' });
    algs.forEach(a => {
      const b = el('button', { type: 'button', class: 'dt-chip', 'aria-pressed': selected.has(a) ? 'true' : 'false', onclick: () => {
        if (selected.has(a) && selected.size > 1) selected.delete(a);
        else selected.add(a);
        b.setAttribute('aria-pressed', selected.has(a) ? 'true' : 'false');
      } }, a);
      chips.appendChild(b);
    });

    const hmacKey = el('input', { class: 'dt-input', placeholder: '可选：填写后改用 HMAC 计算' });
    const result = out('结果会显示在这里');
    const fileInfo = el('div', { class: 'dt-hint' });
    const fileInput = el('input', { type: 'file', hidden: true });

    async function digestBytes(bytes, alg) {
      return new Uint8Array(await crypto.subtle.digest(alg, bytes));
    }
    async function hmacBytes(bytes, keyText, alg) {
      const key = await crypto.subtle.importKey(
        'raw', new TextEncoder().encode(keyText), { name: 'HMAC', hash: alg }, false, ['sign']);
      return new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes));
    }

    async function run() {
      try {
        const bytes = new TextEncoder().encode(ta.value);
        const key = hmacKey.value;
        const lines = [];
        for (const alg of algs) {
          if (!selected.has(alg)) continue;
          const h = key ? await hmacBytes(bytes, key, alg) : await digestBytes(bytes, alg);
          lines.push((key ? 'HMAC-' : '') + alg.padEnd(8) + C.bytesToHex(h));
        }
        setOut(result, lines.join('\n') || '请至少选择一种算法', lines.length ? 'ok' : 'err');
      } catch (e) { fail(result, e); }
    }

    fileInput.addEventListener('change', async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      try {
        const buf = new Uint8Array(await f.arrayBuffer());
        const lines = [`文件：${f.name}（${fmtSize(f.size)}）`];
        for (const alg of algs) {
          if (!selected.has(alg)) continue;
          const h = await digestBytes(buf, alg);
          lines.push('  ' + alg.padEnd(8) + C.bytesToHex(h));
        }
        fileInfo.textContent = '';
        setOut(result, lines.join('\n'), 'ok');
      } catch (e) { fail(result, e); }
    });

    wrap.append(
      field('文本', ta),
      field('算法', chips, '可多选'),
      field('HMAC 密钥', hmacKey, '留空 = 普通摘要'),
      el('div', { class: 'dt-row' },
        btn('计算哈希', run, 'primary'),
        btn('选择文件计算', () => fileInput.click()),
        btn('清空', () => { ta.value = ''; setOut(result, ''); })),
      fileInput, fileInfo,
      field('结果', result)
    );
    return wrap;
  }

  /* 2. UUID */
  function buildUuid() {
    const wrap = el('div');
    const count = el('input', { class: 'dt-input', type: 'number', value: '5', min: '1', max: '500' });
    const version = el('select', { class: 'dt-select' });
    version.innerHTML = '<option value="v4">v4（随机，最常用）</option><option value="v7">v7（按时间排序）</option>';
    const upper = el('input', { type: 'checkbox' });
    const noDash = el('input', { type: 'checkbox' });
    const result = out('');

    function uuidV4() {
      if (crypto.randomUUID) return crypto.randomUUID();
      const b = crypto.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      const h = C.bytesToHex(b);
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }

    /** v7：前 48 位是毫秒时间戳，后面随机；因此按字符串排序即按时间排序 */
    function uuidV7() {
      const ms = Date.now();
      const b = crypto.getRandomValues(new Uint8Array(16));
      b[0] = (ms / 2 ** 40) & 0xff;
      b[1] = (ms / 2 ** 32) & 0xff;
      b[2] = (ms / 2 ** 24) & 0xff;
      b[3] = (ms / 2 ** 16) & 0xff;
      b[4] = (ms / 2 ** 8) & 0xff;
      b[5] = ms & 0xff;
      b[6] = (b[6] & 0x0f) | 0x70;
      b[8] = (b[8] & 0x3f) | 0x80;
      const h = C.bytesToHex(b);
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }

    function run() {
      const n = Math.max(1, Math.min(500, parseInt(count.value, 10) || 1));
      const list = [];
      for (let i = 0; i < n; i++) {
        let u = version.value === 'v7' ? uuidV7() : uuidV4();
        if (noDash.checked) u = u.replace(/-/g, '');
        if (upper.checked) u = u.toUpperCase();
        list.push(u);
      }
      setOut(result, list.join('\n'), 'ok');
    }

    const label = (text, input) => {
      const l = el('label', { class: 'dt-check' });
      l.append(input, el('span', { text }));
      return l;
    };
    upper.addEventListener('change', run);
    noDash.addEventListener('change', run);

    wrap.append(
      el('div', { class: 'dt-grid2' },
        field('数量', count, '1~500'),
        field('版本', version)),
      el('div', { class: 'dt-row' }, label('大写', upper), label('去掉连字符', noDash)),
      el('div', { class: 'dt-row' },
        btn('生成', run, 'primary'),
        btn('复制全部', () => copyText(result.textContent))),
      field('结果', result)
    );
    run();
    return wrap;
  }

  /* 3. 时间戳 */
  function buildTimestamp() {
    const wrap = el('div');
    const input = el('input', { class: 'dt-input', placeholder: '输入时间戳（秒或毫秒）或日期字符串，如 2026-01-01 12:00:00' });
    const tz = el('select', { class: 'dt-select' });
    tz.innerHTML = '<option value="local">本地时区</option><option value="utc">UTC</option>';
    const result = out('');

    function render(d) {
      if (isNaN(d.getTime())) { setOut(result, '无法解析这个时间', 'err'); return; }
      const lines = [
        '本地时间    ' + fmtLocal(d),
        'UTC         ' + d.toISOString().replace('T', ' ').replace('Z', ' UTC'),
        'ISO 8601    ' + d.toISOString(),
        'Unix 秒     ' + Math.floor(d.getTime() / 1000),
        'Unix 毫秒   ' + d.getTime(),
        '星期        ' + '日一二三四五六'[d.getDay()] + '（第 ' + isoWeek(d) + ' 周）',
        '距今        ' + relative(d)
      ];
      setOut(result, lines.join('\n'), 'ok');
    }

    function parse() {
      const raw = input.value.trim();
      if (!raw) return null;
      if (/^\d+$/.test(raw)) {
        const n = Number(raw);
        // 10 位当秒，13 位当毫秒，其余按位数推断
        const ms = raw.length <= 10 ? n * 1000 : n;
        return new Date(ms);
      }
      // 允许 "2026-01-01 12:00:00"
      const norm = raw.replace(' ', 'T');
      let d = new Date(norm);
      if (isNaN(d.getTime())) d = new Date(raw);
      return d;
    }

    input.addEventListener('input', () => { const d = parse(); if (d) render(d); });
    wrap.append(
      field('输入', input, '支持秒 / 毫秒 / 日期字符串'),
      el('div', { class: 'dt-row' },
        btn('现在', () => { input.value = String(Date.now()); render(new Date()); }, 'primary'),
        btn('解析', () => { const d = parse(); if (d) render(d); else setOut(result, '无法解析', 'err'); }),
        btn('清空', () => { input.value = ''; setOut(result, ''); })),
      field('结果', result, '按本地时区显示'),
      el('div', { class: 'dt-hint', html: '提示：时间戳是 UTC 的绝对时刻，本身没有时区；"本地时间"只是按你电脑的时区换算出来的显示形式。' })
    );
    render(new Date());
    input.value = String(Date.now());
    return wrap;
  }

  function fmtLocal(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  function isoWeek(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);
    const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    return Math.ceil(((t - y0) / 86400000 + 1) / 7);
  }
  function relative(d) {
    const diff = d.getTime() - Date.now();
    const abs = Math.abs(diff);
    const unit = abs < 60000 ? [Math.round(abs / 1000), '秒']
      : abs < 3600000 ? [Math.round(abs / 60000), '分钟']
        : abs < 86400000 ? [Math.round(abs / 3600000), '小时']
          : [Math.round(abs / 86400000), '天'];
    return diff >= 0 ? `${unit[0]} ${unit[1]}后` : `${unit[0]} ${unit[1]}前`;
  }

  /* 4. Base58 / 编码转换 */
  function buildBase58() {
    const wrap = el('div');
    const input = textarea('hello 世界');
    const from = el('select', { class: 'dt-select' });
    from.innerHTML = '<option value="text">文本（UTF-8）</option><option value="base58">Base58</option><option value="base64">Base64</option><option value="hex">十六进制</option>';
    const to = el('select', { class: 'dt-select' });
    to.innerHTML = '<option value="base58">Base58</option><option value="base64">Base64</option><option value="hex">十六进制</option><option value="text">文本（UTF-8）</option>';
    const result = out('');

    function toBytes(v, kind) {
      switch (kind) {
        case 'text': return new TextEncoder().encode(v);
        case 'base58': return C.base58ToBytes(v.trim());
        case 'base64': return C.base64ToBytes(v.trim());
        case 'hex': return C.hexToBytes(v.trim());
        default: throw new Error('未知来源格式');
      }
    }
    function fromBytes(bytes, kind) {
      switch (kind) {
        case 'text': return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        case 'base58': return C.bytesToBase58(bytes);
        case 'base64': return C.bytesToBase64(bytes);
        case 'hex': return C.bytesToHex(bytes);
        default: throw new Error('未知目标格式');
      }
    }

    function run() {
      try {
        const bytes = toBytes(input.value, from.value);
        setOut(result, fromBytes(bytes, to.value), 'ok');
      } catch (e) { fail(result, e); }
    }

    wrap.append(
      field('输入', input),
      el('div', { class: 'dt-grid2' },
        field('来源格式', from), field('目标格式', to)),
      el('div', { class: 'dt-row' },
        btn('转换', run, 'primary'),
        btn('交换', () => {
          const a = from.value; from.value = to.value; to.value = a;
          input.value = result.textContent || '';
          run();
        }),
        btn('复制结果', () => copyText(result.textContent))),
      field('结果', result)
    );
    run();
    return wrap;
  }

  /* 5. Gzip */
  function buildGzip() {
    const wrap = el('div');
    const input = textarea('Hello 世界，这段文字会被 gzip 压缩再转成 Base64');
    const mode = el('select', { class: 'dt-select' });
    mode.innerHTML = '<option value="zip">文本 → Gzip → Base64</option><option value="unzip">Base64 → 解压 → 文本</option>';
    const result = out('');
    const sizeInfo = el('div', { class: 'dt-hint' });

    async function run() {
      try {
        const enc = new TextEncoder();
        if (mode.value === 'zip') {
          const raw = enc.encode(input.value);
          const cs = new CompressionStream('gzip');
          const writer = cs.writable.getWriter();
          writer.write(raw); writer.close();
          const buf = new Uint8Array(await new Response(cs.readable).arrayBuffer());
          const ratio = raw.length ? ((1 - buf.length / raw.length) * 100).toFixed(1) : '0';
          sizeInfo.textContent = `原始 ${raw.length} 字节 → 压缩后 ${buf.length} 字节（节省 ${ratio}%）`;
          setOut(result, C.bytesToBase64(buf), 'ok');
        } else {
          const raw = C.base64ToBytes(input.value.trim());
          const ds = new DecompressionStream('gzip');
          const writer = ds.writable.getWriter();
          writer.write(raw); writer.close();
          const buf = new Uint8Array(await new Response(ds.readable).arrayBuffer());
          sizeInfo.textContent = `解压后 ${buf.length} 字节`;
          setOut(result, new TextDecoder('utf-8', { fatal: false }).decode(buf), 'ok');
        }
      } catch (e) {
        sizeInfo.textContent = '';
        setOut(result, '失败：' + (e.message || e) + (mode.value === 'unzip' ? '\n（确认粘贴的是 gzip 压缩后的 Base64）' : ''), 'err');
      }
    }

    mode.addEventListener('change', () => { sizeInfo.textContent = ''; });
    wrap.append(
      field('输入', input),
      field('方向', mode),
      el('div', { class: 'dt-row' }, btn('执行', run, 'primary'), btn('复制结果', () => copyText(result.textContent))),
      sizeInfo,
      field('结果', result)
    );
    return wrap;
  }

  /* 6. JSON 深度格式化 */
  function buildJson() {
    const wrap = el('div');
    const input = textarea('{"a":1,"b":"{\\"c\\":2}"}');
    const indent = el('select', { class: 'dt-select' });
    indent.innerHTML = '<option value="2">2 空格</option><option value="4">4 空格</option><option value="0">压缩（无空格）</option><option value="tab">Tab</option>';
    const unescapeDeep = el('input', { type: 'checkbox' });
    const result = out('');
    const info = el('div', { class: 'dt-hint' });

    function run() {
      try {
        let value;
        try { value = JSON.parse(input.value); }
        catch (e) {
          // 给出精确的错误位置，而不是笼统的 "Unexpected token"
          throw new Error('不是合法 JSON：' + e.message);
        }
        if (unescapeDeep.checked) {
          const r = C.deepUnescapeJson(input.value);
          value = r.value;
          info.textContent = r.steps.length ? '已展开 ' + r.depth + ' 层转义：' + r.steps.join('；') : '没有检测到嵌套转义';
        } else {
          info.textContent = '';
        }
        const ind = indent.value === 'tab' ? '\t' : Number(indent.value);
        setOut(result, JSON.stringify(value, null, ind === 0 ? 0 : ind), 'ok');
      } catch (e) { info.textContent = ''; fail(result, e); }
    }

    const label = el('label', { class: 'dt-check', html: '<span>递归展开嵌套的 JSON 字符串</span>' });
    unescapeDeep.type = 'checkbox';
    label.prepend(unescapeDeep);

    wrap.append(
      field('JSON 输入', input),
      el('div', { class: 'dt-grid2' },
        field('缩进', indent),
        field('选项', label)),
      el('div', { class: 'dt-row' },
        btn('格式化', run, 'primary'),
        btn('复制', () => copyText(result.textContent)),
        btn('清空', () => { input.value = ''; setOut(result, ''); info.textContent = ''; })),
      info,
      field('结果', result)
    );
    return wrap;
  }

  /* 通用双向转换工具 */
  function buildConverter(opts) {
    const wrap = el('div');
    const input = textarea(opts.sample || '');
    const dir = el('select', { class: 'dt-select' });
    dir.innerHTML = opts.directions.map((d, i) => `<option value="${i}">${d.label}</option>`).join('');
    const result = out('');
    const info = el('div', { class: 'dt-hint' });

    function run() {
      try {
        const d = opts.directions[Number(dir.value)];
        const v = d.run(input.value);
        setOut(result, typeof v === 'string' ? v : JSON.stringify(v, null, 2), 'ok');
        info.textContent = '';
      } catch (e) { info.textContent = ''; fail(result, e); }
    }

    wrap.append(
      field('输入', input),
      field('转换方向', dir),
      el('div', { class: 'dt-row' },
        btn('转换', run, 'primary'),
        btn('交换方向', () => {
          const n = Number(dir.value);
          dir.value = String(n === 0 ? 1 : 0);
          if (result.textContent) input.value = result.textContent;
          run();
        }),
        btn('复制', () => copyText(result.textContent))),
      info,
      field('结果', result)
    );
    return wrap;
  }

  /* 7. JSON ↔ XML */
  function buildJsonXml() {
    return buildConverter({
      sample: '{"name":"工具箱","version":2,"tags":["a","b"]}',
      directions: [
        { label: 'JSON → XML', run: (t) => C.jsonToXml(JSON.parse(t)) },
        { label: 'XML → JSON', run: (t) => C.xmlToJson(t) }
      ]
    });
  }

  /* 8. JSON ↔ YAML */
  function buildJsonYaml() {
    return buildConverter({
      sample: '{"server":{"host":"127.0.0.1","port":8080},"users":[{"name":"张三","age":30}]}',
      directions: [
        { label: 'JSON → YAML', run: (t) => C.toYaml(JSON.parse(t)) },
        { label: 'YAML → JSON', run: (t) => C.fromYaml(t) }
      ]
    });
  }

  /* 9. JSON ↔ CSV */
  function buildJsonCsv() {
    return buildConverter({
      sample: '[{"name":"张三","age":30},{"name":"李四","age":25}]',
      directions: [
        { label: 'JSON → CSV', run: (t) => C.jsonToCsv(JSON.parse(t)) },
        { label: 'CSV → JSON', run: (t) => C.csvToJson(t) }
      ]
    });
  }

  /* 10. JSON → Schema */
  function buildJsonSchema() {
    const wrap = el('div');
    const input = textarea('{"id":1,"name":"demo","tags":["a"],"owner":{"email":"a@b.c"}}');
    const result = out('');
    wrap.append(
      field('示例 JSON', input, '用来推断结构'),
      el('div', { class: 'dt-row' },
        btn('生成 Schema', () => {
          try { setOut(result, JSON.stringify(C.jsonToSchema(JSON.parse(input.value), { title: 'Generated' }), null, 2), 'ok'); }
          catch (e) { fail(result, e); }
        }, 'primary'),
        btn('复制', () => copyText(result.textContent))),
      field('JSON Schema', result)
    );
    return wrap;
  }

  /* 11. Schema → OpenAI */
  function buildSchemaOpenAI() {
    const wrap = el('div');
    const input = textarea('{"type":"object","properties":{"city":{"type":"string"},"days":{"type":"integer"}},"required":["city"]}');
    const name = el('input', { class: 'dt-input', placeholder: 'get_weather' });
    const desc = el('input', { class: 'dt-input', placeholder: '查询指定城市的天气预报' });
    const result = out('');
    wrap.append(
      field('JSON Schema', input),
      el('div', { class: 'dt-grid2' }, field('函数名', name), field('函数说明', desc)),
      el('div', { class: 'dt-row' },
        btn('转换', () => {
          try {
            setOut(result, JSON.stringify(C.schemaToOpenAI(JSON.parse(input.value), {
              name: name.value || 'function_name', description: desc.value
            }), null, 2), 'ok');
          } catch (e) { fail(result, e); }
        }, 'primary'),
        btn('复制', () => copyText(result.textContent))),
      field('OpenAI tools 格式', result)
    );
    return wrap;
  }

  /* 12. JSON ↔ JS 对象 */
  function buildJsObject() {
    return buildConverter({
      sample: '{"name":"demo","nested":{"a":1},"list":[1,2]}',
      directions: [
        { label: 'JSON → JS 对象字面量', run: (t) => C.jsonToJsObject(JSON.parse(t)) },
        {
          label: 'JS 对象字面量 → JSON', run: (t) => {
            // 只做"字面量求值"，用 Function 构造；输入来自用户自己的粘贴，
            // 与在控制台里手动执行等价，不涉及跨域或持久化风险。
            const v = new Function('"use strict"; return (' + t + ');')();
            return JSON.stringify(v, null, 2);
          }
        }
      ]
    });
  }

  /* 13. JWT */
  function buildJwt() {
    const wrap = el('div');
    const input = textarea('');
    input.placeholder = '粘贴 JWT（三段用 . 分隔）';
    const secret = el('input', { class: 'dt-input', placeholder: '可选：HS256 密钥，用于校验签名' });
    const result = out('');
    const decoded = el('div');

    async function verifyHs256(token, key) {
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const data = new TextEncoder().encode(parts[0] + '.' + parts[1]);
      const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
      const expected = C.b64urlEncode(sig);
      return expected === parts[2];
    }

    async function run() {
      try {
        const token = input.value.trim();
        const r = C.decodeJwt(token);
        const rows = [
          ['算法', r.algorithm],
          ['签发时间', r.issuedAt ? fmtLocal(r.issuedAt) : '（无 iat）'],
          ['过期时间', r.expiresAt ? fmtLocal(r.expiresAt) : '（无 exp）'],
          ['生效时间', r.notBefore ? fmtLocal(r.notBefore) : '（无 nbf）']
        ];
        if (r.expired !== null) {
          rows.push(['是否过期', r.expired ? '已过期' : '有效（剩余 ' + fmtDuration(r.secondsLeft) + '）']);
        }
        let sigText = '';
        if (secret.value) {
          if (r.algorithm !== 'HS256') sigText = '（仅支持校验 HS256）';
          else {
            const ok = await verifyHs256(token, secret.value);
            sigText = ok ? '签名正确 ✓' : '签名不匹配 ✗';
          }
          rows.push(['签名校验', sigText]);
        }
        decoded.innerHTML = '';
        const dl = el('dl', { class: 'dt-kv' });
        for (const [k, v] of rows) { dl.appendChild(el('dt', { text: k })); dl.appendChild(el('dd', { text: String(v) })); }
        decoded.appendChild(dl);
        setOut(result,
          'HEADER\n' + JSON.stringify(r.header, null, 2) +
          '\n\nPAYLOAD\n' + JSON.stringify(r.payload, null, 2) +
          (r.signature ? '\n\nSIGNATURE\n' + r.signature : ''), 'ok');
      } catch (e) { decoded.innerHTML = ''; fail(result, e); }
    }

    function fmtDuration(sec) {
      if (sec == null) return '';
      const abs = Math.abs(sec);
      if (abs < 60) return abs + ' 秒';
      if (abs < 3600) return Math.round(abs / 60) + ' 分钟';
      if (abs < 86400) return Math.round(abs / 3600) + ' 小时';
      return Math.round(abs / 86400) + ' 天';
    }

    wrap.append(
      field('Token', input),
      field('HS256 密钥', secret, '留空则不校验签名'),
      el('div', { class: 'dt-row' }, btn('解码', run, 'primary'), btn('复制 payload', () => {
        try { copyText(JSON.stringify(C.decodeJwt(input.value.trim()).payload, null, 2)); } catch (_) { }
      })),
      decoded,
      field('解码结果', result),
      el('div', { class: 'dt-hint', html: '只在本机解析，Token 不会发送到任何地方。生产环境请勿把密钥粘贴到不可信的网页。' })
    );
    return wrap;
  }

  /* 14. 正则测试 */
  function buildRegex() {
    const wrap = el('div');
    const pattern = el('input', { class: 'dt-input', placeholder: '例如 \\d{4}-\\d{2}-\\d{2}' });
    const flags = ['g', 'i', 'm', 's', 'u'];
    const flagSet = new Set(['g']);
    const chips = el('div', { class: 'dt-chips' });
    flags.forEach(f => {
      const b = el('button', { type: 'button', class: 'dt-chip', 'aria-pressed': flagSet.has(f) ? 'true' : 'false', onclick: () => {
        if (flagSet.has(f)) flagSet.delete(f); else flagSet.add(f);
        b.setAttribute('aria-pressed', flagSet.has(f) ? 'true' : 'false');
        run();
      } }, f);
      chips.appendChild(b);
    });
    const text = textarea('订单号 2026-01-01，发货日 2026-02-14');
    const result = out('');
    const view = el('div', { class: 'dt-regex-view' });
    const replaceWith = el('input', { class: 'dt-input', placeholder: '可选：替换为（支持 $1 $2）' });
    const stats = el('div', { class: 'dt-hint' });

    function run() {
      try {
        const fl = [...flagSet].join('');
        if (!pattern.value) { view.textContent = ''; setOut(result, ''); stats.textContent = ''; return; }
        const re = new RegExp(pattern.value, fl);
        const src = text.value;
        const matches = [];
        if (fl.includes('g')) {
          let m;
          const guard = { n: 0 };
          while ((m = re.exec(src)) !== null) {
            matches.push({ index: m.index, text: m[0], groups: m.slice(1) });
            if (m[0] === '') re.lastIndex++;   // 防止零宽匹配死循环
            if (++guard.n > 5000) break;
          }
        } else {
          const m = re.exec(src);
          if (m) matches.push({ index: m.index, text: m[0], groups: m.slice(1) });
        }
        // 高亮
        view.innerHTML = '';
        let cursor = 0;
        for (const m of matches) {
          if (m.index > cursor) view.appendChild(document.createTextNode(src.slice(cursor, m.index)));
          const mark = el('mark', { text: m.text });
          view.appendChild(mark);
          cursor = m.index + m.text.length;
        }
        if (cursor < src.length) view.appendChild(document.createTextNode(src.slice(cursor)));
        stats.textContent = `共 ${matches.length} 处匹配` +
          (matches.length ? `，首个位于第 ${src.slice(0, matches[0].index).split('\n').length} 行` : '');
        const detail = matches.slice(0, 50).map((m, i) =>
          `#${i + 1} @${m.index}  "${m.text}"` +
          (m.groups.length ? '\n     分组：' + m.groups.map((g, gi) => `$${gi + 1}=${g === undefined ? '(未参与)' : JSON.stringify(g)}`).join('  ') : '')
        ).join('\n');
        setOut(result, (detail || '（无匹配）') +
          (replaceWith.value ? '\n\n替换结果：\n' + src.replace(re, replaceWith.value) : ''), matches.length ? 'ok' : '');
      } catch (e) { view.textContent = ''; stats.textContent = ''; fail(result, e); }
    }

    [pattern, text, replaceWith].forEach(n => n.addEventListener('input', run));
    wrap.append(
      field('正则表达式', pattern, '不需要写 / /'),
      field('标志', chips),
      field('测试文本', text),
      el('div', { class: 'dt-row' }, btn('执行', run, 'primary'), btn('复制匹配项', () => copyText(result.textContent))),
      stats,
      view,
      field('匹配详情', result),
      field('替换预览', replaceWith, '留空则不替换')
    );
    run();
    return wrap;
  }

  /* 15. Diff */
  function buildDiff() {
    const wrap = el('div');
    const left = textarea('a\nb\nc');
    const right = textarea('a\nx\nc');
    const ignoreCase = el('input', { type: 'checkbox' });
    const ignoreSpace = el('input', { type: 'checkbox' });
    const view = el('div', { class: 'dt-diff' });
    const stats = el('div', { class: 'dt-hint' });

    const lc1 = el('label', { class: 'dt-check', html: '<span>忽略大小写</span>' }); lc1.prepend(ignoreCase);
    const lc2 = el('label', { class: 'dt-check', html: '<span>忽略空白差异</span>' }); lc2.prepend(ignoreSpace);

    function run() {
      const rows = C.diffLines(left.value, right.value, {
        ignoreCase: ignoreCase.checked, ignoreSpace: ignoreSpace.checked
      });
      const st = C.diffStats(rows);
      stats.textContent = `新增 ${st.add} 行，删除 ${st.del} 行，共 ${st.total} 行`;
      view.innerHTML = '';
      for (const r of rows) {
        const row = el('div', { class: r.type });
        row.append(el('span', { class: 'n', text: r.type === 'add' ? String(r.lineB) : (r.lineA || '') }));
        row.append(el('span', { class: 't', text: r.text === '' ? ' ' : r.text }));
        view.appendChild(row);
      }
    }

    wrap.append(
      el('div', { class: 'dt-grid2' }, field('原文', left), field('新文', right)),
      el('div', { class: 'dt-row' }, lc1, lc2, el('span', { class: 'dt-spacer' }), btn('对比', run, 'primary')),
      stats, view
    );
    run();
    return wrap;
  }

  /* 16. 颜色 */
  function buildColor() {
    const wrap = el('div');
    const picker = el('input', { type: 'color', value: '#3b5bdb' });
    const input = el('input', { class: 'dt-input', value: '#3B5BDB' });
    const swatch = el('div', { class: 'dt-swatch' });
    const table = el('dl', { class: 'dt-kv' });
    const result = out('');

    function run(fromPicker) {
      try {
        const v = fromPicker ? picker.value : input.value;
        const c = C.describeColor(v);
        if (fromPicker) input.value = c.hex;
        swatch.style.background = c.hex;
        swatch.style.color = c.foreground;
        swatch.textContent = c.hex;
        table.innerHTML = '';
        const rows = [
          ['HEX', c.hex], ['RGB', c.rgb], ['RGBA', c.rgba],
          ['HSL', c.hsl], ['HSV', c.hsv], ['CMYK', c.cmyk],
          ['相对亮度', String(c.luminance)]
        ];
        for (const [k, v2] of rows) { table.appendChild(el('dt', { text: k })); table.appendChild(el('dd', { text: v2 })); }
        setOut(result, rows.map(([k, v2]) => k.padEnd(10) + v2).join('\n'), 'ok');
      } catch (e) { fail(result, e); }
    }

    picker.addEventListener('input', () => run(true));
    input.addEventListener('input', () => run(false));
    wrap.append(
      el('div', { class: 'dt-grid2' },
        field('取色器', picker),
        field('颜色值', input, '支持 #hex / rgb() / hsl()')),
      swatch,
      el('div', { style: 'margin-top:12px' }, table),
      el('div', { class: 'dt-row', style: 'margin-top:12px' },
        btn('复制全部', () => copyText(result.textContent))),
      field('各种表示', result)
    );
    run(false);
    return wrap;
  }

  /* 17. Cron */
  function buildCron() {
    const wrap = el('div');
    const input = el('input', { class: 'dt-input', value: '0 9 * * 1-5' });
    const presets = el('div', { class: 'dt-chips' });
    const view = el('div');
    const next = out('');
    const err = el('div', { class: 'dt-hint' });

    const PRESETS = [
      ['每分钟', '* * * * *'], ['每小时', '0 * * * *'], ['每天 9 点', '0 9 * * *'],
      ['工作日 9 点', '0 9 * * 1-5'], ['每周一', '0 0 * * 1'], ['每月 1 号', '0 0 1 * *'],
      ['每 15 分钟', '*/15 * * * *'], ['每年 1 月 1 日', '0 0 1 1 *']
    ];
    PRESETS.forEach(([label, expr]) => {
      presets.appendChild(el('button', {
        type: 'button', class: 'dt-chip', onclick: () => { input.value = expr; run(); }
      }, label));
    });

    function run() {
      try {
        const spec = C.parseCron(input.value);
        const times = C.cronNext(spec, 5);
        err.textContent = '';
        view.innerHTML = '';
        const dl = el('dl', { class: 'dt-kv' });
        dl.appendChild(el('dt', { text: '规范化' })); dl.appendChild(el('dd', { text: spec.expression }));
        dl.appendChild(el('dt', { text: '含义' })); dl.appendChild(el('dd', { text: C.describeCron(spec) }));
        view.appendChild(dl);
        setOut(next, times.map((d, i) =>
          `第 ${i + 1} 次：${fmtLocal(d)}（${'日一二三四五六'[d.getDay()]}）`).join('\n'), 'ok');
      } catch (e) {
        view.innerHTML = '';
        setOut(next, '');
        err.textContent = e.message;
      }
    }

    input.addEventListener('input', run);
    wrap.append(
      field('Cron 表达式', input, '5 段：分 时 日 月 周'),
      field('常用', presets),
      view,
      field('接下来 5 次执行时间', next),
      err
    );
    run();
    return wrap;
  }

  /* 18. 世界时间 */
  function buildWorldTime() {
    const wrap = el('div');
    const zones = [
      ['Asia/Shanghai', '北京 / 上海'],
      ['UTC', 'UTC'],
      ['America/New_York', '纽约'],
      ['America/Los_Angeles', '洛杉矶'],
      ['Europe/London', '伦敦'],
      ['Europe/Berlin', '柏林'],
      ['Asia/Tokyo', '东京'],
      ['Asia/Singapore', '新加坡'],
      ['Asia/Kolkata', '班加罗尔'],
      ['Australia/Sydney', '悉尼'],
      ['America/Sao_Paulo', '圣保罗'],
      ['Africa/Cairo', '开罗']
    ];
    const table = el('div');
    const base = el('input', { class: 'dt-input', placeholder: '可选：输入一个时间（本地时区），留空 = 现在' });
    const out1 = out('');

    function run() {
      let d = new Date();
      if (base.value.trim()) {
        const t = base.value.trim().replace(' ', 'T');
        const parsed = new Date(t);
        if (!isNaN(parsed.getTime())) d = parsed;
      }
      table.innerHTML = '';
      const rows = [];
      for (const [tz, name] of zones) {
        let text;
        try {
          text = new Intl.DateTimeFormat('zh-CN', {
            timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
          }).format(d);
        } catch (_) {
          text = '（当前环境不支持该时区）';
        }
        rows.push(`${name}  ${text}  ${utcLabel(tz, d)}`);
      }
      setOut(out1, rows.join('\n'), 'ok');
    }

    /**
     * 计算某时区在指定时刻的 UTC 偏移。
     * 不能用 `new Date(d.toLocaleString(...))` 相减 —— 那算的是"该地与本地"的差，
     * 本地恰好就是该地时会得到 0（北京显示成 UTC+0，明显不对）。
     * 正确做法：把该时区的墙上时间当作 UTC 重新组装，再与真实时刻相减。
     */
    function utcLabel(tz, date) {
      try {
        const dtf = new Intl.DateTimeFormat('en-US', {
          timeZone: tz, hour12: false,
          year: 'numeric', month: '2-digit', day: '2-digit',
          hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        const parts = dtf.formatToParts(date);
        const get = (t) => Number(parts.find(p => p.type === t).value);
        const asUTC = Date.UTC(get('year'), get('month') - 1, get('day'),
          get('hour') % 24, get('minute'), get('second'));
        const diffMin = Math.round((asUTC - date.getTime()) / 60000);
        const sign = diffMin >= 0 ? '+' : '-';
        const abs = Math.abs(diffMin);
        return `UTC${sign}${Math.floor(abs / 60)}${abs % 60 ? ':' + String(abs % 60).padStart(2, '0') : ''}`;
      } catch (_) {
        return '';
      }
    }

    base.addEventListener('input', run);
    wrap.append(
      field('基准时间', base, '留空表示"现在"'),
      el('div', { class: 'dt-row' }, btn('刷新', run, 'primary')),
      field('各时区对照', out1)
    );
    run();
    // 每 30 秒刷新一次，保持"现在"准确
    setInterval(() => { if (!base.value.trim() && document.body.contains(out1)) run(); }, 30000);
    return wrap;
  }

  /* 19. HL7 查看器 */
  function buildHl7() {
    const wrap = el('div');
    const input = textarea('MSH|^~\\&|APP|FAC|RCV|RFAC|20260101120000||ADT^A01|MSG00001|P|2.5\rPID|1||12345||张^三||19800101|M|||北京市朝阳区\rPV1|1|I|WARD^101^1');
    const result = out('');
    const summary = el('div');

    const SEG_NAMES = {
      MSH: '消息头', PID: '患者信息', PV1: '就诊信息', OBX: '观察结果',
      ORC: '医嘱', OBR: '观察请求', NK1: '亲属', AL1: '过敏', DG1: '诊断',
      IN1: '保险', EVN: '事件', SPM: '样本', RXA: '用药'
    };

    function run() {
      try {
        const r = C.parseHL7(input.value);
        summary.innerHTML = '';
        const dl = el('dl', { class: 'dt-kv' });
        const rows = [
          ['消息类型', r.messageType],
          ['控制 ID', r.messageControlId],
          ['版本', r.version],
          ['发送方', typeof r.sendingApp === 'string' ? r.sendingApp : JSON.stringify(r.sendingApp)],
          ['段数量', String(r.segments.length)]
        ];
        if (r.patient) {
          rows.push(['患者', [r.patient.familyName, r.patient.givenName].filter(Boolean).join(' ') || '（未填）']);
          rows.push(['患者 ID', String(r.patient.id || '')]);
          rows.push(['出生日期', C.formatHL7Date(r.patient.birthDate)]);
          rows.push(['性别', r.patient.sex === 'M' ? '男' : r.patient.sex === 'F' ? '女' : String(r.patient.sex || '')]);
        }
        for (const [k, v] of rows) { dl.appendChild(el('dt', { text: k })); dl.appendChild(el('dd', { text: v })); }
        summary.appendChild(dl);

        // 每段列表
        const segList = el('div', { style: 'margin-top:12px' });
        for (const seg of r.segments) {
          const head = el('div', {
            style: 'font-family:var(--dt-mono);font-size:12.5px;padding:6px 0;border-top:1px solid var(--dt-line)'
          });
          head.textContent = `${seg.name}  ${SEG_NAMES[seg.name] ? '· ' + SEG_NAMES[seg.name] : ''}  （${seg.fieldCount} 个字段）`;
          segList.appendChild(head);
          const body = el('div', {
            style: 'font-family:var(--dt-mono);font-size:11.5px;color:var(--dt-text-2);padding-left:12px;line-height:1.7;word-break:break-all'
          });
          seg.fields.forEach((f, i) => {
            if (f === '' || f === undefined) return;
            const text = typeof f === 'object' ? JSON.stringify(f) : String(f);
            body.appendChild(el('div', { text: `${seg.name}-${i + 1}: ${text}` }));
          });
          segList.appendChild(body);
        }
        summary.appendChild(segList);
        setOut(result, JSON.stringify({
          messageType: r.messageType,
          controlId: r.messageControlId,
          version: r.version,
          separators: r.separators,
          patient: r.patient,
          segments: r.segments.map(s => ({ name: s.name, fields: s.fields }))
        }, null, 2), 'ok');
      } catch (e) {
        summary.innerHTML = '';
        fail(result, e);
      }
    }

    wrap.append(
      field('HL7 v2 消息', input, '以 MSH| 开头，段之间用回车分隔'),
      el('div', { class: 'dt-row' },
        btn('解析', run, 'primary'),
        btn('复制 JSON', () => copyText(result.textContent))),
      summary,
      field('结构化 JSON', result)
    );
    return wrap;
  }

  /* 20. 代码图片 */
  function buildCodeImage() {
    const wrap = el('div');
    const code = textarea('function greet(name) {\n  return `Hello, ${name}!`;\n}\n\nconsole.log(greet("世界"));');
    const lang = el('select', { class: 'dt-select' });
    lang.innerHTML = ['javascript', 'typescript', 'python', 'java', 'go', 'json', 'sql', 'shell', 'html', 'css']
      .map(l => `<option value="${l}">${l}</option>`).join('');
    const theme = el('select', { class: 'dt-select' });
    theme.innerHTML = '<option value="dark">深色</option><option value="light">浅色</option>';
    const showLineNo = el('input', { type: 'checkbox', checked: true });
    const title = el('input', { class: 'dt-input', placeholder: '可选：图片顶部标题' });
    const canvas = el('canvas', { class: 'dt-code-canvas' });
    const info = el('div', { class: 'dt-hint' });

    const THEMES = {
      dark: { bg: '#0e1117', fg: '#e8ecf2', kw: '#c792ea', str: '#c3e88d', num: '#f78c6c', com: '#5c6773', punc: '#89ddff', line: '#3b4352' },
      light: { bg: '#ffffff', fg: '#131720', kw: '#7c3aed', str: '#0f8a5f', num: '#b45309', com: '#8b95a5', punc: '#0369a1', line: '#e5e8ee' }
    };

    function render() {
      const t = THEMES[theme.value];
      const fontSize = 14;
      const lineH = Math.round(fontSize * 1.65);
      const pad = 24;
      const lines = String(code.value || '').split('\n');
      const lineNoW = showLineNo.checked ? String(lines.length).length * 9 + 16 : 0;

      // 用离屏测量最长行
      const measure = document.createElement('canvas').getContext('2d');
      measure.font = `${fontSize}px ui-monospace, Consolas, monospace`;
      let maxW = 0;
      for (const l of lines) maxW = Math.max(maxW, measure.measureText(l).width);

      const headerH = title.value.trim() ? 44 : 0;
      const w = Math.ceil(Math.max(320, maxW + pad * 2 + lineNoW));
      const h = Math.ceil(headerH + pad + lines.length * lineH + pad - 4);

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.aspectRatio = `${w} / ${h}`;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);

      ctx.fillStyle = t.bg;
      ctx.fillRect(0, 0, w, h);

      if (headerH) {
        ctx.fillStyle = t.fg;
        ctx.globalAlpha = 0.85;
        ctx.font = `600 13px system-ui, sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.fillText(title.value.trim(), pad, headerH / 2 + 6);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = t.line;
        ctx.beginPath();
        ctx.moveTo(0, headerH);
        ctx.lineTo(w, headerH);
        ctx.stroke();
      }

      ctx.font = `${fontSize}px ui-monospace, Consolas, monospace`;
      ctx.textBaseline = 'middle';

      let x = pad + lineNoW;
      let y = headerH + pad + lineH / 2;

      if (showLineNo.checked) {
        ctx.fillStyle = t.com;
        ctx.font = `${fontSize - 1}px ui-monospace, Consolas, monospace`;
        lines.forEach((_, i) => {
          ctx.fillText(String(i + 1), pad + lineNoW - 16 - String(i + 1).length * 8, headerH + pad + lineH / 2 + i * lineH);
        });
        ctx.font = `${fontSize}px ui-monospace, Consolas, monospace`;
        ctx.strokeStyle = t.line;
        ctx.beginPath();
        ctx.moveTo(pad + lineNoW - 8, headerH + pad - 8);
        ctx.lineTo(pad + lineNoW - 8, h - pad + 8);
        ctx.stroke();
      }

      for (const line of lines) {
        const tokens = C.highlight(line, lang.value);
        x = pad + lineNoW;
        for (const tk of tokens) {
          ctx.fillStyle = t[tk.cls] || t.fg;
          ctx.fillText(tk.text, x, y);
          x += ctx.measureText(tk.text).width;
        }
        y += lineH;
      }
      info.textContent = `${w} × ${h} 像素（导出为 ${Math.round(w * dpr)} × ${Math.round(h * dpr)}）`;
    }

    [code, lang, theme, showLineNo, title].forEach(n => {
      n.addEventListener('input', render);
      n.addEventListener('change', render);
    });

    function download() {
      canvas.toBlob((blob) => {
        if (!blob) { toast('导出失败', 'err'); return; }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'code-' + Date.now() + '.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }, 'image/png');
    }

    const showLineNoLabel = el('label', { class: 'dt-check', html: '<span>显示行号</span>' });
    showLineNoLabel.prepend(showLineNo);

    wrap.append(
      field('代码', code),
      el('div', { class: 'dt-grid2' },
        field('语言', lang), field('主题', theme)),
      field('标题', title, '留空则不加标题栏'),
      field('', showLineNoLabel),
      el('div', { class: 'dt-row' }, btn('刷新预览', render), btn('导出 PNG', download, 'primary')),
      info,
      field('预览', canvas)
    );
    setTimeout(render, 0);
    return wrap;
  }

  /* ============================================================
     工具清单
     ============================================================ */
  const TOOLS = [
    { id: 'hash', group: '编码与摘要', name: '哈希计算', desc: 'SHA-1 / SHA-256 / SHA-384 / SHA-512，支持 HMAC 与文件', build: buildHash },
    { id: 'base58', group: '编码与摘要', name: 'Base58 转换', desc: '文本 / Base58 / Base64 / Hex 互转', build: buildBase58 },
    { id: 'gzip', group: '编码与摘要', name: 'Gzip 压缩', desc: '文本压缩为 Base64，或把 Base64 解压还原', build: buildGzip },
    { id: 'jwt', group: '编码与摘要', name: 'JWT 工具', desc: '解码 Header / Payload，校验 HS256 签名', build: buildJwt },

    { id: 'json', group: 'JSON 家族', name: 'JSON 格式化', desc: '格式化、压缩、校验、递归展开嵌套转义', build: buildJson },
    { id: 'jsonxml', group: 'JSON 家族', name: 'JSON ↔ XML', desc: '双向转换，保留结构与类型', build: buildJsonXml },
    { id: 'jsonyaml', group: 'JSON 家族', name: 'JSON ↔ YAML', desc: '双向转换，支持流式与块式语法', build: buildJsonYaml },
    { id: 'jsoncsv', group: 'JSON 家族', name: 'JSON ↔ CSV', desc: '表格数据互转，自动识别分隔符', build: buildJsonCsv },
    { id: 'jsonschema', group: 'JSON 家族', name: 'JSON → Schema', desc: '从示例数据推断 JSON Schema', build: buildJsonSchema },
    { id: 'schemaopenai', group: 'JSON 家族', name: 'Schema → OpenAI', desc: '转成 function calling 的 tools 格式', build: buildSchemaOpenAI },
    { id: 'jsobj', group: 'JSON 家族', name: 'JSON ↔ JS 对象', desc: '转为可直接粘贴进代码的对象字面量', build: buildJsObject },

    { id: 'timestamp', group: '时间', name: '时间戳转换', desc: 'Unix 秒/毫秒与日期互转', build: buildTimestamp },
    { id: 'worldtime', group: '时间', name: '世界时间', desc: '12 个常用时区对照', build: buildWorldTime },
    { id: 'cron', group: '时间', name: 'Cron 表达式', desc: '解析、翻译成人话、计算下次执行时间', build: buildCron },

    { id: 'regex', group: '文本处理', name: '正则测试', desc: '高亮匹配、查看分组、预览替换结果', build: buildRegex },
    { id: 'diff', group: '文本处理', name: '文本对比', desc: '逐行 diff，可忽略大小写与空白', build: buildDiff },
    { id: 'color', group: '文本处理', name: '颜色转换', desc: 'HEX / RGB / HSL / HSV / CMYK 互转', build: buildColor },
    { id: 'hl7', group: '文本处理', name: 'HL7 查看器', desc: '解析 HL7 v2 医疗消息为结构化视图', build: buildHl7 },

    { id: 'uuid', group: '生成器', name: 'UUID 生成', desc: '批量生成 v4 / v7，可去连字符', build: buildUuid },
    { id: 'qr', group: '生成器', name: '二维码生成', desc: '文本/网址/WiFi/名片（在「二维码」页签）', build: null, jump: 'qrcode' },
    { id: 'codeimage', group: '生成器', name: '代码图片', desc: '语法高亮后导出为 PNG', build: buildCodeImage }
  ];

  /* ============================================================
     渲染
     ============================================================ */
  const state = { current: 'hash', theme: 'light' };

  function root() { return document.getElementById('dtRoot'); }

  function render() {
    const host = root();
    if (!host) return;
    host.innerHTML = '';
    host.setAttribute('data-theme', state.theme);
    const panel = document.getElementById('panel-devtools');
    if (panel) panel.classList.toggle('tp-dark-panel', state.theme === 'dark');

    host.appendChild(renderHead());
    const layout = el('div', { class: 'dt-layout' });
    layout.append(renderNav(), renderWork());
    host.appendChild(layout);
  }

  function renderHead() {
    const head = el('div', { class: 'dt-head' });
    const left = el('div');
    left.append(
      el('h2', { class: 'dt-title', text: '开发者工具' }),
      el('p', { class: 'dt-sub', text: '20 个纯本地小工具 · 不联网、不上传、打开即用' })
    );
    const tools = el('div', { class: 'dt-tools', style: 'display:flex;gap:8px;flex-wrap:wrap' });
    tools.appendChild(el('button', {
      type: 'button', class: 'dt-btn',
      html: state.theme === 'dark' ? uiIcon('sun', 'dt-ic') + '浅色' : uiIcon('moon', 'dt-ic') + '深色',
      onclick: () => { state.theme = state.theme === 'dark' ? 'light' : 'dark'; render(); }
    }));
    head.append(left, tools);
    return head;
  }

  function renderNav() {
    const nav = el('nav', { class: 'dt-nav' });
    let lastGroup = '';
    for (const t of TOOLS) {
      if (t.group !== lastGroup) {
        nav.appendChild(el('div', { class: 'dt-group', text: t.group }));
        lastGroup = t.group;
      }
      nav.appendChild(el('button', {
        type: 'button',
        'aria-current': state.current === t.id ? 'true' : 'false',
        html: `<span>${esc(t.name)}</span>` + (t.jump ? '<span style="margin-left:auto;font-size:10px;opacity:.6">↗</span>' : ''),
        onclick: () => {
          if (t.jump) {
            // 跳到已有页签（例如二维码），不重复实现
            const tab = document.querySelector(`[data-tab="${t.jump}"]`);
            if (tab) tab.click();
            return;
          }
          state.current = t.id;
          render();
        }
      }));
    }
    return nav;
  }

  function renderWork() {
    const tool = TOOLS.find(t => t.id === state.current) || TOOLS[0];
    const work = el('div', { class: 'dt-work' });
    work.appendChild(el('div', {
      class: 'dt-work-head',
      html: `<div class="dt-work-title">${esc(tool.name)}</div><div class="dt-work-desc">${esc(tool.desc)}</div>`
    }));
    const body = el('div', { class: 'dt-work-body' });
    try {
      body.appendChild(tool.build());
    } catch (e) {
      console.error(e);
      body.appendChild(el('div', { class: 'dt-out err', text: '这个工具初始化失败：' + e.message }));
    }
    work.appendChild(body);
    return work;
  }


  function fmtSize(bytes) {
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0, v = bytes;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(1)) + ' ' + u[i];
  }

  function init() {
    if (!window.DevCore) { console.error('[开发者工具] DevCore 未加载'); return; }
    try {
      const saved = localStorage.getItem('toolbox.dt.theme');
      if (saved === 'dark' || saved === 'light') state.theme = saved;
    } catch (_) { }
    render();
    // 记住主题
    const orig = render;
    window.addEventListener('beforeunload', () => { });
  }

  return { init, state, TOOLS };
})();

if (typeof window !== 'undefined') window.DevTools = DevTools;
