import {
  experimental_Icon as BbIcon,
  definePluginApp,
  experimental_useBranches,
  experimental_usePluginId,
  type JsonValue,
  type PluginEnvironmentProviderInputsProps,
  useBbNavigate,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import * as Popover from "@radix-ui/react-popover";
import { type ReactNode, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  type appRpcContract,
  type HostStatus,
  WORKTRUNK_PROVIDER_ID,
  type WorktreeSummary,
  type WorktrunkInputs,
} from "./contract";

type WorktrunkIntent = "new" | "existing";

function validateBranchInput(branch: string): string | null {
  const trimmed = branch.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("-")) return "Branch name cannot start with '-'.";
  if (/\s/.test(trimmed)) return "Branch name cannot contain whitespace.";
  if (trimmed.includes("..") || trimmed.includes("@{") || trimmed.includes("\\")) {
    return "Branch name contains invalid git ref characters.";
  }
  if (trimmed.endsWith("/") || trimmed.endsWith(".") || trimmed.endsWith(".lock")) {
    return "Branch name has an invalid git ref suffix.";
  }
  return null;
}

function worktreePathLabel(fullPath: string): string {
  const parts = fullPath.split(/[\\/]/u).filter(Boolean);
  if (parts.length <= 2) return fullPath;
  return parts.slice(-2).join("/");
}

function readExistingPath(value: JsonValue | null): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value.kind === "existing" && typeof value.path === "string" ? value.path : null;
}

function readBaseBranchName(value: JsonValue | null): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (value.kind === "existing") return null;
  const baseBranch = value.baseBranch;
  if (typeof baseBranch !== "object" || baseBranch === null || Array.isArray(baseBranch)) return null;
  return baseBranch.kind === "named" && typeof baseBranch.name === "string" ? baseBranch.name : null;
}

function readCustomBranchName(value: JsonValue | null): string {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "";
  if (value.kind === "existing") return "";
  return typeof value.branchName === "string" ? value.branchName : "";
}

function filterItems(items: readonly string[], query: string): string[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...items];
  return items.filter((item) => item.toLowerCase().includes(normalized));
}

function PickerSectionHeader({ label }: { label: string }) {
  return <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">{label}</div>;
}

function PickerRow({
  icon,
  selected = false,
  disabled = false,
  title,
  onSelect,
  children,
}: {
  icon: string;
  selected?: boolean;
  disabled?: boolean;
  title?: string;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      onClick={onSelect}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
    >
      <BbIcon name={icon} className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 items-center gap-1.5">{children}</span>
      {selected ? <BbIcon name="Check" className="size-3.5 shrink-0 text-foreground" /> : null}
    </button>
  );
}

