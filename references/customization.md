# AgyPrism 用户层零编译定制手册

本手册覆盖无需安装 Go/Bun、无需编译源码即可通过 `<data>/user/` 目录实时热重载完成的全部定制能力。所有修改保存后，AgyPrism 后台通过原生文件系统监听（约 30 ms 防抖）自动生效。

> 数据目录 `<data>` 默认路径：`~/.gemini/antigravity/plugin_data/agyprism`（Windows：`%USERPROFILE%\.gemini\antigravity\plugin_data\agyprism`，升级时自动迁移旧 `~/.gemini/antigravity/agyprism/user/`）。也可在 **AgyPrism Studio → 设置** 点击 **配置目录 → 打开** 直接打开 `<data>/user/`。

---

## 1. 何时改用户层 vs 何时做主题包源码开发

| 需求 | 推荐方案 | 原因 |
| :--- | :--- | :--- |
| 切换内置主题、开关模块、改字体/字号/圆角、调图标强调色或微调配色 | **用户层**（`config.json` + `custom.css`） | 零编译、热重载、跨版本升级保留 |
| 覆盖主工作台或 Swarm 子面板的局部 CSS、隐藏多余按钮 | **用户层**（`user/custom.css`） | 位于宿主 5 槽位 `adoptedStyleSheets` 最顶层 |
| 注入自定义快捷键、DOM 辅助脚本、消费实时 `ctx.metrics` | **用户层**（`user/custom.js`） | 运行时自动注入，支持 `onCleanup` 热卸载 |
| 修正或禁用部分中文界面翻译 | **用户层**（`user/i18n.override.json`） | 精确覆盖内置词典 |
| 修改右侧「用量统计」原生侧边栏 iframe 或 Studio 界面配色、或发布独立主题包 | **外置主题包**（`<data>/user/themes/<id>/`，见 [theme-authoring.md](theme-authoring.md)） | 零编译热插拔，自动同步主窗口、Studio、用量统计面板与 Swarm |

---

## 2. `user/config.json` 全量字段参考

`install` 升级时默认保留 `<data>/user/` 全部用户文件（并在 `config.json` 中合并保留已有可选模块键如 `nativeThemeYield`）；仅传入 `--sync-user` 时会将 `<data>/user/` 重置为默认模板。

### 2.1 常规配置项

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `enabled` | `boolean` | `true` | 全局总开关；设为 `false` 会干净卸载宿主全部注入样式、场景与监听并还原原生 UI，同时 `/api/themes/css` 同步停止输出主题样式并清空 `X-AgyPrism-Theme` / `X-AgyPrism-Preset` 响应头，使右侧「用量统计」Dock（`AUX_PANE`）立即卸载主题外观恢复默认（MCP App Studio 仍独立可用，此时在展廊选中主题会标记为「已选 · 待启用」待重新开启后生效） |
| `channel` | `string` | `"auto"` | 目标渠道：`"auto"`（自动探测）\| `"stable"` \| `"insiders"` |
| `theme` | `string` | `"washi"` | 当前主题包 ID：内置 `"washi"` \| `"eclipse"` \| `"monolith"` \| `"classic"`，或 `<data>/user/themes/<id>/` 中已加载的自定义主题 ID（未知 ID 自动回退 `"classic"`） |
| `preset` | `string` | `"light"` | 初始明暗回退风味：`"light"` \| `"dark"`（窗口就绪后自动跟随 Antigravity 外观模式） |
| `dynamicBackground` | `boolean` | `true` | 主页实时 WebGL2 动画画布开关；设为 `false` 仅暂停主页动态画布，仍保留侧边栏/底壳静态场景画（`--ag-scene-art`） |
| `sceneResolution` | `string` | `"native"` | 主页动态场景渲染分辨率档位：`"low"` \| `"medium"` \| `"high"` \| `"native"`（原生，默认）；修改后走轻量热补即时生效 |
| `sceneQuality` | `string` | `"high"` | 主页动态场景画质与纹理预算档位：`"low"` \| `"medium"` \| `"high"`（推荐，默认）\| `"ultra"`（极致）；修改后走轻量热补即时生效 |
| `telemetryLayout` | `string` | `"compact"` | 输入框状态栏信息密度：`"compact"`（精简）\| `"detailed"`（详细） |
| `telemetryCacheMode` | `string` | `"session"` | 缓存命中率口径：`"session"`（整场累计，默认）\| `"step"`（单步，即最近一次 LLM 调用 `last.hit`） |
| `autoRelaunch` | `boolean` | `false` | 冷启动自动重启开关（**AgyPrism Studio → 设置 → 启动与开关 → 自动重启**）；默认关闭。插件需以 `--remote-debugging-port=0` 启动才能生效；开启后若冷启动或宿主自动更新未携带该参数，将优雅重开一次以补全参数，可与独立快捷方式并存 |
| `autoUpdate` | `boolean` | `false` | 后台静默自动更新开关；默认 `false` **不发起任何后台联网请求**，设为 `true` 时每 2 小时检查 GitHub Releases 并自动热更新 |
| `contextLimit` | `"auto" \| number` | `"auto"` | 上下文上限；`"auto"` 自动按当前模型推断，传正整数（如 `200000`）可手动覆盖 |
| `modules` | `object` | 见下表 | 各功能模块布尔开关 |
| `themeVars` | `object` | `{}` | CSS 变量覆写表（详见第 3 节） |

