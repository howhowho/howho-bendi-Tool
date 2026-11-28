/* ============================================================
   格式注册表（engine/formats.js）
   ------------------------------------------------------------
   为什么单独成模块：
     1) 图片/视频的"能读什么、能写什么"是本项目最容易出错的契约，
        散落在转换代码里会导致 UI 下拉框与后端能力漂移；
     2) 魔数（magic bytes）校验是安全入口，必须与格式声明同源，
        否则会出现"UI 说支持 AVIF、校验层却不认"的绕过面；
     3) 单元测试需要在不启动 FFmpeg/ImageMagick 的前提下断言全部格式。

   设计约束：
     · 只声明"引擎实测可用"的能力（由 test/unit/formats.test.js 与
       真实引擎探测共同保证），不做乐观声明；
     · 每个格式带 risk 标记：高风险容器（如 SVG/PSD/RAW）在转换前需要
       更严格的体积与像素上限；
     · 这里不产生任何进程调用，纯数据 + 纯函数，便于 mock 测试。

   编码器选择说明（许可合规）：
     随包分发的 FFmpeg 是 **LGPL** 构建，不含 libx264 / libx265（GPL）。
     因此 H.264 统一使用 `libopenh264`（Cisco，BSD-2-Clause，二进制分发
     附带专利授权），H.265 不提供编码。这与闭源商业分发的合规要求一致，
     也是本工具不引入任何 GPL 组件的原因。
   ============================================================ */
'use strict';

/**
 * 图片格式表
 * @property {string} id        统一内部标识（大写，与 ImageMagick 的 format 名对齐）
 * @property {string} label     中文展示名
 * @property {string[]} ext     可识别的扩展名（小写，不含点）
 * @property {string} mime      MIME（用于下载头）
 * @property {string[]} write   ImageMagick 写出的目标标识（首项为默认写法）
 * @property {boolean} alpha    是否支持透明通道（决定 JPEG 目标要不要先垫底色）
 * @property {boolean} animated 是否支持多帧（GIF/WebP/APNG）
 * @property {'low'|'medium'|'high'} risk 解码复杂度风险，high 需要更严的资源上限
 */
