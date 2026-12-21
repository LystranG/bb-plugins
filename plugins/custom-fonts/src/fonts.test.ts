import { describe, expect, it, vi } from "vitest";
import { configStorageKey, isNewerRecord, readStoredConfig, writeStoredConfig } from "./client-store";
import {
  configsEqual,
  createDefaultConfig,
  FontsConfigSchema,
  isConfigCustomized,
  isRoleCustomized,
  parseFontFamilyInput,
  sanitizeFontFamilies,
  sanitizeFontFamilyName,
} from "./contract";
import { buildFontsCss, DEFAULT_THEME_BASELINE, formatCssFontStack } from "./css-plan";
import {
  loadCachedLocalFonts,
  normalizeLocalFontRecords,
  queryInstalledFonts,
  searchFontSuggestions,
} from "./font-discovery";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

describe("contract & sanitization", () => {
  it("sanitizes quotes, rejects CSS injection and hidden macOS fonts, and deduplicates stacks", () => {
    expect(sanitizeFontFamilyName(' "JetBrains Mono" ')).toBe("JetBrains Mono");
    expect(sanitizeFontFamilyName(".SF NS Text")).toBeNull();
    expect(sanitizeFontFamilyName("Inter; } body { color: red")).toBeNull();
    expect(sanitizeFontFamilyName("Font\nName")).toBeNull();

    expect(
      sanitizeFontFamilies(['"JetBrains Mono"', "PingFang SC", "jetbrains mono", ".AppleSystemUIFont", "monospace"]),
    ).toEqual(["JetBrains Mono", "PingFang SC", "monospace"]);

    expect(parseFontFamilyInput("Maple Mono NF, PingFang SC, monospace")).toEqual([
      "Maple Mono NF",
      "PingFang SC",
      "monospace",
    ]);
  });

  it("validates FontsConfigSchema and tracks customization state", () => {
    const base = createDefaultConfig();
    expect(FontsConfigSchema.parse(base)).toEqual(base);
    expect(isConfigCustomized(base)).toBe(false);

    const updated = {
      ...base,
      terminal: { families: ["JetBrainsMono Nerd Font Mono", "PingFang SC"] },
    };
    expect(isRoleCustomized(updated, "terminal")).toBe(true);
    expect(isRoleCustomized(updated, "ui")).toBe(false);
    expect(configsEqual(base, updated)).toBe(false);
  });
});

describe("css-plan", () => {
  it("emits empty CSS when every role inherits the active theme", () => {
    expect(buildFontsCss(createDefaultConfig(), DEFAULT_THEME_BASELINE)).toBe("");
  });

  it("formats font stacks with unquoted generic keywords and automatic fallback", () => {
    expect(formatCssFontStack(["JetBrains Mono", "PingFang SC"], "monospace")).toBe(
      '"JetBrains Mono", "PingFang SC", monospace',
    );
    expect(formatCssFontStack(["Inter", "system-ui"], "sans-serif")).toBe('"Inter", system-ui');
  });

  it("generates UI, Code & Diff, Terminal, and Serif overrides cleanly", () => {
    const config = createDefaultConfig();
    config.ui.families = ["Geist", "PingFang SC"];
    config.ui.size = 14;
    config.ui.weight = 500;
    config.ui.lineHeight = 1.6;
    config.ui.letterSpacing = 0.01;
    config.ui.style = "italic";

    config.code.families = ["Maple Mono", "PingFang SC"];
    config.code.size = 13;
    config.code.weight = 500;
    config.code.lineHeight = 1.6;
    config.code.letterSpacing = 0.005;
    config.code.ligatures = "on";

    config.terminal.families = ["JetBrainsMono Nerd Font Mono", "PingFang SC"];

    config.serif.families = ["Newsreader"];
    config.serif.size = 16;

    const css = buildFontsCss(config, DEFAULT_THEME_BASELINE);

    // UI + diff header font + coarse-pointer guard
    expect(css).toContain('--font-sans: "Geist", "PingFang SC", sans-serif !important;');
    expect(css).toContain('--diffs-header-font-family: "Geist", "PingFang SC", sans-serif !important;');
    expect(css).toContain("--text-sm: 0.875rem !important;");
    expect(css).toContain("--font-weight-normal: 500 !important;");
    expect(css).toContain("@media (pointer: coarse)");

    // Code + full @pierre/diffs overrides + KaTeX protection
    expect(css).toContain('--font-mono: "Maple Mono", "PingFang SC", monospace !important;');
    expect(css).toContain('--diffs-font-family: "Maple Mono", "PingFang SC", monospace !important;');
    expect(css).toContain('--diffs-font-features: "liga" 1, "calt" 1 !important;');
    expect(css).toContain("code:not(.katex):not(.katex *)");
    expect(css).toContain('[style*="--diffs-font-size"], [data-bb-source-code-line-number]');
    expect(css).toContain("--diffs-font-size: 13px !important;");
    expect(css).toContain("--diffs-line-height: 20.8px !important;");

    // Terminal official token
    expect(css).toContain(
      ':root, .light, .dark { --font-terminal: "JetBrainsMono Nerd Font Mono", "PingFang SC", monospace !important; }',
    );

    // Serif
    expect(css).toContain('--font-serif: "Newsreader", serif !important;');
    expect(css).toContain('.font-serif, [class*="font-serif"] { font-size: 16px !important; }');
  });
});

