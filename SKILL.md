---
name: agyprism
description: Install, update, verify, configure, customize (CSS/JS/i18n/themeVars), modify or author palette.json theme packs, troubleshoot, roll back, or uninstall AgyPrism (artistic light/dark theme packs with Worker OffscreenCanvas WebGL2 scenes, official MCP App AgyPrism Studio, Chinese UI, and live usage telemetry for Google Antigravity) on macOS, Windows, and Linux.
---

# AgyPrism

Single Go binary running as a Google Antigravity plugin sidecar (`sidecar.json`) and stdio MCP App server (`mcp_config.json`). Antigravity starts and stops both with the app; no external runtime or system autostart entry is required.

Let `AGY` denote the installed binary path:
- macOS / Linux: `~/.gemini/config/plugins/agyprism/bin/agyprism`
- Windows: `%USERPROFILE%\.gemini\config\plugins\agyprism\bin\agyprism.exe`

## Reference guides

Load the relevant guide when the user's request goes beyond standard installation, updates, or basic configuration:

| User intent | Guide |
| :--- | :--- |
| Customize `user/config.json`, `themeVars` (specificity & global scope), `custom.css`, `custom.js` (Host + Studio gating), or `i18n.override.json` (zero-compile) | [references/customization.md](references/customization.md) |
| Author a drop-in user theme (`<data>/user/themes/<id>/`) or modify built-in `palette.json` packs (v2 format, state inheritance, component overrides, artwork, migration) | [references/theme-authoring.md](references/theme-authoring.md) |
| Troubleshoot failures (Studio `#ag-st-theme-errors` banner, two-tier palette errors, drop-in hot-reload, Light↔Dark sync), full cross-platform paths, env vars, APIs, or security boundaries | [references/troubleshooting.md](references/troubleshooting.md) |

## Rules

- **Standard operations (install, update, configure, user-layer customization)**: Use prebuilt release zips only. Do not install Go, Node.js, or Bun, and do not clone or build from source.
- **Drop-in user themes & source theme authoring**: Standalone custom themes can be dropped directly into `<data>/user/themes/<id>/` with zero compilation (same folder contract as built-ins; open via Studio Settings → 主题目录). Built-in themes are compiled into the binary (`//go:embed core`); follow [references/theme-authoring.md](references/theme-authoring.md) when authoring drop-in themes or modifying built-in theme source.
- Do not copy binaries manually, modify `PATH`, or create aliases, shortcuts, login items, scheduled tasks, or system services.
- Do not manually edit Antigravity app files, `argv.json`, or settings; `install` never mutates original shortcuts or `argv.json` by default (and cleans legacy `argv.json` / in-place patched shortcut entries). Users can create a dedicated `Antigravity (AgyPrism)` shortcut on demand in Studio Settings (or via `--with-launcher`) and independently opt into guarded cold-start `autoRelaunch` (default `false`); both coexist.
- `--with-launcher` creates or refreshes the dedicated `Antigravity (AgyPrism)` shortcut (`.app` / `.lnk` / `.desktop`) during `install`; pass `--legacy-argv` only for legacy IDE `argv.json` compatibility, `--sync-user` only to reset `<data>/user/` files to defaults, and `--only` / `--without` only for partial features.
- Extract release zips in a fresh unique temporary directory and move it to the OS Trash / Recycle Bin after installation (never use permanent shell delete commands).
- Never kill Antigravity from inside an Antigravity session.

## 1. Install or upgrade

| Platform | Arch (`<arch>`) | Release zip | Binary inside `agyprism/` |
| :--- | :--- | :--- | :--- |
| macOS | `arm64` / `amd64` | `AgyPrism-<ver>-darwin-universal.zip` | `bin/agyprism-darwin-<arch>` |
| Windows | `amd64` / `arm64` | `AgyPrism-<ver>-windows-universal.zip` | `bin\agyprism-windows-<arch>.exe` |
| Linux | `amd64` / `arm64` | `AgyPrism-<ver>-linux-universal.zip` | `bin/agyprism-linux-<arch>` |