#### `modules` 子字段

| 模块键 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `theme` | `true` | 主题包、Worker WebGL2 动态背景与双色掩码图标（**AgyPrism Studio** 作为官方 MCP App `global` 入口由 `mcp_config.json` + `agyprism mcp` 独立承载，无论此开关、安装功能组或 CDP 状态如何始终可用） |
| `i18n` | `true` | 中文界面翻译引擎（3,800+ 词条，覆盖 Antigravity 2.39.0 节日点缀、`Paid Pro` 与上下文推理强度子菜单 `低`/`中`/`高`/`极高`；模型名保持英文） |
| `metrics` | `true` | 输入框底部实时状态栏（悬停预览耗时瀑布，点击展开明细卡片常驻对比）与官方 Sidecar `AUX_PANE`「用量统计」面板（通过 Antigravity 原生侧边栏 `+` / 标签菜单打开） |
| `zoomShortcuts` | `true` | 补齐 `Cmd/Ctrl + - / = / 0` 缩放快捷键（通过 `--only`/`--without fixes` 控制安装） |
| `customCss` | `true` | 是否加载 `<data>/user/custom.css` |
| `customJs` | `true` | **双端门控**：控制是否加载 `<data>/user/custom.js`（Host）以及外置主题 `<data>/user/themes/<id>/hook.js`（**同时约束 Host 主窗口与 AgyPrism Studio WebGL2 预览**；关闭时 Studio 会立即停用并清理用户主题的 `hook.js` 及 GPU/Canvas 资源，同时完整保留用户主题的配色、样式与图标） |
| `nativeThemeYield` *(可选高级)* | 未设置（等价 `true`） | 检测到 Antigravity 官方插件主题时，宿主默认清空 `ag-theme-tokens` 与 `ag-theme-pack` 样式槽位、移除 `data-ag-theme` 并卸载动态场景（置 `data-ag-native-theme="active"`）；设为 `false` 可强制保留 AgyPrism 主题层（此键在 `install` 升级时保留） |
| `cdpAutoRelaunch` *(兼容旧配置)* | 未设置 | 仅在未设置顶层 `autoRelaunch` 与旧 `launchMode` 时作为迁移回退读取；建议直接使用顶层 `autoRelaunch` 或在 Studio 设置页切换 |

### 2.2 高阶配置项

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `fallbackContextLimit` | `number` | `256000` | `contextLimit: "auto"` 且模型无法识别上限时的回退值 |
| `portFile` | `string` | `""` | 手动指定 Antigravity `DevToolsActivePort` 文件路径，覆盖默认渠道探测 |
| `fallbackPort` | `number` | `0` | 手动指定本地 CDP 端口（覆盖默认 `9222`/`9223` 及 `argv.json` 端口探测） |
| `selectors` | `object` | `{}` | DOM 选择器覆写，支持以下子键：<br>• `inputBoxId`：输入框容器 ID（默认 `antigravity.agentSidePanelInputBox`）<br>• `excludeI18n`：额外跳过中文翻译的**逗号分隔的 CSS 选择器字符串（string）**（不要传 JSON 数组；系统会自动合并不可变安全排除项如 `.monaco-editor`、`.monaco-diff-editor`、`.xterm`、`[data-markdown-root]` 等） |
| `allowedOrigins` | `string[]` | 内置白名单 | 覆盖默认 CDP 页面注入白名单（默认仅允许 `http(s)://127.0.0.1`、`http(s)://localhost`、`vscode-file://`、`plugin://swarm--`，不含 `[::1]`）。**高敏项**：切勿放开不受信任的远程 Origin |

