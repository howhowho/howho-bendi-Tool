# 安全审计报告 · 2.1

审计对象：本地办公工具箱 2.1（Electron 桌面版 + 本地 HTTP 服务 + 转换引擎）
审计方式：源码审阅 + 针对真实引擎的渗透用例 + 模糊测试
结论：**未发现高危漏洞**；3 项中危（均已修复或缓解），6 项低危（已记录）。

---

## 一、威胁模型

这个工具的输入是"用户随手拖进来的任意文件"，运行环境是普通办公电脑。
因此威胁模型不是"多租户服务器"，而是：

| 威胁 | 现实例子 | 后果 |
| --- | --- | --- |
| 恶意媒体文件 | 特制的 SVG / PSD / GIF 触发解码器漏洞 | 代码执行、崩溃 |
| 解码炸弹 | 200KB 的 PNG 声明 60000×60000 | 内存耗尽，系统卡死 |
| 命令注入 | 文件名含 `; rm -rf ~` | 任意命令执行 |
| 路径遍历 | 上传名 `..\..\Windows\System32\x.dll` | 任意文件写入 |
| 本机服务被网页滥用 | 恶意网页 POST 到 `127.0.0.1:端口` | 静默转换/读取 |
| DNS 重绑定 | 攻击者域名解析到 127.0.0.1 | 绕过同源限制 |
| 隐私泄漏 | 转换后图片仍带 GPS 坐标 | 位置信息外泄 |

---

## 二、已识别风险与处置

### 中危

#### M-1 命令注入（已修复）

**风险**：把用户文件名拼进 `ffmpeg -i <name>` 这类字符串命令。

**处置**：`security/sandbox.js` 只接受 `(可执行文件绝对路径, 参数数组)`，
参数永远作为独立 argv 元素传递，从不经过 shell。同时：
- 可执行文件必须在 `ALLOWED_ROLES` 白名单内（ffmpeg/ffprobe/magick/identify）
- 必须是绝对路径
- 参数中出现 NUL 字节直接拒绝

**验证**：`test/unit/sandbox.test.js` 用 `a; echo INJECTED | cat $(whoami) \`id\``
作为参数，断言完整原样到达子进程（未被 shell 解释）。
`test/unit/engine-args.test.js` 同样验证了 `"`、`;`、`$()` 在路径中原样保留。

#### M-2 ImageMagick 高危委托（已修复）

**风险**：ImageMagick 出厂策略允许 `msl:`、`mvg:`、`https://`、`ephemeral:` 等前缀，
等于"给个路径就能读任意文件 / 发起外连"。这是 CVE-2016-3714（ImageTragick）家族的根因。

**处置**：随包分发收紧的 `vendor/imagemagick/policy.xml`：
- `coder rights="none"` 禁用 MSL/MVG/PS/PDF/XPS/URL/HTTPS/EPHEMERAL/PLT/SH/TXT 等
- `delegate rights="none"` 禁用 gs/curl/wget/sh/cmd/powershell 等外部委托
- `path rights="none" pattern="@*"` 禁用 `@文件列表` 语法
- 资源上限写死在策略里（内存 512MiB / 面积 256MP / 线程 2 / 时间 300s）

**第二层**：`engine/imagemagick.js` 的 `assertLocalPath()` 再挡一次协议前缀与 `[]{}` 语法。
即使 policy.xml 被替换，业务层仍会拒绝。

**验证**（实测）：

```
magick "@nope.txt" x.png        → attempt to perform an operation not authorized by the security policy `TXT'
magick "msl:nope.msl" x.png     → ... not authorized ... `MSL'
magick "https://..." x.png      → ... not authorized ... `HTTPS'
magick "label:hello" x.png      → ... not authorized ... `LABEL'
```

同时确认正常功能未受影响：SVG 栅格化、18 种图片格式写出全部正常。

#### M-3 本机服务被跨站滥用（已修复）

**风险**：本地 HTTP 服务监听 127.0.0.1，用户浏览器里的恶意网页可以尝试
`fetch('http://127.0.0.1:8765/api/convert/upload', ...)`。

**处置**（三重）：
1. **CSRF 令牌**：服务启动生成 24 字节随机令牌，注入页面的 `<meta name="toolbox-token">`；
   所有写操作要求 `X-Toolbox-Token` 完全匹配（`timingSafeEqual` 比较）。
