import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type {
  PluginEnvironmentProviderAvailability,
  PluginEnvironmentProviderCreateContext,
  PluginEnvironmentProviderCreateResult,
  PluginEnvironmentProviderRemoveContext,
  PluginEnvironmentProviderRemoveResult,
  PluginEnvironmentProviderRestoreContext,
} from "@get-bb/plugin-sdk/environment-provider";
import {
  appRpcContract,
  type BranchDeletePolicy,
  branchDeletePolicySchema,
  type HookPolicy,
  hookPolicySchema,
  hostContract,
  hostSignals,
  WORKTRUNK_PROVIDER_ID,
  type WorktrunkResource,
  worktrunkInputsSchema,
  worktrunkResourceSchema,
} from "./contract";
import { validateBranchName } from "./wt-cli";

const HOST_MUTATION_TIMEOUT_MS = 15 * 60 * 1000;
const HOST_QUERY_TIMEOUT_MS = 15_000;
const AVAILABILITY_CACHE_TTL_MS = 15_000;
const ENVIRONMENT_HYDRATE_PAGE_SIZE = 200;

type WorktrunkOwnershipMode = "managed" | "adopted";

function buildAgentInstructions(mode: WorktrunkOwnershipMode): string {
  if (mode === "adopted") {
    return [
      "This BB thread is attached to an existing Worktrunk (`wt`) worktree (not BB's built-in git-worktree provider).",
      "- Use `wt` commands when inspecting or merging branches (for example `wt list` or `wt merge --no-remove`).",
      "- Do NOT remove this worktree directory from inside this active thread; BB does not auto-delete attached worktrees on archive, so remove it outside this thread with `wt remove` only when explicitly requested.",
    ].join("\n");
  }

  return [
    "This BB thread runs in a Worktrunk (`wt`) managed worktree (not BB's built-in git-worktree provider).",
    "- Use `wt` commands when inspecting or merging branches (for example `wt list` or `wt merge --no-remove`).",
    "- Do NOT remove the active worktree directory from inside this thread (avoid `wt remove` or plain `wt merge` without `--no-remove` on the current worktree, as deleting the working directory breaks subsequent commands).",
    "- BB automatically cleans up this worktree via `wt remove` when the thread is archived or deleted.",
  ].join("\n");
}

interface AvailabilityCacheEntry {
  expiresAt: number;
  wtBinaryPath: string;
  value: PluginEnvironmentProviderAvailability;
}

interface EffectiveSettings {
  wtBinaryPath: string;
  hookPolicy: HookPolicy;
  branchDeletePolicy: BranchDeletePolicy;
  syncThreadMarkers: boolean;
}

