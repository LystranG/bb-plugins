import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const CONFIG_VERSION = 1 as const;
export const MAX_FONT_FAMILIES = 8;
export const MAX_FONT_NAME_LENGTH = 100;

export const FONT_SIZE_RANGE = { min: 10, max: 24, step: 0.5 } as const;
export const FONT_WEIGHT_OPTIONS = [100, 200, 300, 400, 500, 600, 700, 800, 900] as const;
export const LINE_HEIGHT_RANGE = { min: 1, max: 2, step: 0.05 } as const;
export const LETTER_SPACING_RANGE = { min: -0.08, max: 0.15, step: 0.005 } as const;

export const FONT_STYLES = ["normal", "italic", "oblique"] as const;
export type FontStyleValue = (typeof FONT_STYLES)[number];

export const LIGATURE_MODES = ["default", "on", "off"] as const;
export type LigatureMode = (typeof LIGATURE_MODES)[number];

export const FONT_ROLES = ["ui", "code", "terminal", "serif"] as const;
export type FontRole = (typeof FONT_ROLES)[number];

export const GENERIC_FONT_FAMILIES = [
  "system-ui",
  "sans-serif",
  "serif",
  "monospace",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "cursive",
  "fantasy",
] as const;

const GENERIC_FAMILY_SET = new Set<string>(GENERIC_FONT_FAMILIES);

export function isGenericFontFamily(name: string): boolean {
  return GENERIC_FAMILY_SET.has(name.toLowerCase());
}

/**
 * Cleans a single font family entry: trims outer whitespace and matching quotes,
 * removes control/CSS-breaking characters, and skips hidden macOS `.` system fonts.
 */
export function sanitizeFontFamilyName(raw: string): string | null {
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'") && cleaned.length >= 2)
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned || cleaned.startsWith(".")) return null;
  if (cleaned.length > MAX_FONT_NAME_LENGTH) return null;
  // Reject control chars and CSS statement/comment delimiters.
  for (let i = 0; i < cleaned.length; i += 1) {
    const code = cleaned.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return null;
  }
  if (/[;{}<>\\]|\/\*|\*\//.test(cleaned)) return null;
  return cleaned;
}

export function sanitizeFontFamilies(raw: readonly string[] | null | undefined): string[] | null {
  if (!raw || raw.length === 0) return null;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of raw) {
    const cleaned = sanitizeFontFamilyName(entry);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= MAX_FONT_FAMILIES) break;
  }
  return result.length > 0 ? result : null;
}

/**
 * Parses a comma-separated font stack string entered by the user.
 */
export function parseFontFamilyInput(input: string): string[] | null {
  if (!input.trim()) return null;
  return sanitizeFontFamilies(input.split(","));
}

export function formatFontFamilyInput(families: readonly string[] | null): string {
  if (!families || families.length === 0) return "";
  return families.join(", ");
}

const FontFamiliesSchema = z
  .array(z.string())
  .nullable()
  .transform((value) => sanitizeFontFamilies(value));

const NullableNumber = (min: number, max: number) => z.number().finite().min(min).max(max).nullable();

const NullableWeight = z
  .number()
  .int()
  .min(100)
  .max(900)
  .refine((v) => v % 100 === 0, "Font weight must be a multiple of 100")
  .nullable();

const NullableStyle = z.enum(FONT_STYLES).nullable();

export const TypographyRoleConfigSchema = z.object({
  families: FontFamiliesSchema,
  size: NullableNumber(FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max),
  weight: NullableWeight,
  lineHeight: NullableNumber(LINE_HEIGHT_RANGE.min, LINE_HEIGHT_RANGE.max),
  letterSpacing: NullableNumber(LETTER_SPACING_RANGE.min, LETTER_SPACING_RANGE.max),
  style: NullableStyle,
});

export const CodeRoleConfigSchema = TypographyRoleConfigSchema.extend({
  ligatures: z.enum(LIGATURE_MODES).default("default"),
});

export const TerminalRoleConfigSchema = z.object({
  families: FontFamiliesSchema,
});

export const FontsConfigSchema = z.object({
  version: z.literal(CONFIG_VERSION),
  ui: TypographyRoleConfigSchema,
  code: CodeRoleConfigSchema,
  terminal: TerminalRoleConfigSchema,
  serif: TypographyRoleConfigSchema,
});

export type TypographyRoleConfig = z.infer<typeof TypographyRoleConfigSchema>;
export type CodeRoleConfig = z.infer<typeof CodeRoleConfigSchema>;
export type TerminalRoleConfig = z.infer<typeof TerminalRoleConfigSchema>;
export type FontsConfig = z.infer<typeof FontsConfigSchema>;

export const StoredFontsConfigSchema = z.object({
  version: z.literal(CONFIG_VERSION),
  revision: z.number().int().nonnegative(),
  writer: z.string().min(1).max(128),
  config: FontsConfigSchema,
});

export type StoredFontsConfig = z.infer<typeof StoredFontsConfigSchema>;

export const fontsRpcContract = defineRpcContract({
  listSystemFonts: {
    input: z
      .object({
        refresh: z.boolean().optional(),
      })
      .optional(),
    output: z.object({
      families: z.array(z.string()),
      platform: z.string(),
      source: z.string(),
    }),
  },
});

