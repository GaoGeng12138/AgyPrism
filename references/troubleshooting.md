# AgyPrism 排障、路径、环境变量、接口与安全手册

本手册汇总 AgyPrism 故障排查决策树、macOS / Windows / Linux 全平台路径、全部环境变量、MCP App Studio / Sidecar HTTP / ConnectRPC 本地接口与完整安全边界。

> 文中 `AGY` 代表已安装二进制路径：
> - macOS / Linux：`~/.gemini/config/plugins/agyprism/bin/agyprism`
> - Windows：`%USERPROFILE%\.gemini\config\plugins\agyprism\bin\agyprism.exe`

---

## 1. 排障决策树（症状 → 诊断 → 修复）

先运行 `AGY doctor` 获取完整诊断 JSON，同时可查看侧车日志 `<data>/logs/sidecar.log`（超过 256 KB 时自动保留末尾 64 KB）。

| 症状 | 诊断命令 / 关键字段 | 常见根因与修复动作 |
| :--- | :--- | :--- |
| **`AGY doctor` 返回 `ok: false`** | 检查 3 项安装条件：`install.binaryInstalled`、`install.sidecarConfigured`、`install.plugin.enabled`（优先通过 ConnectRPC `GetAllPlugins` 检测，标记 `source: "ls-rpc"`） | 逐项对应修复：<br>• `binaryInstalled` / `sidecarConfigured` 为 `false` → 重新执行 `install`；<br>• `plugin.enabled` 为 `false` → 在 Antigravity 插件设置中启用，或执行 `agy plugin enable agyprism`。 |
| **`install.sidecarPid` 为 `null`** | `AGY doctor` + `agy plugin list` + 检查 `<plugin>/sidecars/agyprism/sidecar.json` | 1. Antigravity 未运行 → 启动 Antigravity；<br>2. 插件未启用 → `agy plugin enable agyprism`；<br>3. `sidecar.json` 缺失或损坏 → 重新运行 `install`；<br>4. 仍无进程 → 检查 `<data>/logs/sidecar.log` 报错。 |
| **`liveWindow.reachable: false`** | 检查 `antigravity.cdpStatus` 与 `antigravity.portFileExists` | • `not_connected`：Antigravity 未打开或本次未携带 `--remote-debugging-port=0` 启动（例如宿主刚完成自动更新）。可在 **AgyPrism Studio → 设置 → 启动与开关** 中按需操作：① 点击 **创建快捷方式** 生成独立的 `Antigravity (AgyPrism)` 启动方式（免重启且保留原图标，附分步引导与定位按钮）；② 开启 **自动重启**（`autoRelaunch`，默认关闭，未带参数冷启动或更新后优雅重开一次，可与快捷方式共存）；<br>• `stale_port_file`：上次异常退出遗留过期 `DevToolsActivePort`，完全退出并重新打开 Antigravity。 |
| **左侧边栏不显示「AgyPrism」Studio 入口** | `AGY doctor` 检查 `install.mcpConfigured`、`install.mcpFile`、`install.plugin.enabled`，并检查 `<plugin>/mcp_config.json` | AgyPrism Studio 是通过 `<plugin>/mcp_config.json`（`mcpServers` 下键名为 `"studio"`，Antigravity 中限定服务名为 `"agyprism_studio"`，命令 `agyprism mcp`）注册的官方 MCP App `global` 入口，**不依赖 CDP 注入或 `modules.theme`**：<br>1. 若 `install.mcpConfigured === false` 或 `mcp_config.json` 路径错误 → 重新运行 `install` 重写配置并触发 `RefreshMcpServers`；<br>2. 确认插件已启用（`agy plugin enable agyprism`）；<br>3. 在 Antigravity **MCP Servers** 设置中点击刷新（或在终端执行一次 `install` 触发 Language Server ConnectRPC `RefreshMcpServers`），必要时重启 Antigravity 一次以加载新注册的 MCP App。 |
| **侧边栏找不到「用量统计」面板** | 检查 `install.sidecarPid`、`install.sidecarConfigured` 与 `config.json` 的 `modules.metrics` | 「用量统计」是官方 Sidecar `AUX_PANE` 视图：请通过 Antigravity 原生侧边栏的 **`+`** 或标签页菜单选择「用量统计」打开；若菜单中无此项，确认 `sidecar.json` 正常且侧车正在运行。 |
| **改完 `user/` 文件后界面错位、白屏或报错** | 运行 `AGY verify --safe-mode`（临时忽略整个 `<data>/user/` 目录做单次注入） | 若 `--safe-mode` 返回 `ok: true`，即可确认是 `<data>/user/` 中某个文件写坏：<br>1. 校验 `config.json` 与 `i18n.override.json` 是否为合法 JSON；<br>2. 清空 `custom.css` / `custom.js` 逐一排查；<br>3. 如需恢复默认配置，重新运行安装包 `install --sync-user`。 |
| 外置主题未出现或展廊顶部显示错误 | 查看 Studio 设置中的主题目录与错误信息，或运行 `AGY doctor` | 核对 `palette.json` 的 `version: 2`、目录名与清单 ID。按[迁移指南](theme-authoring.md)改写旧包。已有有效版本时，编辑错误会保留上版效果。 |
| 外置主题保存后没有刷新 | 检查 `<data>/logs/sidecar.log`、Studio 的连接与错误提示 | 已打开的 Studio 每 1.5 秒检查一次更新。确认 `modules.customJs` 已启用且脚本注册了 `createLiveScene`。修复校验错误后自动重试。 |
| **Host / Studio / 用量统计面板 浅色 ↔ 深色模式不同步或闪白/闪黑** | 检查 `AGY doctor` 的 `liveWindow.state.themeMode` 与 Antigravity 当前外观设置 | 1. **OS 深色 + Antigravity 显式浅色误判**：当前运行时已统一使用 `detectExplicitHostThemeMode`/`detectHostThemeMode`（监听 `body` 的 `class`、`data-theme`、`data-agy-theme`、`style` 变更并兼容 `html.dark`/`html[data-theme="dark"]`/`body.dark-theme`），当 `body` 存在且无暗色信号时优先判为浅色；若旧版本残留导致异常，升级或重新打开窗口；<br>2. **Studio 首次打开或快速切换明暗**：Studio 已延后首帧画廊渲染至 MCP `app.connect()` 同步宿主上下文（60 ms 兜底）并响应 `onhostcontextchanged`，同时动态场景引擎对快速明暗切换做了竞态中止重调度；若插件帧仍滞后，检查是否受 `user/custom.css` 或 `themeVars`（全局跨明暗生效）强制写死了背景色；<br>3. **总开关关闭时 Dock 未还原**：确认运行的是包含 `/api/themes/css` 总开关门控的版本——当 `enabled: false` 或 `modules.theme: false` 时，`/api/themes/css` 返回空 CSS 且不发送 `X-AgyPrism-Theme`，Dock 会自动清除 `data-ag-theme`。 |
| **编辑配置/CSS 后热重载未生效** | 检查 `<data>/logs/sidecar.log` 与 `AGY doctor` 的 `liveWindow.state` | 1. 检查 `config.json` 是否存在语法错误（JSON 解析失败会保留旧配置并记日志）；<br>2. 确认 `enabled: true` 以及对应的 `modules.customCss` / `modules.customJs` 为 `true`；<br>3. 若 `themeVars` 未覆盖预期，检查键名是否以 `--` 开头（`applyThemeVars` 权重已高于编译后主题 Token，且所有键跨明暗全局生效；按明暗分色请改用 `user/custom.css`）。 |
| **主页动态背景黑屏或无动画** | 检查 `liveWindow.state.dynamicBackground`、`hookStatus`、`hookError`、`sceneStatus`（含 `sceneStatus.worker`） | • `dynamicBackground === false` → 在 Studio 设置页或 `config.json` 开启；<br>• 打开原生设置弹窗（`[role="dialog"]`）或窗口失焦时动画会自动暂停以节省 GPU；<br>• `sceneStatus.worker === false` 属正常自动回退（宿主环境限制 Blob Worker/`OffscreenCanvas` 或该模式含自定义 GPU `prepass` 时自动走主线程 WebGL2）；<br>• `hookStatus === "none"` 且 `theme !== "classic"` → 可能触发了 `nativeThemeYield` 让位（若想强制保留，设 `modules.nativeThemeYield: false`）；<br>• `hookStatus === "failed"` → 查看 `hookError` / `sceneStatus.error`（如系统禁用 WebGL2 或开启了 `prefers-reduced-motion`）。 |
| **`AGY update` 失败** | 失败时状态 JSON 输出在 **stderr**（退出码 `1`），检查 `error` 与 `message` | 检查网络连接与 GitHub Releases 可达性、SHA-256 校验是否匹配；元数据写入失败时程序会自动恢复旧二进制。如需手工回退版本，执行 `AGY rollback`。 |
| **Windows 卸载后插件目录短暂残留** | `AGY uninstall` 输出包含延迟清理提示 | 正常现象：Windows 不允许进程移除自身正在运行的 `.exe`，`uninstall` 已自动调度后台任务等待原进程退出（`Wait-Process`）后通过系统回收站接口（`SendToRecycleBin`）移入回收站。 |