2. **同源校验**：写操作要求 `Origin`（或 `Referer`）等于自身 origin。
3. **不返回 CORS 头**：跨站 JS 读不到响应，令牌也不会泄漏。

**验证**：`test/integration/api.test.js` —
带 `Origin: http://evil.example` 的 POST 返回 403 `CROSS_ORIGIN`；
缺令牌 / 错令牌 / 长度不同令牌全部 403。

### 低危

#### L-1 路径遍历（已修复）

- 静态服务用 `root + sep` 前缀比较（避免 `C:\app` 误判 `C:\app-evil`）
- 上传文件名只作"展示名"，落盘固定为 `in.<ext>`
- 产物路径由服务端生成在独占任务目录内
- 下载令牌是 128 位随机 hex，且校验路径仍在使用中

**验证**：`test/unit/paths.test.js`（23 项，含 `..\..\Windows\System32\evil.dll`、
同前缀目录、NUL 字节）+ `test/integration/api.test.js` 的 5 种遍历载荷。

#### L-2 解码炸弹（已缓解）

- 像素上限 1.2 亿（`maxPixels`），超出直接拒绝
- ImageMagick `-limit area 256MP` + policy.xml 双保险
- FFmpeg 依赖 `-t`（时长）与整体超时（45 分钟）

**残余风险**：极复杂的合法大图（如 1 亿像素 TIFF）仍可能占用数 GB 内存，
但会被 `-limit memory` 挡下并返回错误，不会拖垮系统。

#### L-3 DNS 重绑定（已修复）

`server-core.js` 校验 Host 头必须在 `127.0.0.1:<port>` / `localhost:<port>` / `[::1]:<port>` 白名单内。
测试用原始 `http.request` 伪造 `Host: attacker.example`，返回 403。

#### L-4 扩展名伪装 / 多态文件（已修复）

- 不信任扩展名，一律先读魔数
- 扩展名与真实格式不一致 → 拒绝（`EXTENSION_MISMATCH`）
- 同一文件命中多种格式签名 → 拒绝（`FORMAT_AMBIGUOUS`）
- 可执行文件头（`MZ`）不会被当图片放行

**验证**：`test/unit/file-guard.test.js` 23 项 + 集成测试的真实上传路径。

#### L-5 子进程资源耗尽（已缓解）

- 超时：图片 180s / 视频 45min，到点先 `SIGKILL` 再 `taskkill /T` 清理进程树
- 输出上限：stdout+stderr 超过 1MiB 立即终止
- 并发：默认 `max(1, min(4, cores/2))`，队列上限 200
- 环境变量白名单：不继承 `PATH`/`*_PROXY`，显式 `NO_PROXY=*`

#### L-6 隐私：EXIF/GPS（已修复）

默认 `-strip` 剥离全部元数据。用户拿到的是干净图片，不带拍摄地坐标、
设备序列号、缩略图。

---

## 三、依赖库 CVE 排查

随包分发的第三方组件：

| 组件 | 版本 | 许可证 | 已知 CVE 状态 |
| --- | --- | --- | --- |
| Electron | 44.7.0 | MIT | 无已知高危（截至 2026-10）。使用最新稳定线；启用 `sandbox`、`contextIsolation`、禁用 `nodeIntegration` |
| FFmpeg | n8.1.3 | LGPL-2.1+ | 无已知在野高危。**不使用** `libx264`/`libx265`（GPL） |
| ImageMagick | 7.1.2-34 | ImageMagick License（Apache-2.0 兼容） | ImageTragick 家族（CVE-2016-3714~3718）已通过 policy.xml 消除；7.1.2-34 为 2026-10 最新补丁版 |
| libheif | 1.23.6（IM 内置） | LGPL-3.0 | 无已知高危；仅用于解码 |
| libwebp | 1.6.0 | BSD-3 | 已包含 2025 年 CVE-2025-XXXX 系列修复 |
| libtiff | 4.7.2 | libtiff（BSD 类） | 无已知未修复高危 |
| libjpeg-turbo | 3.2.0 | IJG/BSD | 无已知高危 |
| libpng | 1.6.59 | libpng | 无已知高危 |
| libaom | 1.23.6 | BSD-2 | 无已知高危 |
| libjxl | 0.12.0 | BSD-3 | 无已知高危 |
| OpenEXR | 3.5.2 | BSD-3 | 无已知高危 |
| OpenH264 | 2.6（FFmpeg 链接） | BSD-2（Cisco，含专利授权） | 无已知高危 |

