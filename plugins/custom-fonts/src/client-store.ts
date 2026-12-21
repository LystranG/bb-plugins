import {
  CONFIG_VERSION,
  createDefaultConfig,
  type FontsConfig,
  type StoredFontsConfig,
  StoredFontsConfigSchema,
} from "./contract";

export function configStorageKey(pluginId: string): string {
  return `bb-plugin:${pluginId}:config:v1`;
}

function writerStorageKey(pluginId: string): string {
  return `bb-plugin:${pluginId}:writer:v1`;
}

export function syncChannelName(pluginId: string): string {
  return `bb-plugin:${pluginId}:sync:v1`;
}

export function getOrCreateWriterId(
  pluginId: string,
  session: Storage | undefined = globalThis.sessionStorage,
): string {
  const key = writerStorageKey(pluginId);
  try {
    const existing = session?.getItem(key);
    if (existing) return existing;
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `writer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    session?.setItem(key, generated);
    return generated;
  } catch {
    return `writer-${Date.now()}`;
  }
}

export function readStoredConfig(
  pluginId: string,
  storage: Storage | undefined = globalThis.localStorage,
): StoredFontsConfig {
  const fallback: StoredFontsConfig = {
    version: CONFIG_VERSION,
    revision: 0,
    writer: "default",
    config: createDefaultConfig(),
  };

  if (!storage) return fallback;
  try {
    const raw = storage.getItem(configStorageKey(pluginId));
    if (!raw) return fallback;
    const parsed = StoredFontsConfigSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return fallback;
    return parsed.data;
  } catch {
    return fallback;
  }
}

export function writeStoredConfig(
  pluginId: string,
  config: FontsConfig,
  writerId: string,
  storage: Storage | undefined = globalThis.localStorage,
): StoredFontsConfig {
  const current = readStoredConfig(pluginId, storage);
  const next: StoredFontsConfig = {
    version: CONFIG_VERSION,
    revision: Math.max(current.revision + 1, Date.now()),
    writer: writerId,
    config,
  };
  if (storage) {
    storage.setItem(configStorageKey(pluginId), JSON.stringify(next));
  }
  return next;
}

export function isNewerRecord(candidate: StoredFontsConfig, current: StoredFontsConfig): boolean {
  if (candidate.revision !== current.revision) {
    return candidate.revision > current.revision;
  }
  return candidate.writer > current.writer;
}