1. **Detect OS and arch**: resolve `<os>` (`darwin` / `windows` / `linux`) and `<arch>` (`arm64` on Apple Silicon / aarch64, `amd64` on x86_64 / x64).
2. **Download and verify release zip** (skip to step 3 if the user supplied a local zip file; create a unique `$DIR` / `$dir` and set `ZIP_PATH` / `$zipPath` to that file):
   - Query `https://api.github.com/repos/GaoGeng12138/AgyPrism/releases/latest` for `tag_name`.
   - Download `AgyPrism-<ver>-<os>-universal.zip` and `SHA256SUMS` into a fresh unique temporary directory and **abort if SHA-256 is missing or mismatched**:
     - macOS / Linux:
       ```bash
       DIR="$(mktemp -d "${TMPDIR:-/tmp}/agyprism-install.XXXXXX")"
       TAG="$(curl -fsSL https://api.github.com/repos/GaoGeng12138/AgyPrism/releases/latest | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
       [ -n "$TAG" ] || { echo "Failed to resolve latest tag"; exit 1; }
       VER="${TAG#v}"; ZIP="AgyPrism-${VER}-<os>-universal.zip"; ZIP_PATH="$DIR/$ZIP"
       curl -fsSL "https://github.com/GaoGeng12138/AgyPrism/releases/download/${TAG}/${ZIP}" -o "$ZIP_PATH"
       curl -fsSL "https://github.com/GaoGeng12138/AgyPrism/releases/download/${TAG}/SHA256SUMS" -o "$DIR/SHA256SUMS"
       EXPECTED="$(awk -v f="$ZIP" '$2==f {print $1}' "$DIR/SHA256SUMS")"
       ACTUAL="$(if command -v sha256sum >/dev/null 2>&1; then sha256sum "$ZIP_PATH"; else shasum -a 256 "$ZIP_PATH"; fi | awk '{print $1}')"
       [ -n "$EXPECTED" ] && [ "$ACTUAL" = "$EXPECTED" ] || { echo "SHA256 mismatch"; exit 1; }
       ```
     - Windows (PowerShell):
       ```powershell
       $dir = Join-Path $env:TEMP ("agyprism-install-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
       New-Item -ItemType Directory -Path $dir | Out-Null
       $tag = (Invoke-RestMethod 'https://api.github.com/repos/GaoGeng12138/AgyPrism/releases/latest').tag_name
       $ver = $tag.TrimStart('v'); $zip = "AgyPrism-$ver-windows-universal.zip"; $zipPath = Join-Path $dir $zip
       Invoke-WebRequest "https://github.com/GaoGeng12138/AgyPrism/releases/download/$tag/$zip" -OutFile $zipPath
       Invoke-WebRequest "https://github.com/GaoGeng12138/AgyPrism/releases/download/$tag/SHA256SUMS" -OutFile "$dir\SHA256SUMS"
       $expected = ((Get-Content "$dir\SHA256SUMS") | Where-Object { $_ -match "\s+$([regex]::Escape($zip))$" } | Select-Object -First 1) -split '\s+' | Select-Object -First 1
       $actual = (Get-FileHash $zipPath -Algorithm SHA256).Hash.ToLower()
       if (-not $expected -or $actual -ne $expected.ToLower()) { throw 'SHA256 mismatch' }
       ```
3. **Extract into the temp directory**:
   - macOS / Linux: `unzip -oq "$ZIP_PATH" -d "$DIR"`
   - Windows: `Expand-Archive $zipPath $dir -Force`
4. **Run install**:
   - macOS: `xattr -dr com.apple.quarantine "$DIR/agyprism" 2>/dev/null || true; chmod +x "$DIR/agyprism/bin/agyprism-darwin-<arch>" && "$DIR/agyprism/bin/agyprism-darwin-<arch>" install`
   - Linux: `chmod +x "$DIR/agyprism/bin/agyprism-linux-<arch>" && "$DIR/agyprism/bin/agyprism-linux-<arch>" install`
   - Windows: `& "$dir\agyprism\bin\agyprism-windows-<arch>.exe" install`
5. **Relay and clean up**: inspect `[Install Complete]` JSON on stdout (`plugin.enabled`, `mcpFile`, `cdpStatus`, `liveWindow`), relay the final stderr summary line to the user, and move the temporary directory to the OS Trash / Recycle Bin:
   - macOS: `/usr/bin/trash "$DIR"` (or `osascript -e 'on run a' -e 'tell application "Finder" to delete POSIX file (item 1 of a)' -e 'end run' "$DIR"`)
   - Linux: `gio trash "$DIR"`
   - Windows (PowerShell): `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($dir, 'OnlyErrorDialogs', 'SendToRecycleBin')`

## 2. In-place update

