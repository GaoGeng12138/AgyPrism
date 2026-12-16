# AgyPrism 主题包开发与迁移指南

本版只加载 `palette.json` 中声明 `"version": 2` 的主题。`theme.json` 的 `version` 是作者自己的发布版本。旧包会收到迁移提示，文件保持原样。

## 1. 创建最小主题

在 Studio 设置中打开主题目录，在 `<data>/user/themes/` 下新建 `mint`，放入以下两个文件。内置主题也使用同一套规则，完整示例见 [Classic](../core/themes/classic/)。

**theme.json**

```json
{"id": "mint", "name": "青墨"}
```

**palette.json**

```json
{
  "version": 2,
  "light": {
    "base": {
      "surfaces": {
        "shell": "#EBECEF",
        "background": "#F9FAFB",
        "card": "#F3F4F7",
        "popover": "#FFFFFF",
        "secondary": "#E7EAF1",
        "muted": "#EDEFF4",
        "sidebarSecondary": "#D8DDE8",
        "sidebarMuted": "#E2E5EC"
      },
      "ink": {
        "foreground": "#111318",
        "secondary": "#3B404A",
        "muted": "#555B67",
        "placeholder": "#666C78"
      },
      "brand": {
        "primary": "#165BC9",
        "primaryForeground": "#FFFFFF",
        "accent": "#165BC9",
        "accentForeground": "#FFFFFF"
      }
    },
    "state": {
      "hover": "#EFF1F5",
      "selected": "#D8E6FF"
    },
    "components": {
      "controls": {
        "sendBg": "#123456",
        "sendFg": "#FEFFFD"
      }
    },
    "extensions": {
      "--theme-ornament": "#165BC9"
    }
  },
  "dark": {
    "base": {
      "surfaces": {
        "shell": "#0E0F12",
        "background": "#15161A",
        "card": "#1E2026",
        "popover": "#23262E",
        "secondary": "#282B33",
        "muted": "#1A1C22",
        "sidebarSecondary": "#282B33",
        "sidebarMuted": "#181A20"
      },
      "ink": {
        "foreground": "#F5F6F9",
        "secondary": "#D5D8E0",
        "muted": "#9CA1AC",
        "placeholder": "#848996"
      },
      "brand": {
        "primary": "#6EA4FF",
        "primaryForeground": "#090C12",
        "accent": "#6EA4FF",
        "accentForeground": "#090C12"
      }
    }
  }
}
```

把两份 JSON 分别关联到 [清单 Schema](../schemas/theme.schema.json) 和 [配色 Schema](../schemas/palette.schema.json)，即可在编辑器里检查字段。ID 与目录名必须相同，使用 1 至 64 个英文字母、数字、短横线或下划线。以点或下划线开头的外置目录会被跳过。

## 2. 默认值和组件覆写

`light` 和 `dark` 各自独立。每种模式都要填写示例中的 16 个基础颜色，使用不透明 `#RRGGBB`。顶层 `typography`、`radius`、`dockStyle` 和 `traits` 由两种模式共用。

| 所在位置 | 用途 |
| --- | --- |
| `base.surfaces`、`base.ink`、`base.brand` | 提供表面、文字、品牌颜色。发送按钮默认继承 `primary` 和 `primaryForeground`。 |
| `state` | 统一 `hover`、`selected`、`focus`、`disabledBg`、`disabledFg`。默认悬停和选中分别来自 `sidebarMuted` 和 `sidebarSecondary`。 |
| `components` | 局部调整 `surfaces`、`controls`、`borders`、`shadows`、`markdown`、`telemetry`、`dock`、`studio`。示例中的发送按钮覆写只影响浅色宿主和对应预览。 |
| `art` | 在 `wallpaper`（可选静态壁纸：CSS 渐变或 `url("data:image/...")`）、`backdrop`（浮层遮罩与方案 B 双层景深默认参数）与 `crest`（输入框顶缘装饰）中配置背景。有 WebGL2 `hook.js` 的主题自动接入同一套底层画布与四浮层引擎，无需写额外耦合 CSS。 |
| `extensions` | 自定义 CSS 变量只使用 `--theme-*` 命名空间。引擎变量保留给适配器。 |

