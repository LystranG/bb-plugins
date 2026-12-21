## Overview

Custom Fonts adds a dedicated **Custom Fonts** section under **Settings -> Plugins -> Custom Fonts** so you can customize BB's interface, code and diff viewer, integrated terminal, and serif typography directly from the app with live previews.

## Features

- Configure **Interface**, **Code & Diffs**, **Terminal**, and **Serif** roles independently, or inherit any property from your active BB theme.
- Support custom multi-font fallback stacks (for example, combining a Nerd Font or monospace family with a CJK fallback such as `PingFang SC`).
- Tune font size, weight, line height, letter spacing, font style, and coding ligatures (`liga`, `calt`) while preserving BB's relative text-size and weight hierarchy.
- Apply code typography consistently across inline code, fenced code blocks, and BB's `@pierre/diffs` diff and source viewers (`--diffs-font-family`, `--diffs-header-font-family`, `--diffs-font-features`, `--diffs-font-size`, and `--diffs-line-height`) without breaking KaTeX math.
- Configure BB's integrated terminal font stack through the official `--font-terminal` CSS custom property (no fragile internal hooks).
- Search and autocomplete locally installed fonts directly inside each font input (with keyboard navigation and comma-separated fallback segment completion). Automatically enumerates local OS fonts on BB desktop/localhost and supports the browser Local Font Access API (`window.queryLocalFonts()`) for remote browsers, alongside curated presets and CSS generic families.
- Live draft preview with Save, Discard, per-role Reset, global Reset, and per-client `localStorage` persistence synced across open tabs and windows.

## Terminal Font Notes

BB applies `--font-terminal` when opening a new terminal and whenever you switch themes or light/dark mode. Already-open terminals pick up changes after reopening or toggling theme/mode. Terminal font size, weight, and line height are currently fixed by BB core and not exposed via CSS custom properties.

## Requirements

- BB `>= 0.52.0`.
- Optional: a Chromium-based browser or BB desktop window for one-click local font discovery; browsers without the Local Font Access API can still choose presets or enter installed font names manually.
