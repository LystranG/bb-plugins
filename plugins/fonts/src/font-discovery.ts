import { z } from "zod";
import { type FontRole, GENERIC_FONT_FAMILIES, ROLE_PRESETS, sanitizeFontFamilyName } from "./contract";

export interface LocalFontRecord {
  family: string;
  styles: string[];
}

export type LocalFontDiscoveryState =
  "idle" | "loading" | "available" | "unsupported" | "insecure" | "denied" | "blocked" | "failed";

export interface LocalFontEntry {
  family: string;
  style?: string;
}

interface QueryLocalFontsWindow extends Window {
  queryLocalFonts?: () => Promise<LocalFontEntry[]>;
}

const CachedCatalogSchema = z.object({
  version: z.literal(1),
  families: z.array(
    z.object({
      family: z.string(),
      styles: z.array(z.string()),
    }),
  ),
});

function catalogStorageKey(pluginId: string): string {
  return `bb-plugin:${pluginId}:font-catalog:v1`;
}

export function normalizeLocalFontRecords(entries: readonly LocalFontEntry[]): LocalFontRecord[] {
  const byFamily = new Map<string, { family: string; styles: Set<string> }>();
  for (const entry of entries) {
    const family = sanitizeFontFamilyName(entry.family);
    if (!family) continue;
    const key = family.toLowerCase();
    let bucket = byFamily.get(key);
    if (!bucket) {
      bucket = { family, styles: new Set<string>() };
      byFamily.set(key, bucket);
    }
    const style = entry.style?.trim();
    if (style) {
      bucket.styles.add(style);
    }
  }
  return [...byFamily.values()]
    .map((item) => ({
      family: item.family,
      styles: [...item.styles].sort((a, b) => a.localeCompare(b)),
    }))
    .sort((a, b) => a.family.localeCompare(b.family));
}

export function loadCachedLocalFonts(
  pluginId: string,
  storage: Storage | undefined = globalThis.localStorage,
): LocalFontRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(catalogStorageKey(pluginId));
    if (!raw) return [];
    const parsed = CachedCatalogSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    return parsed.data.families;
  } catch {
    return [];
  }
}

export function saveCachedLocalFonts(
  pluginId: string,
  families: readonly LocalFontRecord[],
  storage: Storage | undefined = globalThis.localStorage,
): void {
  if (!storage) return;
  try {
    storage.setItem(catalogStorageKey(pluginId), JSON.stringify({ version: 1, families }));
  } catch {
    // Ignore storage quota / private-browsing errors for non-essential catalog cache.
  }
}

export function clearCachedLocalFonts(pluginId: string, storage: Storage | undefined = globalThis.localStorage): void {
  if (!storage) return;
  try {
    storage.removeItem(catalogStorageKey(pluginId));
  } catch {
    // Ignore storage errors on cleanup.
  }
}

export function getInitialDiscoveryState(
  win: QueryLocalFontsWindow | undefined = globalThis.window,
): LocalFontDiscoveryState {
  if (!win) return "unsupported";
  if (!win.isSecureContext) return "insecure";
  if (typeof win.queryLocalFonts !== "function") return "unsupported";
  return "idle";
}

export function isLocalClientOrigin(win: Window | undefined = globalThis.window): boolean {
  if (!win?.location) return false;
  const { protocol, hostname } = win.location;
  if (protocol !== "http:" && protocol !== "https:") return true;
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

export async function isLocalFontsPermissionGranted(win: Window | undefined = globalThis.window): Promise<boolean> {
  try {
    const permissions = win?.navigator?.permissions;
    if (!permissions?.query) return false;
    const status = await permissions.query({ name: "local-fonts" as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

export function systemFamiliesToRecords(families: readonly string[]): LocalFontRecord[] {
  return normalizeLocalFontRecords(families.map((family) => ({ family })));
}

export async function queryInstalledFonts(
  pluginId: string,
  win: QueryLocalFontsWindow | undefined = globalThis.window,
  storage: Storage | undefined = globalThis.localStorage,
): Promise<{ state: LocalFontDiscoveryState; fonts: LocalFontRecord[]; message: string | null }> {
  if (!win) {
    return { state: "unsupported", fonts: [], message: "Browser window is unavailable." };
  }
  if (!win.isSecureContext) {
    return {
      state: "insecure",
      fonts: [],
      message: "Local font discovery requires a secure context (HTTPS or localhost).",
    };
  }
  if (typeof win.queryLocalFonts !== "function") {
    return {
      state: "unsupported",
      fonts: [],
      message:
        "This browser does not support the Local Font Access API. You can still pick presets or type any installed font name.",
    };
  }

  try {
    const entries = await win.queryLocalFonts();
    const fonts = normalizeLocalFontRecords(entries);
    saveCachedLocalFonts(pluginId, fonts, storage);
    return { state: "available", fonts, message: null };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "NotAllowedError") {
      clearCachedLocalFonts(pluginId, storage);
      return {
        state: "denied",
        fonts: [],
        message: "Font access permission was denied. Allow Local Fonts in your browser or enter font names manually.",
      };
    }
    if (name === "SecurityError") {
      return {
        state: "blocked",
        fonts: [],
        message: "Local font access is blocked by this window's security policy.",
      };
    }
    return {
      state: "failed",
      fonts: [],
      message: error instanceof Error ? error.message : "Failed to query installed fonts.",
    };
  }
}

export interface FontSuggestion {
  name: string;
  source: "installed" | "preset" | "generic";
  detail: string;
}

function matchRank(name: string, queryLower: string): number {
  const lower = name.toLowerCase();
  if (lower === queryLower) return 0;
  if (lower.startsWith(queryLower)) return 1;
  if (lower.split(/[\s_-]+/).some((part) => part.startsWith(queryLower))) return 2;
  if (lower.includes(queryLower)) return 3;
  return -1;
}

export function searchFontSuggestions(
  role: FontRole,
  query: string,
  installedFonts: readonly LocalFontRecord[],
  limit = 60,
): FontSuggestion[] {
  const deduped = new Map<string, FontSuggestion>();

  // Presets first when browsing without a query so relevant choices sit at the top.
  for (const preset of ROLE_PRESETS[role]) {
    deduped.set(preset.name.toLowerCase(), {
      name: preset.name,
      source: "preset",
      detail: preset.note,
    });
  }

  for (const font of installedFonts) {
    const key = font.family.toLowerCase();
    const existing = deduped.get(key);
    const stylesHint =
      font.styles.length > 0 ? `${font.styles.length} style${font.styles.length === 1 ? "" : "s"}` : "Installed";
    deduped.set(key, {
      name: font.family,
      source: "installed",
      detail: existing ? `${existing.detail} · Installed` : stylesHint,
    });
  }

  for (const generic of GENERIC_FONT_FAMILIES) {
    const key = generic.toLowerCase();
    if (!deduped.has(key)) {
      deduped.set(key, {
        name: generic,
        source: "generic",
        detail: "CSS generic",
      });
    }
  }

  const all = [...deduped.values()];
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return all.slice(0, limit);
  }

  const ranked: Array<{ item: FontSuggestion; rank: number }> = [];
  for (const item of all) {
    const rank = matchRank(item.name, trimmed);
    if (rank >= 0) {
      ranked.push({ item, rank });
    }
  }

  ranked.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.item.name.localeCompare(b.item.name);
  });

  return ranked.slice(0, limit).map((entry) => entry.item);
}
