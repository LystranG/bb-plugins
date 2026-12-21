import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  type FontRole,
  formatFontFamilyInput,
  isGenericFontFamily,
  parseFontFamilyInput,
  sanitizeFontFamilies,
} from "./contract";
import { type LocalFontRecord, searchFontSuggestions } from "./font-discovery";

export interface FontPickerProps {
  fontRole: FontRole;
  label: string;
  families: string[] | null;
  themeDefault: string;
  installedFonts: readonly LocalFontRecord[];
  installedFontsSource?: "browser" | "system" | "cache" | null;
  onChange: (next: string[] | null) => void;
}

/**
 * Splits a comma-separated font stack into already-entered prefix families
 * and the active segment currently being typed for inline autocomplete.
 */
function splitActiveSegment(raw: string): { prefixFamilies: string[]; activeQuery: string; hasComma: boolean } {
  const lastComma = raw.lastIndexOf(",");
  if (lastComma === -1) {
    return { prefixFamilies: [], activeQuery: raw.trim(), hasComma: false };
  }
  const prefixFamilies = parseFontFamilyInput(raw.slice(0, lastComma)) ?? [];
  const activeQuery = raw.slice(lastComma + 1).trim();
  return { prefixFamilies, activeQuery, hasComma: true };
}

export function FontPicker({
  fontRole,
  label,
  families,
  themeDefault,
  installedFonts,
  installedFontsSource = null,
  onChange,
}: FontPickerProps) {
  const inputId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const stackText = formatFontFamilyInput(families);
  const [draftText, setDraftText] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [browseAllMode, setBrowseAllMode] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const displayValue = draftText ?? stackText;
  const { prefixFamilies, activeQuery, hasComma } = useMemo(() => splitActiveSegment(displayValue), [displayValue]);

  const effectiveQuery = browseAllMode ? "" : activeQuery;

  const suggestions = useMemo(
    () => searchFontSuggestions(fontRole, effectiveQuery, installedFonts, 60),
    [fontRole, effectiveQuery, installedFonts],
  );

  // Keep highlighted index in bounds whenever the filtered list shrinks.
  const clampedHighlight = suggestions.length > 0 ? Math.min(highlightedIndex, suggestions.length - 1) : -1;

  const selectedSet = useMemo(() => new Set((families ?? []).map((entry) => entry.toLowerCase())), [families]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
        setBrowseAllMode(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [dropdownOpen]);

  const commitText = (value: string) => {
    setDraftText(null);
    onChange(parseFontFamilyInput(value));
  };

  const applyCompletion = (name: string) => {
    const nextStack = hasComma
      ? sanitizeFontFamilies([...prefixFamilies, name])
      : sanitizeFontFamilies([
          name,
          ...(families ?? []).slice(1).filter((entry) => entry.toLowerCase() !== name.toLowerCase()),
        ]);
    setDraftText(null);
    setDropdownOpen(false);
    setBrowseAllMode(false);
    onChange(nextStack);
  };

  const appendFallback = (name: string) => {
    const current = families ?? [];
    setDraftText(null);
    setBrowseAllMode(false);
    onChange(sanitizeFontFamilies([...current, name]));
  };

  const removeChip = (index: number) => {
    if (!families) return;
    const next = families.filter((_, i) => i !== index);
    setDraftText(null);
    onChange(next.length > 0 ? next : null);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!dropdownOpen) {
        setDropdownOpen(true);
        setHighlightedIndex(0);
      } else if (suggestions.length > 0) {
        setHighlightedIndex((index) => (index + 1) % suggestions.length);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!dropdownOpen) {
        setDropdownOpen(true);
        setHighlightedIndex(Math.max(0, suggestions.length - 1));
      } else if (suggestions.length > 0) {
        setHighlightedIndex((index) => (index - 1 + suggestions.length) % suggestions.length);
      }
      return;
    }

    if (event.key === "Enter" && dropdownOpen && clampedHighlight >= 0) {
      const target = suggestions[clampedHighlight];
      if (target) {
        event.preventDefault();
        applyCompletion(target.name);
      }
      return;
    }

    if (event.key === "Tab" && dropdownOpen && effectiveQuery.length > 0 && clampedHighlight >= 0) {
      const target = suggestions[clampedHighlight];
      if (target && target.name.toLowerCase() !== effectiveQuery.toLowerCase()) {
        event.preventDefault();
        applyCompletion(target.name);
      }
      return;
    }

    if (event.key === "Escape" && dropdownOpen) {
      event.preventDefault();
      setDropdownOpen(false);
      setBrowseAllMode(false);
    }
  };

  const sourceHint =
    installedFonts.length > 0
      ? `${installedFonts.length} local fonts${installedFontsSource === "system" ? " (system)" : installedFontsSource === "browser" ? " (browser)" : ""}`
      : "Presets & generics";

  return (
    <div ref={containerRef} className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className="text-xs font-medium text-foreground">
          {label}
        </label>
        <div className="flex items-center gap-2">
          {families ? (
            <button
              type="button"
              onClick={() => {
                setDraftText(null);
                setDropdownOpen(false);
                onChange(null);
              }}
              className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
            >
              Use theme default
            </button>
          ) : (
            <span className="text-[11px] text-muted-foreground">Inheriting theme</span>
          )}
        </div>
      </div>

      <div className="relative">
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            role="combobox"
            aria-expanded={dropdownOpen}
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={
              dropdownOpen && clampedHighlight >= 0 ? `${listboxId}-option-${clampedHighlight}` : undefined
            }
            value={displayValue}
            onFocus={() => {
              setDropdownOpen(true);
              setHighlightedIndex(0);
            }}
            onChange={(event) => {
              const nextValue = event.target.value;
              setDraftText(nextValue);
              setBrowseAllMode(false);
              setDropdownOpen(true);
              setHighlightedIndex(0);
              onChange(parseFontFamilyInput(nextValue));
            }}
            onKeyDown={handleKeyDown}
            onBlur={() => {
              if (draftText !== null) {
                commitText(draftText);
              }
            }}
            placeholder="Type to search local fonts, or enter comma-separated fallback stack..."
            className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (dropdownOpen && browseAllMode) {
                setDropdownOpen(false);
                setBrowseAllMode(false);
              } else {
                setBrowseAllMode(true);
                setDropdownOpen(true);
                setHighlightedIndex(0);
                inputRef.current?.focus();
              }
            }}
            className="h-8 shrink-0 rounded-md border border-border bg-muted/60 px-2.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            {dropdownOpen && browseAllMode ? "Close" : "All fonts"}
          </button>
        </div>

        {dropdownOpen ? (
          <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-lg border border-border bg-card shadow-lg overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground">
              <span>
                {effectiveQuery
                  ? `Matches for "${effectiveQuery}" (${suggestions.length})`
                  : `${sourceHint} · Showing ${suggestions.length}`}
              </span>
              <span className="hidden sm:inline">↑↓ navigate · Enter/Tab complete · Esc close</span>
            </div>

            <div
              id={listboxId}
              role="listbox"
              aria-label={`${label} suggestions`}
              className="max-h-60 overflow-y-auto divide-y divide-border/50"
            >
              {suggestions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                  No matching fonts for &ldquo;{effectiveQuery}&rdquo;. Press Enter or keep typing to use it as a custom
                  family name.
                </div>
              ) : (
                suggestions.map((item, index) => {
                  const lower = item.name.toLowerCase();
                  const isInStack = selectedSet.has(lower);
                  const isHighlighted = index === clampedHighlight;
                  const previewFamily = isGenericFontFamily(item.name) ? item.name : JSON.stringify(item.name);

                  return (
                    <div
                      key={item.name}
                      id={`${listboxId}-option-${index}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={isHighlighted}
                      onMouseEnter={() => setHighlightedIndex(index)}
                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs ${
                        isHighlighted ? "bg-muted text-foreground" : "hover:bg-muted/50"
                      }`}
                    >
                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => applyCompletion(item.name)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-foreground" style={{ fontFamily: previewFamily }}>
                            {item.name}
                          </span>
                          <span className="shrink-0 rounded bg-background/80 border border-border/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {item.source === "installed"
                              ? "Installed"
                              : item.source === "preset"
                                ? "Preset"
                                : "Generic"}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">{item.detail}</div>
                      </button>

                      <button
                        type="button"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => appendFallback(item.name)}
                        disabled={isInStack}
                        title={isInStack ? "Already in fallback stack" : `Append ${item.name} as fallback`}
                        className="shrink-0 rounded border border-border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                      >
                        {isInStack ? "Added" : "+ Fallback"}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : null}
      </div>

      {families && families.length > 0 ? (
        <ul className="flex flex-wrap items-center gap-1.5" aria-label="Active font fallback stack">
          {families.map((family, index) => (
            <li
              key={family}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/60 px-2 py-0.5 text-[11px] text-foreground"
            >
              <span className="text-[10px] text-muted-foreground">{index === 0 ? "1st" : `+${index}`}</span>
              <span>{family}</span>
              <button
                type="button"
                onClick={() => removeChip(index)}
                aria-label={`Remove ${family}`}
                className="ml-0.5 text-muted-foreground hover:text-destructive"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="truncate text-[11px] text-muted-foreground" title={themeDefault}>
        Theme default: <span className="text-foreground/80">{themeDefault}</span>
      </p>
    </div>
  );
}