例如 `components.surfaces.sidebarSelected` 可以独立改变侧栏选中底色，菜单仍沿用 `state.selected`。顶层 `traits.borderStyle` 支持 `hairline` 和 `borderless`。选择 `borderless` 时，`components.borders` 中的五个边线颜色统一解析为透明。每个带壁纸或动态场景的主题均自动获得整窗统一底层画布、1/4 分辨率 GPU 实时模糊、对话正文区保护与两侧留白渐变透出（支持全区模糊 / 边缘渐透 / 通透沉浸），以及 Studio 设置页的「当前主题」独立参数配置（存放在 `user/config.json` 的 `themeSettings` 中）。各模式的 `traits` 可选 `sidebarActionStyle`（`fade` 或 `truncate`）。具体取值及其枚举见 Schema。

解析器在派生默认值和应用覆写后验证 `ResolvedTheme`。检查项包括明暗极性、核心表面层次、悬停与选中是否相同、正文、发送按钮及 Dock 激活分段按钮（`components.dock.pillActiveFg` / `pillActiveBg`）对比度，以及遥测数据色在 `components.dock.cardBg` 和 `bg` 上的对比度。可计算的控件前景与背景需达到 4.5∶1，图表数据色需达到 3∶1。发送按钮的默认、悬停、按下三种背景及 Dock 激活分段按钮都会按自底向上的多层背景合成校验，支持线性/径向/锥形/重复渐变色标及 `color-mix(in srgb, ...)`，半透明色标会先与对应底层表面合成。渐变中间过渡色、CSS 变量、非 sRGB 混色、动态画布和自定义样式仍需分别检查明暗两种模式下的实际显示。

## 3. 从旧格式迁移

先在独立目录完成转换，再把完整目录放入主题目录。仅修改版本号会触发未知字段或缺少基础色的错误。

| 旧字段或文件 | 新写法 |
| --- | --- |
| 每种模式的 `surfaces` | 示例中的八个基础字段放到 `base.surfaces`，其余放到 `components.surfaces`。共用交互颜色可以提取到 `state`。 |
| `ink`、`brand` | 移至 `base`。 |
| `controls`、`shadows`、`borders`、`markdown`、`telemetry`、`studio`、`dock` | 移至 `components`。删除与继承值相同的字段。 |
| `sendBgSolid`、`sendBgImage`、`sendHoverBgImage`、`sendActiveBgImage` | 在 `components.controls` 中直接设置 `sendBg`、`sendHoverBg`、`sendActiveBg`，各字段均支持纯色或渐变。 |
| `veil`、`artChrome`、`canvasWash`、`sceneChrome`、`surfaceMode` | 已废除并统一收编为 `art.wallpaper`（可选静态壁纸）与 `art.backdrop`（含 `dynamic`、`interactive`、`style`、`chrome`、`chromeEnd`、`chromeBlur`、`chatCore`、`chatEdge`、`chatFeather`、`ambientBlur`、`edgeReveal`、`sidePanel`、`cleanChat`），由共享 3 阶段 GPU 合成器自动驱动，无需主题编写耦合 CSS。 |
| `extra` | 用对应组件字段替代框架变量覆写。装饰变量改名后放入 `extensions`，同步修改引用。 |
| `theme.json` 中的 `accent` 和 `swatches` | 删除。框架从最终品牌色、外壳、背景和输入框派生。 |

## 4. 样式、预览和热更新