const IMAGE_FORMATS = {
  JPEG: {
    id: 'JPEG', label: 'JPEG', ext: ['jpg', 'jpeg', 'jpe', 'jfif'], mime: 'image/jpeg',
    write: ['JPEG'], alpha: false, animated: false, risk: 'low'
  },
  PNG: {
    id: 'PNG', label: 'PNG', ext: ['png'], mime: 'image/png',
    write: ['PNG'], alpha: true, animated: false, risk: 'low'
  },
  GIF: {
    id: 'GIF', label: 'GIF', ext: ['gif'], mime: 'image/gif',
    write: ['GIF'], alpha: true, animated: true, risk: 'low'
  },
  WEBP: {
    id: 'WEBP', label: 'WebP', ext: ['webp'], mime: 'image/webp',
    write: ['WEBP'], alpha: true, animated: true, risk: 'low'
  },
  BMP: {
    id: 'BMP', label: 'BMP', ext: ['bmp', 'dib'], mime: 'image/bmp',
    // BMP3 是显式版本，避免 IM 按扩展名猜成 BMP2 导致某些播放器不认
    write: ['BMP3'], alpha: true, animated: false, risk: 'low'
  },
  TIFF: {
    id: 'TIFF', label: 'TIFF', ext: ['tif', 'tiff'], mime: 'image/tiff',
    write: ['TIFF'], alpha: true, animated: true, risk: 'medium'
  },
  HEIC: {
    id: 'HEIC', label: 'HEIC', ext: ['heic', 'heif', 'hif'], mime: 'image/heic',
    // libheif 的 HEVC 编码器受专利与授权限制，不随便携包分发；
    // 因此 HEIC 只读，写入统一落到 AVIF（同一 libheif 家族，AV1 编码）
    write: ['AVIF'], alpha: true, animated: false, risk: 'high'
  },
  AVIF: {
    id: 'AVIF', label: 'AVIF', ext: ['avif'], mime: 'image/avif',
    write: ['AVIF'], alpha: true, animated: true, risk: 'high'
  },
  SVG: {
    id: 'SVG', label: 'SVG', ext: ['svg', 'svgz'], mime: 'image/svg+xml',
    // SVG 是矢量输入，栅格化必须带 -density 与尺寸上限（见 imagemagick.js）
    write: ['SVG'], alpha: true, animated: false, risk: 'high'
  },
  ICO: {
    id: 'ICO', label: 'ICO', ext: ['ico', 'cur'], mime: 'image/x-icon',
    write: ['ICO'], alpha: true, animated: false, risk: 'low'
  },
  TGA: {
    id: 'TGA', label: 'TGA', ext: ['tga', 'icb', 'vda', 'vst'], mime: 'image/x-tga',
    write: ['TGA'], alpha: true, animated: false, risk: 'low'
  },
  PSD: {
    id: 'PSD', label: 'PSD', ext: ['psd', 'psb'], mime: 'image/vnd.adobe.photoshop',
    write: ['PSD'], alpha: true, animated: false, risk: 'high'
  },
  DDS: {
    id: 'DDS', label: 'DDS', ext: ['dds'], mime: 'image/vnd-ms.dds',
    write: ['DDS'], alpha: true, animated: false, risk: 'medium'
  },
  JP2: {
    id: 'JP2', label: 'JPEG 2000', ext: ['jp2', 'j2k', 'jpf', 'jpx'], mime: 'image/jp2',
    write: ['JP2'], alpha: true, animated: false, risk: 'medium'
  },
  JXL: {
    id: 'JXL', label: 'JPEG XL', ext: ['jxl'], mime: 'image/jxl',
    write: ['JXL'], alpha: true, animated: true, risk: 'medium'
  },
  PPM: {
    id: 'PPM', label: 'PPM', ext: ['ppm', 'pgm', 'pbm', 'pnm'], mime: 'image/x-portable-pixmap',
    write: ['PPM'], alpha: false, animated: false, risk: 'low'
  },
  DNG: {
    // RAW 家族统一归到 DNG 读数：ImageMagick 的 raw 委托（LibRaw）只读不写
    id: 'DNG', label: 'RAW（相机原始）',
    ext: ['dng', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'rw2', 'orf', 'srw'],
    mime: 'image/x-adobe-dng', write: ['TIFF'], alpha: false, animated: false, risk: 'high'
  },
  EXR: {
    id: 'EXR', label: 'EXR', ext: ['exr'], mime: 'image/x-exr',
    write: ['EXR'], alpha: true, animated: false, risk: 'high'
  },
  HDR: {
    id: 'HDR', label: 'HDR', ext: ['hdr'], mime: 'image/vnd.radiance',
    write: ['HDR'], alpha: false, animated: false, risk: 'medium'
  },
  QOI: {
    id: 'QOI', label: 'QOI', ext: ['qoi'], mime: 'image/qoi',
    write: ['QOI'], alpha: true, animated: false, risk: 'low'
  }
};

/**
 * 视频格式表
 * @property {string[]} ext      能作为输入识别的扩展名
 * @property {string} outExt     输出时使用的扩展名
 * @property {string} outFormat  FFmpeg 的 -f 值（显式指定，避免靠扩展名猜容器）
 */