### 2.3 最小与进阶配置示例

```json
{
  "enabled": true,
  "channel": "auto",
  "theme": "washi",
  "preset": "light",
  "dynamicBackground": true,
  "telemetryLayout": "compact",
  "telemetryCacheMode": "session",
  "autoUpdate": false,
  "contextLimit": "auto",
  "modules": {
    "theme": true,
    "i18n": true,
    "metrics": true,
    "zoomShortcuts": true,
    "customCss": true,
    "customJs": true
  },
  "themeVars": {
    "--ag-chat-font-size": "14.5px",
    "--ag-radius-card": "12px"
  }
}
```

---

## 3. `themeVars` 实战指南

### 3.1 实际作用域规则、选择器权重与常见陷阱

`core/runtime/00-head.js` 中的 `applyThemeVars` 会将 `config.json` 的 `themeVars` 编译写入 Slot 4（`ag-user-theme-vars`）样式槽位（键必须以 `--` 开头，值为空时忽略，值中的 `;`、`{`、`}` 会被自动清除）：

1. **权重高于编译后主题 Token**：`applyThemeVars` 在 `html` 侧最高达到 `(0,5,1)`、在 `body` 侧覆盖 `body[data-agy-theme][data-newux-theme="onyx"]` 浅/深色选择器最高达到 `(0,7,2)` 并附带 `!important`，可稳定覆盖 `palette.json` 编译输出的 `modeSelectors` 变量；且由于 37 项宿主颜色变量已通过 `--color-<name>: var(--<name>) !important` 自动镜像为 Tailwind v4 别名，覆盖基础变量（如 `--background`、`--primary`）会同步联动对应的 `--color-*` 工具类。
2. **全部 `--*` 键跨明暗全局生效**：`themeVars` 中的每个键（包括 `--ag-*` 以及 53 项原生宿主变量）都会同时作用于浅色与深色两种模式。

> **常见陷阱**：如果你在 `themeVars` 中写 `"--background": "#FFFFFF"`，它在深色模式下同样会把背景强制覆盖成纯白！
> - **适合放 `themeVars` 的变量**：与明暗无关的排版/尺寸/圆角变量（如 `--ag-chat-font-size`、`--font-sans`、`--font-mono`、`--ag-radius-card`、`--ag-composer-outer-radius`），或单色固定偏好（如双色图标统一着墨色 `--ag-icon-accent`）。
> - **需要浅色与深色分别设色，或只改某一套主题包时**：请改用 `user/custom.css`（见第 4 节），用 `[data-ag-theme-mode="light"]` / `[data-ag-theme-mode="dark"]` 精确限定作用域。

### 3.2 `--ag-chat-font-size` 特殊钩子

当 `themeVars["--ag-chat-font-size"]` 非空时，运行时会在 `<html>` 上挂上 `data-ag-custom-font-size="true"` 属性，`00-base.css` 会据此将对话正文、Markdown 段落与用户消息气泡的 `font-size` 统一设为 `var(--ag-chat-font-size) !important`，而保持侧边栏、按钮与状态栏字号不变：

```json
"themeVars": {
  "--ag-chat-font-size": "15px"
}
```

### 3.3 规范高频 CSS 变量清单

主题 v2 使用 `base` 定义明暗基础色，`state` 统一交互状态，`components` 调整局部组件，`art` 承载场景装饰。跨界面的改动请参阅[主题编写和迁移指南](theme-authoring.md)。

