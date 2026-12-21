# AgyPrism

![AgyPrism 宣传海报](assets/poster.png)

Google Antigravity 插件：四套独立浅 / 深色主题包（统一主题引擎 v2 + 统一 Layer-0 全窗口 WebGL2 画布合成器，涵盖动态主页、毛玻璃侧栏与边缘渐透对话阅读区）、原生 MCP App 左侧边栏 **AgyPrism Studio**、双色 `mask-image` 定制图标、中文界面与实时会话用量统计。

单文件 Go 程序，随 Antigravity 插件生命周期启停：侧车（`sidecar.json`）通过本地调试端口（CDP）分阶段注入界面并订阅本地语言服务实时用量，MCP App 服务（`mcp_config.json`）独立承载 AgyPrism Studio。支持 macOS、Windows、Linux（x64 / arm64）。

![AgyPrism 演示](assets/showcase.webp)

## 主题包与架构

内置四套独立浅 / 深色主题包，自动跟随 Antigravity 外观切换：

| 主题 | ID | 浅色 / 深色艺术场景与设计细节 |
| :--- | :--- | :--- |
| **宣墨**（默认） | `washi` | 浅色「穿云」暖光宣纸水墨山水与迎面缓行的行书诗列（对话页默认隐藏前景诗词）；深色「古卷泼墨」熏烟古宣、松烟流金脉络、斑驳朱栏与雕印藏书印；配宋风器物双色图标、输入栏纯 CSS 水墨梅枝饰纹与宋瓷矿物遥测配色 |
| **星空** | `eclipse` | 浅色「镜湖破晓」GPU 烘焙星云天幕、乌尤尼镜面盐湖与涟漪倒影；深色「暗蚀深空」零蓝偏纯黑星穹、银河尘带、背光环状行星与稀缺光谱日冕微晕；配无框单层极简输入舱与光谱双色图标 |
| **印象厚涂** | `monolith` | 浅色「日光花园」天窗水洗日光画布、覆盆子玫红点睛与受光浮雕厚涂颜料脊；深色「七彩夜画」托斯卡纳橄榄墨与宝石调七色夜画（翠绿点睛）；配输入栏顶缘厚涂颜料镶边、厚涂笔触双色图标与矿彩遥测仪表 |
| **原生纯净** | `classic` | 保留 Antigravity 原生中性视觉语言，修正深浅色亮度层级与中文排版节奏，将输入框收束为单层悬浮岛，无动态场景叠层 |

核心架构特性：

- **统一主题引擎 v2** 提供基础色、交互状态、组件覆写和独立艺术层。宿主、Swarm、Studio 和用量统计共用同一份解析结果。旧格式需按[迁移指南](references/theme-authoring.md)转换。
- **全端无边框色块层级（Borderless Tonal Hierarchy）**：跨全部四套主题的 Host 工作台、原生设置弹窗、浮层菜单/Tooltip、Telemetry Dock 与 Studio 全面摒弃 `1px` 轮廓边框、左侧竖线与实线聚焦框，统一通过经校准的 CIE `ΔL*` 色块阶梯、柔焦色块（`--ag-focus-bg`）与柔和阴影建立清晰层次；配合两级校验模型（通用安全护栏保证外置主题轻量易写 + 严格 CI 守卫保障内置主题 `ΔL*`/WCAG/1:1 Schema 对齐）。
- **外置主题热更新** 支持将主题放进 `<data>/user/themes/<id>/`。已打开的 Studio 与宿主会自动更新样式和动态场景。保存出错时，各进程保留本次运行中最近的有效主题，修复后自动恢复。删除覆盖包会恢复同名内置主题。
- **双色 CSS `mask-image` 图标与 Antigravity 2.39.0 适配**：任意提供完整 21 枚 `--ag-ico-*` 掩码 `icons.css` 的主题自动激活双色着墨引擎，并实时响应按钮属性变化（置顶、本地/远程、权限护盾、插件导航、发送/停止）且跳过加载旋转图标；内置中文词典同步覆盖 Antigravity 2.39.0 新文案（节日点缀、动态倒计时、`Paid Pro`、上下文「推理强度」子菜单与紧凑分段按钮精简译文）。
- **统一 Layer-0 全窗口 WebGL2 合成器**：独立 Worker `OffscreenCanvas` 渲染单张持久化全窗口画布（环境受限时自动回退主线程 WebGL2），经三阶段 GPU 管线（实时场景 → 1/4 分辨率高斯模糊 → SDF 圆角分区合成）统一呈现主页实景、顶栏/侧栏毛玻璃、侧栏画透与**对话页边缘渐透阅读区**（`关闭 / 全区模糊 / 边缘渐透 / 通透沉浸`，全程零 CSS `backdrop-filter`）；支持按主题独立开关动态播放与鼠标交互，静置时零 GPU 占用。
- **分阶段 CDP 与 `adoptedStyleSheets`**：通过首帧防闪烁短脚本 + 零闪烁懒加载主题块 + 5 槽位 `document.adoptedStyleSheets`（含自动拆分 `custom.css` 顶层 `@import`）管理样式，Swarm 插件子窗口仅加载轻量 Token 包。

