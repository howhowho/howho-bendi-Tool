# 部署与兼容性说明

---

## 一、支持的操作系统

| 系统 | 最低版本 | 架构 | 状态 |
| --- | --- | --- | --- |
| Windows 10 | 1809（17763） | x64 | ✅ 主要目标，完整验证 |
| Windows 11 | 21H2 | x64 | ✅ 完整验证 |
| Windows 8.1 | — | x64 | ⚠️ 理论可用（Electron 44 最低 Win10，实际不支持） |
| Windows 7 | — | x64 | ❌ 不支持（Electron 已停止支持） |
| macOS | 12 Monterey | arm64 / x64 | ⚠️ 代码兼容，但 `vendor/` 需换 mac 版引擎 |
| Linux | glibc 2.31（Ubuntu 20.04） | x64 | ⚠️ 同上，需换 Linux 版引擎 |

**随包的 `vendor/` 是 Windows x64 二进制。** 跨平台发布需要替换引擎：

```bash
# macOS（Homebrew 安装后拷进 vendor）
brew install ffmpeg imagemagick
cp "$(which ffmpeg)" vendor/ffmpeg/bin/ffmpeg
cp "$(which ffprobe)" vendor/ffmpeg/bin/ffprobe
cp "$(which magick)" vendor/imagemagick/magick
# 再把 policy.xml 拷到 vendor/imagemagick/（必须，否则丢失安全加固）
```

Linux 同理。`engine/runtime.js` 的 `LAYOUT` 已按平台处理 `.exe` 后缀。

---

## 二、运行时要求

### 安装版
无额外依赖。Electron 与引擎全部随包。

### 绿色版（`启动工具箱.bat`）
需要 **Node.js ≥ 18.17**（推荐 20 LTS / 22 LTS）。

```bat
node -v            :: 应 ≥ v18.17
```

> 为什么绿色版不直接打包 Node：安装版已经内嵌 Chromium + Node，
> 绿色版复用系统 Node 可以把体积从 ~300MB 降到 ~190MB。

---

## 三、构建

### 3.1 构建绿色版

```bash
node scripts/build.js
```

产物：`dist/portable/`，包含 `app/`、`engine/`、`server/`、`security/`、`vendor/`、`docs/`。

构建前的自检（失败即中止）：
1. 所有必需源文件存在
2. `vendor/` 里两个引擎可执行且版本可读
3. `policy.xml` 是收紧版（含 MSL/MVG/EPHEMERAL 禁用项）
4. 目录大小报告

### 3.2 构建安装包

```bash
npm install
npm run dist          # = node scripts/build.js --dist
```

依赖 `electron-builder`，会下载 Electron 与 NSIS（需要网络，仅构建期）。

产物：`dist/本地办公工具箱 Setup 2.1.0.exe`

### 3.3 electron-builder 关键配置

必须在 `package.json` 里声明（否则打包后引擎找不到）：

```json
{
  "build": {
    "appId": "com.local.toolbox",
    "productName": "本地办公工具箱",
    "asar": true,
    "asarUnpack": ["vendor/**"],
    "files": ["main.js", "filename-safe.js", "server/**", "engine/**", "security/**", "app/**"],
    "extraResources": [{ "from": "vendor", "to": "vendor" }],
    "win": { "target": ["nsis"], "icon": "build/icon.ico" },
    "nsis": {
      "oneClick": false,
      "allowToChangeInstallationDirectory": true,
      "perMachine": false
    }
  }
}
```

**`asarUnpack` 与 `extraResources` 两个都要**：
- `asarUnpack` 让 electron-builder 把 vendor 从 asar 里解出来
- `extraResources` 保证它落在 `resources/vendor`

`engine/runtime.js` 会依次尝试
`app.asar.unpacked/vendor` → `resources/vendor` → 项目根/vendor。

---

## 四、安装后的目录布局

```
%LOCALAPPDATA%\Programs\本地办公工具箱\
├ 本地办公工具箱.exe
└ resources\
   ├ app.asar                 (代码，只读)
   ├ app.asar.unpacked\vendor\ (引擎，可执行)
   └ vendor\                   (extraResources 副本)
```