---

## 2. 全平台路径总表

| 项目 | macOS | Windows | Linux |
| :--- | :--- | :--- | :--- |
| **插件目录 `<plugin>`** *(可用 `AGYPRISM_PLUGINS_DIR` / `--plugins-dir` 覆盖)* | `~/.gemini/config/plugins/agyprism` | `%USERPROFILE%\.gemini\config\plugins\agyprism` | `~/.gemini/config/plugins/agyprism` |
| **已安装二进制** | `<plugin>/bin/agyprism`（回滚备份 `agyprism.prev`） | `<plugin>\bin\agyprism.exe`（回滚备份 `agyprism.exe.prev`） | `<plugin>/bin/agyprism`（回滚备份 `agyprism.prev`） |
| **插件元数据、MCP 与 Skill** | `<plugin>/plugin.json`, `mcp_config.json`, `README.md`, `assets/logo.svg`, `skills/agyprism/SKILL.md`, `skills/agyprism/references/*.md`, `sidecars/agyprism/sidecar.json` | 同左（反斜杠分隔） | 同左 |
| **数据目录 `<data>`** *(优先读取 `${PLUGIN_DATA}`，可用 `--target-dir` / `--root` 覆盖；升级自动迁移旧 `~/.gemini/antigravity/agyprism`)* | `~/.gemini/antigravity/plugin_data/agyprism` | `%USERPROFILE%\.gemini\antigravity\plugin_data\agyprism` | `~/.gemini/antigravity/plugin_data/agyprism` |
| **用户配置、外置主题与日志** | `<data>/user/{config.json,custom.css,custom.js,i18n.override.json}`<br>`<data>/user/themes/<id>/`<br>`<data>/state.json`<br>`<data>/logs/sidecar.log` | 同左（反斜杠分隔） | 同左 |
| **运行时私有目录 `RuntimeDir()`** *(权限 `0700`/`0600`)* | 若设置了 `XDG_RUNTIME_DIR` 则为 `$XDG_RUNTIME_DIR/agyprism`，否则 `<data>/run`；含单实例 OS 锁文件 `agyprism-daemon-<channel>.pid`、跨进程更新锁 `agyprism-update.lock` 与冷启动熔断状态 `agyprism-relaunch-guard.json` | 同左（默认 `%USERPROFILE%\.gemini\antigravity\plugin_data\agyprism\run`） | `$XDG_RUNTIME_DIR/agyprism`（若未设置则 `<data>/run`） |
| **`argv.json`** *(仅显式 `--legacy-argv` 时写入默认端口 `9222` / `9223`)* | Stable: `~/.antigravity/argv.json`<br>Insiders: `~/.antigravity-insiders/argv.json` | Stable: `%USERPROFILE%\.antigravity\argv.json`<br>Insiders: `%USERPROFILE%\.antigravity-insiders\argv.json` | Stable: `~/.antigravity/argv.json`<br>Insiders: `~/.antigravity-insiders/argv.json` |
| **`DevToolsActivePort`** | Stable: `~/Library/Application Support/Antigravity/DevToolsActivePort`<br>Insiders: `~/Library/Application Support/Antigravity - Insiders/DevToolsActivePort` | Stable: `%APPDATA%\Antigravity\DevToolsActivePort`<br>Insiders: `%APPDATA%\Antigravity - Insiders\DevToolsActivePort` | Stable: `${XDG_CONFIG_HOME:-~/.config}/Antigravity/DevToolsActivePort`<br>Insiders: `${XDG_CONFIG_HOME:-~/.config}/Antigravity - Insiders/DevToolsActivePort` |
| **平台 CDP 启动方式** | 三端统一拆分「总开关（`enabled`）」「自动重启（`autoRelaunch`，默认关闭）」与「带参数快捷方式（按需点击创建，与自动重启共存）」：macOS 在 `~/Applications/Antigravity[ - Insiders] (AgyPrism).app` 生成独立启动器；开启自动重启时通过 `SIGTERM` 优雅重开 | Windows 在桌面生成独立 `Antigravity[ - Insiders] (AgyPrism).lnk`（不改用户原快捷方式；可用 `AG_WIN32_LNK_DIRS` 覆盖目录）；开启自动重启时通过 `WM_CLOSE` 优雅重开 | Linux 在 `~/.local/share/applications/antigravity[-insiders]-agyprism.desktop` 生成独立入口（不改用户原 `.desktop`）；开启自动重启时通过 `SIGTERM` 优雅重开 |