| 可选文件或字段 | 生效位置 |
| --- | --- |
| `base.css`、`craft.css` | 宿主的专属装饰，按 `html[data-ag-theme="mint"]` 限定作用域。 |
| `telemetry.css` | 只进入用量统计 Dock。仅编辑此文件也会改变主题内容版本。 |
| `icons.css` | 只进入宿主，提供下节的图标槽。Swarm 只读取编译后的变量。 |
| `theme.json` 中的 `sceneSubtitle`、`stageFallback` | 每种模式的展廊副标题和场景占位图。 |
| `preview.greetingSlot`、`preview.composerSlot` | 在清单中声明预览装饰的位置、大小、背景或图像。可引用 `var(--sk-crest-bg)`，参见 [印象厚涂](../core/themes/monolith/theme.json)。 |
| `hook.js` | 宿主生命周期和 Studio 的动态场景。仅使用可信脚本。 |

外置包每个文件上限 2 MiB，禁止符号链接、`@import`、`:has()`、`</style`、未闭合块/注释/字符串以及协议相对（`//`）或除 `data:` 外的任意 URI 协议。样式中禁止声明 `--ag-*`、`--sk-*`、`--st-*` 及宿主原生变量（`--background`、`--foreground`、`--color-*`、`--onyx-*`、`--vscode-*` 等），`icons.css` 的 `--ag-ico-*` 掩码槽除外。只需调整个人宿主样式时可使用 [用户定制](customization.md)。

Sidecar 在同一批次发布宿主、Dock 和 Swarm 产物。各端按自己使用的内容计算版本。只改 `telemetry.css` 时，宿主通知 Dock 获取该版本的样式，宿主和 Swarm 保持运行。只改 `base.css` 时，Swarm 保持运行。共享数据色同时供宿主用量浮窗和 Dock 使用，修改后两端都会更新。

Studio 可见时每 1.5 秒通过应用专用 `studio_sync_themes` 检查变化，隐藏时暂停，恢复可见时立即检查。脚本更换按来源与脚本版本判断。保存设置时会带回同步游标，避免下一轮重复拉取同一快照。

- 解析失败、配色校验失败或脚本有语法错误时，当前进程保留该主题最近一次通过校验的版本。Studio 展廊和设置显示错误。修复文件后自动重试。
- 历史只保存在内存。独立启动的 MCP、Sidecar 或诊断命令没有其他进程的历史。首次加载失败会隔离该包。旧格式包不会运行脚本。
- 有效外置包覆盖同 ID 的内置主题。移除外置目录后恢复同名内置主题，找不到已选主题时使用 Classic。
- 关闭 `modules.customJs` 会清理外置脚本和场景，保留合法样式和图标。安全模式跳过外置包。只在信任脚本时开启执行权限，语法检查无法验证脚本行为。

## 5. 双色 CSS `mask-image` 图标系统（`icons.css`）

图标引擎由 `core/styles/25-icons.css` 与 `core/runtime/22-icon-tagger.js` 驱动，**完全无需修改任何共享文件**：

- 主题只要提供定义全部 **21 个 `--ag-ico-*` 掩码变量**的 `icons.css`（`ValidateIconsCSS` 自动检查完整性），`20-theme-sync.js` 与 `22-icon-tagger.js` 会根据清单 `hasIconPack` / `data-ag-icon-pack="on"` 自动激活双色着墨管线，切回无图标主题时自动还原。
- 21 个必需掩码槽位：
  - **侧边栏与导航（13）**：`sidebar-toggle`, `nav-back`, `nav-forward`, `search`, `new-chat`, `automation`, `skills`, `studio`, `folder`, `filter`, `pin`, `settings`, `more`
  - **辅栏（1）**：`panel-right`
  - **输入框 Composer（7）**：`local`, `branch`, `attach`, `shield`, `mic`, `send`, `stop`
  - **可选空态徽标**：`svg[data-ag-icon="hero-logo"]`
- SVG 掩码仅使用纯黑 `black` 与 `opacity` 透明通道（主线条 `1`，辅色 `.18`~`.45`），自动随明暗模式与 `--ag-icon-accent` 双色着墨。

---

## 6. `hook.js` 与动态场景契约

