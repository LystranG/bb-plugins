import {
  configStorageKey,
  getOrCreateWriterId,
  isNewerRecord,
  readStoredConfig,
  syncChannelName,
  writeStoredConfig,
} from "./client-store";
import { type FontsConfig, type StoredFontsConfig, StoredFontsConfigSchema } from "./contract";
import { buildFontsCss, DEFAULT_THEME_BASELINE, sampleThemeBaseline, type ThemeTypographyBaseline } from "./css-plan";

export interface FontsRuntimeSnapshot {
  saved: StoredFontsConfig;
  activeConfig: FontsConfig;
  isPreviewing: boolean;
  baseline: ThemeTypographyBaseline;
}

export interface FontsRuntimeController {
  readonly pluginId: string;
  readonly writerId: string;
  getSnapshot(): FontsRuntimeSnapshot;
  subscribe(listener: () => void): () => void;
  setPreview(config: FontsConfig | null): void;
  save(config: FontsConfig): StoredFontsConfig;
  refresh(): void;
  dispose(): void;
}

const activeControllers = new Map<string, FontsRuntimeController>();

export function getFontsRuntime(pluginId: string): FontsRuntimeController | null {
  return activeControllers.get(pluginId) ?? null;
}

export function createFontsRuntime(
  pluginId: string,
  doc: Document = document,
  win: Window = window,
): FontsRuntimeController {
  const writerId = getOrCreateWriterId(pluginId, win.sessionStorage);
  let saved = readStoredConfig(pluginId, win.localStorage);
  let previewConfig: FontsConfig | null = null;
  let baseline: ThemeTypographyBaseline = DEFAULT_THEME_BASELINE;
  let disposed = false;

  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of listeners) {
      listener();
    }
  };

  // Dedicated <style> element managed strictly by this runtime lifecycle.
  const styleEl = doc.createElement("style");
  styleEl.setAttribute("data-bb-fonts-plugin", pluginId);

  const ensureStyleMounted = (): void => {
    const head = doc.head ?? doc.documentElement;
    if (!head) return;
    const themeStyle = doc.getElementById("bb-app-theme");
    if (themeStyle && themeStyle.parentNode === head) {
      if (styleEl.previousSibling !== themeStyle) {
        head.insertBefore(styleEl, themeStyle.nextSibling);
      }
      return;
    }
    if (styleEl.parentNode !== head) {
      head.appendChild(styleEl);
    }
  };

  const apply = (): void => {
    if (disposed) return;
    ensureStyleMounted();
    // Clear our overrides briefly so baseline measurement reads the active BB theme cleanly.
    styleEl.textContent = "";
    baseline = sampleThemeBaseline(doc);
    const activeConfig = previewConfig ?? saved.config;
    styleEl.textContent = buildFontsCss(activeConfig, baseline);
    notify();
  };

  const acceptIncomingRecord = (candidate: StoredFontsConfig): void => {
    if (disposed) return;
    if (!isNewerRecord(candidate, saved)) return;
    saved = candidate;
    apply();
  };

  // Observe both <html class/data-theme/data-color-mode> and <style id="bb-app-theme"> content changes
  // so switching BB palettes within the same light/dark mode recalculates baselines accurately.
  let themeStyleObserver: MutationObserver | null = null;
  let observedThemeStyle: Element | null = null;

  const attachThemeStyleObserver = (): void => {
    if (typeof MutationObserver === "undefined") return;
    const themeStyle = doc.getElementById("bb-app-theme");
    if (themeStyle === observedThemeStyle) return;
    themeStyleObserver?.disconnect();
    observedThemeStyle = themeStyle;
    if (themeStyle) {
      themeStyleObserver = new MutationObserver(() => {
        apply();
      });
      themeStyleObserver.observe(themeStyle, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    } else {
      themeStyleObserver = null;
    }
  };

  let rootObserver: MutationObserver | null = null;
  let headObserver: MutationObserver | null = null;

  if (typeof MutationObserver !== "undefined") {
    rootObserver = new MutationObserver(() => {
      apply();
    });
    rootObserver.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme", "data-color-mode"],
    });

    if (doc.head) {
      headObserver = new MutationObserver(() => {
        const previous = observedThemeStyle;
        attachThemeStyleObserver();
        if (observedThemeStyle !== previous) {
          apply();
        }
      });
      headObserver.observe(doc.head, { childList: true });
    }
    attachThemeStyleObserver();
  }

  // Cross-tab synchronization via BroadcastChannel + storage event.
  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(syncChannelName(pluginId));
      channel.onmessage = (event: MessageEvent) => {
        const parsed = StoredFontsConfigSchema.safeParse(event.data);
        if (parsed.success) {
          acceptIncomingRecord(parsed.data);
        }
      };
    } catch {
      channel = null;
    }
  }

  const handleStorage = (event: StorageEvent): void => {
    if (event.key !== configStorageKey(pluginId) || !event.newValue) return;
    try {
      const parsed = StoredFontsConfigSchema.safeParse(JSON.parse(event.newValue));
      if (parsed.success) {
        acceptIncomingRecord(parsed.data);
      }
    } catch {
      // Ignore malformed external storage payloads.
    }
  };
  win.addEventListener("storage", handleStorage);

  const controller: FontsRuntimeController = {
    pluginId,
    writerId,
    getSnapshot: () => ({
      saved,
      activeConfig: previewConfig ?? saved.config,
      isPreviewing: previewConfig !== null,
      baseline,
    }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setPreview: (config) => {
      if (disposed) return;
      previewConfig = config;
      apply();
    },
    save: (config) => {
      const next = writeStoredConfig(pluginId, config, writerId, win.localStorage);
      saved = next;
      previewConfig = null;
      try {
        channel?.postMessage(next);
      } catch {
        // Ignore closed-channel errors.
      }
      apply();
      return next;
    },
    refresh: () => {
      apply();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      rootObserver?.disconnect();
      headObserver?.disconnect();
      themeStyleObserver?.disconnect();
      win.removeEventListener("storage", handleStorage);
      try {
        channel?.close();
      } catch {
        // Ignore close errors.
      }
      styleEl.remove();
      listeners.clear();
      if (activeControllers.get(pluginId) === controller) {
        activeControllers.delete(pluginId);
      }
    },
  };

  activeControllers.set(pluginId, controller);
  apply();
  return controller;
}

export function mountFontsRuntime(pluginId: string, signal: AbortSignal): () => void {
  const controller = createFontsRuntime(pluginId);
  const cleanup = (): void => {
    controller.dispose();
  };
  if (signal.aborted) {
    cleanup();
    return cleanup;
  }
  signal.addEventListener("abort", cleanup, { once: true });
  return () => {
    signal.removeEventListener("abort", cleanup);
    cleanup();
  };
}