const VIDEO_FORMATS = {
  MP4: {
    id: 'MP4', label: 'MP4', ext: ['mp4'], outExt: 'mp4', outFormat: 'mp4',
    mime: 'video/mp4', alpha: false, animated: true, risk: 'low',
    // 为什么单独记 videoCodec：MP4 容器不接受任意编码组合，
    // 显式给出编码比依赖 FFmpeg 默认值更稳（默认值会随版本变化）
    videoCodec: 'libopenh264', audioCodec: 'aac'
  },
  MOV: {
    id: 'MOV', label: 'MOV', ext: ['mov', 'qt'], outExt: 'mov', outFormat: 'mov',
    mime: 'video/quicktime', alpha: false, animated: true, risk: 'low',
    videoCodec: 'libopenh264', audioCodec: 'aac'
  },
  MKV: {
    id: 'MKV', label: 'MKV', ext: ['mkv', 'mk3d'], outExt: 'mkv', outFormat: 'matroska',
    mime: 'video/x-matroska', alpha: false, animated: true, risk: 'medium',
    videoCodec: 'libopenh264', audioCodec: 'aac'
  },
  WEBM: {
    id: 'WEBM', label: 'WebM', ext: ['webm'], outExt: 'webm', outFormat: 'webm',
    mime: 'video/webm', alpha: false, animated: true, risk: 'low',
    videoCodec: 'libvpx-vp9', audioCodec: 'libopus'
  },
  AVI: {
    id: 'AVI', label: 'AVI', ext: ['avi'], outExt: 'avi', outFormat: 'avi',
    mime: 'video/x-msvideo', alpha: false, animated: true, risk: 'medium',
    videoCodec: 'mpeg4', audioCodec: 'libmp3lame'
  },
  WMV: {
    id: 'WMV', label: 'WMV', ext: ['wmv', 'asf'], outExt: 'wmv', outFormat: 'asf',
    mime: 'video/x-ms-wmv', alpha: false, animated: true, risk: 'medium',
    videoCodec: 'wmv2', audioCodec: 'wmav2'
  },
  FLV: {
    id: 'FLV', label: 'FLV', ext: ['flv'], outExt: 'flv', outFormat: 'flv',
    mime: 'video/x-flv', alpha: false, animated: true, risk: 'medium',
    videoCodec: 'libopenh264', audioCodec: 'aac'
  },
  M4V: {
    id: 'M4V', label: 'M4V', ext: ['m4v'], outExt: 'm4v', outFormat: 'mp4',
    mime: 'video/x-m4v', alpha: false, animated: true, risk: 'low',
    videoCodec: 'libopenh264', audioCodec: 'aac'
  },
  MPG: {
    id: 'MPG', label: 'MPEG-1/2', ext: ['mpg', 'mpeg', 'mpe', 'vob'], outExt: 'mpg', outFormat: 'mpeg',
    mime: 'video/mpeg', alpha: false, animated: true, risk: 'medium',
    videoCodec: 'mpeg2video', audioCodec: 'mp2'
  },
  TS: {
    id: 'TS', label: 'TS', ext: ['ts', 'm2ts', 'mts'], outExt: 'ts', outFormat: 'mpegts',
    mime: 'video/mp2t', alpha: false, animated: true, risk: 'medium',
    videoCodec: 'libopenh264', audioCodec: 'aac'
  },
  '3GP': {
    id: '3GP', label: '3GP', ext: ['3gp', '3g2'], outExt: '3gp', outFormat: '3gp',
    mime: 'video/3gpp', alpha: false, animated: true, risk: 'medium',
    videoCodec: 'libopenh264', audioCodec: 'aac'
  },
  OGV: {
    id: 'OGV', label: 'OGV', ext: ['ogv', 'ogg'], outExt: 'ogv', outFormat: 'ogg',
    mime: 'video/ogg', alpha: false, animated: true, risk: 'low',
    videoCodec: 'libtheora', audioCodec: 'libvorbis'
  }
};

/* ---------------- 派生索引（构建一次，避免每次转换都线性扫描） ---------------- */

const EXT_TO_IMAGE = new Map();
for (const f of Object.values(IMAGE_FORMATS)) {
  for (const e of f.ext) EXT_TO_IMAGE.set(e, f.id);
}

const EXT_TO_VIDEO = new Map();
for (const f of Object.values(VIDEO_FORMATS)) {
  for (const e of f.ext) EXT_TO_VIDEO.set(e, f.id);
}

/* ---------------- 魔数签名 ---------------- */
/**
 * 每条规则：offset 处 bytes/ascii 匹配即命中；and 为附加条件。
 * 为什么不用"扩展名 + 试探解码"：试探解码会把恶意载荷送进解码器，
 * 而魔数是纯字节比较，可以零风险地先做一次粗筛；真正的深校验由
 * identify/ffprobe 在沙箱进程里完成（见 security/sandbox.js）。
 */