| 分组 | 规范变量名 | 用途 |
| :--- | :--- | :--- |
| **53 项原生宿主变量（核心）** | `--background`, `--content`, `--shell`, `--shell-canvas`, `--sidebar`, `--sidebar-secondary`, `--sidebar-muted`, `--sidebar-accent`, `--card`, `--popover`, `--glass`, `--muted`, `--accent`, `--input` | 主画布、外壳、侧边栏、卡片、浮层与表单控件底色（37 项颜色变量自动镜像 `--color-*`） |
| | `--foreground`, `--secondary-foreground`, `--muted-foreground`, `--placeholder`, `--card-foreground`, `--popover-foreground`, `--sidebar-foreground`, `--sidebar-accent-foreground`, `--accent-foreground`, `--code-foreground` | 主文本、次文本、弱化文本、占位符、卡片/侧栏/浮层与代码文字 |
| | `--primary`, `--primary-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`, `--secondary`, `--destructive`, `--destructive-foreground`, `--border`, `--ring`, `--glass-border`, `--scrim`, `--link`, `--success`, `--warning`, `--error` | 品牌主色、危险操作色、边框、无框聚焦环（`--ring: transparent`）、遮罩、链接与状态语义色 |
| **排版与圆角** | `--font-sans`, `--font-mono`, `--ag-chat-font-size`, `--ag-font-display` | 无衬线/等宽字体、正文专用字号、展示标题字体 |
| | `--ag-radius`, `--ag-radius-card`, `--ag-radius-menu`, `--ag-radius-btn`, `--ag-radius-row`, `--ag-composer-outer-radius`, `--ag-send-radius` | 全局/卡片/浮层菜单/按钮/列表行/输入框/发送钮圆角 |
| **强调、图标与细线** | `--ag-accent`, `--ag-icon-accent`, `--ag-hairline`, `--ag-hairline-strong`, `--ag-focus-bg` | 主题强调色、双色掩码图标强调色、克制细线与无边框色块聚焦底色 |
| **设置弹窗与表单控件** | `--ag-dialog-bg`, `--ag-dialog-sidebar-bg`, `--ag-dialog-card-bg`, `--ag-ctrl-bg`, `--ag-ctrl-hover-bg` | 原生设置/模态弹窗画布、左导航栏、无框分组卡与下拉/输入/次要按钮表面 |
| | `--ag-seg-track-bg`, `--ag-seg-active-bg`, `--ag-seg-active-fg`, `--ag-seg-active-shadow`, `--ag-choice-bg`, `--ag-choice-hover-bg`, `--ag-choice-selected-bg`, `--ag-choice-selected-fg`, `--ag-choice-selected-shadow` | 分段切换槽/激活胶囊与无框布局选择卡 |
| | `--ag-switch-track-bg`, `--ag-switch-thumb-bg`, `--ag-switch-checked-bg`, `--ag-slider-track-bg`, `--ag-slider-fill-bg` | 开关轨道/滑钮与范围滑块 |
| **输入框（Composer）** | `--ag-composer-card-bg`, `--ag-composer-outer-border`, `--ag-composer-focus-border`, `--ag-composer-card-shadow`, `--ag-composer-card-focus-shadow` | 单层悬浮输入框岛体背景与聚焦阴影 |
| | `--ag-composer-top-bg`, `--ag-composer-ctrl-fg`, `--ag-composer-ctrl-hover-bg`, `--ag-composer-ctrl-hover-fg` | 输入框顶部栏背景与控制按钮前景色/悬停态 |
| | `--ag-send-btn-bg`, `--ag-send-btn-bg-solid`, `--ag-send-btn-bg-image`, `--ag-send-btn-fg`, `--ag-send-btn-hover-bg`, `--ag-send-btn-border`, `--ag-send-btn-shadow`, `--ag-cancel-btn-bg`, `--ag-cancel-btn-fg`, `--ag-cancel-btn-hover-bg`, `--ag-cancel-btn-hover-fg` | 发送与停止按钮 |
| **侧边栏、菜单与提示** | `--ag-sidebar-selected-bg`, `--ag-sidebar-selected-fg`, `--ag-sidebar-hover-bg`, `--ag-sidebar-raised-bg`, `--ag-sidebar-raised-hover-bg` | 侧边栏选中态、悬停与抬升按钮背景 |
| | `--ag-subbtn-bg`, `--ag-subbtn-hover-bg`, `--ag-menu-bg`, `--ag-menu-border`, `--ag-menu-shadow`, `--ag-menu-backdrop`, `--ag-menu-hover-bg`, `--ag-menu-selected-bg`, `--ag-menu-item-fg`, `--ag-tooltip-bg`, `--ag-tooltip-shadow` | 浮层菜单（区分悬停与选中态）、辅助按钮与独立紧凑 Tooltip |
| **正文、气泡与滚动条** | `--ag-prose-fg`, `--ag-heading-fg`, `--ag-strong-fg`, `--ag-heading-rule`, `--ag-blockquote-bg`, `--ag-quote-fg`, `--ag-md-quote-font`, `--ag-md-quote-style`, `--ag-codeblock-bg`, `--ag-codeblock-header-bg`, `--ag-pre-shadow`, `--ag-inline-code-bg`, `--ag-inline-code-fg`, `--ag-link-underline`, `--ag-link-hover`, `--ag-md-link-style`, `--ag-hr-line`, `--ag-table-border`, `--ag-table-rule-strong`, `--ag-table-head-bg`, `--ag-table-row-hover`, `--ag-md-th-weight`, `--ag-md-cell-padding`, `--ag-md-th-transform`, `--ag-md-th-tracking` | Markdown 正文、引用、代码块（含顶栏条）、行内代码、链接与表格排版 |
| | `--ag-user-bubble-bg`, `--ag-scrollbar-thumb`, `--ag-scrollbar-thumb-hover`, `--ag-scrollbar-thumb-active` | 用户消息气泡与滚动条 |