---

## 3. 完整环境变量总表

### 3.1 插件与运行时环境变量

| 变量名 | 设置方 | 作用 |
| :--- | :--- | :--- |
| `AGYPRISM_PLUGINS_DIR` | 用户 / 测试 | 覆盖默认插件根目录（`~/.gemini/config/plugins`）；优先级低于命令行 `--plugins-dir`（须置于子命令之后） |
| `AGYPRISM_INSTALL_ID` | `install` / `update` / `rollback` 自动写入 `sidecar.json` | 变更安装 ID 以触发 Antigravity 宿主热重启侧车进程 |
| `ANTIGRAVITY_SIDECAR_WEB_PORT` | Antigravity 宿主注入 | 侧车本地 Web UI（`AUX_PANE` 用量统计面板）监听端口（仅绑 `127.0.0.1`） |
| `ANTIGRAVITY_SIDECAR_UI_TOKEN` | Antigravity 宿主注入 | 侧车本地 Web UI 与遥测 HTTP API 的鉴权密钥 |
| `ANTIGRAVITY_LS_ADDRESS` | Antigravity 宿主注入 | 本地 Language Server 回环地址（仅允许 loopback），用于 ConnectRPC 遥测订阅、插件状态查询与 MCP 刷新 |
| `ANTIGRAVITY_CSRF_TOKEN` | Antigravity 宿主注入 | 调用本地 Language Server ConnectRPC 时的 CSRF 校验令牌 |
| `AG_WIN32_LNK_DIRS` | 高级用户 / 测试（仅 Windows） | 覆盖 Windows 安装/卸载时扫描并修补 `.lnk` 快捷方式的目录列表（分号分隔） |

