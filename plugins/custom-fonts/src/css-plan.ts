import { type FontsConfig, isGenericFontFamily } from "./contract";

export interface ThemeTypographyBaseline {
  fontSans: string;
  fontMono: string;
  fontTerminal: string;
  fontSerif: string;
  rootFontSizePx: number;
  textSmPx: number;
  textSizesPx: Record<string, number>;
  textSmLineHeight: number;
  fontWeightNormal: number;
  fontWeights: Record<string, number>;
  leadings: Record<string, number>;
  trackingsEm: Record<string, number>;
}

const DEFAULT_TEXT_SIZES_PX: Record<string, number> = {
  "--text-2xs": 10,
  "--text-xs": 12,
  "--text-sm": 13,
  "--text-base": 15,
  "--text-lg": 18,
  "--text-xl": 20,
  "--text-2xl": 24,
};

const DEFAULT_FONT_WEIGHTS: Record<string, number> = {
  "--font-weight-thin": 100,
  "--font-weight-extralight": 200,
  "--font-weight-light": 300,
  "--font-weight-normal": 400,
  "--font-weight-medium": 500,
  "--font-weight-semibold": 600,
  "--font-weight-bold": 700,
  "--font-weight-extrabold": 800,
  "--font-weight-black": 900,
};

const DEFAULT_LEADINGS: Record<string, number> = {
  "--leading-tight": 1.25,
  "--leading-snug": 1.375,
  "--leading-normal": 1.5,
  "--leading-relaxed": 1.625,
  "--leading-loose": 2,
};

const DEFAULT_TRACKINGS_EM: Record<string, number> = {
  "--tracking-tighter": -0.05,
  "--tracking-tight": -0.025,
  "--tracking-normal": 0,
  "--tracking-wide": 0.025,
  "--tracking-wider": 0.05,
  "--tracking-widest": 0.1,
};

export const DEFAULT_THEME_BASELINE: ThemeTypographyBaseline = {
  fontSans: '"Inter Variable", Inter, sans-serif',
  fontMono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  fontTerminal:
    '"JetBrainsMono Nerd Font Mono", "MesloLGS NF", "Symbols Nerd Font Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  fontSerif: "Georgia, serif",
  rootFontSizePx: 16,
  textSmPx: 13,
  textSizesPx: { ...DEFAULT_TEXT_SIZES_PX },
  textSmLineHeight: 1.5,
  fontWeightNormal: 400,
  fontWeights: { ...DEFAULT_FONT_WEIGHTS },
  leadings: { ...DEFAULT_LEADINGS },
  trackingsEm: { ...DEFAULT_TRACKINGS_EM },
};

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseLengthPx(raw: string, rootFontSizePx: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.endsWith("px")) {
    const n = Number.parseFloat(trimmed);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  if (trimmed.endsWith("rem") || trimmed.endsWith("em")) {
    const n = Number.parseFloat(trimmed);
    return Number.isFinite(n) && n > 0 ? n * rootFontSizePx : null;
  }
  return null;
}

