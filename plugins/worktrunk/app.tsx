import { definePluginApp, type PluginEnvironmentProviderInputsProps, useRpc } from "@get-bb/plugin-sdk/app";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type appRpcContract,
  type HostStatus,
  WORKTRUNK_PROVIDER_ID,
  type WorktreeSummary,
  type WorktrunkInputs,
} from "./contract";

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

function shortPath(fullPath: string): string {
  const parts = fullPath.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return fullPath;
  return `…/${parts.slice(-2).join("/")}`;
}

export function WorktrunkInputsControl({ projectId, target, onChange }: PluginEnvironmentProviderInputsProps) {
  const rpc = useRpc<typeof appRpcContract>();
  const [mode, setMode] = useState<"create" | "existing">("create");
  const [baseBranchName, setBaseBranchName] = useState("");
  const [branchName, setBranchName] = useState("");
  const [selectedExistingPath, setSelectedExistingPath] = useState("");

  const [loading, setLoading] = useState(false);
  const [defaultBranch, setDefaultBranch] = useState<string | null>(null);
  const [worktrees, setWorktrees] = useState<WorktreeSummary[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const hostId = target.kind === "existing-host" ? target.hostId : null;

  useEffect(() => {
    if (!projectId || !hostId) {
      setWorktrees([]);
      setDefaultBranch(null);
      setLoadError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);

    rpc
      .call("listProjectWorktrees", { projectId, hostId })
      .then((result) => {
        if (cancelled) return;
        setDefaultBranch(result.defaultBranch);
        setWorktrees(result.worktrees);
        setLoadError(result.available ? null : (result.error ?? "Worktrunk (wt) is unavailable."));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : String(error));
        setWorktrees([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [hostId, projectId, rpc]);

  const attachableWorktrees = useMemo(() => worktrees.filter((item) => !item.main && !item.prunable), [worktrees]);

  const branchSuggestions = useMemo(() => {
    const names = new Set<string>();
    if (defaultBranch) names.add(defaultBranch);
    for (const item of worktrees) {
      if (item.branch) names.add(item.branch);
    }
    return [...names];
  }, [defaultBranch, worktrees]);

  useEffect(() => {
    if (mode === "existing" && !selectedExistingPath && attachableWorktrees[0]) {
      setSelectedExistingPath(attachableWorktrees[0].path);
    }
  }, [attachableWorktrees, mode, selectedExistingPath]);

  useEffect(() => {
    if (mode === "existing") {
      const selected = attachableWorktrees.find((item) => item.path === selectedExistingPath);
      if (!selected) {
        onChangeRef.current({
          status: "blocked",
          reason:
            attachableWorktrees.length === 0
              ? "No existing Worktrunk worktrees found; switch to New."
              : "Select an existing Worktrunk worktree.",
        });
        return;
      }
      const nextValue: WorktrunkInputs = {
        kind: "existing",
        path: selected.path,
        branch: selected.branch,
      };
      onChangeRef.current({ status: "ready", value: nextValue });
      return;
    }

    const baseError = validateBranchInput(baseBranchName);
    if (baseError) {
      onChangeRef.current({ status: "blocked", reason: `Invalid base branch: ${baseError}` });
      return;
    }
    const branchError = validateBranchInput(branchName);
    if (branchError) {
      onChangeRef.current({ status: "blocked", reason: branchError });
      return;
    }

    const trimmedBase = baseBranchName.trim();
    const trimmedBranch = branchName.trim();
    const nextValue: WorktrunkInputs = {
      kind: "create",
      baseBranch: trimmedBase ? { kind: "named", name: trimmedBase } : { kind: "default" },
      ...(trimmedBranch ? { branchName: trimmedBranch } : {}),
    };
    onChangeRef.current({ status: "ready", value: nextValue });
  }, [attachableWorktrees, baseBranchName, branchName, mode, selectedExistingPath]);

  const branchError = validateBranchInput(branchName);
  const baseError = validateBranchInput(baseBranchName);

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-foreground">
      <fieldset className="inline-flex rounded-md border border-border bg-muted/40 p-0.5" aria-label="Worktrunk mode">
        <button
          type="button"
          onClick={() => setMode("create")}
          className={`rounded px-2 py-0.5 transition-colors ${
            mode === "create" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          New
        </button>
        <button
          type="button"
          onClick={() => setMode("existing")}
          className={`rounded px-2 py-0.5 transition-colors ${
            mode === "existing" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Existing{attachableWorktrees.length > 0 ? ` (${attachableWorktrees.length})` : ""}
        </button>
      </fieldset>

      {mode === "create" ? (
        <>
          <input
            type="text"
            aria-label="Base branch"
            list="wt-base-branch-suggestions"
            value={baseBranchName}
            onChange={(event) => setBaseBranchName(event.target.value)}
            placeholder={defaultBranch ? `Base: ${defaultBranch}` : "Base: default"}
            className="h-6 w-32 rounded-md border border-border bg-card px-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <datalist id="wt-base-branch-suggestions">
            {branchSuggestions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <input
            type="text"
            aria-label="Branch name"
            value={branchName}
            onChange={(event) => setBranchName(event.target.value)}
            placeholder="Branch (auto)"
            className="h-6 w-36 rounded-md border border-border bg-card px-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </>
      ) : (
        <select
          aria-label="Existing Worktrunk worktree"
          value={selectedExistingPath}
          onChange={(event) => setSelectedExistingPath(event.target.value)}
          disabled={loading || attachableWorktrees.length === 0}
          className="h-6 max-w-64 rounded-md border border-border bg-card px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60"
        >
          {attachableWorktrees.length === 0 ? (
            <option value="">{loading ? "Loading worktrees..." : "No existing worktrees"}</option>
          ) : (
            attachableWorktrees.map((item) => (
              <option key={item.path} value={item.path}>
                {item.branch ? `${item.branch} (${shortPath(item.path)})` : shortPath(item.path)}
              </option>
            ))
          )}
        </select>
      )}

      {(baseError || branchError || loadError) && (
        <span className="text-destructive" role="status">
          {baseError ?? branchError ?? loadError}
        </span>
      )}
    </div>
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
