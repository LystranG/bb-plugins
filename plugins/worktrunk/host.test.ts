import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import { describe, expect, it, vi } from "vitest";
import { hostContract, hostSignals } from "./contract";
import { createHostHandlers } from "./host";
import type { CommandResult, CommandRunner } from "./wt-cli";

function createHarness(options: {
  runCommand: CommandRunner;
  killProcesses?: ReturnType<typeof vi.fn>;
  pathExists?: (path: string) => boolean;
}) {
  const entry = experimental_defineHostEntry({
    contract: hostContract,
    experimental_signals: hostSignals,
    handlers: createHostHandlers({
      runCommand: options.runCommand,
      killProcesses: options.killProcesses as never,
      pathExists: options.pathExists ?? (() => true),
      canonicalize: (target) => target,
    }),
  });
  return experimental_createHostEntryHarness(entry);
}

describe("worktrunk host entry", () => {
  it("reports availability and parsed version", async () => {
    const harness = createHarness({
      runCommand: async () => ({ exitCode: 0, stdout: "wt v0.85.0\n", stderr: "" }),
    });

    const result = await harness.experimental_call("checkAvailability", { wtBinaryPath: "/opt/homebrew/bin/wt" });
    expect(result).toEqual({
      available: true,
      binaryPath: "/opt/homebrew/bin/wt",
      version: "v0.85.0",
      error: null,
    });
    await harness.experimental_dispose();
  });

  it("cleans up partial worktree if a pre-start hook fails after creation", async () => {
    const calls: string[][] = [];
    const harness = createHarness({
      runCommand: async (_binary, args): Promise<CommandResult> => {
        calls.push(args);
        if (args.includes("switch")) {
          return {
            exitCode: 1,
            stdout: JSON.stringify({
              action: "created",
              branch: "feat/test",
              path: "/tmp/repo.feat-test",
              created_branch: true,
            }),
            stderr: "Cannot prompt for approval in non-interactive environment",
          };
        }
        if (args.includes("approvals")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              state: "approval_required",
              commands: [{ phase: "pre-start", template: "pnpm install", approved: false }],
            }),
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: JSON.stringify([{ branch_outcome: "deleted" }]), stderr: "" };
      },
    });

    await expect(
      harness.experimental_call("createWorktree", {
        repositoryPath: "/tmp/repo",
        branch: "feat/test",
        hookPolicy: "require-approval",
      }),
    ).rejects.toThrow(/\[pre-start\] pnpm install/);

    expect(calls.some((args) => args.includes("remove") && args.includes("/tmp/repo.feat-test"))).toBe(true);
    await harness.experimental_dispose();
  });

  it("falls back to switch --create during restore when previous branch was deleted", async () => {
    const calls: string[][] = [];
    const harness = createHarness({
      runCommand: async (_binary, args): Promise<CommandResult> => {
        calls.push(args);
        if (args.includes("--create")) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              action: "created",
              branch: "feat/old",
              path: "/tmp/repo.feat-old",
              base_branch: "main",
            }),
            stderr: "",
          };
        }
        return { exitCode: 1, stdout: "", stderr: "error: branch 'feat/old' not found" };
      },
    });

    const restored = await harness.experimental_call("restoreWorktree", {
      repositoryPath: "/tmp/repo",
      branch: "feat/old",
      baseBranch: "main",
      hookPolicy: "auto-approve",
    });

    expect(restored).toEqual({
      path: "/tmp/repo.feat-old",
      branch: "feat/old",
      baseBranch: "main",
      action: "created",
    });
    expect(calls).toHaveLength(2);
    await harness.experimental_dispose();
  });

  it("kills processes before removing an existing worktree", async () => {
    const killProcesses = vi.fn(async () => []);
    const calls: string[][] = [];
    const harness = createHarness({
      killProcesses,
      runCommand: async (_binary, args) => {
        calls.push(args);
        return {
          exitCode: 0,
          stdout: JSON.stringify([{ kind: "worktree", branch_outcome: "deleted" }]),
          stderr: "",
        };
      },
    });

    const removed = await harness.experimental_call("removeWorktree", {
      repositoryPath: "/tmp/repo",
      worktreePath: "/tmp/repo.feat",
      branch: "feat",
      hookPolicy: "auto-approve",
      branchDeletePolicy: "force-delete",
    });

    expect(killProcesses).toHaveBeenCalledWith({ directories: ["/tmp/repo.feat"] });
    expect(removed).toEqual({ removed: true, branchOutcome: "deleted" });
    expect(calls[0]).toContain("--foreground");
    expect(calls[0]).toContain("--delete-branch");
    expect(calls[0]).toContain("-D");
    await harness.experimental_dispose();
  });
});