Re-running `install` with a newer zip upgrades in place, backs up the previous binary to `<binary>.prev`, rewrites `sidecar.json` + `mcp_config.json`, calls `RefreshMcpServers`, and preserves `<data>/user/`. Existing installations can also self-update over HTTPS with `SHA256SUMS` verification, updating plugin metadata (including `skills/agyprism/references/*.md`), `state.json`, `mcp_config.json`, calling `RefreshMcpServers`, and triggering a sidecar hot-swap:

```bash
AGY update --check
AGY update
```

- `update --check` prints JSON (`currentVersion`, `latestVersion`, `updateAvailable`, `status`: `up_to_date` | `update_available` | `no_release` | `error`, `releaseNote`, `releaseUrl`, `assetName`, `checkedAt`) and exits `1` on `error`.
- `update` prints status JSON (`phase`: `idle` | `done` | `error`, `percent`, `currentVersion`, `latestVersion`, `updateAvailable`, `message`, `error`); on failure, the JSON is written to **stderr** with exit code `1`.
- Updates can also be triggered manually in **AgyPrism Studio → 设置**. Background polling is controlled by `autoUpdate` in `<data>/user/config.json`: default `false` (no outbound GitHub requests); when `true`, the sidecar checks every 2 hours and hot-swaps automatically.

## 3. Activation

Inspect `cdpStatus` and `liveWindow.reachable` in `[Install Complete]`:

- `cdpStatus === "ready"` / `liveWindow.reachable === true`: active immediately.
- Otherwise: Antigravity must be started with `--remote-debugging-port=0` so the debugging port activates. Open **AgyPrism Studio → 设置 → 启动与开关** (works without CDP) to either click **创建快捷方式** (creates a standalone `Antigravity (AgyPrism)` shortcut without modifying the original shortcut, with an interactive step-by-step guide and OS file-manager reveal — no restart required) and/or enable **自动重启** (`autoRelaunch`, default `false`, gracefully relaunches cold starts or post-update launches missing the debug flag; coexists with the shortcut).
- If `plugin.enabled` is `false`, have the user enable AgyPrism in Antigravity plugin settings or run `agy plugin enable agyprism`.

## 4. Verify

Run `AGY doctor` and inspect the JSON report:

- `ok`: equals `binaryInstalled && sidecarConfigured && plugin.enabled`.
- `antigravity.cdpStatus`: `"ready"` when live CDP is reachable, `"stale_port_file"` if `DevToolsActivePort` exists without a live listener, or `"not_connected"` otherwise.
- `install`: `binaryInstalled === true`, `sidecarConfigured === true`, `mcpConfigured === true` (with `install.mcpFile` pointing to `<plugin>/mcp_config.json`), `plugin.enabled === true`, `sidecarPid` non-null while Antigravity is running, and `rollbackAvailable` indicates `<binary>.prev` exists.
- `themes`: `userThemesDir` (`<data>/user/themes`, auto-created on `install`), `builtinCount` (`4`), `userCount`, `userThemes`, and `errors` (per-folder Tier A validation errors — polarity inversion, collapsed surface luminance, WCAG contrast, invalid traits/slots, external URLs, etc. — isolated without affecting built-ins and surfaced inline in Studio Gallery `#ag-st-theme-errors` and Settings).
- `liveWindow`: `reachable === true`, `state.hasStyle === true` (`window.__ag_style_ready === true` via `adoptedStyleSheets` or fallback `<style>`), `state.bodyReady === true`;
  - with `i18n`: `state.dictCount >= 2500` (ships 3,800+ UI strings);
  - with `metrics` in an active conversation: `state.pillMounted === true`.
- Full `liveWindow.state` fields: `version`, `bodyReady`, `hasStyle`, `hasUserStyle`, `theme`, `preset`, `themeMode`, `dynamicBackground`, `hookStatus` (`mounted` | `none` | `failed`), `hookError`, `sceneStatus`, `pageType`, `dictCount`, `protoSafe`, `modules`, `pillMounted`, `pillText`.

Run `AGY verify` for a one-shot injection check (exits `1` unless `ok === true`). Run `AGY verify --safe-mode` to bypass `<data>/user/` files and isolate user-config or custom CSS/JS regressions.

## 5. Features, Studio, and configuration

