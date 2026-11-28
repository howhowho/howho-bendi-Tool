import fs from 'node:fs';
import path from 'node:path';

const asarPath = process.argv[2];
const outDir = process.argv[3];
const fd = fs.openSync(asarPath, 'r');
const sizeBuf = Buffer.alloc(8);
fs.readSync(fd, sizeBuf, 0, 8, 0);
const headerSize = sizeBuf.readUInt32LE(4);
const headerBuf = Buffer.alloc(headerSize);
fs.readSync(fd, headerBuf, 0, headerSize, 8);
const strLen = headerBuf.readUInt32LE(4);
const json = JSON.parse(headerBuf.slice(8, 8 + strLen).toString('utf8'));
const baseOffset = 8 + headerSize;

function walk(node, rel) {
  for (const [name, info] of Object.entries(node.files || {})) {
    const cur = rel ? rel + '/' + name : name;
    if (info.files) {
      fs.mkdirSync(path.join(outDir, cur), { recursive: true });
      walk(info, cur);
    } else {
      fs.mkdirSync(path.dirname(path.join(outDir, cur)), { recursive: true });
      const buf = Buffer.alloc(info.size);
      fs.readSync(fd, buf, 0, info.size, baseOffset + Number(info.offset));
      fs.writeFileSync(path.join(outDir, cur), buf);
    }
  }
}
walk(json, '');
console.log('done');
