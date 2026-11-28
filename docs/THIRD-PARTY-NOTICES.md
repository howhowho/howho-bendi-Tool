# 第三方组件与许可证声明

本文件是分发合规的一部分。**发布前必须核对版本号与实际随包文件一致。**

本工具自身代码为 MIT。下列组件按各自许可证原样分发，均允许与闭源商业软件一起分发。

---

## 一、运行时第三方组件（随包分发）

### 1. FFmpeg — LGPL-2.1-or-later

- **版本**：`ffmpeg version n8.1.3-18-g46d899d7a0-20261020`
- **来源**：https://github.com/BtbN/FFmpeg-Builds （`ffmpeg-n8.1-latest-win64-lgpl-shared`）
- **文件**：`vendor/ffmpeg/bin/ffmpeg.exe`、`ffprobe.exe`、`avcodec-62.dll`、`avformat-62.dll`、
  `avfilter-11.dll`、`avutil-60.dll`、`swresample-6.dll`、`swscale-9.dll`、`avdevice-62.dll`
- **许可证全文**：`vendor/ffmpeg/LICENSE.txt`
- **合规说明**：
  - 使用 **LGPL** 构建，**未启用** GPL 组件（`--disable-libx264 --disable-libx265 --disable-libxvid`）
  - 以**动态链接**方式使用（独立 exe + DLL），允许闭源分发
  - 未修改 FFmpeg 源码
  - 如需替换为自有构建，必须保留同样的 LGPL 条件并更新本文件

**该构建启用的主要外部库**（均为 BSD/MIT/Apache 类许可）：

| 库 | 许可证 | 用途 |
| --- | --- | --- |
| libvpx | BSD-3-Clause | VP8/VP9 编解码 |
| libaom | BSD-2-Clause | AV1 编解码 |
| libsvtav1 | BSD-3-Clause（+ patent license） | AV1 编码 |
| libdav1d | BSD-2-Clause | AV1 解码 |
| librav1e | BSD-2-Clause | AV1 编码 |
| libjxl | BSD-3-Clause | JPEG XL |
| libwebp | BSD-3-Clause | WebP |
| libtheora | BSD-3-Clause | Theora |
| libvorbis | BSD-3-Clause | Vorbis 音频 |
| libopus | BSD-3-Clause | Opus 音频 |
| libmp3lame | LGPL-2.0 | MP3 编码 |
| **OpenH264** | **BSD-2-Clause + Cisco 专利授权** | H.264 编码 |
| libopenjpeg | BSD-2-Clause | JPEG 2000 |
| libzimg | BSD-2-Clause | 缩放 |
| lcms2 | MIT | 色彩管理 |
| libass | ISC | 字幕 |
| zlib | zlib | 压缩 |

> **H.264 特别说明**：本工具用 Cisco OpenH264 而非 libx264。OpenH264 的二进制分发
> 附带 Cisco 的 MPEG-LA 专利授权（覆盖其官方预编译二进制）。若自行编译 OpenH264，
> 该专利授权不自动适用，需自行评估。

### 2. ImageMagick — ImageMagick License（Apache-2.0 兼容）

- **版本**：`ImageMagick 7.1.2-34 Q16 x64`（2026-10-14）
- **来源**：https://github.com/ImageMagick/ImageMagick/releases （`portable-Q16-x64.7z`）
- **文件**：`vendor/imagemagick/magick.exe` 及其配置目录
- **许可证全文**：`vendor/imagemagick/LICENSE.txt`
- **合规说明**：ImageMagick License 与 Apache-2.0 兼容，允许闭源分发。
  本工具随包提供了**收紧的 `policy.xml`**（安全加固），这是配置文件而非源码修改。

**内置解码器/委托及其许可证**：

| 组件 | 许可证 | 用途 |
| --- | --- | --- |
| libheif（含 libde265） | LGPL-3.0 | HEIC/HEIF 解码 |
| libaom | BSD-2 | AVIF 编解码 |
| libjxl | BSD-3 | JPEG XL |
| libraw | LGPL-2.1 / CDDL-1.0（双重） | RAW 解码 |
| librsvg | LGPL-3.0 | SVG 栅格化 |
| libtiff | BSD 类 | TIFF |
| libjpeg-turbo | IJG / BSD-3 | JPEG |
| libpng | libpng | PNG |
| libwebp | BSD-3 | WebP |
| openexr | BSD-3 | EXR |
| libxml2 | MIT | XML |
| cairo / pango | LGPL-2.1 / LGPL-2.1 | 渲染 |
| freetype | FTL / GPL-2.0（双许可，此处用 FTL） | 字体 |
| ghostscript (gs) | **AGPL-3.0** | ⚠️ 见下方说明 |

