# @lystran/bb-plugin-fonts

## 0.2.0

### Minor Changes

- f64b124: - Add the Fonts plugin with a dedicated **Settings -> Plugins -> Fonts** section to customize Interface, Code & Diffs, Terminal (`--font-terminal`), and Serif typography with live specimen previews.
  - Override `@pierre/diffs` diff and source viewer typography (`--diffs-font-family`, `--diffs-header-font-family`, `--diffs-font-features`, `--diffs-font-size`, `--diffs-line-height`) while preserving KaTeX math rendering and preventing iOS coarse-pointer composer zoom.
  - Support automatic local OS font enumeration on BB desktop/`localhost` (macOS AppKit, Linux `fc-list`, Windows `InstalledFontCollection`), browser `window.queryLocalFonts()` discovery, inline combobox search with comma-separated fallback stack autocomplete, and per-client `localStorage` + cross-tab `BroadcastChannel` sync.