| Feature | `modules.*` keys | Scope |
| :--- | :--- | :--- |
| `theme` | `modules.theme` | 4 `palette.json` SSOT theme packs (`washi` default, `eclipse`, `monolith`, `classic` fallback), v2 palette contract (53 host vars + 37 Tailwind v4 `--color-*` aliases, borderless tonal hierarchy across Host/dialogs/menus/Dock/Studio), Worker `OffscreenCanvas` WebGL2 live scenes, dual-tone `mask-image` icons |
| `i18n` | `modules.i18n` | Chinese UI localization (3,800+ UI strings covering Antigravity 2.39.0 updates and contextual Thinking effort submenu; model names stay English) |
| `metrics` | `modules.metrics` | Composer status bar (hover waterfall, click to toggle/pin detail card) and native `用量统计` sidecar `AUX_PANE` (opened from Antigravity's native side-pane `+` / tab menu) |
| `fixes` | `modules.zoomShortcuts` | `Cmd/Ctrl + -/=/0` zoom shortcuts (grouped under `--only`/`--without fixes` at install) |

- **AgyPrism Studio** (official Antigravity MCP App `global` sidebar entry `AgyPrism`, registered in `mcp_config.json` and served by `agyprism mcp` at `ui://agyprism/studio.html`): works independently even without CDP or when `modules.theme` is toggled off; refreshed on `install` / `update` / `rollback` via Language Server ConnectRPC `RefreshMcpServers`. Switch built-in or `<data>/user/themes/` custom themes live (**主题**, with live `studio_sync_themes` updates, mode-aware `var(--sk-crest-image)` previews, and an inline `#ag-st-theme-errors` error banner + one-click folder reveal for invalid drop-ins) or manage independent master switch (`enabled`, which also clears `/api/themes/css` styling in the Telemetry Dock when off), opt-in `autoRelaunch` (default `false`), on-demand dedicated shortcut creation with guided walkthrough and OS reveal (`studio_create_launcher` / `studio_reveal_launcher`), telemetry layout (`compact` / `detailed`), cache hit mode (`session` = full session, default; `step` = single LLM call), `dynamicBackground` (`false` pauses the live WebGL2 home canvas while keeping static `--ag-scene-art` shell/sidebar artwork), all **6** module switches (`theme`, `i18n`, `metrics`, `zoomShortcuts`, `customCss`, `customJs` — where `customJs` gates drop-in `hook.js` in both Host and Studio WebGL2 previews), `autoUpdate`, manual update/rollback, CDP doctor check, and **配置与主题目录** (**主题目录** / **配置目录** buttons + inline user-theme validation error notices) (**设置**).
- **Hot reload**: `install` auto-creates `<data>/user/themes/` (`0700`) and the sidecar ensures `<data>/user/` exists before starting native three-platform FS watchers (~30 ms debounce, dynamically registering newly created `user/themes/<id>/` folders) plus fallback polling (2.5 s detached / 12.5 s attached); Studio saves apply immediately and Studio checks for changes every 1.5 seconds while visible and on resume, including scene code. Dock-only CSS edits leave the host and Swarm runtimes running. Only v2 palettes are accepted. Each process retains its last valid snapshot during invalid edits. Six keys (`theme`, `telemetryLayout`, `telemetryCacheMode`, `dynamicBackground`, `sceneResolution`, `sceneQuality`) patch live without full bundle re-injection.
- **`themeVars` & user files**: in `<data>/user/config.json`, `themeVars` injects all non-empty `--*` keys globally across both light and dark modes with high specificity (safely overriding compiled `palette.json` tokens and cascading to mirrored Tailwind v4 `--color-*` aliases; `--ag-chat-font-size` also toggles `data-ag-custom-font-size`; `--ag-icon-accent` tints all dual-tone mask icons). For per-mode/per-theme overrides, custom CSS/JS, or `i18n.override.json`, see [references/customization.md](references/customization.md).

## 6. CLI reference

Place `--plugins-dir <dir>` **after** the subcommand (`resolveSubcommand` treats a leading flag other than `--version`/`-v` as invalid).

| Subcommand | Flags | Purpose |
| :--- | :--- | :--- |
| `install` | `[--channel auto\|stable\|insiders]` `[--preset light\|dark]` `[--only <list>]` `[--without <list>]` `[--with-launcher]` `[--legacy-argv]` `[--sync-user]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Install or upgrade plugin, `sidecar.json`, `mcp_config.json` (+ `RefreshMcpServers`), migrate legacy data to `plugin_data/agyprism`, clean legacy `argv.json`/shortcut patches, and configure CDP mode (`--features`/`--skip` alias `--only`/`--without`) |
| `doctor` | `[--channel auto\|stable\|insiders]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Emit JSON diagnostic report (including `install.mcpConfigured` / `install.mcpFile`) |
| `verify` | `[--safe-mode]` `[--channel auto\|stable\|insiders]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | One-shot injection check (exits `1` if `ok !== true`) |
| `update` | `[--check]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Check or apply latest GitHub Release (updates `mcp_config.json` and calls `RefreshMcpServers`) |
| `rollback` | `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Swap `<binary>` ↔ `<binary>.prev`, sync `state.json` + plugin metadata/Skill, rewrite `sidecar.json` + `mcp_config.json` (+ `RefreshMcpServers`), and re-inject (run again to revert) |
| `uninstall` | `[--purge]` `[--target-dir <dir>]` `[--plugins-dir <dir>]` | Stop sidecar, remove `mcp_config.json`, CDP launchers, and AgyPrism default `argv.json` ports (`9222`/`9223`, preserving custom ports), restore UI, remove plugin |
| `version` | Aliases `--version`, `-v` | Print binary version |

- `sidecar` (from `sidecar.json`) and `mcp` (`agyprism mcp [--root <dir>] [--core-dir <dir>]`, from `mcp_config.json`) are managed automatically by Antigravity; do not run them manually.
- Source development helpers: `daemon --core-dir ./core` (live preview), `stage-plugin [--out] <dir> [--os <darwin|linux|windows>]` (stage static plugin metadata; `mcp_config.json` and `sidecar.json` are managed by Go during `install`/`update`/`rollback`), `bundle [--json]` (inspect compiled bundle); see [references/theme-authoring.md](references/theme-authoring.md).

## 7. Paths, rollback, and uninstall

- **Plugin dir**: `~/.gemini/config/plugins/agyprism` (`AGYPRISM_PLUGINS_DIR` / `--plugins-dir`) — holds `bin/`, `plugin.json`, `mcp_config.json`, `skills/agyprism/`, `sidecars/agyprism/sidecar.json`. Plugin CLI: `agy plugin list | enable agyprism | disable agyprism`.
- **Data dir**: `~/.gemini/antigravity/plugin_data/agyprism` (`${PLUGIN_DATA}` / `--target-dir`, auto-migrated from legacy `~/.gemini/antigravity/agyprism`) — holds `user/{config.json,custom.css,custom.js,i18n.override.json,themes/<id>/}`, `state.json`, `logs/sidecar.log`, `run/`.
- **Rollback**: run `AGY rollback` (or **Studio → 设置**) to swap `<binary>` with `<binary>.prev`, swap `version`/`prevVersion` in `state.json`, rewrite `sidecar.json` and `mcp_config.json`, call `RefreshMcpServers`, and resync plugin metadata and Skill via the restored binary.
- **Uninstall**: run `AGY uninstall` to restore UI in memory (`--disable`), remove plugin, launchers, `argv.json` entries, `logs/`, `run/`, `state.json`, `RuntimeDir()`, and host `sidecar_data/agyprism` while keeping only `<data>/user/`; pass `--purge` to delete `<data>` (including `user/`) and any legacy `~/.gemini/antigravity/agyprism` directory as well.

## 8. Security

- **MCP App Studio** (`agyprism mcp`) communicates strictly over local stdio JSON-RPC managed by Antigravity (no listening socket; opaque-origin iframe with no cookies or storage).
- **Sidecar Web UI** (`/` Telemetry `AUX_PANE`) binds strictly to `127.0.0.1` with constant-time token/Cookie authentication and strict CSP.
- `install` never mutates original shortcuts or `argv.json` by default; users explicitly create a dedicated AgyPrism shortcut with ephemeral `--remote-debugging-port=0` from Studio Settings (or `--with-launcher`) and/or opt into guarded cold-start `autoRelaunch` (default `false`; reopens once per cold start/update and backs off for an hour if a relaunch was never confirmed; `--legacy-argv` optionally enables `9222`/`9223` in `argv.json`). An ephemeral lease watchdog automatically tears down injected UI and private `localStorage` keys if the plugin is disabled or removed in Antigravity.
- `autoUpdate` defaults to `false` (no background network calls); updates only download from official GitHub Releases over HTTPS with SHA-256 verification.
- `user/custom.js` (Host) and `user/themes/<id>/hook.js` (**both Host and Studio WebGL2 preview**) run only when `modules.customJs` is enabled; drop-in themes also reject symlinks, files > 2 MB, `@import`, `:has()`, `</style`, reserved framework/host CSS property declarations, and protocol-relative (`//`) or non-`data:` URI schemes across all theme CSS files, manifest preview slots, and every `palette.json` CSS value slot. Use `AGY verify --safe-mode` to bypass `<data>/user/` and recover. Full details: [references/troubleshooting.md](references/troubleshooting.md).
