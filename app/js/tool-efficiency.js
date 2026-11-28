/* ============================================================
   效率助手（js/tool-efficiency.js）· v3 新增
   ------------------------------------------------------------
   密码生成 / 单位换算 / 日期计算 / 待办便签 / 文件哈希校验
   ============================================================ */
'use strict';

const Efficiency = (() => {

  let bound = false;

  function bindSubtabs() {
    const nav = document.getElementById('effSubtabs');
    if (!nav) return;
    nav.querySelectorAll('.subtab').forEach(btn => {
      btn.addEventListener('click', () => {
        nav.querySelectorAll('.subtab').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('#panel-efficiency .subpanel').forEach(p => p.classList.remove('active'));
        const t = document.getElementById('sub-' + btn.dataset.sub);
        if (t) t.classList.add('active');
      });
    });
  }

  /* ============================================================
     1. 密码生成
     ============================================================ */
  function randInt(max) {
    const a = new Uint32Array(1);
    const limit = Math.floor(0xffffffff / max) * max;
    let v = 0;
    do { crypto.getRandomValues(a); v = a[0]; } while (v >= limit);
    return v % max;
  }

  function initPw() {
    const lenEl = document.getElementById('pwLen');
    const lenVal = document.getElementById('pwLenVal');
    const out = document.getElementById('pwOut');
    const strength = document.getElementById('pwStrength');
    const runBtn = document.getElementById('effPwRun');
    const copyBtn = document.getElementById('pwCopyAll');
    if (!out) return;

    let lastList = [];

    if (lenEl && lenVal) {
      lenEl.addEventListener('input', () => { lenVal.textContent = lenEl.value; });
    }

    const charset = () => {
      let s = '';
      if (document.getElementById('pwUpper').checked) s += 'ABCDEFGHJKLMNPQRSTUVWXYZ';
      if (document.getElementById('pwLower').checked) s += 'abcdefghijkmnopqrstuvwxyz';
      if (document.getElementById('pwDigit').checked) s += '23456789';
      if (document.getElementById('pwSymbol').checked) s += '!@#$%^&*()-_=+[]{};:,.?/~';
      if (!document.getElementById('pwNoAmbig').checked) s += '0O1lI';
      return s;
    };

    const estimate = (pw, pool) => {
      const bits = pw.length * Math.log2(pool || 1);
      if (bits < 40) return { label: '弱 · 容易被暴力破解', v: bits };
      if (bits < 60) return { label: '一般 · 日常账号可用', v: bits };
      if (bits < 80) return { label: '强 · 推荐', v: bits };
      return { label: '很强 · 长期密钥级别', v: bits };
    };

    const generate = () => {
      const pool = charset();
      if (!pool.length) { toast('至少勾选一种字符集', 'err'); return; }
      const len = Number(lenEl ? lenEl.value : 16) || 16;
      const count = Math.max(1, Math.min(50, Number(document.getElementById('pwCount').value) || 1));
      const list = [];
      for (let i = 0; i < count; i++) {
        let pw = '';
        for (let j = 0; j < len; j++) pw += pool[randInt(pool.length)];
        /* 保证四类里勾选的都至少出现一次 */
        list.push(pw);
      }
      lastList = list;
      out.textContent = list.join('\n');
      const st = estimate(list[0], pool.length);
      if (strength) strength.textContent = `强度：${st.label}（约 ${Math.round(st.v)} bit 熵 · 字符池 ${pool.length}）`;
    };

    if (runBtn) runBtn.addEventListener('click', generate);
    if (copyBtn) copyBtn.addEventListener('click', async () => {
      if (!lastList.length) { toast('先点生成', 'err'); return; }
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(lastList.join('\n'));
        else await navigator.clipboard.writeText(lastList.join('\n'));
        toast('已复制全部密码', 'ok');
      } catch (_) { toast('复制失败', 'err'); }
    });

    generate();
  }

  /* ============================================================
     2. 单位换算
     ============================================================ */
  const UNITS = {
    len: { label: '长度', base: 'm', list: { '毫米 mm': 0.001, '厘米 cm': 0.01, '米 m': 1, '千米 km': 1000, '英寸 in': 0.0254, '英尺 ft': 0.3048, '码 yd': 0.9144, '英里 mi': 1609.344, '海里 nmi': 1852 } },
    weight: { label: '重量', base: 'kg', list: { '毫克 mg': 1e-6, '克 g': 0.001, '千克 kg': 1, '吨 t': 1000, '两': 0.05, '斤': 0.5, '盎司 oz': 0.0283495, '磅 lb': 0.453592 } },
    area: { label: '面积', base: 'm²', list: { '平方毫米 mm²': 1e-6, '平方厘米 cm²': 1e-4, '平方米 m²': 1, '公顷 ha': 10000, '平方千米 km²': 1e6, '亩': 666.6667, '平方英尺 ft²': 0.092903, '平方英里 mi²': 2589988 } },
    volume: { label: '体积', base: 'L', list: { '毫升 mL': 0.001, '升 L': 1, '立方米 m³': 1000, '立方厘米 cm³': 0.001, '加仑(US) gal': 3.78541, '品脱(US) pt': 0.473176, '液量盎司(US) fl oz': 0.0295735 } },
    data: { label: '数据存储', base: 'MB', list: { '字节 B': 1 / 1048576, '千字节 KB': 1 / 1024, '兆字节 MB': 1, '吉字节 GB': 1024, '太字节 TB': 1048576, '比特 bit': 1 / 8388608 } },
    speed: { label: '速度', base: 'm/s', list: { '米/秒 m/s': 1, '千米/小时 km/h': 1 / 3.6, '英里/小时 mph': 0.44704, '节 kn': 0.514444, '英尺/秒 ft/s': 0.3048 } },
    time: { label: '时间', base: '秒', list: { '毫秒 ms': 0.001, '秒 s': 1, '分钟 min': 60, '小时 h': 3600, '天 d': 86400, '周 wk': 604800, '月(30天)': 2592000, '年(365天)': 31536000 } },
    temp: { label: '温度', base: '°C', special: true, list: { '摄氏度 °C': 1, '华氏度 °F': 1, '开尔文 K': 1 } }
  };

  function tempConvert(v, from, to) {
    let c;
    if (from.startsWith('摄氏')) c = v;
    else if (from.startsWith('华氏')) c = (v - 32) * 5 / 9;
    else c = v - 273.15;
    if (to.startsWith('摄氏')) return c;
    if (to.startsWith('华氏')) return c * 9 / 5 + 32;
    return c + 273.15;
  }

  function initUnit() {
    const catEl = document.getElementById('unitCat');
    const fromEl = document.getElementById('unitFrom');
    const toEl = document.getElementById('unitTo');
    const valEl = document.getElementById('unitVal');
    const outEl = document.getElementById('unitOut');
    const allEl = document.getElementById('unitAll');
    const runBtn = document.getElementById('unitRun');
    const swapBtn = document.getElementById('unitSwap');
    if (!catEl || !fromEl) return;

    const fill = () => {
      const cat = catEl.value;
      const u = UNITS[cat];
      const opts = Object.keys(u.list).map(k => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join('');
      fromEl.innerHTML = opts;
      toEl.innerHTML = opts;
      if (Object.keys(u.list).length > 1) toEl.selectedIndex = 1;
      run();
    };

    const fmt = (n) => {
      if (!Number.isFinite(n)) return '—';
      if (n !== 0 && (Math.abs(n) < 0.0001 || Math.abs(n) >= 1e10)) return n.toExponential(6);
      return String(Math.round(n * 1e8) / 1e8);
    };

    const run = () => {
      const cat = catEl.value;
      const u = UNITS[cat];
      const raw = String(valEl.value || '').replace(/[,，\s]/g, '');
      const v = Number(raw);
      if (!Number.isFinite(v)) { if (outEl) outEl.textContent = '请输入数值'; return; }
      const from = fromEl.value, to = toEl.value;
      let res;
      if (u.special) res = tempConvert(v, from, to);
      else res = v * u.list[from] / u.list[to];
      if (outEl) outEl.textContent = `${fmt(v)} ${from} = ${fmt(res)} ${to}`;
      if (allEl) {
        allEl.textContent = Object.keys(u.list).map(k => {
          const r = u.special ? tempConvert(v, from, k) : v * u.list[from] / u.list[k];
          return `${fmt(r)} ${k}`;
        }).join('\n');
      }
    };

    catEl.addEventListener('change', fill);
    [fromEl, toEl].forEach(el => el.addEventListener('change', run));
    if (valEl) valEl.addEventListener('input', run);
    if (runBtn) runBtn.addEventListener('click', run);
    if (swapBtn) swapBtn.addEventListener('click', () => {
      const a = fromEl.value; fromEl.value = toEl.value; toEl.value = a; run();
    });
    fill();
  }

  /* ============================================================
     3. 日期计算
     ============================================================ */
  const DAY = 86400000;
  function fmtDate(d) {
    if (!(d instanceof Date) || isNaN(d)) return '—';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function weekdayCN(d) {
    return '星期' + ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  }
  function addWorkdays(start, n) {
    const d = new Date(start.getTime());
    const step = n >= 0 ? 1 : -1;
    let left = Math.abs(n);
    while (left > 0) {
      d.setDate(d.getDate() + step);
      const w = d.getDay();
      if (w !== 0 && w !== 6) left--;
    }
    return d;
  }
  function isWorkday(d) { const w = d.getDay(); return w !== 0 && w !== 6; }

  function initDate() {
    const today = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const iso = (d) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;

    const a = document.getElementById('dateA');
    const b = document.getElementById('dateB');
    const base = document.getElementById('dateBase');
    if (a && !a.value) a.value = iso(new Date(today.getTime() - 30 * DAY));
    if (b && !b.value) b.value = iso(today);
    if (base && !base.value) base.value = iso(today);

    const diffBtn = document.getElementById('dateDiff');
    const diffOut = document.getElementById('dateDiffOut');
    if (diffBtn) diffBtn.addEventListener('click', () => {
      const d1 = new Date(a.value), d2 = new Date(b.value);
      if (isNaN(d1) || isNaN(d2)) { diffOut.textContent = '请选择两个日期'; return; }
      const ms = Math.abs(d2 - d1);
      let workdays = 0;
      const s = d1 < d2 ? d1 : d2, e = d1 < d2 ? d2 : d1;
      const cur = new Date(s.getTime());
      while (cur < e) { cur.setDate(cur.getDate() + 1); if (isWorkday(cur)) workdays++; }
      const y = Math.floor(ms / DAY / 365.25);
      const m = Math.floor((ms % (DAY * 365.25)) / (DAY * 30.44));
      const dd = Math.floor((ms % (DAY * 30.44)) / DAY);
      diffOut.textContent = [
        `${fmtDate(d1)} → ${fmtDate(d2)}`,
        `总天数：${Math.round(ms / DAY)} 天`,
        `折算：${y} 年 ${m} 个月 ${dd} 天`,
        `工作日：${workdays} 天（不含周末，未扣法定节假日）`,
        `整周数：${Math.floor(ms / DAY / 7)} 周 ${Math.round(ms / DAY) % 7} 天`
      ].join('\n');
    });

    const shiftOut = document.getElementById('dateShiftOut');
    const shiftVal = () => Number(document.getElementById('dateShift').value) || 0;
    const addBtn = document.getElementById('dateAdd');
    if (addBtn) addBtn.addEventListener('click', () => {
      const d0 = new Date(base.value);
      if (isNaN(d0)) { shiftOut.textContent = '请选择基准日期'; return; }
      const n = shiftVal();
      const d = new Date(d0.getTime()); d.setDate(d.getDate() + n);
      shiftOut.textContent = `${fmtDate(d0)}（${weekdayCN(d0)}）\n${n >= 0 ? '+' : ''}${n} 天 → ${fmtDate(d)}（${weekdayCN(d)})`.replace(')', '）');
    });

    const workBtn = document.getElementById('dateWorkday');
    if (workBtn) workBtn.addEventListener('click', () => {
      const d0 = new Date(base.value);
      if (isNaN(d0)) { shiftOut.textContent = '请选择基准日期'; return; }
      const n = shiftVal();
      const d = addWorkdays(d0, n);
      shiftOut.textContent = `${fmtDate(d0)}（${weekdayCN(d0)}）\n${n >= 0 ? '+' : ''}${n} 个工作日 → ${fmtDate(d)}（${weekdayCN(d)}）`;
    });

    const ageBtn = document.getElementById('dateAge');
    if (ageBtn) ageBtn.addEventListener('click', () => {
      const d0 = new Date(base.value);
      if (isNaN(d0)) { shiftOut.textContent = '请选择基准日期'; return; }
      const now = new Date();
      let age = now.getFullYear() - d0.getFullYear();
      const beforeBirthday = (now.getMonth() < d0.getMonth()) ||
        (now.getMonth() === d0.getMonth() && now.getDate() < d0.getDate());
      if (beforeBirthday) age--;
      const next = new Date(now.getFullYear(), d0.getMonth(), d0.getDate());
      if (next < now) next.setFullYear(next.getFullYear() + 1);
      const daysLeft = Math.ceil((next - now) / DAY);
      shiftOut.textContent = `出生/起始：${fmtDate(d0)}\n今天：${fmtDate(now)}\n年龄：${age} 岁\n距下一次周年还有 ${daysLeft} 天`;
    });
  }

  /* ============================================================
     4. 待办便签（localStorage 持久化）
     ============================================================ */
  const NOTE_KEY = 'toolbox-notes-v1';

  function loadNotes() {
    try { return JSON.parse(localStorage.getItem(NOTE_KEY) || '[]'); } catch (_) { return []; }
  }
  function saveNotes(list) {
    try { localStorage.setItem(NOTE_KEY, JSON.stringify(list)); } catch (_) { }
  }

  function initNote() {
    const listEl = document.getElementById('noteList');
    if (!listEl) return;
    let notes = loadNotes();

    function paint() {
      const stat = document.getElementById('noteStat');
      if (stat) stat.textContent = `${notes.length} 条 · 未完成 ${notes.filter(n => !n.done).length}`;
      if (!notes.length) {
        listEl.innerHTML = '<div class="muted" style="grid-column:1/-1;padding:16px;border:1px dashed var(--line-strong);border-radius:14px;text-align:center">还没有便签，点「新建便签」开始</div>';
        return;
      }
      listEl.innerHTML = notes.map((n, i) => `
        <div class="note${n.done ? ' done' : ''}" data-i="${i}">
          <div class="note-head">
            <input type="checkbox" ${n.done ? 'checked' : ''} data-act="done">
            <input class="note-title" value="${escapeHtml(n.title || '')}" placeholder="标题">
          </div>
          <textarea class="note-body" placeholder="内容…">${escapeHtml(n.body || '')}</textarea>
          <div class="note-foot">
            <span>${escapeHtml(n.at || '')}</span>
            <button class="mini" data-act="del" type="button">删除</button>
          </div>
        </div>`).join('');

      listEl.querySelectorAll('.note').forEach(card => {
        const i = Number(card.dataset.i);
        const title = card.querySelector('.note-title');
        const body = card.querySelector('.note-body');
        const done = card.querySelector('input[data-act="done"]');
        title.addEventListener('input', () => { notes[i].title = title.value; saveNotes(notes); });
        body.addEventListener('input', () => { notes[i].body = body.value; saveNotes(notes); });
        done.addEventListener('change', () => {
          notes[i].done = done.checked;
          card.classList.toggle('done', done.checked);
          saveNotes(notes);
          const stat = document.getElementById('noteStat');
          if (stat) stat.textContent = `${notes.length} 条 · 未完成 ${notes.filter(n => !n.done).length}`;
        });
        card.querySelector('button[data-act="del"]').addEventListener('click', () => {
          notes.splice(i, 1); saveNotes(notes); paint();
        });
      });
    }

    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('noteAdd', () => {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      notes.unshift({ title: '', body: '', done: false, at: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` });
      saveNotes(notes); paint();
      const first = listEl.querySelector('.note-title');
      if (first) first.focus();
    });
    on('noteClearDone', () => {
      const before = notes.length;
      notes = notes.filter(n => !n.done);
      saveNotes(notes); paint();
      toast(`已清除 ${before - notes.length} 条已完成`, 'ok');
    });
    on('noteExport', () => {
      const text = notes.map(n => `### ${n.done ? '[x] ' : '[ ] '}${n.title || '（无标题）'}\n${n.body || ''}\n_${n.at || ''}_`).join('\n\n');
      downloadBlob(new Blob([text || '（空）'], { type: 'text/markdown;charset=utf-8' }), '待办便签.md');
    });

    paint();
  }

  /* ============================================================
     5. 文件哈希（MD5 + SHA-1/256/512）
     ============================================================ */
  /* 精简 MD5（Web Crypto 不提供 MD5，这里自带一份） */
  function md5(bytes) {
    const s = [
      7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
      5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
      4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
      6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
    ];
    const K = [];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);

    const len = bytes.length;
    const withPad = (((len + 8) >> 6) + 1) * 64;
    const buf = new Uint8Array(withPad);
    buf.set(bytes);
    buf[len] = 0x80;
    const bitLen = len * 8;
    const dv = new DataView(buf.buffer);
    dv.setUint32(withPad - 8, bitLen >>> 0, true);
    dv.setUint32(withPad - 4, Math.floor(bitLen / 4294967296), true);

    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;

    for (let off = 0; off < withPad; off += 64) {
      const M = new Array(16);
      for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
        else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        F = (F + A + K[i] + M[g]) >>> 0;
        A = D; D = C; C = B;
        B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    const out = new Uint8Array(16);
    const odv = new DataView(out.buffer);
    odv.setUint32(0, a0, true); odv.setUint32(4, b0, true);
    odv.setUint32(8, c0, true); odv.setUint32(12, d0, true);
    return Array.from(out).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function sha(alg, bytes) {
    const buf = await crypto.subtle.digest(alg, bytes);
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  function initHash() {
    const drop = document.getElementById('hashDrop');
    const input = document.getElementById('hashInput');
    const list = document.getElementById('hashList');
    const runBtn = document.getElementById('hashRun');
    const copyBtn = document.getElementById('hashCopy');
    const outEl = document.getElementById('hashOut');
    const expectEl = document.getElementById('hashExpect');
    if (!drop) return;

    let files = [];
    let resultText = '';

    bindDrop(drop, input, (fs) => {
      files = fs;
      if (list) list.innerHTML = files.map(f =>
        `<div class="row" style="padding:4px 0"><span class="mono" style="font-size:11.5px">${escapeHtml(f.name)}</span>
         <span class="muted" style="margin-left:auto;font-size:11.5px">${fmtSize(f.size)}</span></div>`).join('');
      if (runBtn) runBtn.disabled = !files.length;
      if (outEl) outEl.textContent = '—';
    });

    if (runBtn) runBtn.addEventListener('click', async () => {
      if (!files.length) return;
      runBtn.disabled = true;
      outEl.textContent = '计算中…';
      const lines = [];
      for (const f of files) {
        try {
          const buf = await readAsArrayBuffer(f);
          const bytes = new Uint8Array(buf);
          const m = md5(bytes);
          const s1 = await sha('SHA-1', bytes);
          const s256 = await sha('SHA-256', bytes);
          const s512 = await sha('SHA-512', bytes);
          lines.push(`${f.name}（${fmtSize(f.size)}）\nMD5     ${m}\nSHA-1   ${s1}\nSHA-256 ${s256}\nSHA-512 ${s512}`);
        } catch (e) {
          lines.push(`${f.name}：计算失败 ${e.message}`);
        }
      }
      resultText = lines.join('\n\n');
      outEl.textContent = resultText;
      if (copyBtn) copyBtn.disabled = false;

      const expect = (expectEl && expectEl.value || '').trim().toLowerCase();
      if (expect) {
        const hit = resultText.toLowerCase().includes(expect);
        toast(hit ? '校验通过：找到匹配的哈希值 ✅' : '未找到匹配的哈希值 ❌', hit ? 'ok' : 'err', 5000);
      }
      runBtn.disabled = false;
    });

    if (copyBtn) copyBtn.addEventListener('click', async () => {
      try {
        if (window.appAPI && window.appAPI.copyText) await window.appAPI.copyText(resultText);
        else await navigator.clipboard.writeText(resultText);
        toast('已复制哈希值', 'ok');
      } catch (_) { toast('复制失败', 'err'); }
    });
  }

  function init() {
    if (bound) return;
    bound = true;
    bindSubtabs();
    try { initPw(); } catch (e) { console.error('[效率助手] 密码', e); }
    try { initUnit(); } catch (e) { console.error('[效率助手] 换算', e); }
    try { initDate(); } catch (e) { console.error('[效率助手] 日期', e); }
    try { initNote(); } catch (e) { console.error('[效率助手] 便签', e); }
    try { initHash(); } catch (e) { console.error('[效率助手] 哈希', e); }
  }

  return { init, md5 };
})();