---

## 4. `user/custom.css` 实战指南

仓库自带的 `user/custom.css` 默认刻意保持为空文件，确保全新安装零样式干扰。编辑 `<data>/user/custom.css` 并保存即自动生效（需确保 `modules.customCss: true`）。

### 4.1 宿主 5 槽位 `adoptedStyleSheets` 严格层叠顺序

运行时通过 `document.adoptedStyleSheets`（受管于 `window.__ag_style_sheets`，不支持 `adoptedStyleSheets` 的环境自动回退同名 `<style id="...">` 标签）严格维持以下 5 层顺序（越靠后优先级越高）：

1. `agyprism-style` — 基础结构、全端无边框色块骨架（含 `@scope` 弹窗控件与浮层 Portal）、场景画透层、双色掩码图标引擎与遥测样式（`00-base.css`、`10-theme-skeleton.css`、`20-scene-art.css`、`25-icons.css`、`30-telemetry.css`）
2. `ag-theme-tokens` — 当前主题包由 `palette.json` 编译生成的全部明暗 Token（53 项宿主变量 + 37 项 Tailwind v4 `--color-*` 别名 + `--ag-*` 弹窗/控件/浮层/图标/遥测/场景变量）
3. `ag-theme-pack` — 当前主题包的引擎 Traits、Tier 3 工艺样式与双色掩码图标（`HostTraitsCSS` + `base.css` + `icons.css`，不含 `telemetry.css`）
4. `ag-user-theme-vars` — `config.json` 中 `themeVars` 生成的高权重变量表（稳定覆盖 `ag-theme-tokens`）
5. `ag-user-custom-style` — **`user/custom.css`（用户层最高优先级）**；若顶部包含 `@import` 规则，运行时会自动将其拆分到伴生 `<style id="ag-user-custom-style-imports">` 节点，其余规则仍留在 Slot 5 `adoptedStyleSheets` 中，避免 `CSSStyleSheet.replaceSync()` 忽略 `@import`

### 4.2 作用边界（必读）

- **主工作台窗口**：加载完整 5 层样式槽位与 `user/custom.js`。
- **Swarm 插件子窗口（`plugin://swarm--*`）**：采用轻量 Swarm Lite 注入，仅加载 `00-base.css` + 当前主题的原生语义颜色与 Tailwind 颜色别名（同时声明在 `html` 和 `body` 上） + 极简滚动条/`::selection` 规则 + `themeVars` + `user/custom.css`（**不执行** `user/custom.js`）。
- **不生效范围**：**AgyPrism Studio** 运行在独立的 MCP App 沙箱（`ui://agyprism/studio.html`），右侧原生 **「用量统计」** 运行在独立的 Sidecar `AUX_PANE` iframe（`/`），**均不会加载** `user/custom.css` 或 `user/custom.js`（但关闭总开关 `enabled: false` 或 `modules.theme: false` 时，`/api/themes/css` 会同步停止输出主题 CSS 使 Dock 恢复默认；关闭 `modules.customJs: false` 时，Studio 也会同步停用外置主题 `hook.js` 预览）。如需定制用量统计面板或 Studio 配色，请按 [theme-authoring.md](theme-authoring.md) 编写外置主题包的 `palette.json` / `telemetry.css`。

