import { experimental_Diff as Diff, definePluginApp, experimental_usePluginId, useRpc } from "@get-bb/plugin-sdk/app";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createFontsRuntime, type FontsRuntimeController, getFontsRuntime, mountFontsRuntime } from "./client-runtime";
import {
  type CodeRoleConfig,
  cloneConfig,
  configsEqual,
  createDefaultCodeRole,
  createDefaultConfig,
  createDefaultTerminalRole,
  createDefaultTypographyRole,
  FONT_ROLES,
  FONT_SIZE_RANGE,
  FONT_STYLES,
  FONT_WEIGHT_OPTIONS,
  type FontRole,
  type FontStyleValue,
  type FontsConfig,
  type FontsRpcContract,
  isConfigCustomized,
  isRoleCustomized,
  LETTER_SPACING_RANGE,
  LIGATURE_MODES,
  LINE_HEIGHT_RANGE,
  type LigatureMode,
  type TypographyRoleConfig,
} from "./contract";
import {
  getInitialDiscoveryState,
  isLocalClientOrigin,
  isLocalFontsPermissionGranted,
  type LocalFontDiscoveryState,
  type LocalFontRecord,
  loadCachedLocalFonts,
  queryInstalledFonts,
  saveCachedLocalFonts,
  systemFamiliesToRecords,
} from "./font-discovery";
import { FontPicker } from "./font-picker";

const ROLE_META: Record<FontRole, { label: string; summary: string }> = {
  ui: {
    label: "Interface",
    summary: "App chrome, navigation, chat messages, headings, and diff headers.",
  },
  code: {
    label: "Code & Diffs",
    summary: "Inline code, fenced blocks, source viewer, and diff viewer.",
  },
  terminal: {
    label: "Terminal",
    summary: "Integrated xterm terminal font family via BB's --font-terminal token.",
  },
  serif: {
    label: "Serif",
    summary: "Serif typography surfaces (.font-serif).",
  },
};

const SAMPLE_DIFF_PATCH = `@@ -1,5 +1,6 @@
 export function formatScale(base: number, target: number): string {
-  if (base <= 0) return "1rem";
-  return \`\${target / base}rem\`;
+  if (base <= 0 || target <= 0) return "1rem";
+  const ratio = Math.round((target / base) * 1000) / 1000;
+  return \`\${ratio}rem\`;
 }`;

interface NumericFieldProps {
  label: string;
  unit?: string;
  value: number | null;
  themeFallback: string;
  min: number;
  max: number;
  step: number;
  onChange: (next: number | null) => void;
}

function NumericField({ label, unit, value, themeFallback, min, max, step, onChange }: NumericFieldProps) {
  const id = useId();
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-foreground">
          {label}
          {unit ? <span className="ml-1 font-normal text-muted-foreground">({unit})</span> : null}
        </label>
        {value !== null ? (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2"
          >
            Reset
          </button>
        ) : (
          <span className="text-[11px] text-muted-foreground">Theme: {themeFallback}</span>
        )}
      </div>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        value={value ?? ""}
        placeholder={themeFallback}
        onChange={(event) => {
          const raw = event.target.value.trim();
          if (!raw) {
            onChange(null);
            return;
          }
          const parsed = Number(raw);
          if (!Number.isFinite(parsed)) return;
          if (parsed < min || parsed > max) return;
          onChange(parsed);
        }}
        className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
      />
    </div>
  );
}

interface TypographyControlsProps {
  fontRole: "ui" | "code" | "serif";
  config: TypographyRoleConfig;
  codeLigatures?: LigatureMode;
  sizeFallback: string;
  weightFallback: string;
  lineHeightFallback: string;
  onChange: (next: TypographyRoleConfig) => void;
  onLigaturesChange?: (next: LigatureMode) => void;
}

