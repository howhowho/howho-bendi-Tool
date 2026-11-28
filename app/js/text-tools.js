/* ============================================================
   模块：文本工具（行处理 / 排序 / 大小写 / 查找替换 / 编码 / 提取 / 统计）
   纯字符串处理，无任何依赖
   ============================================================ */
'use strict';

const TextTools = (() => {
  const IN = () => $('#txtIn').value;
  const OUT = v => { $('#txtOut').value = v; updateStats(); };

  function lines(s) { return s.split(/\r?\n/); }
  function uniq(arr) { const seen = new Set(); return arr.filter(x => (seen.has(x) ? false : (seen.add(x), true))); }

  /* ---------- 编码工具（正确处理中文） ---------- */
  function b64enc(s) {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  function b64dec(s) {
    const bin = atob(s.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  const CN2EN = { '，': ',', '。': '.', '、': ',', '；': ';', '：': ':', '？': '?', '！': '!', '（': '(', '）': ')', '【': '[', '】': ']', '《': '<', '》': '>', '“': '"', '”': '"', '‘': "'", '’': "'", '——': '--', '……': '...', '·': '.', '～': '~' };
  const EN2CN = { ',': '，', '.': '。', ';': '；', ':': '：', '?': '？', '!': '！', '(': '（', ')': '）', '[': '【', ']': '】', '<': '《', '>': '》', '~': '～' };
  const mapChars = (s, m) => s.split('').map(c => m[c] || c).join('');

  /* ---------- 统计 ---------- */
  function calcStats(s) {
    const cn = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
    const enWords = (s.match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) || []).length;
    const nums = (s.match(/\d+(?:\.\d+)?/g) || []).length;
    const ls = lines(s);
    return {
      chars: s.length,
      charsNoSpace: s.replace(/\s/g, '').length,
      lines: ls.length,
      nonEmpty: ls.filter(l => l.trim()).length,
      cn, enWords, nums
    };
  }
  function updateStats() {
    const i = calcStats(IN()), o = calcStats($('#txtOut').value);
    $('#txtStatIn').textContent = `输入：${i.chars} 字符 / ${i.lines} 行`;
    $('#txtStatOut').textContent = `输出：${o.chars} 字符 / ${o.lines} 行`;
  }
  function showStats() {
    const s = calcStats(IN());
    $('#txtStats').innerHTML =
      `字符数（含空格）<b>${s.chars}</b>　·　字符数（不含空格）<b>${s.charsNoSpace}</b>　·　` +
      `总行数 <b>${s.lines}</b>　·　非空行 <b>${s.nonEmpty}</b><br>` +
      `中文字数 <b>${s.cn}</b>　·　英文单词 <b>${s.enWords}</b>　·　数字个数 <b>${s.nums}</b>`;
  }

  /* ---------- 主分发 ---------- */
  function apply(act) {
    const s = IN();
    let r = s;
    try {
      switch (act) {
        case 'dedupe': r = uniq(lines(s)).join('\n'); break;
        case 'dropEmpty': r = lines(s).filter(l => l.trim() !== '').join('\n'); break;
        case 'trimLines': r = lines(s).map(l => l.trim()).join('\n'); break;
        case 'squeeze': r = s.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, ''); break;
        case 'number': r = lines(s).map((l, i) => `${i + 1}. ${l}`).join('\n'); break;
        case 'unNumber': r = lines(s).map(l => l.replace(/^\s*\d+\s*[.、)）:：]\s*/, '')).join('\n'); break;
        case 'reverse': r = lines(s).reverse().join('\n'); break;
        case 'shuffle': {
          const a = lines(s);
          for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; }
          r = a.join('\n'); break;
        }
        case 'sortAsc': r = lines(s).slice().sort((a, b) => a.localeCompare(b, 'zh')).join('\n'); break;
        case 'sortDesc': r = lines(s).slice().sort((a, b) => b.localeCompare(a, 'zh')).join('\n'); break;
        case 'sortLen': r = lines(s).slice().sort((a, b) => a.length - b.length).join('\n'); break;
        case 'sortNum': r = lines(s).slice().sort((a, b) => {
          const na = parseFloat((a.match(/-?\d+(?:\.\d+)?/) || [0])[0]);
          const nb = parseFloat((b.match(/-?\d+(?:\.\d+)?/) || [0])[0]);
          return na - nb;
        }).join('\n'); break;

        case 'upper': r = s.toUpperCase(); break;
        case 'lower': r = s.toLowerCase(); break;
        case 'capFirst': r = s.replace(/(^|[.!?。！？]\s+)([a-z])/g, (m, p, c) => p + c.toUpperCase()); break;
        case 'capWord': r = s.replace(/\b[a-z]/g, c => c.toUpperCase()); break;
        case 'cnPunct': r = mapChars(s, CN2EN); break;
        case 'enPunct': r = mapChars(s, EN2CN); break;

        case 'replace': {
          const find = $('#rpFind').value;
          if (!find) { toast('请填写要查找的内容', 'err'); return; }
          const repl = $('#rpRepl').value;
          if ($('#rpRegex').checked) {
            const flags = 'g' + ($('#rpCase').checked ? '' : 'i');
            r = s.replace(new RegExp(find, flags), repl);
          } else if ($('#rpCase').checked) {
            r = s.split(find).join(repl);
          } else {
            const esc = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            r = s.replace(new RegExp(esc, 'gi'), repl);
          }
          break;
        }

        case 'b64enc': r = b64enc(s); break;
        case 'b64dec': r = b64dec(s); break;
        case 'urlenc': r = encodeURIComponent(s); break;
        case 'urldec': r = decodeURIComponent(s); break;
        case 'jsonFmt': r = JSON.stringify(JSON.parse(s), null, 2); break;
        case 'jsonMin': r = JSON.stringify(JSON.parse(s)); break;
        case 'escape': r = s.replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')); break;
        case 'unescape': r = s.replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16))); break;

        case 'pickEmail': r = (s.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).join('\n'); break;
        case 'pickUrl': r = (s.match(/https?:\/\/[^\s"'<>，。；）】]+/g) || []).join('\n'); break;
        case 'pickPhone': r = (s.match(/(?:\+?86[-\s]?)?1[3-9]\d{9}/g) || []).join('\n'); break;
        case 'pickNum': r = (s.match(/-?\d+(?:\.\d+)?/g) || []).join('\n'); break;

        case 'linePrefix': {
          const p = $('#txtPrefix').value;
          if (!p) { toast('请先填写前缀内容', 'err'); return; }
          r = lines(s).map(l => p + l).join('\n');
          break;
        }
        case 'stats': showStats(); return;

        default: return;
      }
    } catch (e) {
      toast('处理出错：' + e.message, 'err');
      return;
    }
    OUT(r);
    if (act !== 'stats') toast('已处理', 'ok', 1200);
  }

  /* ---------- 初始化 ---------- */
  function init() {
    $$('#panel-text [data-act]').forEach(b => {
      b.addEventListener('click', () => apply(b.dataset.act));
    });
    $('#txtIn').addEventListener('input', updateStats);

    $('#txtClear').onclick = () => { $('#txtIn').value = ''; $('#txtOut').value = ''; updateStats(); $('#txtStats').textContent = '点「统计」查看字符数、行数、中文字数等。'; };
    $('#txtBack').onclick = () => { $('#txtIn').value = $('#txtOut').value; updateStats(); };
    $('#txtCopy').onclick = async () => {
      const v = $('#txtOut').value;
      if (!v) { toast('没有可复制的内容', 'err'); return; }
      try {
        await navigator.clipboard.writeText(v);
        toast('已复制到剪贴板', 'ok');
      } catch (_) {
        $('#txtOut').select();
        document.execCommand('copy');
        toast('已复制（兼容模式）', 'ok');
      }
    };
    $('#txtDownload').onclick = () => {
      const v = $('#txtOut').value;
      if (!v) { toast('没有可下载的内容', 'err'); return; }
      downloadBlob(new Blob([v], { type: 'text/plain;charset=utf-8' }), '文本处理结果.txt');
    };
    $('#txtLoad').onclick = () => $('#txtFile').click();
    $('#txtFile').addEventListener('change', async e => {
      const f = e.target.files[0];
      if (!f) return;
      $('#txtIn').value = await f.text();
      e.target.value = '';
      updateStats();
      toast('已载入：' + f.name, 'ok');
    });

    updateStats();
  }

  return { init };
})();