### 3.2 系统路径环境变量

| 变量名 | 平台 | 作用 |
| :--- | :--- | :--- |
| `XDG_RUNTIME_DIR` | Linux / macOS | 优先作为 `RuntimeDir()` 根目录（`<dir>/agyprism`） |
| `XDG_CONFIG_HOME` | Linux | 定位 `DevToolsActivePort` 所在配置目录（默认 `~/.config`） |
| `APPDATA` / `LOCALAPPDATA` | Windows | 定位 Antigravity `DevToolsActivePort`、快捷方式与可执行文件安装位置 |
| `ProgramFiles` / `ProgramData` | Windows | 定位系统级 Antigravity 安装路径与公共开始菜单快捷方式 |

### 3.3 本地开发与发版环境变量（`dev.py` 可选覆盖）

| 变量名 | 用途 |
| :--- | :--- |
| `WINDOWS_SIGN_PFX_BASE64` | `python dev.py package` / `release` 可选 Windows Authenticode 签名 `.pfx` 证书（Base64） |
| `WINDOWS_SIGN_PFX_PASSWORD` | 上述 `.pfx` 证书私钥密码 |
| `WINDOWS_SIGN_TIMESTAMP_URL` | Authenticode 时间戳服务器（默认 `http://timestamp.digicert.com`） |
| `DEVELOP_CACHE_ROOT` | 可选 Go 缓存与暂存根目录（留空使用 Go 默认缓存与工作区 `target/staging/`） |
| `DEVELOP_ARTIFACT_ROOT` | 可选发版压缩包归档根目录（留空归档至工作区 `target/release/`） |
| `AGYPRISM_TEST_CHROME` | 可选 Chrome/Chromium 可执行路径，启用 `TestSwarmBrowserCascade` 真实 CSS 级联测试 |
| `GOMODCACHE` / `GOCACHE` | Go 标准模块缓存与编译缓存目录 |