> **⚠️ Ghostscript 说明**：ImageMagick 的 `ps`/`pdf` 委托若调用 Ghostscript，会引入
> AGPL-3.0 义务。**本工具的 `policy.xml` 已禁用 PS/EPS/PDF/XPS 等 coder 与对应委托**，
> 因此运行时不会加载 Ghostscript，也不受 AGPL 约束。若你修改了 policy.xml 并重新启用
> 这些格式，必须自行评估 AGPL 合规性。

> **LGPL 动态链接说明**：libheif、librsvg、cairo、pango、libraw 均为 LGPL，
> 且全部以**动态库形式**由 ImageMagick 加载（非静态链接、未修改源码）。
> 这满足 LGPL 的"可替换库"要求，允许与闭源软件一起分发。
> 分发时应保留这些库的许可证文本（见 `vendor/imagemagick/NOTICE.txt`）。

---

## 二、前端第三方库（随包分发，`app/libs/`）

| 库 | 版本 | 许可证 | 文件 |
| --- | --- | --- | --- |
| pdf-lib | 1.17.x | MIT | `app/libs/pdf-lib.min.js` |
| PDF.js | 4.x | Apache-2.0 | `app/libs/pdf.min.js`、`pdf.worker.min.js`、`LICENSE-pdfjs.txt` |
| JSZip | 3.10.x | MIT（双许可 GPLv3，此处用 MIT） | `app/libs/jszip.min.js` |
| qrcode-generator | 1.4.x | MIT | `app/libs/qrcode.min.js` |
| Tesseract.js | 5.x | Apache-2.0 | `app/libs/tesseract*.js`、`LICENSE-tesseract.txt` |
| tessdata（eng / chi_sim） | — | Apache-2.0 | `app/libs/tessdata/*.gz` |
| Foxit PDF 标准字体 | — | Foxit 许可（允许嵌入与再分发） | `app/libs/standard_fonts/LICENSE_FOXIT` |
| Liberation 字体 | — | SIL OFL 1.1 | `app/libs/standard_fonts/LICENSE_LIBERATION` |
| PDF.js cmaps | — | Apache-2.0（含 Adobe 映射数据许可） | `app/libs/cmaps/LICENSE` |

---

## 三、构建期依赖（不随包分发）

| 包 | 许可证 | 用途 |
| --- | --- | --- |
| electron | MIT | 运行时容器（打包时嵌入 Electron 二进制，其许可证为 MIT） |
| electron-builder | MIT | 构建 NSIS 安装包 |

---

## 四、明确未使用的组件

为保持许可清晰，本工具**刻意不使用**下列组件：

| 组件 | 许可证 | 原因 |
| --- | --- | --- |
| libx264 / libx265 | GPL-2.0 | 传染性 copyleft，与闭源分发冲突 |
| libxvid | GPL-2.0 | 同上 |
| libfdk_aac | 非自由（Fraunhofer） | 不可再分发 |
| Ghostscript（运行时） | AGPL-3.0 | 已通过 policy.xml 禁用 |
| 任何 DRM / 在线验证 SDK | — | 违反"纯本地"产品定位 |

---

## 五、合规操作清单

分发前逐条确认：

- [ ] `vendor/ffmpeg/LICENSE.txt` 存在且完整
- [ ] `vendor/imagemagick/LICENSE.txt` 与 `NOTICE.txt` 存在且完整
- [ ] `app/libs/` 下的 LICENSE 文件齐全（`LICENSE-pdfjs.txt`、`LICENSE-tesseract.txt`、
      `standard_fonts/LICENSE_*`、`cmaps/LICENSE`）
- [ ] `policy.xml` 仍禁用 PS/PDF/XPS（否则触发 Ghostscript/AGPL 问题）
- [ ] 本文件中的版本号与实际随包文件一致
- [ ] 安装包里能看到上述 LICENSE 文件（不能只放在源码仓库）
- [ ] 若替换了引擎构建，重新核对是否引入 GPL 组件

建议在"关于"页面加一行：
> 本软件包含 FFmpeg（LGPL）、ImageMagick（ImageMagick License）等开源组件，
> 许可证文本见安装目录 `docs/` 与 `vendor/` 下的 LICENSE 文件。