function parseResource(raw: unknown): WorktrunkResource | null {
  const parsed = worktrunkResourceSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function normalizeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default async function worktrunkPlugin(bb: BbPluginApi): Promise<void> {
  const settings = bb.settings.define({
    wtBinaryPath: {
      type: "string",
      label: "Worktrunk binary path",
      default: "",
    },
    hookPolicy: {
      type: "select",
      label: "Project hook policy",
      options: ["auto-approve", "require-approval", "skip"],
      experimental_optionLabels: {
        "auto-approve": "Auto-approve (--yes)",
        "require-approval": "Require prior wt approval",
        skip: "Skip hooks (--no-hooks)",
      },
      default: "auto-approve",
    },
    branchDeletePolicy: {
      type: "select",
      label: "Branch deletion on remove",
      options: ["force-delete", "merged-only", "keep"],
      experimental_optionLabels: {
        "force-delete": "Force-delete unmerged branches (-D)",
        "merged-only": "Delete merged branches only",
        keep: "Keep git branches (--no-delete-branch)",
      },
      default: "force-delete",
    },
    syncThreadMarkers: {
      type: "boolean",
      label: "Sync thread status to wt list markers",
      default: true,
    },
  });

  const hostClient = bb.hosts.experimental_client({
    contract: hostContract,
    experimental_signals: hostSignals,
  });

  // Short per-host TTL avoids hammering `wt --version` on every composer picker render.
  const availabilityCache = new Map<string, AvailabilityCacheEntry>();
  // Synchronous lookup table for `bb.agents.configure` so only Worktrunk environments receive wt instructions.
  const worktrunkEnvironments = new Map<string, WorktrunkOwnershipMode>();

  async function hydrateWorktrunkEnvironments(): Promise<void> {
    try {
      let offset = 0;
      while (true) {
        const page = await bb.sdk.environments.list({
          environmentProviderId: WORKTRUNK_PROVIDER_ID,
          limit: ENVIRONMENT_HYDRATE_PAGE_SIZE,
          offset,
        });
        for (const env of page) {
          if (!worktrunkEnvironments.has(env.id)) {
            worktrunkEnvironments.set(env.id, "managed");
          }
        }
        if (page.length < ENVIRONMENT_HYDRATE_PAGE_SIZE) break;
        offset += page.length;
      }
    } catch (error) {
      bb.log.warn(`Could not pre-load existing Worktrunk environments: ${normalizeError(error)}`);
    }
  }

  bb.agents.configure((context) => {
    const envId = context.environment?.id;
    if (!envId) return { tools: [], skills: [] };
    const mode = worktrunkEnvironments.get(envId);
    if (!mode) return { tools: [], skills: [] };
    return {
      tools: [],
      skills: [],
      instructions: buildAgentInstructions(mode),
    };
  });

  async function readSettings(): Promise<EffectiveSettings> {
    const raw = await settings.get();
    return {
      wtBinaryPath: typeof raw.wtBinaryPath === "string" ? raw.wtBinaryPath.trim() : "",
      hookPolicy: hookPolicySchema.catch("auto-approve").parse(raw.hookPolicy),
      branchDeletePolicy: branchDeletePolicySchema.catch("force-delete").parse(raw.branchDeletePolicy),
      syncThreadMarkers: typeof raw.syncThreadMarkers === "boolean" ? raw.syncThreadMarkers : true,
    };
  }

  settings.onChange(() => {
    availabilityCache.clear();
    bb.experimental_environments.recheck();
  });

  async function checkHostAvailability(hostId: string): Promise<PluginEnvironmentProviderAvailability> {
    const { wtBinaryPath } = await readSettings();
    const cached = availabilityCache.get(hostId);
    const now = Date.now();
    if (cached && cached.expiresAt > now && cached.wtBinaryPath === wtBinaryPath) {
      return cached.value;
    }

    let result: PluginEnvironmentProviderAvailability;
    try {
      const probe = await hostClient.call("checkAvailability", wtBinaryPath ? { wtBinaryPath } : {}, {
        hostId,
        timeoutMs: HOST_QUERY_TIMEOUT_MS,
      });
      if (probe.available) {
        result = { status: "available" };
      } else {
        result = {
          status: "setup-required",
          message: probe.error
            ? `Worktrunk (wt) is unavailable on this machine: ${probe.error}`
            : "Install Worktrunk (wt) on this machine or configure its binary path in Worktrunk plugin settings.",
        };
      }
    } catch (error) {
      result = {
        status: "unavailable",
        message: `Could not check Worktrunk (wt) availability: ${normalizeError(error)}`,
      };
    }

    availabilityCache.set(hostId, {
      expiresAt: now + AVAILABILITY_CACHE_TTL_MS,
      wtBinaryPath,
      value: result,
    });
    return result;
  }

  async function resolveProjectCheckoutPath(projectId: string, hostId: string): Promise<string | null> {
    const project = await bb.sdk.projects.get({ projectId });
    const sources = project.sources ?? [];
    const match = sources.find(
      (source) => source.hostId === hostId && source.type === "local_path" && typeof source.path === "string",
    );
    return match?.path ?? null;
  }

  type ProviderReqs = { gitCheckout: true };

  bb.experimental_environments.register({
    apiVersion: 2,
    id: WORKTRUNK_PROVIDER_ID,
    displayName: "Worktrunk",
    description: "Create and manage git worktrees via Worktrunk (wt).",
    icon: "GitBranch",
    requires: { gitCheckout: true },
    inputs: worktrunkInputsSchema,
    policy: { pathKeys: "per-attempt" },

    availability({ host }) {
      return checkHostAvailability(host.id);
    },

    locate({ inputs }) {
      if (inputs.kind === "existing") {
        return { path: inputs.path, reuse: true };
      }
      return null;
    },

    validate({ inputs }) {
      if (inputs.kind === "existing") {
        if (!inputs.path.trim()) {
          return { action: "refuse", message: "Select an existing Worktrunk worktree." };
        }
        return { action: "accept" };
      }

      if (inputs.branchName) {
        const error = validateBranchName(inputs.branchName);
        if (error) return { action: "refuse", message: error };
      }
      if (inputs.baseBranch.kind === "named") {
        const error = validateBranchName(inputs.baseBranch.name);
        if (error) return { action: "refuse", message: `Invalid base branch: ${error}` };
      }
      return { action: "accept" };
    },

    async create(
      context: PluginEnvironmentProviderCreateContext<ProviderReqs, typeof worktrunkInputsSchema>,
    ): Promise<PluginEnvironmentProviderCreateResult> {
      const { wtBinaryPath, hookPolicy } = await readSettings();
      const repositoryPath = context.projectCheckout.path;

      if (context.inputs.kind === "existing") {
        const requestedPath = context.inputs.path;
        context.report.step("Attaching to existing Worktrunk worktree");
        const listed = await hostClient.call(
          "listWorktrees",
          {
            repositoryPath,
            ...(wtBinaryPath ? { wtBinaryPath } : {}),
          },
          { hostId: context.host.id, signal: context.signal, timeoutMs: HOST_QUERY_TIMEOUT_MS },
        );
        const target = listed.worktrees.find((item) => item.path === requestedPath);
        if (!target) {
          return {
            status: "failed",
            message: `Worktrunk worktree "${requestedPath}" was not found for this repository.`,
          };
        }
        const resource: WorktrunkResource = {
          mode: "adopted",
          path: target.path,
          repositoryPath,
          branch: target.branch,
        };
        worktrunkEnvironments.set(context.environment.id, "adopted");
        return {
          status: "created",
          path: target.path,
          ownsPath: false,
          mergeBaseBranch: listed.defaultBranch ?? undefined,
          resource,
        };
      }

      // Worktrunk derives the directory path from the branch name template, so resolve the branch before creating it.
      const explicitBranch = context.inputs.branchName?.trim();
      if (!explicitBranch) {
        context.report.step("Waiting for branch name");
      }
      const branch = explicitBranch || (await context.branchName());
      const baseBranch = context.inputs.baseBranch.kind === "named" ? context.inputs.baseBranch.name : null;

      context.report.step(`Creating Worktrunk worktree (${branch})`);
      try {
        const created = await hostClient.call(
          "createWorktree",
          {
            repositoryPath,
            branch,
            baseBranch,
            hookPolicy,
            ...(wtBinaryPath ? { wtBinaryPath } : {}),
          },
          { hostId: context.host.id, signal: context.signal, timeoutMs: HOST_MUTATION_TIMEOUT_MS },
        );

        await context.setup(created.path);

        const resource: WorktrunkResource = {
          mode: "managed",
          path: created.path,
          repositoryPath,
          branch: created.branch,
          baseBranch: created.baseBranch ?? baseBranch,
        };
        worktrunkEnvironments.set(context.environment.id, "managed");
        return {
          status: "created",
          path: created.path,
          ownsPath: true,
          mergeBaseBranch: created.baseBranch ?? baseBranch ?? undefined,
          resource,
        };
      } catch (error) {
        return {
          status: "failed",
          message: normalizeError(error),
        };
      }
    },

    async restore(
      context: PluginEnvironmentProviderRestoreContext<ProviderReqs, typeof worktrunkInputsSchema>,
    ): Promise<PluginEnvironmentProviderCreateResult> {
      const { wtBinaryPath, hookPolicy } = await readSettings();
      const repositoryPath = context.projectCheckout.path;
      const previousResource = parseResource(context.previous.resource);

      const branch =
        previousResource?.branch ??
        context.previous.environment.branchName ??
        (context.inputs.kind === "create" ? context.inputs.branchName?.trim() : null) ??
        (await context.branchName());
      const baseBranch =
        (previousResource?.mode === "managed" ? previousResource.baseBranch : null) ??
        (context.inputs.kind === "create" && context.inputs.baseBranch.kind === "named"
          ? context.inputs.baseBranch.name
          : null);

      context.report.step(`Restoring Worktrunk worktree (${branch})`);
      try {
        const restored = await hostClient.call(
          "restoreWorktree",
          {
            repositoryPath,
            branch,
            baseBranch,
            hookPolicy,
            ...(wtBinaryPath ? { wtBinaryPath } : {}),
          },
          { hostId: context.host.id, signal: context.signal, timeoutMs: HOST_MUTATION_TIMEOUT_MS },
        );

        await context.setup(restored.path);

        const resource: WorktrunkResource = {
          mode: "managed",
          path: restored.path,
          repositoryPath,
          branch: restored.branch,
          baseBranch: restored.baseBranch ?? baseBranch,
        };
        worktrunkEnvironments.set(context.environment.id, "managed");
        return {
          status: "created",
          path: restored.path,
          ownsPath: true,
          mergeBaseBranch: restored.baseBranch ?? baseBranch ?? undefined,
          resource,
        };
      } catch (error) {
        return {
          status: "failed",
          message: normalizeError(error),
        };
      }
    },

    async remove(context: PluginEnvironmentProviderRemoveContext): Promise<PluginEnvironmentProviderRemoveResult> {
      const envId = context.environment?.id;
      const resource = parseResource(context.resource);
      if (resource?.mode === "adopted") {
        if (envId) worktrunkEnvironments.delete(envId);
        return { status: "removed" };
      }
      if (!context.hostId) {
        if (envId) worktrunkEnvironments.delete(envId);
        return { status: "removed" };
      }

      const worktreePath = context.path ?? resource?.path ?? null;
      if (!worktreePath) {
        if (envId) worktrunkEnvironments.delete(envId);
        return { status: "removed" };
      }

      const repositoryPath =
        resource?.repositoryPath ??
        (context.environment?.projectId
          ? await resolveProjectCheckoutPath(context.environment.projectId, context.hostId)
          : null) ??
        worktreePath;

      const { wtBinaryPath, hookPolicy, branchDeletePolicy } = await readSettings();
      context.report.step("Removing Worktrunk worktree");

      try {
        await hostClient.call(
          "removeWorktree",
          {
            repositoryPath,
            worktreePath,
            branch: resource?.branch ?? context.environment?.branchName ?? null,
            hookPolicy,
            branchDeletePolicy,
            ...(wtBinaryPath ? { wtBinaryPath } : {}),
          },
          { hostId: context.hostId, signal: context.signal, timeoutMs: HOST_MUTATION_TIMEOUT_MS },
        );
        if (envId) worktrunkEnvironments.delete(envId);
        return { status: "removed" };
      } catch (error) {
        return {
          status: "failed",
          message: normalizeError(error),
        };
      }
    },
  });

  bb.rpc.register(appRpcContract, {
    async listProjectWorktrees({ projectId, hostId }) {
      const { wtBinaryPath } = await readSettings();
      const repositoryPath = await resolveProjectCheckoutPath(projectId, hostId);
      if (!repositoryPath) {
        return {
          available: false,
          version: null,
          defaultBranch: null,
          worktrees: [],
          error: "No local git checkout found for this project on the selected machine.",
        };
      }

      try {
        const probe = await hostClient.call("checkAvailability", wtBinaryPath ? { wtBinaryPath } : {}, {
          hostId,
          timeoutMs: HOST_QUERY_TIMEOUT_MS,
        });
        if (!probe.available) {
          return {
            available: false,
            version: null,
            defaultBranch: null,
            worktrees: [],
            error: probe.error ?? "Worktrunk (wt) is not installed on this machine.",
          };
        }
        const listed = await hostClient.call(
          "listWorktrees",
          {
            repositoryPath,
            ...(wtBinaryPath ? { wtBinaryPath } : {}),
          },
          { hostId, timeoutMs: HOST_QUERY_TIMEOUT_MS },
        );
        return {
          available: true,
          version: probe.version,
          defaultBranch: listed.defaultBranch,
          worktrees: listed.worktrees,
          error: null,
        };
      } catch (error) {
        return {
          available: false,
          version: null,
          defaultBranch: null,
          worktrees: [],
          error: normalizeError(error),
        };
      }
    },

    async listHostStatuses() {
      const { wtBinaryPath } = await readSettings();
      const hosts = await bb.sdk.hosts.list();

      const statuses = await Promise.all(
        hosts.map(async (host) => {
          const online = host.status === "connected";
          if (!online) {
            return {
              hostId: host.id,
              name: host.name,
              online: false,
              available: false,
              version: null,
              binaryPath: null,
              error: "Machine is offline",
            };
          }
          try {
            const probe = await hostClient.call("checkAvailability", wtBinaryPath ? { wtBinaryPath } : {}, {
              hostId: host.id,
              timeoutMs: HOST_QUERY_TIMEOUT_MS,
            });
            return {
              hostId: host.id,
              name: host.name,
              online: true,
              available: probe.available,
              version: probe.version,
              binaryPath: probe.binaryPath,
              error: probe.error,
            };
          } catch (error) {
            return {
              hostId: host.id,
              name: host.name,
              online: true,
              available: false,
              version: null,
              binaryPath: null,
              error: normalizeError(error),
            };
          }
        }),
      );

      return { hosts: statuses };
    },
  });

  // Best-effort sync of BB thread lifecycle state to `wt config state marker`, scoped strictly to worktrunk environments.
  async function syncMarkerForThread(environmentId: string | null | undefined, marker: string | null): Promise<void> {
    if (!environmentId) return;
    const { syncThreadMarkers, wtBinaryPath } = await readSettings();
    if (!syncThreadMarkers) return;

    try {
      const environment = await bb.sdk.environments.get({ environmentId });
      if (environment.environmentProviderId !== WORKTRUNK_PROVIDER_ID) return;
      if (!worktrunkEnvironments.has(environment.id)) {
        worktrunkEnvironments.set(environment.id, "managed");
      }
      if (!environment.hostId || !environment.path) return;

      await hostClient.call(
        "setMarker",
        {
          worktreePath: environment.path,
          marker,
          ...(wtBinaryPath ? { wtBinaryPath } : {}),
        },
        { hostId: environment.hostId, timeoutMs: HOST_QUERY_TIMEOUT_MS },
      );
    } catch (error) {
      bb.log.warn(
        `Failed to sync Worktrunk status marker for ${environmentId} (${marker ?? "clear"}): ${normalizeError(error)}`,
      );
    }
  }

  bb.events.on("thread.active", async ({ thread }) => {
    await syncMarkerForThread(thread.environmentId, "🤖");
  });
  bb.events.on("interaction.pending", async ({ thread }) => {
    await syncMarkerForThread(thread.environmentId, "💬");
  });
  bb.events.on("thread.idle", async ({ thread }) => {
    await syncMarkerForThread(thread.environmentId, "💬");
  });
  bb.events.on("thread.failed", async ({ thread }) => {
    await syncMarkerForThread(thread.environmentId, "⚠️");
  });
  bb.events.on("thread.archived", async ({ thread }) => {
    await syncMarkerForThread(thread.environmentId, null);
  });
  bb.events.on("thread.deleted", async ({ thread }) => {
    await syncMarkerForThread(thread.environmentId, null);
  });

  await hydrateWorktrunkEnvironments();
}