---

## 4. 本地接口速查（MCP App + Sidecar HTTP + ConnectRPC）

### 4.1 MCP App Studio（stdio JSON-RPC 2.0：`agyprism mcp`）

由 Antigravity 按 `<plugin>/mcp_config.json`（`mcpServers` 键名为 `"studio"`，在 Antigravity 与 `RefreshMcpServers` 中对应限定服务名 `"agyprism_studio"`）启动，使用换行分隔 JSON-RPC 2.0 通过 stdio 通信（`internal/mcp/server.go`，共注册 **13 个工具** = 1 个全局入口 + 12 个仅 App 可见工具）：

- **UI 资源**：`ui://agyprism/studio.html`（`mimeType: text/html;profile=mcp-app`，`_meta.ui.prefersBorder: false`），内联官方 `@modelcontextprotocol/ext-apps` SDK、模块化 `core/studio/*.css` / `core/studio/*.js` 与单个 `<style id="ag-studio-preview-tokens">` 预览 Token 块（不再在 `window.__AG_STUDIO_BOOT__` 中重复内嵌 `previewCss`）。
- **全局入口工具（1 个）**：`open_studio`（带 `com.google.antigravity/ui` 的 `global` 入口 `"AgyPrism"`），返回 `{ tab, settings, doctor, themeCss, previewCss }`（主题清单位于 `settings.themes`，同步游标位于 `settings.cursor`，`settings.themeHashes[id]` 与该主题的 `settings.themes[i].revision` 均表示 Studio 版本，外置主题加载报错位于 `settings.themeErrors`）。
- **仅 App 可见工具（12 个）**（`_meta.ui.visibility: ["app"]`，通过 `structuredContent` 返回结构化 JSON）：
  - `studio_get_settings` / `studio_save_settings`（均单次扫描磁盘快照并返回 `cursor`、`themeHashes`、`themeErrors`、`themeCss`、`previewCss`）
  - `studio_sync_themes`（检查变化并按需返回新版本的场景脚本）
  - `studio_get_theme_css`（参数 `{ theme }`）
  - `studio_doctor`
  - `studio_update_check` / `studio_update_apply` / `studio_update_status`
  - `studio_rollback` / `studio_open_dir`（可选参数 `{ subdir: "themes" }` 打开外置主题目录）/ `studio_create_launcher` / `studio_reveal_launcher`

### 4.2 本地侧车 HTTP 端点（1 页面 + 3 遥测/主题端点）

侧车在 Antigravity 注入 `ANTIGRAVITY_SIDECAR_WEB_PORT` 时启动 HTTP 服务，严格监听 `http://127.0.0.1:$ANTIGRAVITY_SIDECAR_WEB_PORT`（专用于「用量统计」`AUX_PANE`）：