export type FontsRpcContract = typeof fontsRpcContract;

export function createDefaultTypographyRole(): TypographyRoleConfig {
  return {
    families: null,
    size: null,
    weight: null,
    lineHeight: null,
    letterSpacing: null,
    style: null,
  };
}

export function createDefaultCodeRole(): CodeRoleConfig {
  return {
    ...createDefaultTypographyRole(),
    ligatures: "default",
  };
}

export function createDefaultTerminalRole(): TerminalRoleConfig {
  return {
    families: null,
  };
}

export function createDefaultConfig(): FontsConfig {
  return {
    version: CONFIG_VERSION,
    ui: createDefaultTypographyRole(),
    code: createDefaultCodeRole(),
    terminal: createDefaultTerminalRole(),
    serif: createDefaultTypographyRole(),
  };
}

export function cloneConfig(config: FontsConfig): FontsConfig {
  return {
    version: CONFIG_VERSION,
    ui: { ...config.ui, families: config.ui.families ? [...config.ui.families] : null },
    code: { ...config.code, families: config.code.families ? [...config.code.families] : null },
    terminal: { families: config.terminal.families ? [...config.terminal.families] : null },
    serif: { ...config.serif, families: config.serif.families ? [...config.serif.families] : null },
  };
}

function familiesEqual(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

function typographyEqual(a: TypographyRoleConfig, b: TypographyRoleConfig): boolean {
  return (
    familiesEqual(a.families, b.families) &&
    a.size === b.size &&
    a.weight === b.weight &&
    a.lineHeight === b.lineHeight &&
    a.letterSpacing === b.letterSpacing &&
    a.style === b.style
  );
}

export function configsEqual(a: FontsConfig, b: FontsConfig): boolean {
  return (
    typographyEqual(a.ui, b.ui) &&
    typographyEqual(a.code, b.code) &&
    a.code.ligatures === b.code.ligatures &&
    familiesEqual(a.terminal.families, b.terminal.families) &&
    typographyEqual(a.serif, b.serif)
  );
}

export function isRoleCustomized(config: FontsConfig, role: FontRole): boolean {
  const defaults = createDefaultConfig();
  switch (role) {
    case "ui":
      return !typographyEqual(config.ui, defaults.ui);
    case "code":
      return !typographyEqual(config.code, defaults.code) || config.code.ligatures !== defaults.code.ligatures;
    case "terminal":
      return !familiesEqual(config.terminal.families, defaults.terminal.families);
    case "serif":
      return !typographyEqual(config.serif, defaults.serif);
  }
}

export function isConfigCustomized(config: FontsConfig): boolean {
  return FONT_ROLES.some((role) => isRoleCustomized(config, role));
}

export interface FontPreset {
  readonly name: string;
  readonly note: string;
}

export const ROLE_PRESETS: Record<FontRole, readonly FontPreset[]> = {
  ui: [
    { name: "Inter Variable", note: "Bundled BB default" },
    { name: "SF Pro Text", note: "macOS system UI" },
    { name: "Geist", note: "Modern geometric sans" },
    { name: "IBM Plex Sans", note: "Technical humanist sans" },
    { name: "PingFang SC", note: "macOS Simplified Chinese" },
    { name: "MiSans", note: "Clean CJK & Latin sans" },
    { name: "Segoe UI", note: "Windows system UI" },
    { name: "system-ui", note: "OS default UI font" },
  ],
  code: [
    { name: "JetBrains Mono", note: "Coding mono with ligatures" },
    { name: "Maple Mono", note: "Rounded mono with CN & ligatures" },
    { name: "Fira Code", note: "Classic ligature monospace" },
    { name: "Geist Mono", note: "Clean geometric monospace" },
    { name: "Cascadia Code", note: "Microsoft terminal & code mono" },
    { name: "Iosevka", note: "Slender high-density mono" },
    { name: "SF Mono", note: "macOS system monospace" },
    { name: "ui-monospace", note: "OS default monospace" },
  ],
  terminal: [
    { name: "JetBrainsMono Nerd Font Mono", note: "BB default Nerd Font" },
    { name: "MesloLGS NF", note: "Powerlevel10k Nerd Font" },
    { name: "Maple Mono NF", note: "Nerd Font with CJK support" },
    { name: "Maple Mono NF CN", note: "Nerd Font + Chinese glyphs" },
    { name: "FiraCode Nerd Font Mono", note: "Fira Code with Nerd glyphs" },
    { name: "CaskaydiaCove Nerd Font Mono", note: "Cascadia Nerd Font" },
    { name: "IosevkaTerm Nerd Font Mono", note: "Compact terminal Nerd Font" },
    { name: "Symbols Nerd Font Mono", note: "Fallback Nerd Font symbols" },
  ],
  serif: [
    { name: "Georgia", note: "Bundled BB serif default" },
    { name: "Newsreader", note: "Editorial reading serif" },
    { name: "Source Serif 4", note: "Adobe open serif" },
    { name: "Charter", note: "High-legibility screen serif" },
    { name: "Songti SC", note: "macOS Simplified Chinese serif" },
    { name: "ui-serif", note: "OS default serif" },
  ],
};