### 4.3 实战模板（直接复制到 `<data>/user/custom.css`）

```css
/* 1. 按「指定主题 + 明暗模式」精确覆写颜色与双色图标强调色（避免 themeVars 跨明暗互相覆盖） */
html[data-ag-theme="washi"][data-ag-theme-mode="light"] body {
  --ag-accent: #1d4ed8 !important;
  --ag-icon-accent: #1d4ed8 !important;
  --ag-user-bubble-bg: #eef2ff !important;
}

html[data-ag-theme="washi"][data-ag-theme-mode="dark"] body {
  --ag-accent: #60a5fa !important;
  --ag-icon-accent: #60a5fa !important;
  --ag-user-bubble-bg: #1e293b !important;
}

/* 2. 全局覆盖所有主题的深色模式变量 */
html[data-ag-theme-mode="dark"] body {
  --ag-codeblock-bg: #12151c !important;
  --font-mono: "JetBrains Mono", "Cascadia Code", ui-monospace, monospace !important;
}

/* 3. 调整对话区阅读行距与代码块圆角 */
html[data-ag-theme] :is(.prose, [data-markdown-root]) {
  line-height: 1.72 !important;
}
html[data-ag-theme] pre {
  border-radius: 10px !important;
}

/* 4. 仅在 Swarm 子面板微调样式 */
html[data-ag-page-type="plugin"] body {
  --ag-radius-card: 8px !important;
}

/* 5. 微调输入框状态栏文字透明度（宿主侧 #ag-live-metrics-pill） */
html[data-ag-theme] #ag-live-metrics-pill {
  opacity: 0.92;
}
```

> 提示：由于主题 Token 规则挂在 `html[data-ag-theme="..."][data-ag-theme-mode="dark"] body[data-agy-theme]` 等高权重选择器上，若自定义规则未覆盖成功，可在变量值后加 `!important` 并保留 `html[data-ag-theme="..."][data-ag-theme-mode="..."] body` 前缀。

---

## 5. `user/custom.js` 实战指南

仓库自带的 `user/custom.js` 默认刻意保持为空文件。仅当 `modules.customJs !== false` 且文件去除空白后非空时，运行时才会在主工作台 DOM Ready 后通过 `new Function('ctx', 'themeCtx', code)` 执行，并传入 `window.__AGYPRISM_CTX__`。

### 5.1 `ctx` / `themeCtx` / `window.__AGYPRISM_CTX__` 接口表

| 属性 / 方法 | 类型 | 说明 |
| :--- | :--- | :--- |
| `ctx.version` | `string` | 当前 AgyPrism 注入版本号 |
| `ctx.theme` | `string` | 当前激活的主题包 ID |
| `ctx.themes` | `ThemeManifest[]` | 全部已加载主题清单副本（内置 + 合法外置主题，含 `id`、`name`、`source`、`accent`、`swatches` 等） |
| `ctx.preset` | `string` | 当前初始预设（`"light"` \| `"dark"`） |
| `ctx.config` | `object` | 当前生效的用户配置快照 |
| `ctx.modules` | `object` | 当前生效的各模块布尔开关映射 |
| `ctx.telemetryLayout` | `string` | `"compact"` \| `"detailed"` |
| `ctx.themeVars` | `object` | 当前 `themeVars` 对象 |
| `ctx.dict` | `object` | 合并用户覆写后的最终中文翻译字典 |
| `ctx.metrics` | `object \| null` *(getter)* | 最新一次推送到宿主页面的实时用量快照（`window.__ag_last_metrics \|\| null`） |
| `ctx.applyTheme(id)` | `(id: string) => void` | 在当前窗口立即切换主题样式与钩子（不落盘 `config.json`；若该主题尚未加载则自动触发懒加载） |
| `ctx.syncPreset()` | `() => void` | 手动触发一次宿主明暗模式重新同步 |
| `ctx.ensureMetricsPill()` | `() => void` | 确保输入框底部状态栏节点已挂载 |
| `ctx.onCleanup(fn)` | `(fn: () => void) => void` | **必用**：注册清理回调；在配置热重载、全量重注入或 `enabled: false` 卸载前自动调用 |