`internal/bundle/themes.go` 会将 `hook.js` 在严格模式（`"use strict";`）下校验并统一包裹为 `function(ctx) { "use strict"; ... }`（宿主初始化、懒加载块与 Studio 预览一致，禁止 `eval` / `new Function`）。

### 6.1 注入上下文 `ctx` 与生命周期清理

| 成员 | 说明 |
| :--- | :--- |
| `ctx.id` / `ctx.mode` / `ctx.root` / `ctx.body` / `ctx.isPluginFrame` | 当前主题 ID、明暗模式、DOM 根节点与是否为插件子帧。Studio 预览也设置 isPluginFrame，仍需注册场景，避免在该分支访问宿主 DOM |
| `ctx.createLiveScene(ctx, spec)` | 内置统一 3 阶段 GPU Worker `OffscreenCanvas` 管线（全窗常驻底层画布、1/4 分辨率 GPU 模糊、圆角 SDF 分区与自适应正文遮罩/两侧留白渐变、窗口拖拽冻结 0.15ms 重投影、按主题独立的动态渲染/交互开关） |
| `ctx.setVar(name, val)` / `ctx.removeVar(name)` | **推荐**：安全设置/移除挂在 `<html>` 上的动态 CSS 变量（如动态生成的纹理条带），切换主题或卸载时由运行时自动清理，无需在 `00-head.js` 硬编码变量名 |
| `ctx.registerDisposer(key, fn)` | **推荐**：注册离屏缓存/Canvas/定时器等清理回调，切换主题或热重载时由运行时统一执行，彻底避免全局变量硬编码清理 |
| `ctx.blobUrl(dataUrl, win)` | 将 `data:` URI 转为受管 Blob URL |

返回值契约：`{ mount(), update(mode), unmount(), getStatus?() }`。

### 6.2 `createLiveScene` 常用 `spec` 选项

- `id`（必需）：与主题 `id` 一致。
- `fragment(mode, quality)`（必需）：GLSL ES 300 片元着色器主体（引擎自动注入 `vUv`, `o`, `uRes`, `uTime`, `uDpr`, `uMouse`, `uAct`, `uDark`, `uQuality` 及常用噪声/色调映射工具）。
- `staticFragment(mode, quality)` / `liveFragment(mode, quality)` / `staticScale`：动静分离烘焙。
- `canonicalSize` / `framing`：`{ w, h }` 标准构建分辨率（`build()` 仅按 `(theme, mode, quality)` 执行 1 次，拉伸窗口 0 重建）与 `{ minAspect, maxAspect, focalX, focalY }` 安全画幅范围（Stage 3 自动等比 `cover` 投影，兼顾竖屏与超宽屏）。
- `build(w, h, dpr, mode, kit)`：程序化纹理与额外 uniform（`kit` 提供 `rng`/`hashi`/`noise2`/`canvas`/`hex`/`cl`/`gray`/`poly`/`resample`）。
- `gpuBakes(mode, quality)`：声明式一次性 GPU 纹理烘焙（在 Worker 线程内完成，无需回退主线程）。
- `workerPrepass`：可选自包含 Worker prepass 工厂函数（配合 `api.postAux(key, item)` 从主线程传递一次性资产如字形图集）。
- `prepass(gl, frame)` / `release(gl)` / `warmup(gl, mode)`、`idleMs` / `artTime` / `staticIdle` / `onSync` / `onMode` / `onUnmount`。

---

## 7. 发布前验证

1. 在一个空目录中试装，检查明暗模式、发送按钮、输入框、菜单、侧栏和 Dock。切回 Classic，确认图标、画布和装饰已清理。
2. 保持 Studio 打开，分别修改遥测样式、动态场景和配色。检查旧请求没有覆盖新版本，主题与预览模式保持不变。
3. 制造一次无效的脚本保存，再修复，检查错误提示与场景恢复。关闭用户脚本后确认两端都已清理资源。
4. 修改引擎或内置主题时运行 `go test -race ./...`、`go vet ./...` 和 `node --test tests/theme-sync.test.mjs`。