![四套主题包与浅/深色外观](assets/light-dark-themes.png)

![边缘渐透对话阅读区与实时用量面板](assets/active-chat.png)

## 交互与统计

- **AgyPrism Studio（官方 MCP App）**：通过 `mcp_config.json` 注册为 Antigravity 左侧边栏官方 `global` 入口「AgyPrism」（由 `agyprism mcp` 承载，不依赖 CDP 注入，未连调试端口或关闭 `modules.theme` 时同样可用），分为两栏：
  - **主题** 支持预览内置和外置主题的 WebGL2 场景，单独切换每张卡片的浅色和深色。展廊顶部显示加载错误，支持直接打开主题目录。
  - **设置**：集中管理顶部统一「启动与开关」控制（总开关同步控制宿主与用量统计 Dock 主题样式、自动重启与带参数快捷方式）、**当前主题**（按主题独立配置动态渲染与鼠标交互、对话背景透出方式 `关闭 / 全区模糊 / 边缘渐透 / 通透沉浸`、顶栏/正文/两侧留白透明度与模糊滑块、宣墨「对话区隐藏诗词」及悬浮实时 GPU 预览窗）、**显示**（状态栏精简 / 详细、缓存口径单步 / 整场、场景分辨率与画质）、**功能**（全部 6 个已安装模块热启停：`theme`、`i18n`、`metrics`、`zoomShortcuts`、`customCss`、`customJs`——其中 `customJs` 同时门控 Host 与 Studio 的外置 `hook.js`）与**系统**（静默更新开关、在线检查与一键更新、版本回滚、CDP 连接检测、配置与主题目录一键打开及外置主题校验错误提示）。

![AgyPrism Studio 主题展廊与控制设置](assets/studio.png)

- **输入框底部状态栏**：实时显示首字耗时、吞吐与缓存读命中率（详细布局额外显示输出 token）；悬停预览调用耗时瀑布，点击展开明细卡片常驻对比。

![输入框底部状态栏](assets/status-bar.png)

- **侧边栏「用量统计」面板**：官方 Sidecar `AUX_PANE` 视图，在 Antigravity 原生侧边栏 `+` 或标签菜单中选择「用量统计」打开，展示上下文占比、压缩状态与分项构成明细（消息、MCP 工具、系统工具、系统提示词、技能与规则）、最近 64 次调用的四视图步进时间线（**缓存**平滑命中率曲线与低命中落点 / **上下文**增长轨迹、75% 警戒线与压缩拐点 / **时间** / **输出**，配底部轮次轴）及桑基流向分布（本轮 / 整场）。

<img src="assets/telemetry-dock.png" width="360" alt="用量统计面板">

## 模块

安装或重配时可通过 `--only` 指定或 `--without` 排除：

| 模块 | 内容 |
| :--- | :--- |
| `theme` | 宣墨（默认）/ 星空 / 印象厚涂 / 原生纯净四套主题包、统一 Layer-0 全窗口 WebGL2 合成器（动态主页、毛玻璃侧栏与边缘渐透对话区）、双色 `mask-image` 定制图标 |
| `i18n` | 中文界面（3,800+ 内置词条，适配 Antigravity 2.39.0 节日点缀与上下文推理强度子菜单；模型名保持英文） |
| `metrics` | 输入框底部状态栏（悬停瀑布与点击展开明细）与原生侧边栏「用量统计」面板 |
| `fixes` | `Cmd/Ctrl + - / = / 0` 缩放快捷键 |

> **AgyPrism Studio** 作为官方 MCP App 入口独立运行，不受 `--only`/`--without` 模块开关或 `modules.theme` 停用影响。

## AgyPrism 专属增强特性