### 5.2 必用 `ctx.onCleanup(fn)` 防泄漏模板

每次结构性热重载都会重新执行 `user/custom.js`。如果不通过 `ctx.onCleanup(fn)` 卸载旧的定时器、事件监听或 DOM 元素，页面会出现重复监听与内存泄漏：

```javascript
// 复制到 <data>/user/custom.js 按需修改；不需要时请将文件完全清空（勿留注释）。
(() => {
  // 1. 绑定自定义快捷键（例如 Alt+Shift+T 循环切换主题，仅前端即时预览）
  const onKeyDown = (e) => {
    if (e.altKey && e.shiftKey && e.code === 'KeyT') {
      e.preventDefault();
      const ids = ctx.themes.map((t) => t.id);
      const next = ids[(ids.indexOf(ctx.theme) + 1) % ids.length];
      ctx.applyTheme(next);
    }
  };
  window.addEventListener('keydown', onKeyDown, true);

  // 2. 示例：定时读取 ctx.metrics 并在控制台/自定义角标展示
  const timer = window.setInterval(() => {
    const snap = ctx.metrics;
    if (!snap) return;
    // 在此消费 snap（如上下文占比、模型名等）
  }, 5000);

  // 3. 示例：插入的自定义节点请加 data-ag-no-i18n，避免被 i18n 引擎反复扫描
  const badge = document.createElement('div');
  badge.id = 'my-custom-badge';
  badge.setAttribute('data-ag-no-i18n', '1');
  badge.style.cssText = 'position:fixed;right:12px;bottom:8px;font-size:11px;opacity:.55;pointer-events:none;z-index:9999;';
  badge.textContent = `AgyPrism ${ctx.version} · ${ctx.theme}`;
  document.body.appendChild(badge);

  // 4. 必须注册清理回调，热重载或卸载时 100% 释放资源
  ctx.onCleanup(() => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.clearInterval(timer);
    badge.remove();
  });
})();
```

### 5.3 安全、CSP 与性能副作用提醒

1. **CSP `unsafe-eval` 风险**：`custom.js` 通过 `new Function` 执行；若 Antigravity 宿主收紧 CSP 禁止 `unsafe-eval`，该脚本将被拦截。
2. **非空即触发全量 Metrics 推送的副作用**：Go 后端按 `strings.TrimSpace(customJS) != ""` 设置 `HasCustomJS = true`（`internal/bundle/bundle.go`）。只要 `custom.js` 中有任何非空白字符（**哪怕只有一行注释**），`cdp/manager.go` 就会向宿主页面推送完整的 `RawJSON()`（包含完整历史 steps/timeline），而非精简的 `RawHostJSON()`。**不使用自定义 JS 时请务必把文件清空。**
3. **高权限与故障恢复**：`custom.js` 运行在 Antigravity 主窗口上下文中；若脚本写错导致页面卡死或报错，运行 `AGY verify --safe-mode` 验证问题来源，随后清空或修正 `<data>/user/custom.js`。

---

## 6. `user/i18n.override.json` 实战指南

用于在不修改内置词典的情况下覆盖、新增或关闭特定 UI 文案的中文翻译（需 `modules.i18n: true`）。

### 6.1 支持的两种格式与 `_` 注释键

扁平格式（推荐，简洁直接）：

```json
{
  "_comment": "以 _ 开头的键会被自动忽略，可用于写注释",
  "New Conversation": "开启新会话",
  "Settings": "Settings",
  "Cancel": "取消"
}
```

嵌套 `exact` 格式（等价于扁平格式）：

```json
{
  "_note": "exact 内部同样忽略 _ 前缀键与非字符串值",
  "exact": {
    "Settings": "系统偏好",
    "Skills": "Skills"
  }
}
```