const MAGIC = [
  // --- 图片 ---
  { format: 'JPEG', kind: 'image', offset: 0, bytes: [0xff, 0xd8, 0xff] },
  { format: 'PNG', kind: 'image', offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { format: 'GIF', kind: 'image', offset: 0, ascii: 'GIF87a' },
  { format: 'GIF', kind: 'image', offset: 0, ascii: 'GIF89a' },
  { format: 'WEBP', kind: 'image', offset: 0, ascii: 'RIFF', and: { offset: 8, ascii: 'WEBP' } },
  { format: 'BMP', kind: 'image', offset: 0, ascii: 'BM' },
  { format: 'TIFF', kind: 'image', offset: 0, bytes: [0x49, 0x49, 0x2a, 0x00] }, // little-endian
  { format: 'TIFF', kind: 'image', offset: 0, bytes: [0x4d, 0x4d, 0x00, 0x2a] }, // big-endian
  { format: 'PSD', kind: 'image', offset: 0, ascii: '8BPS' },
  { format: 'ICO', kind: 'image', offset: 0, bytes: [0x00, 0x00, 0x01, 0x00] },
  { format: 'ICO', kind: 'image', offset: 0, bytes: [0x00, 0x00, 0x02, 0x00] }, // CUR
  { format: 'TGA', kind: 'image', offset: 1, ascii: 'TGA' },                    // 旧版 TGA 尾标
  { format: 'DDS', kind: 'image', offset: 0, ascii: 'DDS ' },
  { format: 'JP2', kind: 'image', offset: 4, ascii: 'jP  ' },
  { format: 'JXL', kind: 'image', offset: 0, bytes: [0xff, 0x0a] },
  { format: 'JXL', kind: 'image', offset: 0, bytes: [0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20] },
  { format: 'QOI', kind: 'image', offset: 0, ascii: 'qoif' },
  { format: 'EXR', kind: 'image', offset: 0, bytes: [0x76, 0x2f, 0x31, 0x01] },
  { format: 'HDR', kind: 'image', offset: 0, ascii: '#?RADIANCE' },
  { format: 'PPM', kind: 'image', offset: 0, ascii: 'P6' },
  { format: 'PPM', kind: 'image', offset: 0, ascii: 'P5' },
  { format: 'PPM', kind: 'image', offset: 0, ascii: 'P4' },
  // HEIC/AVIF 同属 ISO-BMFF，靠 ftyp brand 区分（brand 在 8~12 字节）
  { format: 'HEIC', kind: 'image', offset: 4, ascii: 'ftyp', brandIn: ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'] },
  { format: 'AVIF', kind: 'image', offset: 4, ascii: 'ftyp', brandIn: ['avif', 'avis'] },
  // RAW：LibRaw 支持的相机原始格式，按厂商魔数分别登记
  { format: 'DNG', kind: 'image', offset: 0, bytes: [0x49, 0x49, 0x2a, 0x00], and: { offset: 8, ascii: 'CR' } }, // CR2
  { format: 'DNG', kind: 'image', offset: 0, ascii: 'IIRO' },     // ORF
  { format: 'DNG', kind: 'image', offset: 0, ascii: 'IIU\0' },    // RW2
  { format: 'DNG', kind: 'image', offset: 0, ascii: 'FUJIFILM' }, // RAF
  { format: 'DNG', kind: 'image', offset: 0, ascii: 'ARRI' },
  // --- 视频 ---
  { format: 'MP4', kind: 'video', offset: 4, ascii: 'ftyp', brandIn: ['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'mmp4', 'f4v '] },
  { format: 'M4V', kind: 'video', offset: 4, ascii: 'ftyp', brandIn: ['M4V ', 'M4VH', 'M4VP'] },
  { format: 'MOV', kind: 'video', offset: 4, ascii: 'ftyp', brandIn: ['qt  '] },
  { format: 'MOV', kind: 'video', offset: 4, ascii: 'moov' },
  { format: 'MOV', kind: 'video', offset: 4, ascii: 'mdat' },
  // EBML 容器：MKV 与 WEBM 共用同一个文件头，只能靠 DocType 区分。
  // MKV 规则必须显式排除 'webm'，否则任何 .webm 都会同时命中两条规则，
  // 被 file-guard 当成"多态文件"拒绝（真实用户拖入 webm 会直接失败）。
  { format: 'MKV', kind: 'video', offset: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3], andNot: { offset: 24, ascii: 'webm' } },
  { format: 'WEBM', kind: 'video', offset: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3], and: { offset: 24, ascii: 'webm' } },
  { format: 'AVI', kind: 'video', offset: 0, ascii: 'RIFF', and: { offset: 8, ascii: 'AVI ' } },
  { format: 'WMV', kind: 'video', offset: 0, bytes: [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11] },
  { format: 'FLV', kind: 'video', offset: 0, ascii: 'FLV' },
  { format: 'MPG', kind: 'video', offset: 0, bytes: [0x00, 0x00, 0x01, 0xba] }, // pack header
  { format: 'MPG', kind: 'video', offset: 0, bytes: [0x00, 0x00, 0x01, 0xb3] }, // sequence header
  { format: 'TS', kind: 'video', offset: 0, bytes: [0x47] },
  { format: 'OGV', kind: 'video', offset: 0, ascii: 'OggS' },
  { format: '3GP', kind: 'video', offset: 4, ascii: 'ftyp', brandIn: ['3gp4', '3gp5', '3gp6', '3gp7', '3g2a', '3g2b'] },

  /* ------------------------------------------------------------
     音频（kind:'audio'）
     ------------------------------------------------------------
     为什么单独一类：音频容器没有统一特征，靠扩展名判断又等于放弃校验。
     这里只覆盖"有稳定魔数"的几种，其余（如裸 PCM）会落到
     FORMAT_UNRECOGNIZED，宁可比对手更严格，也不放过伪装文件。

     注意 MP3/MPEG 帧头：0xFF 后跟 0xE0 掩码位。
     规则引擎不支持位掩码，所以枚举最常见的几个第二字节。
     ------------------------------------------------------------ */
  { format: 'MP3', kind: 'audio', offset: 0, ascii: 'ID3' },
  { format: 'MP3', kind: 'audio', offset: 0, bytes: [0xff, 0xfb] },
  { format: 'MP3', kind: 'audio', offset: 0, bytes: [0xff, 0xf3] },
  { format: 'MP3', kind: 'audio', offset: 0, bytes: [0xff, 0xf2] },
  { format: 'MP3', kind: 'audio', offset: 0, bytes: [0xff, 0xfa] },
  { format: 'AAC', kind: 'audio', offset: 0, bytes: [0xff, 0xf1] },  // ADTS
  { format: 'AAC', kind: 'audio', offset: 0, bytes: [0xff, 0xf9] },  // ADTS
  { format: 'WAV', kind: 'audio', offset: 0, ascii: 'RIFF', and: { offset: 8, ascii: 'WAVE' } },
  { format: 'FLAC', kind: 'audio', offset: 0, ascii: 'fLaC' },
  { format: 'M4A', kind: 'audio', offset: 4, ascii: 'ftyp', brandIn: ['M4A ', 'M4B ', 'M4P '] },
  { format: 'OGG', kind: 'audio', offset: 0, ascii: 'OggS', and: { offset: 28, ascii: 'vorb' } },
  { format: 'OGG', kind: 'audio', offset: 0, ascii: 'OggS', and: { offset: 28, ascii: 'Opus' } }
];

/* ---------------- 查询 API ---------------- */

function normalizeExt(ext) {
  return String(ext == null ? '' : ext).toLowerCase().replace(/^\./, '');
}

/** 按扩展名猜类别；未知返回 null（未知不等于"安全"，见 file-guard） */
function kindByExtension(ext) {
  const e = normalizeExt(ext);
  if (EXT_TO_IMAGE.has(e)) return 'image';
  if (EXT_TO_VIDEO.has(e)) return 'video';
  return null;
}

function imageFormatById(id) { return IMAGE_FORMATS[id] || null; }
function videoFormatById(id) { return VIDEO_FORMATS[id] || null; }

/** 某类别下所有可"作为输入"的格式（UI 用） */
function listInputFormats(kind) {
  if (kind === 'image') return Object.values(IMAGE_FORMATS);
  if (kind === 'video') return Object.values(VIDEO_FORMATS);
  return Object.values(IMAGE_FORMATS).concat(Object.values(VIDEO_FORMATS));
}

/** 某类别下所有可"作为输出"的格式（UI 用） */
function listOutputFormats(kind) {
  return listInputFormats(kind);
}

/**
 * 目标格式是否可写。HEIC / RAW 只能读，这里显式挡掉，
 * 避免用户选了之后在引擎层才失败。
 */
function isWritable(kind, id) {
  const f = kind === 'image' ? IMAGE_FORMATS[id] : VIDEO_FORMATS[id];
  if (!f) return false;
  if (kind === 'image') {
    if (id === 'DNG') return false;        // RAW 只读
    if (id === 'HEIC') return false;       // 见文件头注释
    return Array.isArray(f.write) && f.write.length > 0;
  }
  return !!f.outExt;
}

/** 输出扩展名（图片按格式默认，视频按容器） */
function outputExt(kind, id) {
  if (kind === 'video') return (VIDEO_FORMATS[id] || {}).outExt || null;
  const f = IMAGE_FORMATS[id];
  if (!f) return null;
  if (id === 'JPEG') return 'jpg';
  if (id === 'DNG') return 'tif';
  return f.ext[0];
}

function mimeFor(kind, id) {
  const f = kind === 'image' ? IMAGE_FORMATS[id] : VIDEO_FORMATS[id];
  return f ? f.mime : 'application/octet-stream';
}

module.exports = {
  IMAGE_FORMATS,
  VIDEO_FORMATS,
  MAGIC,
  EXT_TO_IMAGE,
  EXT_TO_VIDEO,
  normalizeExt,
  kindByExtension,
  imageFormatById,
  videoFormatById,
  listInputFormats,
  listOutputFormats,
  isWritable,
  outputExt,
  mimeFor
};