用户数据：
- 下载：`%USERPROFILE%\Downloads`（走系统"另存为"对话框）
- 临时：`%TEMP%\local-office-toolbox\jobs\<随机id>\`（转换完成即删）
- 偏好：`localStorage`（主题、强调色、质量设置），存在 Chromium profile 里

---

## 五、发布检查单

发布前逐条确认：

- [ ] `npm test` 全绿（245 项）
- [ ] `npm run test:coverage` 行覆盖率 ≥ 80%，无文件低于 80%
- [ ] `npm run test:fuzz` 0 异常
- [ ] `node scripts/build.js` 自检通过（引擎可执行 + policy 已收紧）
- [ ] 手动装一次安装包，跑通"拖入图片 → 转换 → 下载"
- [ ] 手动跑一次视频转换（≥1 分钟的视频，观察进度条与取消）
- [ ] 断网启动，确认无任何外连（可用资源监视器观察）
- [ ] `npm audit` 无 high/critical
- [ ] 更新 `docs/THIRD-PARTY-NOTICES.md` 里的版本号
- [ ] 代码签名（商业分发必需）

---

## 六、已知限制

| 限制 | 原因 | 影响 |
| --- | --- | --- |
| HEIC 不能作为输出 | 便携包不含 HEVC 编码器（专利授权） | 只能 HEIC → 其他；输出会落到 AVIF |
| RAW 不能作为输出 | LibRaw 只读 | 只能 RAW → 其他 |
| 无 H.265 编码 | 同上 | 需要 H.265 请用专业工具 |
| 不保留 EXIF | 默认 `-strip`（隐私） | 需要保留元数据时需改代码 |
| 视频转码吃 CPU | 纯软件编码（无 GPU 加速） | 1080p 3 分钟约 1~3 分钟；4K 明显更慢 |
| 无批量视频合并/剪辑 | 超出本模块范围 | 只做格式转换 |
| 无断点续传 | 任务状态在内存 | 进程重启任务丢失，需重转 |

### 性能基线（实测，i7 级 CPU / SSD）

| 任务 | 输入 | 耗时 |
| --- | --- | --- |
| PNG → WebP（640×400） | 4KB | ~0.12s |
| 5MB JPEG → AVIF | 4000×3000 | ~2.5s |
| 20MB RAW → JPEG | 6000×4000 | ~6s |
| 1080p 3 分钟 MP4 → WebM | 250MB | ~95s |
| 1080p 3 分钟 MP4 → MP4（重编码） | 250MB | ~70s |

冷启动到可操作：**约 1.8 秒**（Electron 启动 + 服务就绪 + 首屏渲染）。

---

## 七、故障排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 提示"转换引擎组件缺失" | `vendor/` 没随包，或被杀软隔离 | 重新安装完整版；检查 `vendor/ffmpeg/bin/ffmpeg.exe` 是否存在 |
| 提示"没有可写的临时目录" | `%TEMP%` 被组策略设为只读，或磁盘满 | 清理磁盘；或用 `TOOLBOX_TEMP_ROOT` 指到可写目录 |
| 所有转换都失败，错误含 `Permission denied` | 杀软拦截子进程写临时目录 | 把安装目录与 `%TEMP%\local-office-toolbox` 加入白名单 |
| 视频转换报 `Encoder ... not found` | 引擎被替换成了不含该编码器的构建 | 用随包的 LGPL 构建，不要自行替换 |
| 页面白屏 | `app/index.html` 缺失或 CSP 拦截 | F12 看控制台；确认没有二次打包破坏 asar |
| 下载没反应 | 浏览器拦截了多文件下载 | 允许弹出窗口/下载 |

环境变量（便于运维与排障）：

| 变量 | 作用 |
| --- | --- |
| `TOOLBOX_VENDOR_DIR` | 指定引擎目录（**一旦设置就只认这个目录**，不再回落内置） |
| `TOOLBOX_TEMP_ROOT` | 指定任务临时目录 |
| `TOOLBOX_PORT` | 指定端口（默认 8765，安装版用 0 = 随机） |
| `TOOLBOX_NO_OPEN=1` | 不自动打开浏览器 |

---

## 八、后续优化建议

1. **GPU 编码**：接入 NVENC / QSV / VideoToolbox，4K 转码可快 5~10 倍。
   代价是硬件兼容矩阵变复杂，需要按机器探测能力回退。
2. **HEVC 可选组件**：把 x265 做成"用户显式下载的独立组件"而非随包，
   既满足少数人的需求，又避免默认分发带来的专利风险。
3. **批量队列持久化**：把任务元数据写进 SQLite，支持重启续跑。
4. **并发自适应**：根据当前 CPU 占用动态调整并发，而不是固定 `cores/2`。
5. **格式能力探测**：启动时跑一次 `ffmpeg -encoders` / `magick -list format`，
   把 UI 里的格式清单与引擎实际能力对齐（当前是编译期写死的声明）。
6. **代码签名 + 自动更新**：商业分发的基础设施。