### 6.2 常见技巧与匹配边界

- **禁用某条内置翻译**：把英文原词映射为**它本身**（例如 `"Settings": "Settings"`）。**不要**设为 `""`，空字符串会被当作空译文处理。
- **大小写匹配规则**（`core/runtime/60-i18n-engine.js`）：
  - 首先做严格区分大小写的精确查找 `DICT[text]`；
  - 若未命中，**仅对包含空格的多词短语**做不区分大小写的回退查找（且前提是词典中该小写键没有冲突译文）；
  - **单个英文词严格区分大小写**（如 `"Settings"` 与 `"settings"` 须按实际大小写分别配置）。
- **动态正则与跳过区域**：
  - 精确词典未命中后，引擎会尝试内置动态模板（如相对时间 `5m ago`、剩余比例 `20% left`、token 计数 `12K of 256K tokens` 等），这类动态正则无法仅靠 `i18n.override.json` 关闭；
  - 若某块自定义区域或第三方插件 UI 不希望被翻译，可在 `config.json` 的 `selectors.excludeI18n` 中追加 CSS 选择器，或在元素上添加 `data-ag-no-i18n` 属性；
  - 代码块（`code`/`pre`/`.monaco-editor`/`.xterm`）、Markdown 正文、输入框与模型名默认自动排除（`Thinking effort` 推理强度子菜单内的 `Low`/`Medium`/`High`/`Extra High` 会按上下文译为 `低`/`中`/`高`/`极高`）。

---

## 7. 热重载生效分级与冷安装外置主题监听速查

- **冷安装目录自动就绪与实时监听**：`agyprism install` 在首次安装时自动创建 `<data>/user/` 与 `<data>/user/themes/`（权限 `0700`）；侧车/守护进程启动时亦会在启动监听前确保 `<data>/user/` 存在。三平台原生 FS Watcher（Windows 对 `user/` 与 `themes/` 启用子树 `FindFirstChangeNotification`、macOS `kqueue` 与 Linux `inotify` 动态注册新建或重建的 `user/`、`user/themes/` 与 `user/themes/<id>/`，~30 ms 防抖）自动监听外置主题包增删改，并配定时轮询兜底（未附着 2.5 s / 已附着 12.5 s）。
- **Studio 自动同步** 可见时每 1.5 秒通过 `studio_sync_themes` 检查变化，按来源与内容版本更新 CSS 和动态脚本。隐藏时暂停轮询，恢复可见时立即检查。宿主、Swarm 和 Dock 使用同一批次发布的产物，各自按内容判断是否更新。解析失败时，各进程独立保留最近一次通过校验的主题，修复后自动恢复。

| 变更级别 | 涵盖项 | 生效方式与体感 |
| :--- | :--- | :--- |
| **轻量实时热补**（零重注入） | `theme`、`telemetryLayout`、`telemetryCacheMode`、`dynamicBackground`、`sceneResolution`、`sceneQuality` | 仅向已附着窗口发送轻量增量补丁（若目标主题未加载则先持有当前界面并通过 `pendingThemeId` 拉取 `ThemeChunkJS` / `ThemeTokenChunkJS` 后原子切换，零 FOUC 闪烁），不重建 bundle、不中断 `custom.js` |
| **下一轮后端生效**（无前端重注入） | `channel`、`contextLimit`、`fallbackContextLimit`、`portFile`、`fallbackPort`、`allowedOrigins`、`autoUpdate` | 守护循环下一轮立即生效；无需重注页面脚本 |
| **按主题产物更新** | `user/themes/<id>/*` | 单改 `telemetry.css` 只刷新 Dock，单改 `base.css` 只重载宿主。共享配色会更新使用这些颜色的各端。场景脚本更新影响宿主与 Studio。 |
| **结构性重注入** | `enabled`、`preset`、`modules.*`、`themeVars`、`selectors`、`user/custom.css`、`user/custom.js`、`user/i18n.override.json`、`state.json` | 触发旧 `onCleanup` 与按主题归属追踪的 `hook` disposer 回调并重新编译注入 runtime bundle，毫秒～亚秒级完成（`enabled: false` 同时关闭 Dock `/api/themes/css` 主题输出） |