- **星尘流光「推理等级」胶囊滑轨**：在模型菜单内直接点击或左右拖动切换 Low / Medium / High / Extra High，四档拥有独立多色光谱与星尘闪烁速度；选中 Orchestrator 时自动变形为全幅斜向切面棱镜晶体条。
- **实体玻璃试管上下文 & 官方同源 5h/周配额面板**：输入框状态栏右侧实时显示环形上下文占比，悬停展开双栏面板——左侧为带动态液位、弯月液面与缓升气泡的实体玻璃试管，右侧内嵌 Gemini / Claude 分组 5h窗口 与 周额度 进度条及重置倒计时。
- **上下文 ≥90% 智能压缩提醒**：会话上下文达到 90% 时右下角弹出无边框提醒卡，支持一键自动发送 /compact 压缩或稍后提醒。
- **侧边栏运行中对话流光动效**：生成或等待确认中的对话自动点亮左侧竖向呼吸流光条、柔和渐变底纹与右侧旋转光环指示器。

## 安装

**Windows 标准图形化安装向导（推荐 Windows 用户）**：

前往 [Releases](https://github.com/GaoGeng12138/AgyPrism/releases) 下载 **AgyPrism-Setup-<版本>-windows-x64.exe** 双击运行即可，支持图形化欢迎页、按需勾选功能模块、可选创建带调试参数快捷方式，并在 Windows「已安装的应用」中提供标准卸载向导。

**发送给 AI 安装（跨平台通用）**：直接复制下方提示词发送到 Antigravity 对话即可，无需手动下载压缩包：

```text
查看 https://github.com/GaoGeng12138/AgyPrism ，按照项目说明结合我的需求进行选择性安装。
```

如只需部分功能可追加说明（例如「仅安装中文界面与用量统计」）；安装后可通过左侧边栏 AgyPrism Studio「设置」页、`agyprism update` 或开启 `autoUpdate` 在线升级，个人配置会自动保留。

<details>
<summary>手动下载安装（离线或命令行）</summary>

从 [Releases](https://github.com/GaoGeng12138/AgyPrism/releases) 获取对应平台的安装包：

| 平台 | 文件 |
| :--- | :--- |
| macOS（arm64 / x64） | `AgyPrism-<版本>-darwin-universal.zip` |
| Windows（x64 / arm64） | `AgyPrism-<版本>-windows-universal.zip` |
| Linux（x64 / arm64） | `AgyPrism-<版本>-linux-universal.zip` |

解压后运行对应平台的二进制文件（或将压缩包交给 AI 助手按包内 `SKILL.md` 安装）：

```bash
xattr -dr com.apple.quarantine agyprism 2>/dev/null || true   # macOS 浏览器下载时清除隔离属性
agyprism/bin/agyprism-darwin-arm64 install
agyprism/bin/agyprism-darwin-arm64 install --only i18n,metrics
```

Windows：

```powershell
agyprism\bin\agyprism-windows-amd64.exe install
```

安装后程序会复制到 `~/.gemini/config/plugins/agyprism`，安装包与解压目录均可删除。

</details>

## 定制与开发手册

完整的运维流程、运行时微调、主题包二开与排障参考集中在权威 Skill 与分层手册中：

| 手册 | 适用场景 |
| :--- | :--- |
| [SKILL.md](SKILL.md) | 安装、在线更新、回滚、卸载与完整 CLI 参数参考（同时作为 AI 助手与已安装插件内嵌的 Skill） |
| [references/customization.md](references/customization.md) | **运行时定制**：`config.json` 完整字段、`themeVars` 变量覆盖、`custom.css` / `custom.js` / `i18n.override.json` 实战模板与热重载分级 |
| [references/theme-authoring.md](references/theme-authoring.md) | **外置主题热插拔与主题包开发**：`<data>/user/themes/<id>/` 文件夹契约、`schemas/*.schema.json` 开放插槽、WCAG AA 校验、双色掩码图标、WebGL2 `hook.js` 与内置主题开发 |
| [references/troubleshooting.md](references/troubleshooting.md) | **排障与参考**：故障决策树、macOS / Windows / Linux 路径总表、环境变量清单、MCP App / Sidecar / ConnectRPC 接口与安全边界 |

## 常用配置与命令

### 配置速览

配置目录：`~/.gemini/antigravity/plugin_data/agyprism/user/`（升级时自动无损迁移旧 `~/.gemini/antigravity/agyprism/user/`），外置主题包放入首次安装自动创建的 `themes/<id>/`。文件改动由三平台原生文件监听动态捕获并即时触发重载（配定时轮询兜底），在 Studio 内修改立即生效；其中 `theme`、`themeSettings`、`dynamicBackground`、`sceneResolution`、`sceneQuality`、`telemetryLayout`、`telemetryCacheMode` 走轻量热补，无需全量重注入。

高频字段（`user/config.json`，完整字段与 `themeVars` / `custom.css` / `custom.js` / `i18n.override.json` 见 [references/customization.md](references/customization.md)）：

| 字段 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `theme` | `"washi"` | 当前主题包：内置 `washi`（宣墨）/ `eclipse`（星空）/ `monolith`（印象厚涂）/ `classic`（原生纯净），或 `user/themes/<id>/` 中的外置自定义主题 ID |
| `themeSettings` | `{}` | 按主题独立覆写动态/交互开关、对话背景透出方式、顶栏/正文/留白透明度、模糊强度与宣墨对话区隐藏诗词，热更新即时生效 |
| `channel` | `"auto"` | 目标通道：`auto` / `stable` / `insiders` |
| `dynamicBackground` | `true` | 全局动态背景总开关；关闭后定格为静态画面，静置时不占 GPU |
| `sceneResolution` | `"native"` | 动态场景渲染分辨率档位：`low` / `medium` / `high` / `native` |
| `sceneQuality` | `"high"` | 动态场景画质与帧率档位：`low` / `medium` / `high` / `ultra` |
| `telemetryLayout` | `"compact"` | 状态栏布局：`compact`（精简）/ `detailed`（详细） |
| `telemetryCacheMode` | `"session"` | 缓存读命中率口径：`session`（整场累计）/ `step`（当前单步） |
| `autoRelaunch` | `false` | 自动重启开关（默认关闭）；开启后若冷启动或宿主更新未携带 `--remote-debugging-port=0`，将优雅重开一次以补全调试参数（可与带参数快捷方式共存） |
| `autoUpdate` | `false` | 默认关闭且关闭时不后台联网检查；开启后每 2 小时自动检查并热更新 |
| `modules` | 全开启 | 6 项模块开关：`theme`、`i18n`、`metrics`、`zoomShortcuts`、`customCss`、`customJs` |

### 常用命令

程序路径：`~/.gemini/config/plugins/agyprism/bin/agyprism`（Windows 为 `agyprism.exe`）；完整子命令与全部标志见 [SKILL.md](SKILL.md)。

| 命令 | 说明 |
| :--- | :--- |
| `agyprism install [--only <list>] [--without <list>]` | 安装或按需重配插件、Sidecar、`mcp_config.json` 与功能模块（支持 `--channel`、`--preset`、`--with-launcher`、`--legacy-argv`、`--sync-user` 等；默认不改动系统原有快捷方式与 `argv.json`，可在 Studio 设置按需创建带参数快捷方式或开启自动重启） |
| `agyprism doctor` / `agyprism verify [--safe-mode]` | 检查安装、Sidecar、MCP 与注入状态，或执行单次注入校验（`--safe-mode` 忽略 `user/` 自定义内容） |
| `agyprism update [--check]` / `agyprism rollback` | 检查并在线升级 GitHub 最新版本（自动校验 SHA-256），或回退到上一版本 |
| `agyprism uninstall [--purge]` | 停止 sidecar、清理 `mcp_config.json`、内存恢复原界面、移除独立快捷方式与历史 `argv.json`/快捷方式残留、清理日志/锁/状态与插件目录（默认仅保留 `user/`，`--purge` 连同 `user/` 一并删除） |
| `agyprism version` | 输出当前版本号（别名 `--version` / `-v`） |

插件启停：`agy plugin disable agyprism` / `agy plugin enable agyprism`。

## 开发与发版

```text
cmd/agyprism/       模块化 CLI 命令（入口、daemon/sidecar/mcp、install/update/rollback/uninstall、doctor/verify）
internal/           Bundle（开放槽位 palette 校验/编译器、traits 引擎、外置主题加载器与分阶段 CDP）、Daemon（三平台监听 user/ 与 user/themes/）、CDP、ConnectRPC、MCP App、Sidecar Pane、更新与安装器（Go）
core/runtime/       页面注入脚本、adoptedStyleSheets 管理与 Worker OffscreenCanvas Layer-0 三阶段 GPU 合成/场景引擎
core/pane/          侧边栏「用量统计」AUX_PANE 页面脚本与全变量化样式
core/studio/        AgyPrism Studio MCP App 模块化样式与脚本（状态、WebGL2 预览、画廊、设置、启动）
core/styles/        全端无边框色块骨架（含 @scope 弹窗/控件与 Portal 浮层）、Layer-1 透明画透层、双色掩码图标引擎与遥测样式
core/themes/        四套内置主题包（washi / eclipse / monolith / classic，与 user/themes/<id>/ 共享契约）
core/i18n.json      内置中文词典
schemas/            主题契约 JSON Schema（theme.schema.json / palette.schema.json）
user/               默认配置模板
references/         运行时定制、外置主题热插拔与排障参考手册
dev.py              纯 Python 3 标准库统一开发、CI、三端打包与发版入口（核心位于 `tools/devtool/`）
```

本地预览、检查与构建（零配置开箱即用，与 GitHub Actions CI 对称）：

```bash
# 从磁盘加载 core/ 预览主题或脚本改动（替代编译期内嵌资源）
go run ./cmd/agyprism daemon --core-dir ./core

# 静态检查、工具链单测、三端交叉 go vet、Go/Node 测试与本地打包演练
python dev.py doctor
python dev.py check
python dev.py ci
python dev.py package --no-sign

# Windows 构建二进制并安装本地构建（Windows 请输出 ./agyprism.exe）
go build -o ./agyprism.exe ./cmd/agyprism
./agyprism.exe install
```

分支治理与自动发版（详见 [CONTRIBUTING.md](CONTRIBUTING.md)）：

- **`dev`（默认分支）**：日常开发与 PR 集成；从 `dev` 拉特性分支提 PR（squash 合并），自动运行 `ci` 检查。
- **`master`（发版主分支）**：仅接受来自 `dev` 的 merge PR；发版前在 `dev` 更新 `assets.go` 中的 `Version` 并确认 `python dev.py check --version` 通过，合并到 `master` 后由 GitHub Actions 自动并行编译 6 端二进制、打包三端压缩包（`darwin-universal` / `windows-universal` / `linux-universal`）与 `SHA256SUMS` 并原子发布 GitHub Release `vX.Y.Z`。
- 可选 Windows Authenticode 签名：在 GitHub `release` 环境或本地 `.env`（见 [.env.example](.env.example)）配置 `WINDOWS_SIGN_PFX_BASE64` / `WINDOWS_SIGN_PFX_PASSWORD` / `WINDOWS_SIGN_TIMESTAMP_URL`；未配置时自动以无签名发布，零强制外部依赖。
- 修改现有主题或新增主题包的端到端流程见 [references/theme-authoring.md](references/theme-authoring.md)。

### 规范

- **文档**：只描述当前最新架构与用法，不保留冗余背景说明。
- **注释**：不写解释“做了什么”的注释；仅在外部协议约定（如宿主环境变量、跨进程/跨 iframe 消息、wire 格式）或非直观边界约束处保留简短单行注释。

## 安全

- **本地调试端口与服务隔离**：三端（macOS / Windows / Linux）均将「启用 AgyPrism（总开关）」「自动重启（默认关闭）」与「带参数快捷方式（按需点击创建）」三项拆分独立控制且支持共存，不修改 `argv.json` 或系统原有快捷方式；用户点击创建后生成独立的 `Antigravity (AgyPrism)` 快捷方式（随机端口 `--remote-debugging-port=0`，绝不重启），开启「自动重启」时仅在冷启动或宿主更新缺参数且无活跃对话时优雅重开一次（上次未确认成功时 1 小时内熔断）；若用户在插件列表中禁用或移除插件，前端租约看门狗与退出钩子会自动还原宿主界面并清理私有存储；MCP App Studio 仅通过本地 stdio 通信；Sidecar Web UI 仅绑定 `127.0.0.1` 并通过宿主签发令牌鉴权，CDP 与语言服务客户端严格限制本机回环地址。
- **更新与扩展边界**：默认 `autoUpdate: false` 不后台联网，在线更新仅信任 GitHub 官方 HTTPS 源并校验 SHA-256；`user/custom.js`（Host）与 `user/themes/<id>/hook.js`（Host 与 Studio 预览双端均受 `modules.customJs` 门控）及 `allowedOrigins` 属用户侧高权限扩展点，外置主题同步拒绝 symlink、> 2 MB 文件、全部 CSS 文件与 `palette.json`/`theme.json` 所有 CSS 值槽位中的外链 URL、`@import` 与 `:has()`，可使用 `agyprism verify --safe-mode` 紧急绕过全部 `user/` 内容。完整安全模型与漏洞上报见 [SECURITY.md](SECURITY.md)。

## 协议

[MIT](LICENSE)（宣墨主题内嵌的 Zhi Mang Xing 字体子集遵循 SIL Open Font License 1.1）。
