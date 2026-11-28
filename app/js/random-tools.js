/* ============================================================
   模块：随机工具（点名抽奖 / 随机分组 / 随机数）
   ============================================================ */
'use strict';

const RandomTool = (() => {
  let pool = [];   // 未抽到的人
  let rolling = false;

  const names = () => $('#rdNames').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  function shuffle(a) {
    const r = a.slice();
    for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[r[i], r[j]] = [r[j], r[i]]; }
    return r;
  }
  function refreshCount() {
    const n = names().length;
    $('#rdCount').textContent = n + ' 人';
    $('#rdPool').textContent = pool.length ? `剩余未抽：${pool.length} 人` : '';
  }

  /* ---------- 抽奖 ---------- */
  function draw() {
    if (rolling) return;
    const all = names();
    if (!all.length) { toast('请先输入名单', 'err'); return; }
    const n = Math.max(1, parseInt($('#rdPickN').value, 10) || 1);
    const unique = $('#rdPickMode').value === 'unique';

    let source = unique ? (pool.length ? pool : all) : all;
    if (unique && !pool.length) { pool = all.slice(); source = pool; }
    if (n > source.length) { toast(`只剩 ${source.length} 人可抽`, 'err'); return; }

    // 滚动动画
    const box = $('#rdResult');
    box.classList.add('rolling');
    rolling = true;
    let ticks = 0;
    const timer = setInterval(() => {
      box.textContent = pick(source);
      if (++ticks > 12) {
        clearInterval(timer);
        const chosen = shuffle(source).slice(0, n);
        if (unique) pool = pool.filter(x => !chosen.includes(x));
        box.classList.remove('rolling');
        box.innerHTML = chosen.map(c => `<span>${escapeHtml(c)}</span>`).join('');
        rolling = false;
        refreshCount();
        toast(n === 1 ? `抽中：${chosen[0]}` : `抽中 ${n} 人`, 'ok', 1800);
      }
    }, 70);
  }

  /* ---------- 分组 ---------- */
  function group() {
    const all = names();
    if (all.length < 2) { toast('至少需要 2 个名字', 'err'); return; }
    const mode = $('#rdGroupMode').value;
    const val = Math.max(1, parseInt($('#rdGroupVal').value, 10) || 1);
    let groupCount;
    if (mode === 'byCount') groupCount = Math.min(val, all.length);
    else groupCount = Math.ceil(all.length / val);

    const shuffled = shuffle(all);
    const groups = Array.from({ length: groupCount }, () => []);
    shuffled.forEach((nm, i) => groups[i % groupCount].push(nm));

    const box = $('#rdGroupOut');
    box.innerHTML = '';
    box.className = 'groups';
    groups.forEach((g, i) => {
      const d = document.createElement('div');
      d.className = 'gcard';
      d.innerHTML = `<b>第 ${i + 1} 组（${g.length} 人）</b>` + g.map(x => `<span>${escapeHtml(x)}</span>`).join('');
      box.appendChild(d);
    });
    toast(`已分成 ${groupCount} 组`, 'ok', 1500);
  }

  function groupText() {
    const cards = $$('#rdGroupOut .gcard');
    if (!cards.length) return '';
    return cards.map((c, i) => {
      const title = c.querySelector('b').textContent;
      const members = Array.from(c.querySelectorAll('span')).map(s => s.textContent);
      return `${title}\n${members.join('、')}`;
    }).join('\n\n');
  }

  /* ---------- 初始化 ---------- */
  function init() {
    $('#rdNames').addEventListener('input', () => { pool = []; refreshCount(); });
    $('#rdClear').onclick = () => { $('#rdNames').value = ''; pool = []; refreshCount(); $('#rdResult').textContent = '—'; $('#rdGroupOut').innerHTML = '还没有分组。'; $('#rdGroupOut').className = 'muted'; };
    $('#rdLoad').onclick = () => $('#rdFile').click();
    $('#rdFile').addEventListener('change', async e => {
      const f = e.target.files[0];
      if (!f) return;
      const txt = await f.text();
      const list = txt.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      const extra = list.map(s => s.split(/[,，\t]/)[0].trim()).filter(Boolean);
      $('#rdNames').value = extra.join('\n');
      e.target.value = '';
      pool = [];
      refreshCount();
      toast(`已载入 ${extra.length} 个名字`, 'ok');
    });

    $('#rdDraw').onclick = draw;
    $('#rdResetPool').onclick = () => { pool = []; refreshCount(); toast('已重置，所有人重新参与抽取', 'ok', 1500); };

    $('#rdGroup').onclick = group;
    $('#rdGroupCopy').onclick = async () => {
      const t = groupText();
      if (!t) { toast('还没有分组结果', 'err'); return; }
      try { await navigator.clipboard.writeText(t); toast('分组结果已复制', 'ok'); }
      catch (_) { toast('复制失败，请手动选择', 'err'); }
    };

    $('#rdNum').onclick = () => {
      const a = parseInt($('#rdMin').value, 10);
      const b = parseInt($('#rdMax').value, 10);
      if (isNaN(a) || isNaN(b)) { toast('请填写有效的数字范围', 'err'); return; }
      const lo = Math.min(a, b), hi = Math.max(a, b);
      $('#rdNumOut').textContent = String(lo + Math.floor(Math.random() * (hi - lo + 1)));
    };

    $('#rdShuffleNames').onclick = () => {
      const all = names();
      if (all.length < 2) { toast('至少需要 2 个名字', 'err'); return; }
      $('#rdNames').value = shuffle(all).join('\n');
      pool = [];
      refreshCount();
      toast('名单顺序已打乱', 'ok', 1500);
    };

    refreshCount();
  }

  return { init };
})();
