# howho-bendi-Tool · 本地办公工具箱 v3.0.0

[![Release](https://img.shields.io/github/v/release/howhowho/howho-bendi-Tool?label=release&color=ccf24d&labelColor=111)](https://github.com/howhowho/howho-bendi-Tool/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/howhowho/howho-bendi-Tool/total?color=1f5df2&labelColor=111)](https://github.com/howhowho/howho-bendi-Tool/releases)
[![License](https://img.shields.io/badge/license-MIT-6d3af2?labelColor=111)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-171714?labelColor=111)](#)

> 一个完全离线运行的桌面办公工具箱：格式转换、PDF、图像、音视频、文本、表格、文件整理，全部在本机完成，文件一个字节都不上传。

## 下载

**[⬇ howho-bendi-Tool-v3.0.0-setup.exe](https://github.com/howhowho/howho-bendi-Tool/releases/download/v3.0.0/howho-bendi-Tool-v3.0.0-setup.exe)**（239 MB，单文件安装包，内含整套运行时）

- 双击安装 → 装到 `%LOCALAPPDATA%\Programs\本地办公工具箱`，**不需要管理员权限**，自动建快捷方式并注册卸载项
- 首次运行若被 SmartScreen 拦截：点「更多信息 → 仍要运行」（未签名的自编译程序）
- 校验值见 [SHA256SUMS.txt](https://github.com/howhowho/howho-bendi-Tool/releases/download/v3.0.0/SHA256SUMS.txt)，或 `certutil -hashfile … SHA256`
- 静默安装 `setup.exe /S`；只解包 `setup.exe /extractonly /dir=D:\某目录`

![首页](screenshots/01-home-dark.png)

## 目录

- [它能做什么](#它能做什么)
- [界面](#界面)
- [目录结构](#目录结构)
- [怎么跑起来](#怎么跑起来)
- [打包成 exe](#打包成-exe)
- [设置与托盘](#设置与托盘)
- [隐私说明](#隐私说明)
- [第三方组件](#第三方组件)
- [更新日志](#更新日志)
- [许可](#许可)

## 它能做什么

| 分组 | 工具 |
| --- | --- |
| 转换与导出 | 万能转换中心（PDF→Word / 图片、扫描件 OCR、批量转换）、格式转换（图片 20 种格式、视频 12 种容器）、图片转 PDF（A4/Letter、每页张数）、文档工坊（Markdown → HTML / Word.docx） |
| PDF 处理 | 合并、拆分、水印、页码、页面管理（删页/旋转/调序）、有损压缩、转图片、提取文字；PDF 进阶 16 项（N 合一拼版、骑马钉小册子、去空白页、夜间模式、元数据、书脊计算…） |
| 图像处理 | 批量压缩改尺寸、文字水印、拼图、九宫格切图、居中裁剪旋转；图像增强（EXIF 查看与清除、Logo 水印、马赛克打码、主色提取、ICO 六尺寸、Base64 互转） |
| 音视频 | 视频压缩 / 合并 / 加水印 / 转 GIF / 抽封面帧，音频提取与转码 |
| 文本与内容 | 文本工具（去重排序、正则查找替换、Base64/URL/JSON、内容提取、统计）、文档工坊、二维码生成（文本/网址/WiFi/名片/短信/邮件） |
| 数据与开发 | 表格数据（CSV/TSV 编辑，导出 Excel.xlsx / JSON / Markdown / SQL，列汇总、去重、多表合并）、开发者工具 21 项（JSON 家族、时间戳、UUID、哈希、JWT、正则、Cron、代码图片…） |
| 文件与效率 | 批量重命名、按类型归档、重复文件查找；效率助手（密码生成、单位换算、日期计算、待办便签、文件 MD5/SHA 校验）；随机点名分组 |

合计 **19 个页面 / 26 个工具入口 / 80+ 个底层工具**。

## 界面

界面参照 [jiro.build](https://jiro.build/) 的编辑式排版重做过：左侧固定导航 + 顶部命令条 + 纸白/近黑双主题 + 柠檬绿点状强调 + 命令面板（`Ctrl K`）。

| 设置中心 | 表格数据 |
| --- | --- |
| ![](screenshots/02-settings.png) | ![](screenshots/03-sheet.png) |

| 文档工坊 | 开发者工具 |
| --- | --- |
| ![](screenshots/04-doc.png) | ![](screenshots/05-devtools.png) |

## 目录结构

```
main.js               Electron 主进程：窗口、托盘、设置持久化、IPC、安全策略
preload.js            contextIsolation 下的白名单桥接（settingsAPI / appAPI / winControls）
filename-safe.js      下载文件名清洗
server/               本地 127.0.0.1 静态服务 + 转换 API + CSRF 令牌注入
engine/              转换引擎封装（FFmpeg / ImageMagick 调用、队列、格式表）
security/             路径白名单、文件守卫、子进程沙箱
app/                  渲染层（纯前端，无构建步骤）
  index.html          UI 外壳与所有面板
  style.css           基础设计令牌与组件
  css/ui-v3.css       v3 外壳：侧栏 / 命令条 / 主题 / 设置页
  js/                 每块功能一个文件（home/ui-shell/settings + 各工具模块）
  libs/               内置第三方库（pdf-lib、PDF.js、JSZip、qrcode、tesseract）
  build/              程序图标
docs/                 部署、安全、第三方许可、设计说明
tools/                asar 打包 / 解包脚本（本项目自用）
screenshots/          界面截图
```

## 怎么跑起来

### 方式一：浏览器直接跑（零依赖，功能少一点）

`app/启动工具箱.bat` 会在本机起一个只监听 `127.0.0.1` 的小服务并打开页面。PDF 渲染线程与目录权限相关功能会受限。

### 方式二：Electron 开发态跑（完整功能）

需要 Node ≥ 18 与 Electron：

```bash
npm i -D electron@33      # 或任意 ≥ 28 的版本
npx electron .            # package.json 的 main 指向 main.js
```

`main.js` 会自己拉起 `server/index.js` 的本地服务，再让窗口加载 `http://127.0.0.1:<随机端口>/`。

> 注意：`resources/vendor/` 下的 FFmpeg / ImageMagick 是运行时引擎。开发态需要在仓库外层放一份（或在 `engine/*.js` 里改路径），否则格式转换会提示引擎缺失；PDF、图像、文本、表格、开发者工具等纯前端功能不受影响。

## 打包成 exe

1. 用 `tools/pack-asar.mjs` 把仓库根目录打成 `app.asar`：

```bash
node tools/pack-asar.mjs . dist/app.asar      # 头部的 Pickle 结构已按 Electron 规范对齐
```

2. 找一个 Electron 运行时（`electron.exe` + `resources/`），把 `app.asar` 放到 `resources/app.asar`，再把 `resources/vendor`（FFmpeg / ImageMagick）一并放进去，双击即可运行。

3. 想要单文件安装程序：用一个自解压壳（7-Zip SFX、IExpress 或自写启动器）把整个运行时目录压进去，解到 `%LOCALAPPDATA%\Programs\本地办公工具箱` 再建快捷方式即可。本项目作者用的是 C# 启动器 + 追加式 ZIP 载荷（`[stub][payload.zip][尾标+偏移+长度]`）。

## 设置与托盘

- **外观**：跟随系统 / 浅色 / 深色，5 套强调色（墨黑 / 柠檬 / 钴蓝 / 紫罗兰 / 琥珀），界面缩放 0.9–1.25。
- **窗口与托盘**：关闭按钮行为（退出 / 最小化 / 收进托盘）、托盘常驻、启动即隐藏、开机自启。
- **转换**：并发任务数（0 = 按核数自动）、产物保留时长、完成通知、引擎状态探测。
- **存储与维护**：临时目录占用、清理残留、重置偏好。
- **快捷键**：`Ctrl K` 命令面板、`/` 聚焦搜索、`Alt 1…9` 切页签、`Ctrl ,` 设置、`Ctrl Shift H` 收进托盘。
- **诊断**：版本 / Electron / Chromium / Node / 路径 / 本地服务 / 引擎状态，一键复制。

设置写在 `%APPDATA%\本地办公工具箱\settings.json`，字段白名单校验，非法值回落默认。

## 隐私说明

- 不联网、无统计埋点、无账号体系；所有文件处理都在本机渲染进程或本机子进程里完成。
- 渲染进程 `contextIsolation + sandbox`，禁用 Node、禁止导航与新窗口、只放行麦克风权限；IPC 入参全部做类型与大小校验。
- 不修改原件：所有结果都是新文件。

## 第三方组件

| 组件 | 许可 | 用途 |
| --- | --- | --- |
| pdf-lib | MIT | 生成与修改 PDF |
| PDF.js | Apache-2.0 | 渲染 PDF、提取文字 |
| JSZip | MIT | 打包下载、生成 docx / xlsx |
| qrcode-generator | MIT | 二维码矩阵 |
| Tesseract.js | Apache-2.0 | 扫描件 OCR |
| FFmpeg | LGPL-2.1 | 音视频转码 |
| ImageMagick | ImageMagick License | 图片格式转换 |

完整清单与许可证文本见 `docs/THIRD-PARTY-NOTICES.md` 与 `app/libs/LICENSE-*`。

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)（v3.0.0：界面重做、4 个新板块 20+ 工具、设置中心、托盘常驻、12 项缺陷修复）。

## 许可

[MIT](LICENSE)
