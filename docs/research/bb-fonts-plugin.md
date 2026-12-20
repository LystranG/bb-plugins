# BB Fonts Plugin — Primary-Source Technical Research

> **Status:** Read-only research complete (no plugin code implemented yet)  
> **Date:** 2026-12-20  
> **Sources inspected:**
> - Reference repo: [`gtramontina/bb-plugin-fonts`](https://github.com/gtramontina/bb-plugin-fonts) (`main` at commit `729d1f41`, PR #14/#15)
> - Workspace BB app: `bb-app@0.52.0` (`node_modules/.pnpm/bb-app@0.52.0/node_modules/bb-app/app/dist/assets/*`, `dist/bb-app.js`, `dist/bb-server.js`)
> - Workspace SDK: `@get-bb/plugin-sdk@0.6.255` (`bundled-types/bb-plugin-sdk-app.d.ts`, `bundled-types/bb-plugin-sdk.d.ts`)
> - Installed BB skills: `bb-cli/references/theming.md`, `bb-plugin-authoring/references/*`, `beautiful-chat/SKILL.md`
> - Monorepo conventions: `AGENTS.md`, `.bb/plugins.json`, `plugins/worktrunk/package.json`, `plugins/worktrunk/app.tsx`

---

## Executive Summary

1. **Terminal font family is officially supported in BB 0.52.0 via `--font-terminal`**, but **only** for newly opened terminals and when BB's active theme or light/dark mode updates. BB's `ThreadTerminalView` reads `--font-terminal` via `getComputedStyle(document.documentElement)` when constructing `@xterm/xterm` and inside a `useEffect` keyed on `[resolvedColorMode, themeVersion]`.
2. **Terminal `fontSize`, `fontWeight`, `fontWeightBold`, `lineHeight`, and `letterSpacing` are NOT officially configurable from CSS or the Plugin SDK in BB 0.52.0.** BB hardcodes `fontSize: 12` in `new Terminal(...)` and leaves `fontWeight`, `fontWeightBold`, `lineHeight`, and `letterSpacing` at xterm defaults (`"normal"`, `"bold"`, `1`, `0`). BB also omits `@xterm/addon-ligatures` and `@xterm/addon-canvas` (it uses `WebglAddon` with DOM renderer fallback on error/context loss).
3. **Full live terminal font tuning (size/weight/line-height/live reflow) requires either an upstream BB core enhancement or a fragile React Fiber hack** inside a trusted content script (walking `__reactFiber$` from `.xterm` to reach `U.current` / `Terminal` and `we.current` / `refit`, because xterm does not call `fitAddon.fit()` or notify the PTY backend via `sendResize(cols, rows)` on option changes). We should **not** ship React Fiber hooking as the default without explicit user opt-in; instead, ship reliable `--font-terminal` family support cleanly as the baseline and evaluate an optional/experimental toggle vs. waiting on BB core.
4. **BB's diff and source viewers (`@pierre/diffs`) are NOT automatically styled by `--font-mono` or `--font-sans`**, contrary to `theming.md`. `bb-app@0.52.0` maps diff colors (`--diffs-light-bg`, `--diffs-dark-bg`, etc.) but does **not** map `--diffs-font-family`, `--diffs-header-font-family`, or `--diffs-font-features`. Worse, `BbDiff` and `BbSourceCode` set **inline** `style={{ "--diffs-font-size": "12px", "--diffs-line-height": "18px" }}` on their wrappers, shadowing `:root` overrides. Our plugin can fix font family and ligatures cleanly via `--diffs-font-family`, `--diffs-header-font-family`, and `--diffs-font-features`, and must account for virtual-scroll `lineHeight: 18` before overriding `--diffs-line-height`.
5. **Reference plugin `gtramontina/bb-plugin-fonts` is a clean client-local blueprint, but has key gaps and bugs**: it targets `bb-app@0.39.0` / `@get-bb/plugin-sdk@0.4.87`, never sets `--font-terminal` or `--diffs-font-*`, misses BB palette switches (its `MutationObserver` only watches `class`, `data-theme`, `data-color-mode` on `<html>`, not `<style id="bb-app-theme">` text changes), hardcodes its `localStorage` key instead of calling `experimental_usePluginId()`, and uses custom CSS instead of BB's `@bb/settings-section` primitives.

---

## 1. Reference Plugin Teardown: `gtramontina/bb-plugin-fonts`

### Repository Overview
- **Metadata:** MIT-licensed, `version: "0.2.0"`, created `2026-08-20`, last push `2026-11-13` (last feature commit `729d1f41` on `2026-09-15`, PR #14 "Remote browser support and mobile font menu fixes"; open PR #15 "Prevent iOS composer focus zoom" addresses coarse-pointer focus zoom when UI font size < 16px).
- **Manifest (`package.json`):**
  - `"name": "bb-plugin-fonts"` (unscoped; not Marketplace monorepo format).
  - `"engines": { "bb": ">=0.39", "bbPluginSdk": ">=0.4.8" }`.
  - `"bb": { "name": "Fonts", "branding": { "icon": "./assets/icon.svg" }, "server": "./server.ts", "app": "./app.tsx" }`.
  - `"dependencies": {}` (zero runtime deps; no Zod).
  - `"devDependencies"`: `@get-bb/plugin-sdk: "0.4.87"`, `bb-app: "0.39.0"`, `react: "19.2.8"`, `@radix-ui/react-*`, `typescript: "7.0.2"`, `vitest: "4.1.10"`.
  - Uses npm (`package-lock.json`) and `NODE_OPTIONS=--no-experimental-webstorage vitest run`.
- **Backend (`server.ts`):** Minimal no-op factory that only logs `"loaded; typography preferences stay on each client"`.

### How It Registers UI & Persists Settings
- `app.tsx` registers two surfaces in `definePluginApp`:
  1. `app.contentScripts.register({ id: "typography-client", mount({ signal }) { return startTypographyClient(signal); } })` — injects and manages a dynamic `<style data-bb-fonts="">` element in `document.head` for the whole app shell.
  2. `app.slots.settingsSection({ id: "font-settings", title: "Fonts", component: FontsSettings })` — renders inside **Settings → Plugins → Fonts**.
- **Persistence (`client-store.ts`):**
  - Strictly **client-local** `localStorage` (nothing sent to the BB server):
    - Config: `"bb-plugin-fonts:config:v2"` (migrates from `"bb-plugin-fonts:config:v1"`).
    - Font catalog cache: `"bb-plugin-fonts:catalog:v1"`.
    - Per-tab writer ID: `sessionStorage` key `"bb-plugin-fonts:writer:v1"`.
  - Cross-window/tab sync via `new BroadcastChannel("bb-plugin-fonts:v2")` plus `window.addEventListener("storage", ...)`.
  - Versioned config with monotonic `revision` (`Math.max(saved.revision + 1, Date.now())`) and `writer` tie-breaking. If another window saves while the current window has a dirty draft, it keeps the draft intact and displays a conflict banner ("Newer settings were saved in another window").
  - Explicit **Save settings** / **Discard** / **Reset all to theme defaults** workflow with live preview on draft changes and automatic `revertPreview()` on unmount.

### How It Discovers Fonts (`font-discovery.ts`)
- Calls Chromium's **Local Font Access API** (`window.queryLocalFonts()`) **only** after an explicit user click ("Load installed fonts" on Electron desktop, "Allow font access" in browsers).
- Checks `window.isSecureContext` and `typeof window.queryLocalFonts === "function"`; classifies errors into `"available" | "unsupported" | "insecure" | "denied" | "blocked" | "failed"`.
- Watches `navigator.permissions.query({ name: "local-fonts" })` for permission revocation; clears cached catalog when denied/prompted while keeping selected font names.
- Normalizes font records in `domain.ts`: trims family names, drops hidden names starting with `"."`, deduplicates case-insensitively, sorts by locale, keeps style variants for context.
- Always exposes 7 unquoted CSS generic families (`system-ui`, `sans-serif`, `serif`, `monospace`, `ui-sans-serif`, `ui-serif`, `ui-monospace`) and supports manual family-name entry (single family name only, emitted via `JSON.stringify(family)` to prevent CSS injection).
- Search ranks `exact → prefix → word-prefix → substring` with a shared cap of 50 visible results.

### How It Applies UI, Code, and Serif Fonts (`client-typography.ts`, `domain.ts`)
- Creates `<style data-bb-fonts="">` in `document.head`.
- Before computing overrides, temporarily clears `styleElement.textContent = ""` to sample the underlying active theme's computed CSS custom properties (`ROOT_TOKENS`) and measures `--text-sm` + `--text-sm--line-height` via a hidden `<span>`.
- Emits `:root { ... !important }` overrides for:
  - Font families: `--font-sans`, `--font-mono`, `--font-serif` (each suffixed with generic fallback `sans-serif`, `monospace`, or `serif`).
  - Relative Interface scale (preserving BB's hierarchy when UI base size/weight/line-height/tracking changes):
    - `--text-xs`, `--text-sm`, `--text-base`, `--text-lg`, `--text-xl` scaled proportionally relative to theme `--text-sm`.
    - `--font-weight-light`, `--font-weight-normal`, `--font-weight-medium`, `--font-weight-semibold` offset relative to theme `--font-weight-normal` (clamped 100–900).
    - `--text-*--line-height` and `--leading-tight|snug|normal|relaxed` scaled via `calc((...) * scale)`.
    - `--tracking-tight|normal|wide|wider|widest` shifted via `calc((...) + offset)`.
- Emits element rules:
  - `body,button,input,textarea,select{font-style:... !important}` (when UI style is set).
  - `code,pre,kbd,samp,.font-mono,[class*="font-mono"]{... !important}` (for Code size/weight/style/line-height/letter-spacing).
  - `.font-serif,[class*="font-serif"]{... !important}` (for Serif).
- Its own `app.css` locks `.fonts-settings` to a hardcoded UI font (`Inter, system-ui, ... !important`) so users cannot accidentally break the settings page while experimenting.

### Why It Does NOT Support Terminal Fonts — Plus Other Bugs & Outdated Patterns
| Issue | Evidence in `gtramontina/bb-plugin-fonts` | Impact |
| --- | --- | --- |
| **No terminal font support** | `ROOT_FONT_TOKENS` only contains `--font-sans`, `--font-mono`, `--font-serif`. Neither `domain.ts` nor `app.css` mentions `--font-terminal` or `xterm`. `README.md` explicitly states: *"canvas terminals... may retain their own typography."* (It also targets `bb-app@0.39.0`.) | Integrated terminal ignores all settings in the plugin. |
| **Palette-switch observer blind spot** | `MutationObserver` in `client-runtime.ts` only watches `document.documentElement` attributes `["class", "data-theme", "data-color-mode"]`. | Switching between BB palettes within the same light/dark mode mutates `<style id="bb-app-theme">` text content without changing `<html>` attributes, so `TypographyController` does **not** recompute relative theme baselines on palette switch. |
| **No `@pierre/diffs` overrides** | Never sets `--diffs-font-family`, `--diffs-header-font-family`, `--diffs-font-features`, `--diffs-font-size`, or `--diffs-line-height`. | Diffs and source viewers keep `@pierre/diffs` fallback monospace/header fonts and fixed `12px`/`18px` sizing regardless of Code settings. |
| **No ligatures control** | Never exposes `font-feature-settings` / `--default-mono-font-feature-settings` / `--diffs-font-features`. | Cannot toggle coding ligatures cleanly. |
| **Hardcoded `localStorage` keys** | Uses `"bb-plugin-fonts:config:v2"` / `"bb-plugin-fonts:catalog:v1"` instead of scoping by `experimental_usePluginId()`. | Violates current BB SDK guidance: *"Key anything kept outside bb's plugin storage with it so a copy published under another package name does not share the original's state."* |
| **Self-contained font stack only** | Rejects arbitrary CSS stacks (`"JetBrains Mono", "PingFang SC"`), only allows a single family name + auto fallback. | Power users cannot define custom CJK/symbol/Nerd Font fallback chains. |
| **iOS composer focus zoom** | Open PR #15 works around coarse-pointer focus zoom when UI size < 16px by forcing `max(16px, 1em)` on the prompt contenteditable. | Setting small UI sizes on iPhone/iPad triggers Safari auto-zoom on composer focus unless guarded. |
| **Outdated SDK / UI patterns** | Targets `@get-bb/plugin-sdk@0.4.87`, `bb-app@0.39.0`, npm lockfile; hand-rolls CSS and Radix imports instead of BB's `@bb/settings-section` primitives and Tailwind v4 theme tokens. | Needs modernization to fit `bb-plugins` monorepo (`@get-bb/plugin-sdk@0.6.255`, `bb-app@0.52.0`, pnpm, Biome, Vitest harnesses). |
| **Coarse-pointer text scale mismatch** | Reads `:root` `--text-sm` once, ignores `--text-2xs` and `--text-2xl`. | Smaller/larger tokens can drift out of proportion on desktop and mobile (`pointer: coarse`). |

---

## 2. Deep-Dive: BB Terminal Rendering & Font Mechanism (`bb-app@0.52.0`)

### Terminal Engine & Addons
Inspected directly in `node_modules/.pnpm/bb-app@0.52.0/node_modules/bb-app/app/dist/assets/`:
- **Engine:** `@xterm/xterm` (`xterm-CC0165C8.js`).
- **Bundled addons:**
  - `addon-fit-AsM4MiyI.js` (`FitAddon`)
  - `addon-web-links-Cnjqsjdf.js` (`WebLinksAddon`)
  - `addon-unicode11-BaB4bn91.js` (`Unicode11Addon`, `activeVersion = "11"`)
  - `addon-search-SXYiTDkH.js` (`SearchAddon`)
  - `addon-webgl-cswgnZVM.js` (`WebglAddon`) — loaded dynamically and wrapped in `Ne(terminal, () => new WebglAddon())`, which attaches `onContextLoss` to dispose the WebGL addon and fall back to xterm's default DOM renderer.
- **NOT bundled:** `@xterm/addon-ligatures` and `@xterm/addon-canvas` are absent from `bb-app@0.52.0`. Consequently, the integrated terminal **does not support programming ligatures** in WebGL mode out of the box (WebGL renders glyphs individually into an offscreen 2D canvas texture atlas).

### How BB Creates and Updates Terminal Instances (`ThreadTerminalView-C-XxjxC2.js`)
Key minified functions extracted directly from `ThreadTerminalView-C-XxjxC2.js`:

```js
// Default fallback stack & CSS variable name
const DEFAULT_TERMINAL_FONT =
  `"JetBrainsMono Nerd Font Mono", "MesloLGS NF", "Symbols Nerd Font Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace`;
const TERMINAL_FONT_VAR = "--font-terminal";

// Read font family from :root computed style
function readTerminalFontFamily() {
  if (typeof document === "undefined") return DEFAULT_TERMINAL_FONT;
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue("--font-terminal")
      ?.trim() || DEFAULT_TERMINAL_FONT
  );
}

// Terminal instantiation (note hardcoded fontSize: 12)
terminal = new Terminal({
  allowProposedApi: true,
  convertEol: true,
  cursorBlink: true,
  fontFamily: readTerminalFontFamily(),
  fontSize: 12,
  linkHandler,
  scrollback: 10000,
  theme: resolveTerminalTheme(), // reads --sidebar, --foreground, --muted, --ansi-0..15
});
```

And the exact update lifecycle:
1. **Mount:** Stores `terminal` in a private React ref (`U.current = A`, `T.current = A`). It is **not** attached to `window`, `element.dataset`, or any global registry.
2. **Fit & PTY resize:** Creates a debounced `refit` (`we.current = ve`) calling `fitAddon.fit(); socket.sendResize(terminal.cols, terminal.rows)`, driven by a `ResizeObserver` on the container div (`ref={ce}`).
3. **Webfont load listener (`Ke(document.fonts, ...)`):** Listens to `document.fonts` `"loadingdone"` and `document.fonts.ready`. When triggered, calls:
   ```js
   function forceFontRefresh(terminal) {
     const current = terminal.options.fontFamily;
     terminal.options.fontFamily = `${current} `;
     terminal.options.fontFamily = current;
     terminal.clearTextureAtlas();
     terminal.refresh(0, terminal.rows - 1);
   }
   ```
   followed by `refit()`. **Note:** this helper does **not** re-read `--font-terminal` — it only busts the texture atlas for the *already-assigned* `terminal.options.fontFamily`.
4. **Theme/mode update effect (`useEffect(an, [Oe, ke])`):**
   - `Oe = Gpe()` (imported as `st as A` from `index-Bc0qCFke.js`): resolved color mode (`"light" | "dark"`), toggled via `document.documentElement.classList.toggle("dark", mode === "dark")`.
   - `ke = hme()` (imported as `X as h` from `index-Bc0qCFke.js`): BB's internal theme-version counter `BZ`, incremented **only** inside BB's `<style id="bb-app-theme">` updater `GZ()`.
   - When either changes, BB executes:
     ```js
     if (terminal.options.fontFamily !== nextFontFamily) {
       terminal.options.fontFamily = nextFontFamily;
       refitRef.current?.();
     }
     terminal.options.theme = resolveTerminalTheme();
     ```
5. **No core terminal font settings:** Inspecting `appSettingsSchema` (`mr` in `index-Bc0qCFke.js`) and `bb-plugin-sdk.d.ts` confirms the only terminal-related setting in BB core is `terminalCopyOnSelect: boolean`. There are no `terminalFont*`, `codeFont*`, or `uiFont*` settings.

### What xterm Does When Font Options Change (`xterm-CC0165C8.js` & `addon-webgl-cswgnZVM.js`)
- `xterm`'s `options` defaults are `fontFamily: "monospace"`, `fontSize: 15`, `fontWeight: "normal"`, `fontWeightBold: "bold"`, `lineHeight: 1`, `letterSpacing: 0`.
- Validated option constraints in xterm:
  - `fontWeight` / `fontWeightBold`: number `1..1000` or CSS keyword (`"normal"`, `"bold"`, `"100"`..`"900"`).
  - `lineHeight`: must be `>= 1` (throws `Error("lineHeight cannot be less than 1")` otherwise!).
- Internal reactive hooks:
  - `onMultipleOptionChange(["fontFamily", "fontSize"], () => charSizeService.measure())`.
  - `onMultipleOptionChange(["drawBoldTextInBrightColors", "letterSpacing", "lineHeight", "fontFamily", "fontSize", "fontWeight", "fontWeightBold", "minimumContrastRatio", "rescaleOverlappingGlyphs"], () => { clearTextureAtlas(); fullRefresh(); })`.
- `addon-webgl` renders glyphs onto an offscreen 2D canvas using:
  ```js
  this._tmpCtx.font = `${italic ? "italic" : ""} ${bold ? config.fontWeightBold : config.fontWeight} ${config.fontSize * config.devicePixelRatio}px ${config.fontFamily}`;
  ```
- **Crucial missing step:** Changing xterm font options does **NOT** automatically call `fitAddon.fit()` or `socket.sendResize(cols, rows)`. Without refitting and sending resize, changing `fontSize` / `lineHeight` / `letterSpacing` causes clipping or unused space and desynchronizes PTY dimensions for full-screen TUIs (`vim`, `htop`, `claude`).

### Feasibility Matrix: Every Terminal Font Mechanism

| Mechanism | `fontFamily` | `fontSize` / `weight` / `bold` / `lineHeight` / `letterSpacing` | Live Open Terminals | Newly Opened Terminals | Fragility & Edge Cases | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **1. Official CSS var `--font-terminal`** (injected via content script `<style>`) | **Yes** | **No** (`fontSize: 12` hardcoded; others unset) | **No** until theme/mode toggle or remount (`useEffect` depends on `[resolvedColorMode, BZ]`) | **Yes** (`readTerminalFontFamily()` runs at mount) | Zero private-internal coupling; works identically in Electron, web, and remote BB. Note: switching BB themes applies `--font-terminal` live automatically! | **Recommended baseline** |
| **2. Official SDK / `bb.settings` / `bb.sdk.themes`** | **No** (no plugin API to mutate `bb.appTheme` or terminal options) | **No** | **No** | **No** | Does not exist in `@get-bb/plugin-sdk@0.6.255`. | Not available |
| **3. `document.fonts` `"loadingdone"` synthetic event** | **No** (re-applies existing `terminal.options.fontFamily`, does not re-read `--font-terminal`) | **No** | Atlas refresh only (useful after loading a new `@font-face` whose family name is already set) | N/A | Does not pick up changed CSS var. | Only useful as a helper after webfont load |
| **4. Trusted content script + React Fiber traversal** (walk `__reactFiber$` from `.xterm` parent to `ThreadTerminalView` hook refs `U.current` & `we.current`) | **Yes** | **Yes** (direct mutation of `terminal.options.*`, `clearTextureAtlas()`, `refresh()`, and invoking `refit`) | **Yes** (if refit callback is also located and invoked) | **Yes** (via `MutationObserver` on `.xterm` insertion) | **High fragility:** relies on undocumented React internals (`__reactFiber$`, minified hook linked list order); React/BB updates can break silently. Finding `we.current` (zero-arg function) reliably is brittle; without it, `fitAddon.fit()` + PTY `sendResize` won't run. A 1px CSS width nudge hack to trigger `ResizeObserver` causes visible flicker. | **Experimental opt-in only** (not recommended as default) |
| **5. `CanvasRenderingContext2D.prototype.font` / CSS `transform` on `.xterm`** | Broken | Broken | Broken | Broken | Desynchronizes rendered glyphs from `_charSizeService` cell grid, selection, cursor, and mouse hit-testing; ignores DOM fallback renderer. | **Reject** |
| **6. Upstream BB Core fix** (e.g., `--font-terminal-size`, `--font-terminal-weight`, `--font-terminal-weight-bold`, `--font-terminal-line-height`, `--font-terminal-letter-spacing` + observer/event or `generalSettings`) | **Yes** | **Yes** | **Yes** | **Yes** | Requires PR/change in `get-bb/bb` (`ThreadTerminalView` reads vars on mount + theme/var change, validates bounds like `lineHeight >= 1`, calls `refit()`). | **Best long-term fix** |

---

## 3. BB UI Font, Code Font, & Styling Architecture (`bb-app@0.52.0`)

### Core CSS Custom Properties (`index-oK4R9H4p.css` & `theming.md`)

| Token | Default in `bb-app@0.52.0` | Scope / Notes |
| --- | --- | --- |
| `--font-sans` | `"Inter Variable", Inter, sans-serif` | Primary UI font (`body { font-family: var(--font-sans) }`). Inter Variable (weights 100–900, `.woff2`) is bundled locally. |
| `--font-serif` | `Georgia, serif` | Serif prose / `.font-serif`. |
| `--font-mono` | `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace` | Mapped via `--default-mono-font-family: var(--font-mono)` to `code, kbd, samp, pre`, `.font-mono`, inline code, markdown code blocks. |
| `--font-terminal` | `"JetBrainsMono Nerd Font Mono", "MesloLGS NF", "Symbols Nerd Font Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace` | Integrated `@xterm/xterm` terminal font family (independent of `--font-mono`). Set in `:root, .light` (NOT overridden in `.dark`). |
| `--default-mono-font-feature-settings` | `normal` (fallback) | Used by Tailwind preflight on `code, kbd, samp, pre`. Setting `"liga" 1, "calt" 1` or `"liga" 0, "calt" 0` toggles ligatures for non-Shadow-DOM code. |
| `--text-2xs` .. `--text-2xl` | Desktop: `2xs: .625rem`, `xs: .75rem`, `sm: .8125rem` (13px), `base: .9375rem` (15px), `lg: 1.125rem`, `xl: 1.25rem`, `2xl: 1.5rem` | Overridden inside `@media (pointer: coarse)` (`2xs: .6875rem`, `xs: .875rem`, `sm: .9375rem`, `base: 1rem`)! Note: `bb-app` desktop `--text-sm` is **13px** (`0.8125rem`), NOT 14px. |
| `--font-weight-*` | `thin: 100` .. `light: 300`, `normal: 400`, `medium: 500`, `semibold: 600`, `bold: 700` .. `black: 900` | Relative offset should preserve hierarchy across all weights. |
| `--leading-*` | `tight: 1.25`, `snug: 1.375`, `normal: 1.5`, `relaxed: 1.625`, `loose: 2` | Plus `--text-*--line-height` tokens. |
| `--tracking-*` | `tighter: -.05em`, `tight: -.025em`, `normal: 0em`, `wide: .025em`, `wider: .05em`, `widest: .1em` | Letter spacing tokens. |

### Critical Code-Rendering Surfaces
1. **Inline code & Markdown code blocks (`index-oK4R9H4p.css`, `thread-detail-DZqXX2zZ.css`):**
   - `code, kbd, samp, pre` inherits `--default-mono-font-family` (`var(--font-mono)`) and `--default-mono-font-feature-settings`.
   - Syntax highlighting tokens live under `.bb-code-highlight` (`--sh-*` variables, colors only — inherits font from parent).
   - `markdown-katex-Bv5fr4tV.css` ships its own KaTeX `@font-face` rules for math — do **not** override KaTeX elements with `!important`.
2. **Diff & Source Viewers (`@pierre/diffs` in `dist-ClqFGThT.js`, `BbDiff-Be0J21F0.js`, `BbSourceCode-WSGEYDGN.js`):**
   - `@pierre/diffs` renders inside Shadow DOM and defines:
     - `--diffs-font-family` (fallback: `"SF Mono", Monaco, Consolas, "Ubuntu Mono", "Liberation Mono", "Courier New", monospace`)
     - `--diffs-header-font-family` (fallback: `system-ui, -apple-system, ...`)
     - `--diffs-font-size` (default `13px`)
     - `--diffs-line-height` (default `20px`)
     - `--diffs-font-features` (mapped to `font-feature-settings`)
   - **BB gap #1:** `index-oK4R9H4p.css` only sets `--diffs-light-bg`, `--diffs-light`, `--diffs-light-addition-color`, `--diffs-light-deletion-color` (and dark equivalents). It does **NOT** connect `--diffs-font-family` to `--font-mono`, `--diffs-header-font-family` to `--font-sans`, or `--diffs-font-features` to `--default-mono-font-feature-settings`.
     - Because CSS custom properties pierce Shadow DOM, our plugin **should** set `--diffs-font-family`, `--diffs-header-font-family`, and `--diffs-font-features` on `:root`!
   - **BB gap #2:** `BbDiff` sets inline `style={{ "--diffs-font-size": "12px", "--diffs-line-height": "18px" }}` on its wrapper `<div>`, and `BbSourceCode` sets inline `style={{ "--diffs-font-size": "12px", "--diffs-line-height": "18px", "--diffs-gap-block": "16px" }}` on `<div data-bb-source-code-line-number="...">`.
     - Plain `:root { --diffs-font-size: ... }` is shadowed by those inline styles.
     - Targeting `[style*="--diffs-font-size"]` with `!important` overrides them, **with one caveat:** `BbSourceCode` passes a hardcoded JS `lineHeight: 18` to `@pierre/diffs` hunk/virtualization metadata (`le = { hunkLineCount: 50, lineHeight: 18, diffHeaderHeight: 0, spacing: 16 }`), so large changes to `--diffs-line-height` should be tested against virtualized scrolling / line-number jump accuracy.
3. **Theme Style Element & Dark Mode Mechanics (`index-Bc0qCFke.js`):**
   - Light/dark mode toggles `.dark` on `document.documentElement`.
   - Active palette CSS (built-in or custom `theme.css`) lives in `<style id="bb-app-theme">` (`IZ = "bb-app-theme"`).
   - **Important:** When observing theme changes in our content script, observe **both** `document.documentElement` (`class` attribute) **and** `<style id="bb-app-theme">` (`childList` / `characterData`) — or `<head>` for when `#bb-app-theme` is created — so switching palettes within the same mode properly refreshes inherited theme defaults!
4. **Compatibility with `beautiful-chat` and Custom Themes:**
   - `beautiful-chat` (`SKILL.md`) is a CSS restyle targeting chat chrome (`form[data-promptbox]`, work rows, tool chips, code chips as hairline cards) using BB theme color tokens. It explicitly does not replace `--font-sans` or `--font-mono`, though it sets compact `12.5px` on work rows and styles inline code chips — using CSS variables + targeted overrides avoids conflicts.
   - Custom BB themes (`<bb-data-dir>/theme/<name>/theme.css`) are injected into `<style id="bb-app-theme">`. If our plugin appends its `<style>` after `#bb-app-theme` (and uses `!important` only where needed, e.g., inline-style overrides or specificity beats), user font choices remain independent of active themes. (Note: `theming.md` documents `--font-sans`, `--font-mono`, `--font-serif`, and `--font-terminal` as theme-settable, so users who configure a font in our plugin will intentionally override the theme's font.)
   - No `monaco` or `CodeMirror` editor bundles are actively used for source/diff rendering in `bb-app@0.52.0` (only two string references to `"monaco"` exist in `index-Bc0qCFke.js`).

---

## 4. BB Plugin SDK Capabilities (`@get-bb/plugin-sdk@0.6.255`)

### Settings & Navigation Surfaces
From `bundled-types/bb-plugin-sdk-app.d.ts` and `bb-plugin-authoring/references/frontend-core-slots.md`:

| Surface | API | Pros | Cons |
| --- | --- | --- | --- |
| **Plugin Settings Section** | `app.slots.settingsSection({ id, title?, description?, component })` | Native placement in **Settings → Plugins → Fonts**; auto-appears in settings sidebar; zero nav-rail clutter; works on desktop & mobile. `title`/`description` are host-rendered. | Max width fits standard Settings layout (no split-screen live app view unless using compact specimens). |
| **Dedicated Full Page (`navPanel`)** | `app.slots.navPanel({ id, title, icon, path, component, experimental_hideFromNavigation? })` | Full-bleed page at `/plugins/fonts/<path>/*`; can sit with BB's side panel (including Browser & Terminal tabs!). | Adds a permanent rail destination unless `experimental_hideFromNavigation: true` (in which case you still link to it from `settingsSection` via `useBbNavigate().toPluginPanel(...)`). |
| **Declarative Backend Settings** | `bb.settings.define(...)` | Host-rendered form, editable via `bb plugin config`, server-stored, validated with Zod (`experimental_schema`), synced across all clients. | Server-stored (shared across devices with different installed fonts!), only supports 5 primitive field types (`string`, `number`, `select`, `boolean`, `project`) — no searchable font picker or live specimen preview. |

**Recommendation:** Use **`app.slots.settingsSection`** as the primary settings UI (matching BB convention and `gtramontina/bb-plugin-fonts`), optionally with a compact "Open full preview page" link to a hidden `navPanel` only if users want a full-width playground with BB's live Terminal panel right beside it!

### Global CSS / Runtime Injection Lifecycle
- `app.contentScripts.register({ id, mount({ pluginId, generation, signal }) })`:
  - Full-trust, same-origin page code (not sandboxed); runs in every desktop window, browser tab, and remote client independently.
  - Host **aborts `signal`** and calls the returned disposer **exactly once** on hot-reload replacement, disable, stop, removal, or window teardown — zero overlap between generations.
  - **Static `app.css` lifetime caveat:** Imported `app.css` stays active while any slot, portal, OR content-script generation is mounted — so registering a content script keeps static styles alive too. Still, per SDK contract, dynamic app-shell CSS belongs in a `<style>` element created and removed by the content script's disposer.
  - Do **not** use `eval` / `Function` / arbitrary CSS strings. Generate validated CSS declarations from typed schema values.

### Live Preview Host Components
From `bb-plugin-authoring/references/frontend-components.md`:
- `experimental_SourceCode` (`{ content, path, overflow?, highlightedLines? }`) — renders BB's real `@pierre/diffs` source viewer with live syntax highlighting and code theme.
- `experimental_Diff` (`{ patch, path, view?, overflow?, showLineNumbers? }`) — renders BB's real `@pierre/diffs` diff viewer.
- Because both render BB's actual components (including Shadow DOM and inline styles!), our preview card will show **exact** fidelity for `--font-mono`, `--diffs-font-family`, `--diffs-font-features`, and any `--diffs-font-size` / `--diffs-line-height` override.

### Font Discovery Options Compared

| Approach | Desktop (Electron) | Remote Browser (BB Connect) | Pros | Cons |
| --- | --- | --- | --- | --- |
| **`window.queryLocalFonts()`** (Chromium Local Font Access API) | Supported in secure context after user click (no server roundtrip). | Supported on desktop Chromium over HTTPS/localhost; **unsupported** in Safari, Firefox, iOS/mobile WebView. | Lists exact fonts installed on the **viewing device**; privacy-preserving; no Node host binary required; permission-aware. | Requires explicit user gesture; unavailable on Safari/Firefox/mobile; `bb-app.js` does not show custom `local-fonts` permission handlers so Chromium defaults apply (worth live-testing in Electron BB app during implementation). |
| **Host-side OS enumeration (`host.ts`)** (e.g., `fc-list` / macOS `system_profiler` / CoreText / PowerShell) | Works without permission prompt; can expose font file metadata. | **Wrong machine!** Lists fonts on the **BB server host**, not the remote browser/laptop viewing BB. | Works even if Electron blocks `queryLocalFonts()`; no browser prompt. | Adds `host.ts` + `@get-bb/plugin-sdk` runtime dep + cross-platform shell maintenance; misleading in remote BB setups; fails on hostless/mobile clients. |
| **Curated presets + generic CSS families** | Always works. | Always works. | Zero permissions, instant UX, includes popular Nerd Fonts / coding fonts (`JetBrainsMono Nerd Font Mono`, `MesloLGS NF`, `Fira Code`, `Maple Mono`, `Geist Mono`, `Inter Variable`, etc.) and CSS generics (`system-ui`, `sans-serif`, `serif`, `monospace`, `ui-*`). | Doesn't know which ones are actually installed (mitigable with `document.fonts.check(...)`!). |
| **Custom font stack input** | Always works. | Always works. | Allows fallback chains (e.g. `"Maple Mono NF", "PingFang SC", monospace`). | Must sanitize/parse into quoted family list tokens rather than raw CSS injection. |
| **Web fonts (Google Fonts / custom `@font-face` URL)** | Works if online. | Works if online (same font across all devices!). | Solves cross-device font consistency and mobile/remote browsers without local installs. | Network/privacy consideration (external CDN requests); CSP check needed in Electron/BB; slow load FOUT until `document.fonts.ready` (though we can trigger `document.fonts` refresh for terminals!). |

**Recommendation:** Use **`window.queryLocalFonts()`** (gated on explicit click) + **curated presets & CSS generics** + **sanitized custom family/fallback input** as the primary discovery stack (zero `host.ts` needed, 100% browser-safe!). Optionally add Google Fonts / `@font-face` URL import later if desired by the user — check BB's CSP first.

### Monorepo Fit (`AGENTS.md` & `plugins/worktrunk/`)
- **Directory:** `plugins/fonts/` (lowercase kebab-case).
- **Package name:** `@lystran/bb-plugin-fonts` (BB derives plugin ID `fonts`).
- **Collection manifest:** Add `{ "name": "fonts", "source": "./plugins/fonts" }` to `.bb/plugins.json`.
- **Dependencies:**
  - `dependencies`: `{ "zod": "^4.0.0" }` (browser-safe schema validation; `@get-bb/plugin-sdk` stays in `devDependencies` as long as `server.ts` has no runtime SDK import and there is no `host.ts`!).
  - `devDependencies`: pinned `@get-bb/plugin-sdk: "0.6.255"`, `react`, `react-dom`, `@types/react*`, `vitest`, `jsdom`, `@testing-library/react`, `better-sqlite3` (if testing fake host), etc.
- **UI styling:** Tailwind CSS v4 utilities with BB theme tokens (`bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `border-border`, `text-destructive`), matching BB's settings visual language (no hardcoded `oklch(...)` colors).
- **Testing:** `vitest.config.ts` with `globalSetup: ["@get-bb/plugin-sdk/testing/vitest-global-setup"]`, `server.test.ts` with `experimental_scanPublicSdkOnly`, `app.test.tsx` under `jsdom` with `loadPluginApp` / `renderSlot`, plus unit tests for schema normalization, CSS plan generation, font discovery states, and content-script lifecycle/cleanup.
- **Marketplace metadata:** `bb.branding.icon` (local SVG icon or BB icon name), `PLUGIN_OVERVIEW.md` (`<=4000` chars, starts with `##`), `README.md`, valid `bbMarketplace.category` (verify live via `bb plugin publish --check --source npm --json ./plugins/fonts`).

---

## 5. Recommended Architecture & Plugin Design

### Minimal, Clean File Layout
```text
plugins/fonts/
├── package.json            # @lystran/bb-plugin-fonts (no host.ts needed!)
├── tsconfig.json
├── vitest.config.ts
├── PLUGIN_OVERVIEW.md
├── README.md
├── assets/icon.svg
├── contract.ts             # Zod schemas (browser-safe): config, role rules, presets, defaults
├── server.ts               # Minimal backend factory (optional bb.settings if server-sync chosen)
├── font-discovery.ts       # queryLocalFonts(), permission watch, error classification, presets
├── css-plan.ts             # Pure function: FontsConfig + theme snapshot -> CSS tokens & rules
├── client-store.ts         # Scoped localStorage (keyed by pluginId) + BroadcastChannel + migration
├── client-runtime.ts       # Content script mount/dispose, <style> injection, theme observer
├── app.tsx                 # definePluginApp: contentScript + settingsSection (+ optional preview)
├── components/             # Vendored/Tailwind UI: FontPicker, NumericField, SpecimenPreview
├── *.test.ts(x)            # Domain, CSS plan, discovery, runtime, server (SDK scan), app tests
```

### Proposed Configuration Schema (`contract.ts`, Zod)
Each role supports nullable fields (`null` = inherit from active BB theme):
- **`ui` (Interface):**
  - `families: string[] | null` (single family or fallback stack; sanitized, no raw CSS)
  - `size: number | null` (`10–24px`, step `0.5`, scales `--text-2xs`..`--text-2xl` proportionally relative to active `--text-sm`!)
  - `weight: number | null` (`100–900`, step `100`, offsets `--font-weight-light|normal|medium|semibold`)
  - `lineHeight: number | null` (`1.0–2.0`, step `0.01`, scales `--text-*--line-height` and `--leading-*`)
  - `letterSpacing: number | null` (`-0.10–0.20em`, step `0.005`, shifts `--tracking-*`)
  - `style: "normal" | "italic" | "oblique" | null`
  - Guard coarse pointers (`@media (pointer: coarse)`) so composer contenteditable never drops below `16px` (`max(16px, 1em)`) to prevent iOS focus zoom.
- **`code` (Inline code, code blocks, diffs, source viewer):**
  - `families: string[] | null` → sets `--font-mono` AND `--diffs-font-family`
  - `size: number | null` (`10–24px`, step `0.5`) → styles `code, pre, kbd, samp, .font-mono` AND optionally overrides `--diffs-font-size` inline style on `BbDiff`/`BbSourceCode`
  - `weight: number | null` (`100–900`, step `100`)
  - `lineHeight: number | null` (`1.0–2.0`, step `0.01`) → styles code blocks AND optionally `--diffs-line-height` (with virtualization warning note)
  - `letterSpacing: number | null` (`-0.10–0.20em`, step `0.005`)
  - `ligatures: "default" | "on" | "off"` → sets `--default-mono-font-feature-settings` AND `--diffs-font-features` (`"liga" 1, "calt" 1` vs `"liga" 0, "calt" 0`)
- **`terminal` (BB integrated `@xterm/xterm` terminal):**
  - `families: string[] | null` → sets `--font-terminal` (works natively on new terminals and theme/mode switches!)
  - *(Phase 1 honest UI disclosure)*: Clearly note that BB 0.52.0 reads `--font-terminal` on terminal creation and theme/mode switch, and hardcodes `fontSize: 12` (no CSS vars for size/weight/bold/line-height yet).
  - *(Optional Phase 2 / experimental, pending user decision)*: `size`, `weight`, `weightBold`, `lineHeight`, `letterSpacing` behind an explicit "Experimental live terminal override" toggle using React Fiber traversal (with runtime feature detection, safe no-op degradation on BB updates, and warning copy).
- **Header font in diffs (`--diffs-header-font-family`):** Automatically follows `ui.families` when set, so diff headers match the rest of BB's UI.
- **Keep Settings UI isolated from broken fonts:** Apply `--font-sans` safely on the plugin's own root container (or only lock when a user toggles "Safe UI mode"), so users can never render the Reset button unreadable.

### UX Highlights
- **Three clear sections / tabs:** **Interface**, **Code**, **Terminal** — each with:
  - Searchable **Font Picker** (Generic CSS → Curated Presets → Installed Local Fonts → Custom family/fallback entry)
  - Per-property inherit checkbox / badge showing `"Theme · <resolved value>"`
  - Numeric inputs with snap-to-step + keyboard support (accessible, no imprecise sliders)
  - Live **Specimen Preview**:
    - Interface: mini chat message + metadata + button row
    - Code: real `experimental_SourceCode` and/or `experimental_Diff` preview + inline code sentence (shows ligatures like `=> !== === -> >= <=`)
    - Terminal: monospace ANSI/Nerd Font mock block (and explicit hint about opening a new terminal or toggling theme for `--font-terminal` updates)
  - Per-role **Reset** + global **Reset all to theme defaults**
  - Explicit **Save** / **Discard** with live draft preview and revert-on-unmount (plus cross-window conflict notice if another tab saved newer settings).
- **Theme-change observer:** Watch **both** `document.documentElement` (`class` attribute) **and** `<style id="bb-app-theme">` (`childList` / `characterData`, attaching once `#bb-app-theme` exists in `<head>`), so switching palettes cleanly recomputes relative UI scale and theme-default readouts.
- **Scoped storage keys:** Key `localStorage`, `sessionStorage`, and `BroadcastChannel` by `experimental_usePluginId()`.

---

## 6. Risks, Trade-offs, & Open Decisions to Confirm Before Coding

### Technical Risks
1. **BB core terminal limitation (`bb-app@0.52.0`):** No official CSS variable or SDK API exists for terminal `fontSize`, `fontWeight`, `fontWeightBold`, `lineHeight`, `letterSpacing`, or live `--font-terminal` push to already-open terminals.
2. **React Fiber hook fragility:** If implemented as an experimental opt-in, any BB upgrade that refactors `ThreadTerminalView` or upgrades React can break instance discovery silently — and missing `refit()` leaves PTY `cols`/`rows` out of sync.
3. **`@pierre/diffs` virtual scroll height:** Overriding `--diffs-line-height` via `[style*="--diffs-font-size"]` changes visual line height while `BbSourceCode`'s JS virtualization assumes `lineHeight: 18`. Test long files carefully before enabling line-height overrides on diffs/source viewers.
4. **Electron `queryLocalFonts()` permission prompt:** While `bb-plugin-fonts` reports Electron desktop works after user action, `bb-app@0.52.0`'s `dist/bb-app.js` has no explicit `local-fonts` permission override; verify live inside BB desktop app during implementation.
5. **Cross-device font mismatch:** Installed fonts differ between macOS desktop, Linux/Windows browsers, and iOS. Server-synced font names may silently fall back on another device.
6. **iOS WebKit focus zoom:** Setting UI font size < 16px on coarse pointers triggers Safari focus zoom on BB's prompt contenteditable unless guarded by `max(16px, 1em)`.
7. **Ligatures in terminal:** `@xterm/addon-ligatures` is not bundled in `bb-app@0.52.0`; terminal ligatures cannot work via CSS alone.

### Open Decisions for the User
1. **Terminal strategy:**
   - **Option A (Recommended, clean):** Support official `--font-terminal` family only, with clear UI guidance (applies to new terminals & theme/mode switches), and consider filing an upstream feature request on `get-bb/bb` for `--font-terminal-size`, `--font-terminal-weight`, `--font-terminal-weight-bold`, `--font-terminal-line-height`.
   - **Option B (Hybrid):** Ship Option A as the safe default, plus an **opt-in experimental toggle** for live terminal `fontSize`/`weight`/`weightBold`/`lineHeight`/`letterSpacing` via React Fiber (acknowledging fragility on BB updates).
2. **Persistence scope:**
   - **Per-client (`localStorage`)** — matches `gtramontina/bb-plugin-fonts`; best when desktop and remote browsers have different installed fonts.
   - **Server-synced (`bb.settings` / `bb.storage.kv`)** — syncs preferences across all clients via BB server, editable with `bb plugin config`.
   - **Hybrid** — server default profile with optional per-client override.
3. **Font source scope for v1:**
   - Local fonts (`queryLocalFonts()`) + curated presets + generic families + custom fallback stack (recommended), **or** also include Google Fonts / custom `@font-face` URL loader in v1 (needs CSP check).
4. **Diff/source viewer sizing override:**
   - Override `--diffs-font-family`, `--diffs-header-font-family`, and `--diffs-font-features` only (zero scroll-math risk), **or** also override inline `--diffs-font-size` / `--diffs-line-height` (full visual consistency, needs long-file scroll verification).
5. **UI surface:**
   - `settingsSection` only (Settings → Plugins → Fonts, matching BB convention), **or** also add a dedicated `navPanel` (hidden from rail, opened from Settings) for a full-width live playground.
6. **Serif role:**
   - Include a 3rd/4th **Serif** role (like `gtramontina/bb-plugin-fonts`), or focus strictly on **UI**, **Code**, and **Terminal** for a simpler UI.
