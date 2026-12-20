import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createFakePluginHost,
  experimental_scanPublicSdkOnly,
  makeHostResponse,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, vi } from "vitest";
import { WORKTRUNK_PROVIDER_ID } from "./contract";
import plugin from "./server";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("worktrunk server plugin", () => {
  it("uses only public BB SDK exports and local files", async () => {
    const scan = await experimental_scanPublicSdkOnly(packageRoot, {
      allow: [
        /^@get-bb\/plugin-sdk\/environment-provider$/,
        /^@radix-ui\/react-popover$/,
        /^react$/,
        /^react-dom$/,
        /^vitest(\/config)?$/,
        /^@testing-library\/react$/,
      ],
    });
    expect(scan.violations).toEqual([]);
    expect(scan.privateDependencies).toEqual([]);
  });

  it("registers the worktrunk environment provider and supports create, adopt, and remove", async () => {
    const hostCalls: Array<{ method: string; input: unknown; hostId: string }> = [];
    const { bb, harness } = createFakePluginHost({
      pluginId: "worktrunk",
      experimental_hostEntry: true,
      sdk: {
        projects: {
          get: async () =>
            ({
              id: "proj_1",
              name: "Demo",
              sources: [
                {
                  id: "src_1",
                  projectId: "proj_1",
                  hostId: "host_1",
                  type: "local_path",
                  path: "/repos/demo",
                  isDefault: true,
                  createdAt: 1,
                  updatedAt: 1,
                },
              ],
            }) as never,
        },
        hosts: {
          list: async () => [makeHostResponse({ id: "host_1", name: "Local Mac", status: "connected" })],
        },
      },
      experimental_callHostRpc: async ({ method, input, hostId }) => {
        hostCalls.push({ method, input, hostId });
        switch (method) {
          case "checkAvailability":
            return { available: true, binaryPath: "/opt/homebrew/bin/wt", version: "v0.85.0", error: null };
          case "listWorktrees":
            return {
              defaultBranch: "main",
              worktrees: [
                { path: "/repos/demo", branch: "main", main: true, detached: false, locked: false, prunable: false },
                {
                  path: "/repos/demo.feat-existing",
                  branch: "feat/existing",
                  main: false,
                  detached: false,
                  locked: false,
                  prunable: false,
                },
              ],
            };
          case "createWorktree":
            return {
              path: "/repos/demo.feat-auto",
              branch: "feat-auto",
              baseBranch: "main",
              action: "created",
            };
          case "removeWorktree":
            return { removed: true, branchOutcome: "deleted" };
          default:
            throw new Error(`Unexpected host RPC method: ${method}`);
        }
      },
    });

    await plugin(bb);

    const provider = harness.registrations.environmentProviders.get(WORKTRUNK_PROVIDER_ID);
    expect(provider).toBeDefined();
    if (!provider || !("apiVersion" in provider) || provider.apiVersion !== 2) {
      throw new Error("Expected v2 environment provider definition");
    }

    const availability = await provider.availability?.({
      project: { id: "proj_1" } as never,
      host: makeHostResponse({ id: "host_1" }),
      projectCheckout: { path: "/repos/demo" },
      gitRemote: null,
    });
    expect(availability).toEqual({ status: "available" });

    const setup = vi.fn(async () => undefined);
    const created = await provider.create({
      project: { id: "proj_1" } as never,
      host: makeHostResponse({ id: "host_1" }),
      projectCheckout: { path: "/repos/demo", ownsPath: false },
      gitRemote: null,
      inputs: { kind: "create", baseBranch: { kind: "default" } },
      environment: { id: "env_1", name: null, projectId: "proj_1" },
      attempt: 1,
      pathKey: "pk_1",
      report: { step: vi.fn(), log: vi.fn() },
      signal: new AbortController().signal,
      branchName: async () => "feat-auto",
      setup,
      adopt: vi.fn(async () => undefined),
    });

    expect(created).toEqual({
      status: "created",
      path: "/repos/demo.feat-auto",
      ownsPath: true,
      mergeBaseBranch: "main",
      resource: {
        mode: "managed",
        path: "/repos/demo.feat-auto",
        repositoryPath: "/repos/demo",
        branch: "feat-auto",
        baseBranch: "main",
      },
    });
    expect(setup).toHaveBeenCalledWith("/repos/demo.feat-auto");

    const adopted = await provider.create({
      project: { id: "proj_1" } as never,
      host: makeHostResponse({ id: "host_1" }),
      projectCheckout: { path: "/repos/demo", ownsPath: false },
      gitRemote: null,
      inputs: { kind: "existing", path: "/repos/demo.feat-existing", branch: "feat/existing" },
      environment: { id: "env_2", name: null, projectId: "proj_1" },
      attempt: 1,
      pathKey: "pk_2",
      report: { step: vi.fn(), log: vi.fn() },
      signal: new AbortController().signal,
      branchName: async () => "unused",
      setup: vi.fn(async () => undefined),
      adopt: vi.fn(async () => undefined),
    });

    expect(adopted).toMatchObject({
      status: "created",
      path: "/repos/demo.feat-existing",
      ownsPath: false,
      resource: { mode: "adopted", path: "/repos/demo.feat-existing" },
    });

    // Adopted removal is a no-op and must not call host removeWorktree.
    const callsBeforeAdoptedRemove = hostCalls.length;
    const adoptedRemoved = await provider.remove({
      environment: null,
      hostId: "host_1",
      path: "/repos/demo.feat-existing",
      pathKey: "pk_2",
      resource: adopted.status === "created" ? (adopted.resource ?? null) : null,
      attempt: 1,
      report: { step: vi.fn(), log: vi.fn() },
      signal: new AbortController().signal,
    });
    expect(adoptedRemoved).toEqual({ status: "removed" });
    expect(hostCalls).toHaveLength(callsBeforeAdoptedRemove);

    // Managed removal calls host removeWorktree with force-delete + auto-approve defaults.
    const managedRemoved = await provider.remove({
      environment: null,
      hostId: "host_1",
      path: "/repos/demo.feat-auto",
      pathKey: "pk_1",
      resource: created.status === "created" ? (created.resource ?? null) : null,
      attempt: 1,
      report: { step: vi.fn(), log: vi.fn() },
      signal: new AbortController().signal,
    });
    expect(managedRemoved).toEqual({ status: "removed" });
    expect(hostCalls.at(-1)).toEqual({
      method: "removeWorktree",
      hostId: "host_1",
      input: {
        repositoryPath: "/repos/demo",
        worktreePath: "/repos/demo.feat-auto",
        branch: "feat-auto",
        hookPolicy: "auto-approve",
        branchDeletePolicy: "force-delete",
      },
    });

    const hostStatuses = await harness.behavior.callRpc("listHostStatuses", {});
    expect(hostStatuses).toEqual({
      hosts: [
        {
          hostId: "host_1",
          name: "Local Mac",
          online: true,
          available: true,
          version: "v0.85.0",
          binaryPath: "/opt/homebrew/bin/wt",
          error: null,
        },
      ],
    });

    await harness.lifecycle.dispose();
  });

  it("syncs thread lifecycle events to Worktrunk markers only for worktrunk environments", async () => {
    const markerCalls: Array<{ worktreePath: string; marker: string | null }> = [];
    const { bb, harness } = createFakePluginHost({
      pluginId: "worktrunk",
      experimental_hostEntry: true,
      sdk: {
        environments: {
          get: async ({ environmentId }: { environmentId: string }) =>
            ({
              id: environmentId,
              environmentProviderId: environmentId === "env_wt" ? WORKTRUNK_PROVIDER_ID : "git-worktree",
              hostId: "host_1",
              path: environmentId === "env_wt" ? "/repos/demo.feat" : "/bb/worktrees/other",
            }) as never,
        },
      },
      experimental_callHostRpc: async ({ method, input }) => {
        if (method === "setMarker") {
          markerCalls.push(input as { worktreePath: string; marker: string | null });
          return { ok: true };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    });

    await plugin(bb);

    await harness.behavior.emitThreadEvent("thread.active", {
      thread: makeThreadResponse({ id: "thr_1", environmentId: "env_wt" }),
    });
    await harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({ id: "thr_1", environmentId: "env_wt" }),
      lastAssistantText: "done",
    });
    await harness.behavior.emitThreadEvent("thread.archived", {
      thread: makeThreadResponse({ id: "thr_1", environmentId: "env_wt" }),
    });
    // Non-worktrunk environment must be ignored.
    await harness.behavior.emitThreadEvent("thread.active", {
      thread: makeThreadResponse({ id: "thr_2", environmentId: "env_native" }),
    });

    expect(markerCalls).toEqual([
      { worktreePath: "/repos/demo.feat", marker: "🤖" },
      { worktreePath: "/repos/demo.feat", marker: "💬" },
      { worktreePath: "/repos/demo.feat", marker: null },
    ]);

    await harness.lifecycle.dispose();
  });

  it("injects Worktrunk agent instructions only for Worktrunk environments", async () => {
    const { bb, harness } = createFakePluginHost({
      pluginId: "worktrunk",
      experimental_hostEntry: true,
      sdk: {
        environments: {
          list: async () => [{ id: "env_hydrated", environmentProviderId: WORKTRUNK_PROVIDER_ID }] as never,
        },
      },
      experimental_callHostRpc: async ({ method }) => {
        if (method === "createWorktree") {
          return { path: "/repos/demo.feat", branch: "feat", baseBranch: "main", action: "created" };
        }
        if (method === "listWorktrees") {
          return {
            defaultBranch: "main",
            worktrees: [
              {
                path: "/repos/demo.existing",
                branch: "existing",
                main: false,
                detached: false,
                locked: false,
                prunable: false,
              },
            ],
          };
        }
        if (method === "removeWorktree") {
          return { removed: true, branchOutcome: "deleted" };
        }
        throw new Error(`Unexpected method ${method}`);
      },
    });

    await plugin(bb);

    // Hydrated environment from startup receives managed instructions.
    const hydrated = await harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        environment: { id: "env_hydrated", path: "/repos/demo.old" },
      }),
    );
    expect(hydrated.instructions).toContain("Worktrunk (`wt`) managed worktree");
    expect(hydrated.instructions).toContain("wt merge --no-remove");

    // Non-Worktrunk environment receives no instructions.
    const nativeEnv = await harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        environment: { id: "env_native", path: "/bb/worktrees/native" },
      }),
    );
    expect(nativeEnv.instructions).toBeNull();

    // Adopted Worktrunk environment receives attached-specific instructions.
    const provider = harness.registrations.environmentProviders.get(WORKTRUNK_PROVIDER_ID);
    if (!provider || !("apiVersion" in provider) || provider.apiVersion !== 2) {
      throw new Error("Expected v2 provider");
    }

    await provider.create({
      project: { id: "proj_1" } as never,
      host: makeHostResponse({ id: "host_1" }),
      projectCheckout: { path: "/repos/demo", ownsPath: false },
      gitRemote: null,
      inputs: { kind: "existing", path: "/repos/demo.existing", branch: "existing" },
      environment: { id: "env_adopted", name: null, projectId: "proj_1" },
      attempt: 1,
      pathKey: "pk_adopted",
      report: { step: vi.fn(), log: vi.fn() },
      signal: new AbortController().signal,
      branchName: async () => "unused",
      setup: vi.fn(async () => undefined),
      adopt: vi.fn(async () => undefined),
    });

    const adoptedConfig = await harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        environment: { id: "env_adopted", path: "/repos/demo.existing" },
      }),
    );
    expect(adoptedConfig.instructions).toContain("attached to an existing Worktrunk (`wt`) worktree");

    await harness.lifecycle.dispose();
  });
});