- **页面端点（1 个）**：
  - `GET` / `HEAD` `/` — 右侧原生 Sidecar `AUX_PANE`「用量统计」面板（`Pane`）
- **API 端点（3 个）**：

| 方法与路径 | 用途与说明 |
| :--- | :--- |
| `GET /api/themes/css?theme=<id>&scope=host\|pane\|studio\|tokens` | 按作用域返回编译后的主题 CSS（省略 `theme` 时返回当前激活主题，并附带 `X-AgyPrism-Theme` / `X-AgyPrism-Preset` 响应头供面板初始化；当总开关 `enabled: false`、关闭 `modules.theme` 或未安装 `theme` 特性时，省略 `theme` 的请求返回空 CSS 且不发送 `X-AgyPrism-*` 响应头，使 Dock 立即还原默认外观） |
| `GET /api/metrics?cid=<id>` | 获取指定会话的最新用量遥测快照 JSON（`cid` 为必填参数；为空时返回 `{ ready: false, payload: null }`） |
| `GET /api/metrics/stream?cid=<id>` | 订阅实时用量 SSE 事件流（`cid` 为必填，缺省返回 `400`；服务端限制最多 **2 个并发 SSE 连接**） |

### 4.3 Antigravity Language Server ConnectRPC 集成（`internal/metrics/lsclient.go`）

当存在 `ANTIGRAVITY_LS_ADDRESS` 与 `ANTIGRAVITY_CSRF_TOKEN`（严格限制本机回环地址）时，AgyPrism 通过原生 ConnectRPC 与宿主语言服务通信：

| RPC 方法 | CSRF 请求头 | 用途 |
| :--- | :--- | :--- |
| `exa.language_server_pb.LanguageServerService/GetAllPlugins` | `x-codeium-csrf-token` | 精确查询 AgyPrism 插件启用状态（`doctor` 中 `install.plugin.source === "ls-rpc"`，失败时依次回退 `agy` CLI 与 `config.json`） |
| `exa.language_server_pb.LanguageServerService/RefreshMcpServers` | `x-codeium-csrf-token` | 在 `install` / `update` / `rollback` 后通知宿主热刷新 `agyprism_studio` MCP 服务 |
| `exa.language_server_pb.LanguageServerService/*`（流式） | `x-codeium-csrf-token` | 实时订阅当前会话的 Token、耗时与上下文构成遥测 |

---

## 5. 安全边界与隐私模型

1. **严格本机隔离**：
   - **MCP App Studio**（`agyprism mcp`）仅使用本机进程 stdio 通信，不监听任何网络端口，前端运行在不透明源（opaque-origin）MCP App 沙箱中，不依赖 Cookie 或 `localStorage`；
   - **本地侧车 HTTP 服务**仅监听 `127.0.0.1`；
   - 所有 CDP 连接与 Language Server ConnectRPC 请求均强制校验 `IsLoopbackHost`，拒绝非本机地址。
2. **Sidecar Web UI 鉴权、抗 CSRF 与 CSP**：
   - 鉴权采用常量时间比对（`ANTIGRAVITY_SIDECAR_UI_TOKEN`），支持三种携带方式：
     1. HTTP 请求头 `x-sidecar-token`（Pane 通过 `<meta name="ag-ui-token">` 读取并附带）；
     2. 首次打开页面的 `?token=` 查询参数——服务端校验后签发 `agy_pane_token` Cookie（`HttpOnly; SameSite=Strict`），前端加载后立即调用 `history.replaceState` 清洗 URL；
     3. 后续请求携带 `agy_pane_token` Cookie；当前所有 Sidecar HTTP 路由均为只读 `GET`/`HEAD` 端点，服务端仍对通过 Cookie 鉴权的非 `GET`/`HEAD` 请求强制校验 `X-AgyPrism-UI: 1` 作为纵深防御（defense-in-depth）。
   - 全部响应附加 `Cache-Control: no-store` 与严格 CSP（`default-src 'none'; ...`）。
