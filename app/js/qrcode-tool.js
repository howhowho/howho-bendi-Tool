/* ============================================================
   模块：二维码生成（文本 / 网址 / WiFi / 名片 / 短信 / 电话 / 邮件）
   依赖：qrcode-generator（MIT），完全本地生成
   ============================================================ */
'use strict';

const QrTool = (() => {
  let lastSvg = '';
  let lastName = 'qrcode';

  /* ---------- 转义 ---------- */
  const escWifi = s => String(s).replace(/([\\;,:"])/g, '\\$1');

  /* ---------- 组装内容 ---------- */
  function buildPayload() {
    const type = $('#qrType').value;
    switch (type) {
      case 'wifi': {
        const enc = $('#qrEnc').value;
        const ssid = escWifi($('#qrSsid').value);
        const pass = escWifi($('#qrPass').value);
        if (!ssid) throw new Error('请填写 WiFi 名称');
        if (enc === 'nopass') return `WIFI:T:nopass;S:${ssid};;`;
        if (!pass) throw new Error('请填写 WiFi 密码');
        return `WIFI:T:${enc};S:${ssid};P:${pass};;`;
      }
      case 'vcard': {
        const n = $('#qrVName').value.trim();
        if (!n) throw new Error('请填写姓名');
        const l = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${n}`];
        if ($('#qrVTel').value.trim()) l.push(`TEL:${$('#qrVTel').value.trim()}`);
        if ($('#qrVOrg').value.trim()) l.push(`ORG:${$('#qrVOrg').value.trim()}`);
        if ($('#qrVEmail').value.trim()) l.push(`EMAIL:${$('#qrVEmail').value.trim()}`);
        l.push('END:VCARD');
        return l.join('\n');
      }
      case 'sms': {
        const to = $('#qrSmsTo').value.trim();
        if (!to) throw new Error('请填写对方号码');
        return `SMSTO:${to}:${$('#qrSmsBody').value}`;
      }
      case 'tel': {
        const n = $('#qrTelNum').value.trim();
        if (!n) throw new Error('请填写电话号码');
        return `tel:${n}`;
      }
      case 'mail': {
        const to = $('#qrMailTo').value.trim();
        if (!to) throw new Error('请填写收件人');
        const sub = $('#qrMailSub').value;
        return `mailto:${to}${sub ? '?subject=' + encodeURIComponent(sub) : ''}`;
      }
      default: {
        const t = $('#qrText').value;
        if (!t) throw new Error('请填写要生成的内容');
        return t;
      }
    }
  }

  /* ---------- 生成 ---------- */
  function generate() {
    const cv = $('#qrCanvas');
    const ctx = cv.getContext('2d');
    let text;
    try {
      text = buildPayload();
    } catch (e) {
      $('#qrInfo').textContent = e.message;
      toast(e.message, 'err');
      return null;
    }

    const level = $('#qrLevel').value;
    const margin = Math.max(0, Math.min(20, parseInt($('#qrMargin').value, 10) || 0));
    const fg = $('#qrFg').value;
    const bg = $('#qrBg').value;
    const wantSize = Math.max(100, parseInt($('#qrSize').value, 10) || 600);

    let qr;
    try {
      qr = qrcode(0, level);
      qr.addData(text);
      qr.make();
    } catch (e) {
      const msg = '内容太长，二维码放不下。请缩短内容或把容错级别调低（如 L）。';
      $('#qrInfo').textContent = msg;
      toast(msg, 'err');
      return null;
    }

    const count = qr.getModuleCount();
    const total = count + margin * 2;
    const cell = Math.max(1, Math.floor(wantSize / total));
    const px = cell * total;

    cv.width = px; cv.height = px;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = fg;
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
      }
    }

    // 同时准备 SVG
    let rects = '';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) rects += `<rect x="${(c + margin) * cell}" y="${(r + margin) * cell}" width="${cell}" height="${cell}"/>`;
      }
    }
    lastSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}">` +
      `<rect width="${px}" height="${px}" fill="${bg}"/><g fill="${fg}">${rects}</g></svg>`;

    const type = $('#qrType').value;
    lastName = '二维码_' + ({ wifi: 'WiFi', vcard: '名片', sms: '短信', tel: '电话', mail: '邮件' }[type] || '文本');
    $('#qrInfo').textContent = `尺寸 ${px}×${px} 像素　·　${count}×${count} 模块　·　容错级别 ${level}　·　内容长度 ${text.length} 字`;
    return true;
  }

  /* ---------- 初始化 ---------- */
  function init() {
    if (typeof qrcode !== 'function') {
      $('#qrInfo').textContent = '二维码组件未加载，请确认 libs/qrcode.min.js 存在。';
      return;
    }
    const typeSel = $('#qrType');
    const wraps = {
      text: '#qrTextWrap', wifi: '#qrWifiWrap', vcard: '#qrVcardWrap',
      sms: '#qrSmsWrap', tel: '#qrTelWrap', mail: '#qrMailWrap'
    };
    function syncType() {
      Object.entries(wraps).forEach(([k, sel]) => { $(sel).hidden = (k !== typeSel.value); });
    }
    typeSel.onchange = () => { syncType(); generate(); };
    syncType();

    let timer = null;
    const debounce = () => { clearTimeout(timer); timer = setTimeout(generate, 250); };
    ['#qrText', '#qrSsid', '#qrPass', '#qrVName', '#qrVTel', '#qrVOrg', '#qrVEmail',
      '#qrSmsTo', '#qrSmsBody', '#qrTelNum', '#qrMailTo', '#qrMailSub'].forEach(sel => {
        $(sel).addEventListener('input', debounce);
      });
    ['#qrEnc', '#qrLevel', '#qrSize', '#qrFg', '#qrBg', '#qrMargin'].forEach(sel => {
      $(sel).addEventListener('input', debounce);
      $(sel).addEventListener('change', debounce);
    });

    $('#qrMake').onclick = () => { if (generate()) toast('二维码已生成', 'ok', 1200); };

    $('#qrPng').onclick = () => {
      if (!generate()) return;
      $('#qrCanvas').toBlob(b => downloadBlob(b, lastName + '.png'), 'image/png');
    };
    $('#qrSvg').onclick = () => {
      if (!generate()) return;
      downloadBlob(new Blob([lastSvg], { type: 'image/svg+xml' }), lastName + '.svg');
    };

    generate();
  }

  return { init };
})();