export function WorktrunkInputsControl({ projectId, target, value, onChange }: PluginEnvironmentProviderInputsProps) {
  const hostId = target.kind === "existing-host" ? target.hostId : null;
  const pluginId = experimental_usePluginId();
  const rpc = useRpc<typeof appRpcContract>();
  const navigate = useBbNavigate();

  const existingPath = readExistingPath(value);
  const selectedBaseBranch = readBaseBranchName(value);
  const initialCustomBranch = readCustomBranchName(value);

  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<WorktrunkIntent>(existingPath ? "existing" : "new");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [customBranch, setCustomBranch] = useState(initialCustomBranch);

  const [defaultBranch, setDefaultBranch] = useState<string | null>(null);
  const [worktrees, setWorktrees] = useState<WorktreeSummary[]>([]);
  const [worktreesLoading, setWorktreesLoading] = useState(false);
  const [worktreesError, setWorktreesError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initializedRef = useRef(false);

  const branchState = experimental_useBranches({
    projectId,
    hostId,
    query: deferredQuery.trim(),
  });

  const refreshWorktrees = useCallback(async () => {
    if (!projectId || !hostId) {
      setWorktrees([]);
      setDefaultBranch(null);
      setWorktreesError(null);
      return;
    }

    setWorktreesLoading(true);
    setWorktreesError(null);
    try {
      const result = await rpc.call("listProjectWorktrees", { projectId, hostId });
      setDefaultBranch(result.defaultBranch);
      setWorktrees(result.worktrees);
      setWorktreesError(result.available ? null : (result.error ?? "Worktrunk (wt) is unavailable."));
    } catch (error) {
      setWorktrees([]);
      setWorktreesError(error instanceof Error ? error.message : String(error));
    } finally {
      setWorktreesLoading(false);
    }
  }, [hostId, projectId, rpc]);

  useEffect(() => {
    void refreshWorktrees();
  }, [refreshWorktrees]);

  useEffect(() => {
    if (value === null && !initializedRef.current) {
      initializedRef.current = true;
      onChangeRef.current({
        status: "ready",
        value: { kind: "create", baseBranch: { kind: "default" } },
      });
    }
  }, [value]);

  useEffect(() => {
    if (open) {
      setIntent(existingPath ? "existing" : "new");
    }
  }, [existingPath, open]);

  const branchOptions = useMemo(() => {
    const merged = [
      ...branchState.branches,
      ...branchState.remoteBranches.filter((remote) => !branchState.branches.includes(remote)),
    ];
    if (defaultBranch && !merged.includes(defaultBranch)) {
      merged.unshift(defaultBranch);
    }
    return filterItems(merged, deferredQuery);
  }, [branchState.branches, branchState.remoteBranches, defaultBranch, deferredQuery]);

  const attachableWorktrees = useMemo(() => {
    const candidates = worktrees.filter((item) => !item.main);
    const normalized = deferredQuery.trim().toLowerCase();
    if (!normalized) return candidates;
    return candidates.filter(
      (item) => item.path.toLowerCase().includes(normalized) || (item.branch ?? "").toLowerCase().includes(normalized),
    );
  }, [deferredQuery, worktrees]);

  const customBranchError = validateBranchInput(customBranch);

  const emitCreateSelection = useCallback((nextBase: string | null, nextBranchName: string, closePopover: boolean) => {
    const error = validateBranchInput(nextBranchName);
    if (error) {
      onChangeRef.current({ status: "blocked", reason: error });
      return;
    }
    const trimmedBranch = nextBranchName.trim();
    const nextValue: WorktrunkInputs = {
      kind: "create",
      baseBranch: nextBase ? { kind: "named", name: nextBase } : { kind: "default" },
      ...(trimmedBranch ? { branchName: trimmedBranch } : {}),
    };
    onChangeRef.current({ status: "ready", value: nextValue });
    if (closePopover) {
      setQuery("");
      setOpen(false);
    }
  }, []);

  const emitExistingSelection = useCallback((worktree: WorktreeSummary) => {
    const nextValue: WorktrunkInputs = {
      kind: "existing",
      path: worktree.path,
      branch: worktree.branch,
    };
    onChangeRef.current({ status: "ready", value: nextValue });
    setQuery("");
    setOpen(false);
  }, []);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      void branchState.refresh().catch(() => undefined);
      void refreshWorktrees();
    } else {
      setQuery("");
    }
    setOpen(nextOpen);
  };

  const handleCustomBranchChange = (nextText: string) => {
    setCustomBranch(nextText);
    emitCreateSelection(selectedBaseBranch, nextText, false);
  };

  const openPluginSettings = () => {
    setQuery("");
    setOpen(false);
    navigate.experimental_toPluginManagement(pluginId);
  };

  const activeExisting = existingPath ? worktrees.find((item) => item.path === existingPath) : undefined;
  const resolvedBaseLabel = selectedBaseBranch ?? defaultBranch ?? branchState.branches[0] ?? "default";
  const trimmedCustomBranch = customBranch.trim();

  const triggerPrefix = existingPath === null ? "Branch from:" : "Reuse:";
  const triggerValue =
    existingPath === null
      ? trimmedCustomBranch
        ? `${resolvedBaseLabel} → ${trimmedCustomBranch}`
        : resolvedBaseLabel
      : (activeExisting?.branch ?? worktreePathLabel(existingPath));
  const triggerTitle =
    existingPath ??
    (trimmedCustomBranch
      ? `Create a Worktrunk worktree "${trimmedCustomBranch}" from ${resolvedBaseLabel}`
      : `Create a Worktrunk worktree from ${resolvedBaseLabel}`);

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger asChild disabled={projectId === null}>
        <button
          type="button"
          disabled={projectId === null}
          aria-label="Worktrunk"
          role="combobox"
          aria-expanded={open}
          title={triggerTitle}
          className={`inline-flex h-7 max-w-full items-center gap-1.5 rounded-md px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 ${
            open ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <BbIcon name={existingPath === null ? "GitMerge" : "FolderGit"} className="size-3.5 shrink-0" />
            <span className="flex min-w-0 items-baseline gap-1 truncate">
              <span className="shrink-0 text-muted-foreground">{triggerPrefix}</span>
              <span className="min-w-0 truncate font-medium text-foreground">{triggerValue}</span>
            </span>
          </span>
          <BbIcon name="ChevronDown" className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={16}
          data-bb-plugin={pluginId}
          data-bb-plugin-root=""
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            searchInputRef.current?.focus();
          }}
          className="z-50 flex w-72 flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-md outline-none"
        >
          <div className="flex items-center gap-2 border-b border-border/60 px-2.5 py-2">
            <BbIcon name="Search" className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={intent === "new" ? "Search branches" : "Search worktrees"}
              placeholder={intent === "new" ? "Search branches" : "Search worktrees"}
              className="w-full bg-transparent text-xs text-popover-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>

          <div
            className="min-h-0 max-h-80 overflow-y-auto overscroll-contain p-1"
            onWheel={(event) => event.stopPropagation()}
          >
            <PickerSectionHeader label="Work in:" />
            <PickerRow
              icon="Plus"
              selected={intent === "new"}
              title="Create a new Worktrunk worktree for this thread"
              onSelect={() => {
                setIntent("new");
                setQuery("");
                if (existingPath !== null) {
                  emitCreateSelection(null, customBranch, false);
                }
              }}
            >
              <span className="min-w-0 flex-1 truncate">New worktree</span>
            </PickerRow>
            <PickerRow
              icon="FolderGit"
              selected={intent === "existing"}
              disabled={projectId === null || hostId === null}
              title="Attach to an existing Worktrunk worktree"
              onSelect={() => {
                setIntent("existing");
                setQuery("");
                void refreshWorktrees();
              }}
            >
              <span className="min-w-0 flex-1 truncate">Existing worktree</span>
            </PickerRow>

            <div className="my-1 h-px bg-border/60" />

            {intent === "new" ? (
              <>
                <PickerSectionHeader label="Branch from:" />
                <PickerRow
                  icon="GitMerge"
                  selected={existingPath === null && selectedBaseBranch === null}
                  title="Use the repository's default branch"
                  onSelect={() => emitCreateSelection(null, customBranch, true)}
                >
                  <span className="min-w-0 flex-1 truncate">Default branch</span>
                </PickerRow>

                {branchOptions.map((branch) => (
                  <PickerRow
                    key={branch}
                    icon="GitMerge"
                    selected={existingPath === null && selectedBaseBranch === branch}
                    title={branch}
                    onSelect={() => emitCreateSelection(branch, customBranch, true)}
                  >
                    <span className="min-w-0 flex-1 truncate">{branch}</span>
                  </PickerRow>
                ))}

                {branchOptions.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                    {branchState.isLoading ? "Loading branches..." : "No branches found."}
                  </p>
                ) : null}

                <div className="my-1 h-px bg-border/60" />
                <div className="space-y-1 px-2 py-1.5">
                  <label
                    htmlFor="wt-custom-branch-name"
                    className="block text-[11px] font-medium text-muted-foreground"
                  >
                    New branch name (optional)
                  </label>
                  <input
                    id="wt-custom-branch-name"
                    type="text"
                    aria-label="New branch name"
                    value={customBranch}
                    onChange={(event) => handleCustomBranchChange(event.target.value)}
                    placeholder="Auto from thread title"
                    className="h-7 w-full rounded-md border border-border bg-card px-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                  {customBranchError ? (
                    <p className="text-[11px] text-destructive" role="status">
                      {customBranchError}
                    </p>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <PickerSectionHeader label="Existing worktree:" />
                {attachableWorktrees.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                    {worktreesLoading
                      ? "Loading worktrees..."
                      : worktreesError
                        ? worktreesError
                        : worktrees.filter((item) => !item.main).length === 0
                          ? "No existing worktrees found."
                          : "No matching worktrees found."}
                  </p>
                ) : (
                  attachableWorktrees.map((worktree) => (
                    <PickerRow
                      key={worktree.path}
                      icon="FolderGit"
                      selected={worktree.path === existingPath}
                      disabled={worktree.prunable}
                      title={worktree.path}
                      onSelect={() => emitExistingSelection(worktree)}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="min-w-0 truncate">{worktree.branch ?? "Detached HEAD"}</span>
                        <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                          {worktreePathLabel(worktree.path)}
                          {worktree.locked ? " · locked" : ""}
                          {worktree.prunable ? " · prunable" : ""}
                        </span>
                      </span>
                    </PickerRow>
                  ))
                )}
              </>
            )}
          </div>

          <div className="border-t border-border/60 p-1">
            <PickerRow icon="Settings" title="Open Worktrunk plugin settings" onSelect={openPluginSettings}>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">Worktrunk settings</span>
            </PickerRow>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function WorktrunkHostsStatus() {
  const rpc = useRpc<typeof appRpcContract>();
  const [hosts, setHosts] = useState<HostStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await rpc.call("listHostStatuses", {});
      setHosts(result.hosts);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [rpc]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4 text-sm text-foreground">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Checks whether <code className="rounded bg-muted px-1 py-0.5">wt</code> is installed on each enrolled BB
          machine.
        </p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="rounded-md border border-border bg-muted/50 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60"
        >
          {loading ? "Checking..." : "Refresh"}
        </button>
      </div>

      {error && <p className="text-xs text-destructive">{error}</p>}

      {!loading && hosts.length === 0 && !error && (
        <p className="text-xs text-muted-foreground">No enrolled machines found.</p>
      )}

      {hosts.length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {hosts.map((host) => (
            <li key={host.hostId} className="flex flex-col gap-0.5 px-3 py-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground">{host.name}</span>
                <span className={host.available ? "text-foreground" : "text-muted-foreground"}>
                  {host.available
                    ? `Ready${host.version ? ` (${host.version})` : ""}`
                    : host.online
                      ? "Not available"
                      : "Offline"}
                </span>
              </div>
              {host.binaryPath && (
                <span className="font-mono text-[11px] text-muted-foreground">{host.binaryPath}</span>
              )}
              {host.error && !host.available && <span className="text-[11px] text-destructive">{host.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_environmentProviderInputs({
    environmentProviderId: WORKTRUNK_PROVIDER_ID,
    component: WorktrunkInputsControl,
  });

  app.slots.settingsSection({
    id: "worktrunk-hosts",
    title: "Worktrunk CLI Status",
    description: "Inspect Worktrunk (wt) availability and resolved paths across your machines.",
    component: WorktrunkHostsStatus,
  });
});