3. **CDP 调试端口风险与卸载清理**：
   - 三端默认不改动原快捷方式、不自动生成外部图标、也不自动重启；用户在 **Studio → 设置 → 启动与开关** 点击「创建快捷方式」（或安装时显式传 `--with-launcher`）后才生成独立的 `Antigravity (AgyPrism)` 快捷方式（使用 `--remote-debugging-port=0` 随机回环端口，绝不重启）；
   - 可选的冷启动优雅重拉（`autoRelaunch: true`，默认 `false`）可与独立快捷方式共存（平时从快捷方式打开不重启，仅在点原图标或宿主自动更新 `--updated` 丢失调试参数时兜底），仅在进程存活 ≤ 30s（`--updated` 为 45s）、无活跃对话 WAL 写入、且未触发 `agyprism-relaunch-guard.json` 熔断（同 PID / 15s 最小间隔 / 120s 最多 2 次 / 上次重开未确认成功则 1 小时内不再重开）时触发；重开助手会先脱离 sidecar 进程树，避免宿主按进程树清理子进程时被连带结束；触发后优雅退出（macOS/Linux `SIGTERM`、Windows `WM_CLOSE`，绝不强杀或延时中断）并保留原启动参数重开；
   - 关闭总开关（`enabled: false`）会立即恢复原界面并保留侧边栏入口，不会删除已创建的快捷方式；
   - `install` 默认不再向 `argv.json` 写入固定端口（仅显式传 `--legacy-argv` 时写入 `9222` / `9223`），且升级时自动清理老版本留下的默认端口与原地快捷方式补丁；
   - 本地同用户的其他进程理论上可访问本机开放的 CDP 端口，建议仅在受信任的单用户开发机上使用；
   - 运行 `AGY uninstall` 时，AgyPrism 会通过内存 `--disable` 还原原界面，移除 `mcp_config.json`、`sidecar.json`、独立快捷方式、`argv.json` 默认端口、以及 `logs/`、`run/`、`state.json`、`RuntimeDir()` 与宿主 `sidecar_data/agyprism`（仅保留 `user/`，传 `--purge` 则连同 `user/` 一并删除）；若直接在 Antigravity 插件列表禁用或卸载，退出钩子与前端租约看门狗也会自动还原界面并清理私有 `localStorage` 键。
4. **零默认外联与更新供应链校验**：
   - `autoUpdate` 默认 `false`，关闭状态下**不发起任何后台联网请求**；
   - 手动或开启 `autoUpdate: true` 后的更新仅允许访问官方 GitHub Releases HTTPS 白名单，下载后使用常量时间 SHA-256 核验 `SHA256SUMS`，解压校验路径穿越，且元数据写入失败时自动恢复旧二进制；
   - 单实例锁文件（`agyprism-daemon-*.pid`）与跨进程更新/回滚锁（`agyprism-update.lock`）存放在 `0700` 权限私有目录（文件权限 `0600`，基于 OS 原生文件锁 Windows 高偏移 `LockFileEx` / Unix `flock`），`AGY uninstall --purge` 会通过 `purgeRuntimeFiles()` 一并清理 `RuntimeDir()` 与 `<data>`。
5. **高权限用户扩展点与应急逃生**：
   - `<data>/user/custom.js`（Host）与 `<data>/user/themes/<id>/hook.js`（**Host 与 AgyPrism Studio WebGL2 预览双端**）均受 `modules.customJs` 门控并运行在渲染上下文中，`config.json` 的 `allowedOrigins` 可覆盖默认注入白名单——切勿安装来源不明的脚本或放宽不受信任的远程 Origin；外置主题同时拒绝符号链接、> 2 MB 文件、全部 CSS 文件与 `palette.json`/`theme.json` 所有 CSS 值槽位中的外链 `http(s)://`/`//` URL、`@import`、`:has()` 与 `</style`；
   - 如遇异常，使用 `AGY verify --safe-mode` 临时绕过 `<data>/user/`（含 `user/themes/`）排查，或执行 `AGY uninstall --purge` 彻底恢复干净环境。