function TypographyControls({
  fontRole,
  config,
  codeLigatures,
  sizeFallback,
  weightFallback,
  lineHeightFallback,
  onChange,
  onLigaturesChange,
}: TypographyControlsProps) {
  const weightId = useId();
  const styleId = useId();
  const ligaturesId = useId();

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <NumericField
        label="Font size"
        unit="px"
        value={config.size}
        themeFallback={sizeFallback}
        min={FONT_SIZE_RANGE.min}
        max={FONT_SIZE_RANGE.max}
        step={FONT_SIZE_RANGE.step}
        onChange={(size) => onChange({ ...config, size })}
      />

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={weightId} className="text-xs font-medium text-foreground">
            Font weight
          </label>
          {config.weight !== null ? (
            <button
              type="button"
              onClick={() => onChange({ ...config, weight: null })}
              className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2"
            >
              Reset
            </button>
          ) : (
            <span className="text-[11px] text-muted-foreground">Theme: {weightFallback}</span>
          )}
        </div>
        <select
          id={weightId}
          value={config.weight ?? ""}
          onChange={(event) => {
            const raw = event.target.value;
            onChange({ ...config, weight: raw ? Number(raw) : null });
          }}
          className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">Theme default ({weightFallback})</option>
          {FONT_WEIGHT_OPTIONS.map((weight) => (
            <option key={weight} value={weight}>
              {weight}
            </option>
          ))}
        </select>
      </div>

      <NumericField
        label="Line height"
        value={config.lineHeight}
        themeFallback={lineHeightFallback}
        min={LINE_HEIGHT_RANGE.min}
        max={LINE_HEIGHT_RANGE.max}
        step={LINE_HEIGHT_RANGE.step}
        onChange={(lineHeight) => onChange({ ...config, lineHeight })}
      />

      <NumericField
        label="Letter spacing"
        unit="em"
        value={config.letterSpacing}
        themeFallback="0"
        min={LETTER_SPACING_RANGE.min}
        max={LETTER_SPACING_RANGE.max}
        step={LETTER_SPACING_RANGE.step}
        onChange={(letterSpacing) => onChange({ ...config, letterSpacing })}
      />

      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={styleId} className="text-xs font-medium text-foreground">
            Font style
          </label>
          {config.style !== null ? (
            <button
              type="button"
              onClick={() => onChange({ ...config, style: null })}
              className="text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2"
            >
              Reset
            </button>
          ) : (
            <span className="text-[11px] text-muted-foreground">Theme: normal</span>
          )}
        </div>
        <select
          id={styleId}
          value={config.style ?? ""}
          onChange={(event) => {
            const raw = event.target.value;
            onChange({ ...config, style: raw ? (raw as FontStyleValue) : null });
          }}
          className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">Theme default</option>
          {FONT_STYLES.map((style) => (
            <option key={style} value={style}>
              {style}
            </option>
          ))}
        </select>
      </div>

      {fontRole === "code" && onLigaturesChange ? (
        <div className="space-y-1">
          <label htmlFor={ligaturesId} className="block text-xs font-medium text-foreground">
            Ligatures
          </label>
          <select
            id={ligaturesId}
            value={codeLigatures ?? "default"}
            onChange={(event) => onLigaturesChange(event.target.value as LigatureMode)}
            className="h-8 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          >
            {LIGATURE_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode === "default" ? "Theme default" : mode === "on" ? "Enabled (liga, calt)" : "Disabled"}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  );
}

function SpecimenPreview({ fontRole }: { fontRole: FontRole }) {
  if (fontRole === "ui") {
    return (
      <div
        data-bb-fonts-preview=""
        className="rounded-lg border border-border bg-background p-3.5 space-y-2"
        style={{ fontFamily: "var(--font-sans)" }}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="text-foreground"
            style={{ fontSize: "var(--text-base, 0.9375rem)", fontWeight: "var(--font-weight-semibold, 600)" }}
          >
            Interface preview · 界面字体预览
          </span>
          <span className="text-muted-foreground" style={{ fontSize: "var(--text-xs, 0.75rem)" }}>
            12:45 · main
          </span>
        </div>
        <p
          className="text-foreground/90"
          style={{
            fontSize: "var(--text-sm, 0.8125rem)",
            fontWeight: "var(--font-weight-normal, 400)",
            lineHeight: "var(--leading-normal, 1.5)",
            letterSpacing: "var(--tracking-normal, 0em)",
          }}
        >
          The quick brown fox jumps over the lazy dog. 0123456789 —
          清晰的层级与舒适的阅读间距有助于长时间浏览对话和代码评审。
        </p>
      </div>
    );
  }

  if (fontRole === "code") {
    return (
      <div data-bb-fonts-preview="" className="space-y-2.5">
        <div className="rounded-lg border border-border bg-background p-3 space-y-2">
          <p className="text-xs text-muted-foreground">
            Inline sample: call{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-foreground">buildFontsCss(draft)</code> when
            <code className="ml-1 rounded bg-muted px-1 py-0.5 text-foreground">revision !== saved</code>.
          </p>
          <pre className="overflow-x-auto rounded-md border border-border/70 bg-muted/40 p-2.5 text-foreground">
            <code>{`const isReady = (a: number, b: number) => a !== b && a <= b;\n// Ligatures: => !== === -> >= <= |> ::`}</code>
          </pre>
        </div>

        <div className="overflow-hidden rounded-lg border border-border bg-background">
          <div className="border-b border-border bg-muted/40 px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
            Diff viewer preview
          </div>
          <Diff patch={SAMPLE_DIFF_PATCH} path="scale.ts" view="unified" showLineNumbers />
        </div>
      </div>
    );
  }

  if (fontRole === "terminal") {
    return (
      <div
        data-bb-fonts-preview=""
        className="rounded-lg border border-border bg-zinc-950 p-3.5 text-zinc-100"
        style={{ fontFamily: "var(--font-terminal)", fontSize: "12px", lineHeight: 1.45 }}
      >
        <div className="text-emerald-400">~/bb-plugins (main) ❯ pnpm run verify</div>
        <div className="text-zinc-300"> ✓ biome check · 0 diagnostics</div>
        <div className="text-zinc-300"> ✓ vitest run · 18 passed (4 files)</div>
        <div className="text-zinc-400"> ┌──────────────────────────────┐</div>
        <div className="text-zinc-400"> │ 0O 1lI [] {} -&gt; == != 中文测试 │</div>
        <div className="text-zinc-400"> └──────────────────────────────┘</div>
      </div>
    );
  }

  return (
    <div data-bb-fonts-preview="" className="rounded-lg border border-border bg-background p-3.5">
      <p className="font-serif text-foreground">
        Typography is the craft of endowing human language with a durable visual form. 衬线体适合长文阅读与文档摘录。
      </p>
    </div>
  );
}

function FontsSettings() {
  const pluginId = experimental_usePluginId();
  const rpc = useRpc<FontsRpcContract>();
  const ownedRuntimeRef = useRef<FontsRuntimeController | null>(null);

  const [runtime, setRuntime] = useState<FontsRuntimeController>(() => {
    const existing = getFontsRuntime(pluginId);
    if (existing) return existing;
    const created = createFontsRuntime(pluginId);
    ownedRuntimeRef.current = created;
    return created;
  });

  useEffect(() => {
    const existing = getFontsRuntime(pluginId);
    if (existing && existing !== runtime) {
      ownedRuntimeRef.current?.dispose();
      ownedRuntimeRef.current = null;
      setRuntime(existing);
    }
    return () => {
      // Revert any unsaved live preview on unmount.
      runtime.setPreview(null);
      ownedRuntimeRef.current?.dispose();
      ownedRuntimeRef.current = null;
    };
  }, [pluginId, runtime]);

  const [snapshot, setSnapshot] = useState(() => runtime.getSnapshot());
  const [draft, setDraft] = useState<FontsConfig>(() => cloneConfig(runtime.getSnapshot().saved.config));
  const [activeRole, setActiveRole] = useState<FontRole>("ui");
  const [hasConflict, setHasConflict] = useState(false);

  const isDirty = useMemo(() => !configsEqual(draft, snapshot.saved.config), [draft, snapshot.saved.config]);
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  const lastRevisionRef = useRef(snapshot.saved.revision);

  useEffect(() => {
    return runtime.subscribe(() => {
      const next = runtime.getSnapshot();
      setSnapshot(next);
      if (next.saved.revision !== lastRevisionRef.current) {
        lastRevisionRef.current = next.saved.revision;
        if (next.saved.writer !== runtime.writerId) {
          if (isDirtyRef.current) {
            setHasConflict(true);
          } else {
            setDraft(cloneConfig(next.saved.config));
          }
        }
      }
    });
  }, [runtime]);

  // Apply live draft preview whenever the user edits controls.
  useEffect(() => {
    if (isDirty) {
      runtime.setPreview(draft);
    } else {
      runtime.setPreview(null);
    }
  }, [draft, isDirty, runtime]);

  const [installedFonts, setInstalledFonts] = useState<LocalFontRecord[]>(() => loadCachedLocalFonts(pluginId));
  const [installedFontsSource, setInstalledFontsSource] = useState<"browser" | "system" | "cache" | null>(() =>
    loadCachedLocalFonts(pluginId).length > 0 ? "cache" : null,
  );
  const [discoveryState, setDiscoveryState] = useState<LocalFontDiscoveryState>(() => {
    const cached = loadCachedLocalFonts(pluginId);
    return cached.length > 0 ? "available" : getInitialDiscoveryState();
  });
  const [discoveryMessage, setDiscoveryMessage] = useState<string | null>(null);

  // Automatically populate local fonts on mount:
  // 1) If browser Local Font Access permission is already granted, silently refresh from browser.
  // 2) Otherwise on local BB desktop / localhost, fetch OS-installed fonts via server RPC with zero prompt.
  useEffect(() => {
    let cancelled = false;
    const autoLoad = async () => {
      if (await isLocalFontsPermissionGranted()) {
        const browserResult = await queryInstalledFonts(pluginId);
        if (!cancelled && browserResult.state === "available" && browserResult.fonts.length > 0) {
          setInstalledFonts(browserResult.fonts);
          setInstalledFontsSource("browser");
          setDiscoveryState("available");
          setDiscoveryMessage(null);
          return;
        }
      }

      if (!isLocalClientOrigin()) return;

      try {
        const result = await rpc.call("listSystemFonts", {});
        if (cancelled) return;
        const records = systemFamiliesToRecords(result.families);
        if (records.length > 0) {
          saveCachedLocalFonts(pluginId, records);
          setInstalledFonts(records);
          setInstalledFontsSource("system");
          setDiscoveryState("available");
          setDiscoveryMessage(null);
        }
      } catch {
        // Silent best-effort on mount; manual refresh button still reports actionable errors.
      }
    };
    void autoLoad();
    return () => {
      cancelled = true;
    };
  }, [pluginId, rpc]);

  const handleLoadInstalledFonts = async () => {
    setDiscoveryState("loading");
    setDiscoveryMessage(null);

    const browserResult = await queryInstalledFonts(pluginId);
    if (browserResult.state === "available" && browserResult.fonts.length > 0) {
      setDiscoveryState("available");
      setInstalledFonts(browserResult.fonts);
      setInstalledFontsSource("browser");
      return;
    }

    // Fall back to BB server OS font enumeration (zero permission prompt on desktop/localhost).
    try {
      const systemResult = await rpc.call("listSystemFonts", { refresh: true });
      const records = systemFamiliesToRecords(systemResult.families);
      if (records.length > 0) {
        saveCachedLocalFonts(pluginId, records);
        setDiscoveryState("available");
        setInstalledFonts(records);
        setInstalledFontsSource("system");
        setDiscoveryMessage(
          isLocalClientOrigin()
            ? null
            : "Loaded fonts from the BB server machine because this browser does not allow local font discovery.",
        );
        return;
      }
    } catch {
      // Fall through to report browser discovery status below.
    }

    setDiscoveryState(browserResult.state);
    setInstalledFonts(browserResult.fonts);
    setDiscoveryMessage(browserResult.message);
  };

  const handleSave = () => {
    const savedRecord = runtime.save(draft);
    lastRevisionRef.current = savedRecord.revision;
    setDraft(cloneConfig(savedRecord.config));
    setHasConflict(false);
  };

  const handleDiscard = () => {
    setDraft(cloneConfig(snapshot.saved.config));
    setHasConflict(false);
    runtime.setPreview(null);
  };

  const handleResetRole = (role: FontRole) => {
    setDraft((current) => {
      switch (role) {
        case "ui":
          return { ...current, ui: createDefaultTypographyRole() };
        case "code":
          return { ...current, code: createDefaultCodeRole() };
        case "terminal":
          return { ...current, terminal: createDefaultTerminalRole() };
        case "serif":
          return { ...current, serif: createDefaultTypographyRole() };
      }
    });
  };

  const handleResetAll = () => {
    setDraft(createDefaultConfig());
  };

  const baseline = snapshot.baseline;
  const anyCustomized = isConfigCustomized(draft);

  return (
    <div data-bb-fonts-settings="" className="space-y-4">
      {/* Header action bar: local font discovery + save/discard/reset */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleLoadInstalledFonts}
            disabled={discoveryState === "loading"}
            className="h-8 rounded-md border border-border bg-muted/60 px-3 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
          >
            {discoveryState === "loading"
              ? "Loading installed fonts..."
              : installedFonts.length > 0
                ? `Refresh installed fonts (${installedFonts.length})`
                : "Load installed fonts"}
          </button>
          <span className="text-xs text-muted-foreground">Stored locally on this client · syncs across open tabs</span>
        </div>

        <div className="flex items-center gap-2">
          {anyCustomized ? (
            <button
              type="button"
              onClick={handleResetAll}
              className="h-8 rounded-md border border-border px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Reset all
            </button>
          ) : null}
          {isDirty ? (
            <button
              type="button"
              onClick={handleDiscard}
              className="h-8 rounded-md border border-border px-2.5 text-xs text-foreground hover:bg-muted"
            >
              Discard
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleSave}
            disabled={!isDirty}
            className="h-8 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40"
          >
            {isDirty ? "Save settings" : "Saved"}
          </button>
        </div>
      </div>

      {discoveryMessage ? (
        <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          {discoveryMessage}
        </div>
      ) : null}

      {hasConflict ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/60 px-3 py-2 text-xs text-foreground"
        >
          <span>Newer font settings were saved in another tab or window.</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDiscard}
              className="rounded border border-border bg-background px-2 py-1 text-xs hover:bg-muted"
            >
              Load latest
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded bg-primary px-2 py-1 text-xs text-primary-foreground hover:opacity-90"
            >
              Overwrite with draft
            </button>
          </div>
        </div>
      ) : null}

      {/* Role switcher tabs */}
      <div role="tablist" aria-label="Font roles" className="flex flex-wrap gap-1.5 border-b border-border pb-2">
        {FONT_ROLES.map((role) => {
          const active = activeRole === role;
          const customized = isRoleCustomized(draft, role);
          return (
            <button
              key={role}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveRole(role)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                active ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              }`}
            >
              <span>{ROLE_META[role].label}</span>
              {customized ? (
                <>
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-primary" />
                  <span className="sr-only"> (customized)</span>
                </>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Active role configuration card */}
      <div role="tabpanel" className="rounded-lg border border-border bg-card p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-foreground">{ROLE_META[activeRole].label}</h4>
            <p className="text-xs text-muted-foreground">{ROLE_META[activeRole].summary}</p>
          </div>
          {isRoleCustomized(draft, activeRole) ? (
            <button
              type="button"
              onClick={() => handleResetRole(activeRole)}
              className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
            >
              Reset {ROLE_META[activeRole].label.toLowerCase()}
            </button>
          ) : null}
        </div>

        {activeRole === "ui" ? (
          <>
            <FontPicker
              fontRole="ui"
              label="Interface font family"
              families={draft.ui.families}
              themeDefault={baseline.fontSans}
              installedFonts={installedFonts}
              installedFontsSource={installedFontsSource}
              onChange={(families) => setDraft((c) => ({ ...c, ui: { ...c.ui, families } }))}
            />
            <TypographyControls
              fontRole="ui"
              config={draft.ui}
              sizeFallback={`${baseline.textSmPx}px`}
              weightFallback={String(baseline.fontWeightNormal)}
              lineHeightFallback={String(baseline.textSmLineHeight)}
              onChange={(ui) => setDraft((c) => ({ ...c, ui }))}
            />
          </>
        ) : null}

        {activeRole === "code" ? (
          <>
            <FontPicker
              fontRole="code"
              label="Code & diff font family"
              families={draft.code.families}
              themeDefault={baseline.fontMono}
              installedFonts={installedFonts}
              installedFontsSource={installedFontsSource}
              onChange={(families) => setDraft((c) => ({ ...c, code: { ...c.code, families } }))}
            />
            <TypographyControls
              fontRole="code"
              config={draft.code}
              codeLigatures={draft.code.ligatures}
              sizeFallback="12px"
              weightFallback="400"
              lineHeightFallback="1.5"
              onChange={(nextRole) =>
                setDraft((c) => ({
                  ...c,
                  code: { ...nextRole, ligatures: c.code.ligatures } satisfies CodeRoleConfig,
                }))
              }
              onLigaturesChange={(ligatures) => setDraft((c) => ({ ...c, code: { ...c.code, ligatures } }))}
            />
            {draft.code.lineHeight !== null ? (
              <p className="rounded-md border border-border/80 bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
                Note: BB&apos;s source viewer virtual scroll assumes 18px lines by default. Custom diff/code line
                heights are applied via <code>--diffs-line-height</code>; check long files if using extreme values.
              </p>
            ) : null}
          </>
        ) : null}

        {activeRole === "terminal" ? (
          <>
            <FontPicker
              fontRole="terminal"
              label="Terminal font family (--font-terminal)"
              families={draft.terminal.families}
              themeDefault={baseline.fontTerminal}
              installedFonts={installedFonts}
              installedFontsSource={installedFontsSource}
              onChange={(families) => setDraft((c) => ({ ...c, terminal: { families } }))}
            />
            <div className="rounded-md border border-border/80 bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground space-y-1">
              <p className="font-medium text-foreground">How BB applies terminal fonts</p>
              <p>
                BB reads <code className="text-foreground">--font-terminal</code> when opening a new terminal and when
                switching themes or light/dark mode. Already-open terminals pick up the new family after reopening or
                toggling theme/mode.
              </p>
              <p>
                Terminal font size, weight, and line height are currently fixed by BB core and not yet exposed as CSS
                tokens. Tip: include a Nerd Font and a CJK fallback in your stack (e.g.{" "}
                <code className="text-foreground">JetBrainsMono Nerd Font Mono, PingFang SC</code>).
              </p>
            </div>
          </>
        ) : null}

        {activeRole === "serif" ? (
          <>
            <FontPicker
              fontRole="serif"
              label="Serif font family"
              families={draft.serif.families}
              themeDefault={baseline.fontSerif}
              installedFonts={installedFonts}
              installedFontsSource={installedFontsSource}
              onChange={(families) => setDraft((c) => ({ ...c, serif: { ...c.serif, families } }))}
            />
            <TypographyControls
              fontRole="serif"
              config={draft.serif}
              sizeFallback="15px"
              weightFallback="400"
              lineHeightFallback="1.6"
              onChange={(serif) => setDraft((c) => ({ ...c, serif }))}
            />
          </>
        ) : null}

        <div className="space-y-1.5 pt-2 border-t border-border/70">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Live preview</div>
          <SpecimenPreview fontRole={activeRole} />
        </div>
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.contentScripts.register({
    id: "typography-runtime",
    mount({ pluginId, signal }) {
      return mountFontsRuntime(pluginId, signal);
    },
  });

  app.slots.settingsSection({
    id: "custom-fonts-settings",
    title: "Custom Fonts",
    description: "Customize interface, code, diff, terminal, and serif fonts on this client.",
    component: FontsSettings,
  });
});
