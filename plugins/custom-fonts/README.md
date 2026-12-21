# `@lystran/bb-plugin-custom-fonts`

Customize BB's **Interface**, **Code & Diffs**, **Terminal**, and **Serif** typography from **Settings -> Plugins -> Custom Fonts** with live specimen previews, fallback font stacks, and client-local persistence.

## Features

- **Four typography roles**:
  - **Interface (`--font-sans`, `--diffs-header-font-family`)**: Font stack, relative scale across `--text-2xs`..`--text-2xl`, shifted `--font-weight-*` hierarchy, `--leading-*` line height, `--tracking-*` letter spacing, font style, plus an iOS coarse-pointer composer zoom guard.
  - **Code & Diffs (`--font-mono`, `--diffs-font-family`)**: Font stack, font size, weight, line height, letter spacing, style, and ligatures (`liga`, `calt`) across inline code, fenced blocks, and `@pierre/diffs` diff/source viewers (`--diffs-font-size`, `--diffs-line-height`, `--diffs-font-features`), while leaving KaTeX math untouched.
  - **Terminal (`--font-terminal`)**: Official BB terminal font family stack supporting Nerd Fonts and CJK fallbacks.
  - **Serif (`--font-serif`)**: Font stack, size, weight, line height, letter spacing, and style for `.font-serif` surfaces.
- **Direct local font search & inline autocomplete**: Automatically loads installed system fonts on BB desktop / `localhost` (macOS AppKit, Linux `fc-list`, Windows `InstalledFontCollection`) with zero permission prompts, and supports browser `window.queryLocalFonts()` for remote clients. Type directly into any font input to filter installed fonts, presets, and generics in real time with `↑`/`↓`/`Enter`/`Tab` completion — including per-segment completion for comma-separated fallback stacks (e.g. `Maple Mono NF, Ping` -> `PingFang SC`).
- **Live preview & multi-tab sync**: Draft edits preview immediately and revert cleanly on Discard or unmount. Saved preferences stay local to each client (`localStorage`, scoped by plugin ID) and sync across open tabs via `BroadcastChannel` with conflict protection.
- **Theme-aware baselines**: Watches both `<html>` theme/mode attributes and `<style id="bb-app-theme">` palette updates so relative scaling stays accurate when switching BB themes.

## Terminal Font Behavior

BB `0.52.0` reads `--font-terminal` when creating a terminal and when the active theme or light/dark mode changes:

- Newly opened terminals immediately use your saved `--font-terminal` stack.
- Already-open terminals pick up changes after reopening or toggling theme/mode.
- Terminal font size, weight, and line height are currently fixed in BB core and are intentionally not overridden with fragile internal hooks.

## Installation

Install from the local repository during development:

```bash
bb plugin install ./plugins/custom-fonts --yes
bb plugin dev ./plugins/custom-fonts
```

Or install from npm once published:

```bash
bb plugin install npm:@lystran/bb-plugin-custom-fonts
```

## Development & Verification

From the repository root:

```bash
pnpm install
pnpm --filter @lystran/bb-plugin-custom-fonts test
pnpm run verify
```