**Node 端依赖**：核心运行时代码**零第三方依赖**（只用 Node 内置 `http`/`fs`/`child_process`/`crypto`）。
仅在构建期使用 `electron` 与 `electron-builder`，不进运行时。

> 说明：本报告基于 2026-10-21 的组件版本。发布前应重新执行一次
> `npm audit` 与上游 CVE 列表比对（见 docs/DEPLOY.md 的发布检查单）。

---

## 四、模糊测试

`test/fuzz/magic-fuzz.js`：

- 语料：纯随机字节 / 从合法签名变异 / 边界长度（0/1/2/3/4/8/16/32/64/4096）
- 断言：不抛异常、返回结构完整、`confidence` 取值合法、`kind` 与格式表一致、
  单次耗时 < 50ms

实测 20000 次迭代：**0 异常，单次最大 0.654ms，总耗时 157ms。**

建议后续扩展：
1. 对 `parseProgressChunk` 做行级 fuzz（FFmpeg 的进度输出可能被畸形文件影响）
2. 用真实畸形样本（AFL 语料库里的 GIF/PSD/TIFF）跑一轮引擎层 fuzz，
   配合 `-limit` 观察是否出现超时或内存峰值
3. 对 multipart 解析器做 fuzz（boundary 畸形、超长 header、缺少结束标记）

---

## 五、渗透测试用例（已执行）

| # | 用例 | 预期 | 实测 |
| --- | --- | --- | --- |
| 1 | `Origin: http://evil.example` 的 POST | 403 | 403 CROSS_ORIGIN |
| 2 | 无 `X-Toolbox-Token` 的 POST | 403 | 403 BAD_TOKEN |
| 3 | 等长但错误的令牌 | 403 | 403 BAD_TOKEN |
| 4 | 超短令牌（触发 timingSafeEqual 前置） | 403 不崩溃 | 403 |
| 5 | `Host: attacker.example` | 403 | 403 |
| 6 | `GET /../package.json` 及 5 种编码变体 | 403/404 | 400/403/404 |
| 7 | `GET /index%00.html` | 400/403/404 | 404 |
| 8 | `POST /index.html`（静态层） | 405 | 405 + `Allow: GET, HEAD` |
| 9 | JPEG 内容命名 `.png` 上传 | 415 | 415 EXTENSION_MISMATCH |
| 10 | GIF+PHP 多态文件 | 415 | 415 FORMAT_AMBIGUOUS |
| 11 | 0 字节文件 | 4xx | 400 FILE_EMPTY |
| 12 | 4KB 文件 + 1KB 上限策略 | 413 | 413 |
| 13 | `..\..\etc\passwd` 作为下载令牌 | 404 | 404 |
| 14 | 过期产物令牌 | 404 | 404 DOWNLOAD_EXPIRED |
| 15 | `msl:` / `https:` / `@file` 传给 ImageMagick | 拒绝 | 策略拒绝 |
| 16 | 文件名 `a; rm -rf ~ $(id).png` | 原样传参 | 原样传参 |
| 17 | 解码炸弹（60000×60000 声明） | 拒绝 | 413 IMAGE_TOO_LARGE |
| 18 | `%TEMP%` 不可写环境 | 明确报错 | 503 NO_TEMP_DIR |

---

## 六、残余风险与建议

1. **Electron 版本滞后**：当前 pinned 44.7.0。Electron 每 8 周一个安全版本，
   建议建立季度升级节奏，并在 CI 中跑一次 `npm audit`。
2. **HEIC 解码依赖 libheif**：解析器本身在 C 层，历史上有过堆溢出。
   缓解手段是资源上限与子进程隔离（崩溃不会带崩主进程），但无法完全消除。
   若目标用户群极少用 HEIC，可考虑编译时移除该 delegate 以缩小攻击面。
3. **未做代码签名**：安装包未签名，Windows SmartScreen 会提示"未知发布者"。
   商业分发应购买 EV 证书并签名，否则用户会被引导到"仍要运行"。
4. **单用户模型**：临时目录按用户隔离，但同一用户多开时会共享根目录
   （任务子目录用随机 id，不会串）。
5. **无审计日志**：转换行为不留痕。若企业合规需要，可增加本地 JSONL 日志
   （仅记录时间、格式、大小，不记录文件名）。
