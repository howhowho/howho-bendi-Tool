import fs from 'node:fs';
import path from 'node:path';

const srcDir = process.argv[2];
const outFile = process.argv[3];

function walk(dir) {
  const files = {};
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) files[name] = { files: walk(full) };
    else files[name] = { size: st.size, offset: '0' };
  }
  return files;
}

const tree = { files: walk(srcDir) };

// 扁平化，保持目录遍历顺序
const entries = [];
(function collect(node, rel) {
  for (const [name, info] of Object.entries(node.files || {})) {
    const cur = rel ? rel + '/' + name : name;
    if (info.files) collect(info, cur);
    else entries.push({ rel: cur, info });
  }
})(tree, '');

const align4 = (n) => (n % 4 ? n + (4 - (n % 4)) : n);

// 迭代收敛：header 长度 ← offset 位数，两者互为因果
// 注意：asar 头里的 offset 是"相对于数据区起点"的偏移（读取方会再加 base）
let headerSize = 0;
let lastJson = '';
for (let iter = 0; iter < 20; iter++) {
  let offset = 0;
  for (const e of entries) {
    e.info.offset = String(offset);
    offset = align4(offset + e.info.size);
  }
  const json = JSON.stringify(tree);
  const jsonLen = Buffer.byteLength(json, 'utf8');
  const newHeaderSize = 8 + jsonLen;      // [payloadSize][strLen][json]
  if (newHeaderSize === headerSize && json === lastJson) break;
  headerSize = newHeaderSize;
  lastJson = json;
}

const jsonBuf = Buffer.from(lastJson, 'utf8');
/* Chromium Pickle：payloadSize = 4(strLen 字段) + json 长度，按 4 字节对齐；
   头部总长 = 4(payloadSize 字段) + payloadSize。asar 读取方按此解析。 */
const payloadSize = align4(4 + jsonBuf.length);
const headerBuf = Buffer.alloc(4 + payloadSize);
headerBuf.writeUInt32LE(payloadSize, 0);
headerBuf.writeUInt32LE(jsonBuf.length, 4);
jsonBuf.copy(headerBuf, 8);

const dataStart = 8 + headerBuf.length;
const sizeBuf = Buffer.alloc(8);
sizeBuf.writeUInt32LE(4, 0);
sizeBuf.writeUInt32LE(headerBuf.length, 4);

const fd = fs.openSync(outFile, 'w');
fs.writeSync(fd, sizeBuf, 0, 8, 0);
fs.writeSync(fd, headerBuf, 0, headerBuf.length, 8);

let cursor = dataStart;
const written = [];
for (const e of entries) {
  const full = path.join(srcDir, e.rel);
  const data = fs.readFileSync(full);
  const abs = dataStart + Number(e.info.offset);
  if (cursor !== abs) {
    throw new Error('offset mismatch for ' + e.rel + ': cursor ' + cursor + ' != ' + abs);
  }
  fs.writeSync(fd, data, 0, data.length, cursor);
  written.push({ rel: e.rel, offset: cursor, size: data.length });
  cursor = align4(cursor + data.length);
}
fs.closeSync(fd);

/* ---- 自校验：按 header 里的 offset 读回并比对 ---- */
const vfd = fs.openSync(outFile, 'r');
const vsb = Buffer.alloc(8); fs.readSync(vfd, vsb, 0, 8, 0);
const vHeaderSize = vsb.readUInt32LE(4);
const vhb = Buffer.alloc(vHeaderSize); fs.readSync(vfd, vhb, 0, vHeaderSize, 8);
const vStrLen = vhb.readUInt32LE(4);
const vJson = JSON.parse(vhb.slice(8, 8 + vStrLen).toString('utf8'));
const vBase = 8 + vHeaderSize;
let bad = 0;
(function verify(node, rel) {
  for (const [name, info] of Object.entries(node.files || {})) {
    const cur = rel ? rel + '/' + name : name;
    if (info.files) { verify(info, cur); continue; }
    const buf = Buffer.alloc(info.size);
    fs.readSync(vfd, buf, 0, info.size, vBase + Number(info.offset));
    const orig = fs.readFileSync(path.join(srcDir, cur));
    if (!buf.equals(orig)) {
      bad++;
      if (bad < 6) console.log('MISMATCH', cur);
    }
  }
})(vJson, '');
fs.closeSync(vfd);
console.log('packed', entries.length, 'files ->', outFile, cursor, 'bytes; verify mismatches =', bad);