describe("font discovery & client store", () => {
  it("normalizes, caches, and ranks installed font records", async () => {
    const storage = createMemoryStorage();
    const fakeWin = {
      isSecureContext: true,
      queryLocalFonts: vi.fn(async () => [
        { family: ".HiddenFont", style: "Regular" },
        { family: "Maple Mono NF", style: "Bold" },
        { family: "Maple Mono NF", style: "Regular" },
        { family: "Inter", style: "Regular" },
      ]),
    } as unknown as Window;

    const result = await queryInstalledFonts("fonts-a", fakeWin, storage);
    expect(result.state).toBe("available");
    expect(result.fonts).toEqual([
      { family: "Inter", styles: ["Regular"] },
      { family: "Maple Mono NF", styles: ["Bold", "Regular"] },
    ]);
    expect(loadCachedLocalFonts("fonts-a", storage)).toEqual(result.fonts);
    expect(loadCachedLocalFonts("fonts-b", storage)).toEqual([]);

    const ranked = searchFontSuggestions("terminal", "maple", result.fonts);
    expect(ranked[0]?.name).toBe("Maple Mono NF");
    expect(ranked[0]?.source).toBe("installed");
  });

  it("classifies denied permission and clears cached fonts", async () => {
    const storage = createMemoryStorage();
    const normalized = normalizeLocalFontRecords([{ family: "Inter", style: "Regular" }]);
    expect(normalized).toHaveLength(1);

    const deniedError = new Error("Denied");
    deniedError.name = "NotAllowedError";
    const fakeWin = {
      isSecureContext: true,
      queryLocalFonts: vi.fn(async () => {
        throw deniedError;
      }),
    } as unknown as Window;

    const result = await queryInstalledFonts("fonts", fakeWin, storage);
    expect(result.state).toBe("denied");
    expect(result.fonts).toEqual([]);
  });

  it("scopes localStorage keys by pluginId and orders revisions monotonically", () => {
    const storage = createMemoryStorage();
    const config = createDefaultConfig();
    config.terminal.families = ["MesloLGS NF"];

    const first = writeStoredConfig("fonts", config, "tab-1", storage);
    expect(storage.getItem(configStorageKey("fonts"))).toBeTruthy();
    expect(readStoredConfig("other-plugin", storage).config.terminal.families).toBeNull();

    const second = writeStoredConfig("fonts", config, "tab-2", storage);
    expect(isNewerRecord(second, first)).toBe(true);
    expect(isNewerRecord(first, second)).toBe(false);
  });
});