function parseTrackingEm(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed === "0") return 0;
  if (trimmed.endsWith("em")) {
    const n = Number.parseFloat(trimmed);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseNumericToken(raw: string): number | null {
  const n = Number.parseFloat(raw.trim());
  return Number.isFinite(n) ? n : null;
}

/**
 * Samples the active BB theme's typography tokens from `:root`.
 * Call while the plugin's own `<style>` element is temporarily empty so theme
 * defaults are measured without feedback loops.
 */
export function sampleThemeBaseline(doc: Document): ThemeTypographyBaseline {
  const view = doc.defaultView;
  if (!view) return DEFAULT_THEME_BASELINE;

  const root = doc.documentElement;
  const computed = view.getComputedStyle(root);
  const rootFontSizePx = parseLengthPx(computed.fontSize, 16) ?? 16;

  const readVar = (name: string): string => computed.getPropertyValue(name).trim();

  const textSizesPx: Record<string, number> = {};
  for (const [token, fallback] of Object.entries(DEFAULT_TEXT_SIZES_PX)) {
    textSizesPx[token] = parseLengthPx(readVar(token), rootFontSizePx) ?? fallback;
  }
  const textSmPx = textSizesPx["--text-sm"] ?? DEFAULT_THEME_BASELINE.textSmPx;

  const fontWeights: Record<string, number> = {};
  for (const [token, fallback] of Object.entries(DEFAULT_FONT_WEIGHTS)) {
    const parsed = parseNumericToken(readVar(token));
    fontWeights[token] = parsed !== null && parsed >= 100 && parsed <= 900 ? parsed : fallback;
  }
  const fontWeightNormal = fontWeights["--font-weight-normal"] ?? 400;

  const leadings: Record<string, number> = {};
  for (const [token, fallback] of Object.entries(DEFAULT_LEADINGS)) {
    const parsed = parseNumericToken(readVar(token));
    leadings[token] = parsed !== null && parsed >= 0.8 && parsed <= 3 ? parsed : fallback;
  }

  const rawTextSmLh = readVar("--text-sm--line-height");
  let textSmLineHeight = leadings["--leading-normal"] ?? 1.5;
  if (rawTextSmLh) {
    const px = parseLengthPx(rawTextSmLh, rootFontSizePx);
    if (px !== null && textSmPx > 0) {
      textSmLineHeight = round(px / textSmPx, 3);
    } else {
      const unitless = parseNumericToken(rawTextSmLh);
      if (unitless !== null && unitless >= 0.8 && unitless <= 3) {
        textSmLineHeight = unitless;
      }
    }
  }

  const trackingsEm: Record<string, number> = {};
  for (const [token, fallback] of Object.entries(DEFAULT_TRACKINGS_EM)) {
    trackingsEm[token] = parseTrackingEm(readVar(token)) ?? fallback;
  }

  return {
    fontSans: readVar("--font-sans") || DEFAULT_THEME_BASELINE.fontSans,
    fontMono: readVar("--font-mono") || DEFAULT_THEME_BASELINE.fontMono,
    fontTerminal: readVar("--font-terminal") || DEFAULT_THEME_BASELINE.fontTerminal,
    fontSerif: readVar("--font-serif") || DEFAULT_THEME_BASELINE.fontSerif,
    rootFontSizePx,
    textSmPx,
    textSizesPx,
    textSmLineHeight,
    fontWeightNormal,
    fontWeights,
    leadings,
    trackingsEm,
  };
}

/**
 * Formats a sanitized family list into a CSS `font-family` stack, safely quoting
 * non-generic family names via JSON.stringify and appending a generic fallback
 * if the list does not already end with one.
 */
export function formatCssFontStack(
  families: readonly string[],
  genericFallback: "sans-serif" | "monospace" | "serif",
): string {
  const parts = families.map((family) => (isGenericFontFamily(family) ? family.toLowerCase() : JSON.stringify(family)));
  const last = families[families.length - 1];
  if (!last || !isGenericFontFamily(last)) {
    parts.push(genericFallback);
  }
  return parts.join(", ");
}

export function buildFontsCss(config: FontsConfig, baseline: ThemeTypographyBaseline = DEFAULT_THEME_BASELINE): string {
  const rootDecls: string[] = [];
  const rules: string[] = [];

  // --- Interface (UI) ---
  if (config.ui.families) {
    const stack = formatCssFontStack(config.ui.families, "sans-serif");
    rootDecls.push(`--font-sans: ${stack} !important;`);
    rootDecls.push(`--diffs-header-font-family: ${stack} !important;`);
  }

  if (config.ui.size !== null) {
    const scale = config.ui.size / baseline.textSmPx;
    for (const [token, basePx] of Object.entries(baseline.textSizesPx)) {
      const scaledRem = round((basePx * scale) / baseline.rootFontSizePx, 4);
      rootDecls.push(`${token}: ${scaledRem}rem !important;`);
    }
    if (config.ui.size < 16) {
      // Prevent iOS Safari auto-zoom when focusing the composer with small UI sizes.
      rules.push(`@media (pointer: coarse) { [contenteditable="true"] { font-size: max(16px, 1em) !important; } }`);
    }
  }

  if (config.ui.weight !== null) {
    const offset = config.ui.weight - baseline.fontWeightNormal;
    for (const [token, baseWeight] of Object.entries(baseline.fontWeights)) {
      const shifted = Math.round(clamp(baseWeight + offset, 100, 900) / 100) * 100;
      rootDecls.push(`${token}: ${shifted} !important;`);
    }
  }

  if (config.ui.lineHeight !== null) {
    const lhScale = config.ui.lineHeight / baseline.textSmLineHeight;
    for (const [token, baseLeading] of Object.entries(baseline.leadings)) {
      rootDecls.push(`${token}: ${round(clamp(baseLeading * lhScale, 1, 2.5), 3)} !important;`);
    }
    for (const token of Object.keys(baseline.textSizesPx)) {
      rootDecls.push(`${token}--line-height: ${round(config.ui.lineHeight, 3)} !important;`);
    }
  }

  if (config.ui.letterSpacing !== null) {
    for (const [token, baseEm] of Object.entries(baseline.trackingsEm)) {
      rootDecls.push(`${token}: ${round(baseEm + config.ui.letterSpacing, 4)}em !important;`);
    }
  }

  if (config.ui.style !== null) {
    rules.push(`body, button, input, textarea, select { font-style: ${config.ui.style} !important; }`);
  }

  // --- Code & Diffs ---
  if (config.code.families) {
    const stack = formatCssFontStack(config.code.families, "monospace");
    rootDecls.push(`--font-mono: ${stack} !important;`);
    rootDecls.push(`--default-mono-font-family: ${stack} !important;`);
    rootDecls.push(`--diffs-font-family: ${stack} !important;`);
  }

  if (config.code.ligatures !== "default") {
    const features = config.code.ligatures === "on" ? '"liga" 1, "calt" 1' : '"liga" 0, "calt" 0';
    rootDecls.push(`--default-mono-font-feature-settings: ${features} !important;`);
    rootDecls.push(`--diffs-font-features: ${features} !important;`);
  }

  const codeElementDecls: string[] = [];
  if (config.code.size !== null) {
    codeElementDecls.push(`font-size: ${round(config.code.size, 2)}px !important;`);
  }
  if (config.code.weight !== null) {
    codeElementDecls.push(`font-weight: ${config.code.weight} !important;`);
  }
  if (config.code.lineHeight !== null) {
    codeElementDecls.push(`line-height: ${round(config.code.lineHeight, 3)} !important;`);
  }
  if (config.code.letterSpacing !== null) {
    codeElementDecls.push(`letter-spacing: ${round(config.code.letterSpacing, 4)}em !important;`);
  }
  if (config.code.style !== null) {
    codeElementDecls.push(`font-style: ${config.code.style} !important;`);
  }
  if (config.code.ligatures !== "default") {
    const features = config.code.ligatures === "on" ? '"liga" 1, "calt" 1' : '"liga" 0, "calt" 0';
    codeElementDecls.push(`font-feature-settings: ${features} !important;`);
  }

  if (codeElementDecls.length > 0) {
    const codeSelector = [
      "code:not(.katex):not(.katex *)",
      "pre:not(.katex):not(.katex *)",
      "kbd",
      "samp",
      ".font-mono:not(.katex):not(.katex *)",
      '[class*="font-mono"]:not(.katex):not(.katex *)',
    ].join(", ");
    rules.push(`${codeSelector} { ${codeElementDecls.join(" ")} }`);
  }

  // Override BB's inline `--diffs-font-size` and `--diffs-line-height` on BbDiff and BbSourceCode wrappers.
  const diffsWrapperDecls: string[] = [];
  if (config.code.size !== null) {
    diffsWrapperDecls.push(`--diffs-font-size: ${round(config.code.size, 2)}px !important;`);
  }
  if (config.code.lineHeight !== null) {
    const effectiveCodeSize = config.code.size ?? 12;
    const diffLineHeightPx = round(effectiveCodeSize * config.code.lineHeight, 2);
    diffsWrapperDecls.push(`--diffs-line-height: ${diffLineHeightPx}px !important;`);
  } else if (config.code.size !== null) {
    // Keep proportional 1.5 line-height when only code size changes so diff lines don't collide.
    const diffLineHeightPx = round(config.code.size * 1.5, 2);
    diffsWrapperDecls.push(`--diffs-line-height: ${diffLineHeightPx}px !important;`);
  }
  if (config.code.weight !== null) {
    diffsWrapperDecls.push(`font-weight: ${config.code.weight} !important;`);
  }
  if (config.code.letterSpacing !== null) {
    diffsWrapperDecls.push(`letter-spacing: ${round(config.code.letterSpacing, 4)}em !important;`);
  }
  if (config.code.style !== null) {
    diffsWrapperDecls.push(`font-style: ${config.code.style} !important;`);
  }

  if (diffsWrapperDecls.length > 0) {
    rules.push(`[style*="--diffs-font-size"], [data-bb-source-code-line-number] { ${diffsWrapperDecls.join(" ")} }`);
  }

  // --- Terminal (official BB `--font-terminal` CSS custom property) ---
  if (config.terminal.families) {
    const stack = formatCssFontStack(config.terminal.families, "monospace");
    rules.push(`:root, .light, .dark { --font-terminal: ${stack} !important; }`);
  }

  // --- Serif ---
  if (config.serif.families) {
    const stack = formatCssFontStack(config.serif.families, "serif");
    rootDecls.push(`--font-serif: ${stack} !important;`);
  }

  const serifDecls: string[] = [];
  if (config.serif.size !== null) {
    serifDecls.push(`font-size: ${round(config.serif.size, 2)}px !important;`);
  }
  if (config.serif.weight !== null) {
    serifDecls.push(`font-weight: ${config.serif.weight} !important;`);
  }
  if (config.serif.lineHeight !== null) {
    serifDecls.push(`line-height: ${round(config.serif.lineHeight, 3)} !important;`);
  }
  if (config.serif.letterSpacing !== null) {
    serifDecls.push(`letter-spacing: ${round(config.serif.letterSpacing, 4)}em !important;`);
  }
  if (config.serif.style !== null) {
    serifDecls.push(`font-style: ${config.serif.style} !important;`);
  }
  if (serifDecls.length > 0) {
    rules.push(`.font-serif, [class*="font-serif"] { ${serifDecls.join(" ")} }`);
  }

  if (rootDecls.length === 0 && rules.length === 0) {
    return "";
  }

  const output: string[] = [];
  if (rootDecls.length > 0) {
    output.push(`:root { ${rootDecls.join(" ")} }`);
  }
  output.push(...rules);

  // Keep the Fonts settings controls readable while experimenting with extreme UI settings.
  output.push(
    `[data-bb-fonts-settings] { font-family: "Inter Variable", Inter, system-ui, sans-serif; font-style: normal; }`,
    `[data-bb-fonts-settings] button:not([data-bb-fonts-preview] *), [data-bb-fonts-settings] input:not([data-bb-fonts-preview] *), [data-bb-fonts-settings] select:not([data-bb-fonts-preview] *) { font-style: normal !important; }`,
  );

  return output.join("\n");
}
