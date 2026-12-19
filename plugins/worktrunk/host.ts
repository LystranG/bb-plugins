import { existsSync } from "node:fs";
import { experimental_defineHostEntry, experimental_killProcessesWithCwdUnder } from "@get-bb/plugin-sdk/host";
import { hostContract, hostSignals } from "./contract";
import {
  buildListArgs,
  buildMarkerArgs,
  buildRemoveArgs,
  buildSwitchAttachArgs,
  buildSwitchCreateArgs,
  type CommandRunner,
  canonicalizePath,
  defaultCommandRunner,
  formatApprovalError,
  parseListOutput,
  parseRemoveOutput,
  parseSwitchOutput,
  parseWtVersion,
  resolveWtBinary,
} from "./wt-cli";

const MUTATION_TIMEOUT_MS = 14 * 60 * 1000;
const QUERY_TIMEOUT_MS = 15_000;

export function createHostHandlers(deps?: {
  runCommand?: CommandRunner;
  killProcesses?: typeof experimental_killProcessesWithCwdUnder;
  pathExists?: (path: string) => boolean;
  canonicalize?: (path: string) => string;
}) {
  const run = deps?.runCommand ?? defaultCommandRunner;
  const killProcesses = deps?.killProcesses ?? experimental_killProcessesWithCwdUnder;
  const pathExists = deps?.pathExists ?? existsSync;
  const canonicalize = deps?.canonicalize ?? canonicalizePath;

  return {
    checkAvailability: async (input: { wtBinaryPath?: string }, context: { signal: AbortSignal }) => {
      const binary = resolveWtBinary(input.wtBinaryPath);
      try {
        const result = await run(binary, ["--version"], {
          signal: context.signal,
          timeoutMs: QUERY_TIMEOUT_MS,
        });
        if (result.exitCode !== 0) {
          return {
            available: false,
            binaryPath: binary,
            version: null,
            error: result.stderr.trim() || `wt --version exited with code ${result.exitCode}`,
          };
        }
        return {
          available: true,
          binaryPath: binary,
          version: parseWtVersion(result.stdout),
          error: null,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          available: false,
          binaryPath: null,
          version: null,
          error: message,
        };
      }
    },

    listWorktrees: async (
      input: { repositoryPath: string; wtBinaryPath?: string },
      context: { signal: AbortSignal },
    ) => {
      const binary = resolveWtBinary(input.wtBinaryPath);
      const result = await run(binary, buildListArgs(input.repositoryPath), {
        signal: context.signal,
        timeoutMs: QUERY_TIMEOUT_MS,
      });
      if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || `wt list failed with exit code ${result.exitCode}`);
      }
      const listed = parseListOutput(result.stdout);
      return {
        defaultBranch: listed.defaultBranch,
        worktrees: listed.worktrees.map((item) => ({
          ...item,
          path: canonicalize(item.path),
        })),
      };
    },

    createWorktree: async (
      input: {
        repositoryPath: string;
        branch: string;
        baseBranch?: string | null;
        hookPolicy: "auto-approve" | "require-approval" | "skip";
        wtBinaryPath?: string;
      },
      context: {
        signal: AbortSignal;
        experimental_emitSignal: (name: "progress", payload: { step?: string; log?: string }) => Promise<void>;
      },
    ) => {
      const binary = resolveWtBinary(input.wtBinaryPath);
      await context.experimental_emitSignal("progress", {
        step: `Creating Worktrunk worktree (${input.branch})`,
      });

      const args = buildSwitchCreateArgs({
        repositoryPath: input.repositoryPath,
        branch: input.branch,
        baseBranch: input.baseBranch,
        hookPolicy: input.hookPolicy,
      });
      const result = await run(binary, args, {
        signal: context.signal,
        timeoutMs: MUTATION_TIMEOUT_MS,
      });

      let parsed = null;
      try {
        parsed = parseSwitchOutput(result.stdout);
      } catch {
        parsed = null;
      }

      if (result.exitCode !== 0) {
        // Worktrunk emits JSON with `path` even when a post-creation pre-start hook fails;
        // clean up the partially created worktree so failed thread creation does not leak directories.
        if (parsed?.path) {
          await context.experimental_emitSignal("progress", {
            log: `Worktree created at ${parsed.path}, but a hook failed; cleaning up partial worktree.`,
          });
          await run(
            binary,
            buildRemoveArgs({
              repositoryPath: input.repositoryPath,
              target: parsed.path,
              hookPolicy: "skip",
              branchDeletePolicy: "force-delete",
            }),
            { timeoutMs: 60_000 },
          ).catch(() => undefined);
        }
        const message = await formatApprovalError(binary, input.repositoryPath, result.stderr, run, context.signal);
        throw new Error(message || `wt switch --create failed with exit code ${result.exitCode}`);
      }

      if (!parsed) {
        throw new Error("Worktrunk did not emit JSON output for wt switch --create.");
      }

      return {
        path: canonicalize(parsed.path),
        branch: parsed.branch ?? input.branch,
        baseBranch: parsed.base_branch ?? input.baseBranch ?? null,
        action: parsed.action,
      };
    },

    restoreWorktree: async (
      input: {
        repositoryPath: string;
        branch: string;
        baseBranch?: string | null;
        hookPolicy: "auto-approve" | "require-approval" | "skip";
        wtBinaryPath?: string;
      },
      context: {
        signal: AbortSignal;
        experimental_emitSignal: (name: "progress", payload: { step?: string; log?: string }) => Promise<void>;
      },
    ) => {
      const binary = resolveWtBinary(input.wtBinaryPath);
      await context.experimental_emitSignal("progress", {
        step: `Restoring Worktrunk branch (${input.branch})`,
      });

      const attachResult = await run(
        binary,
        buildSwitchAttachArgs({
          repositoryPath: input.repositoryPath,
          branch: input.branch,
          hookPolicy: input.hookPolicy,
        }),
        { signal: context.signal, timeoutMs: MUTATION_TIMEOUT_MS },
      );

      if (attachResult.exitCode === 0) {
        const parsed = parseSwitchOutput(attachResult.stdout);
        if (!parsed) {
          throw new Error("Worktrunk did not emit JSON output for wt switch.");
        }
        return {
          path: canonicalize(parsed.path),
          branch: parsed.branch ?? input.branch,
          baseBranch: parsed.base_branch ?? input.baseBranch ?? null,
          action: parsed.action,
        };
      }

      // If the previous branch was already deleted, recreate it from the recorded base branch.
      if (!/not found|no branch|does not exist|unknown/i.test(attachResult.stderr)) {
        const message = await formatApprovalError(
          binary,
          input.repositoryPath,
          attachResult.stderr,
          run,
          context.signal,
        );
        throw new Error(message || `wt switch failed with exit code ${attachResult.exitCode}`);
      }

      const recreateResult = await run(
        binary,
        buildSwitchCreateArgs({
          repositoryPath: input.repositoryPath,
          branch: input.branch,
          baseBranch: input.baseBranch,
          hookPolicy: input.hookPolicy,
        }),
        { signal: context.signal, timeoutMs: MUTATION_TIMEOUT_MS },
      );

      let parsed = null;
      try {
        parsed = parseSwitchOutput(recreateResult.stdout);
      } catch {
        parsed = null;
      }

      if (recreateResult.exitCode !== 0) {
        if (parsed?.path) {
          await run(
            binary,
            buildRemoveArgs({
              repositoryPath: input.repositoryPath,
              target: parsed.path,
              hookPolicy: "skip",
              branchDeletePolicy: "force-delete",
            }),
            { timeoutMs: 60_000 },
          ).catch(() => undefined);
        }
        const message = await formatApprovalError(
          binary,
          input.repositoryPath,
          recreateResult.stderr,
          run,
          context.signal,
        );
        throw new Error(message || `wt switch --create failed with exit code ${recreateResult.exitCode}`);
      }

      if (!parsed) {
        throw new Error("Worktrunk did not emit JSON output for restore.");
      }

      return {
        path: canonicalize(parsed.path),
        branch: parsed.branch ?? input.branch,
        baseBranch: parsed.base_branch ?? input.baseBranch ?? null,
        action: parsed.action,
      };
    },

    removeWorktree: async (
      input: {
        repositoryPath: string;
        worktreePath: string;
        branch?: string | null;
        hookPolicy: "auto-approve" | "require-approval" | "skip";
        branchDeletePolicy: "force-delete" | "merged-only" | "keep";
        wtBinaryPath?: string;
      },
      context: { signal: AbortSignal },
    ) => {
      const binary = resolveWtBinary(input.wtBinaryPath);
      const exists = pathExists(input.worktreePath);

      if (exists) {
        // Terminate lingering dev servers/LSPs holding handles inside the worktree before removal.
        await killProcesses({ directories: [input.worktreePath] });
      }

      // Target the path when present (handles detached HEADs), or fall back to branch name to prune stale metadata.
      const target = exists ? input.worktreePath : (input.branch ?? input.worktreePath);
      const result = await run(
        binary,
        buildRemoveArgs({
          repositoryPath: input.repositoryPath,
          target,
          hookPolicy: input.hookPolicy,
          branchDeletePolicy: input.branchDeletePolicy,
        }),
        { signal: context.signal, timeoutMs: MUTATION_TIMEOUT_MS },
      );

      if (result.exitCode !== 0) {
        // Treat already-removed worktrees/branches as idempotent cleanup success.
        if (!exists && /not found|no worktree|no branch|does not exist/i.test(result.stderr)) {
          return { removed: true, branchOutcome: null };
        }
        throw new Error(result.stderr.trim() || `wt remove failed with exit code ${result.exitCode}`);
      }

      const parsed = parseRemoveOutput(result.stdout);
      return {
        removed: true,
        branchOutcome: parsed.branchOutcome,
      };
    },

    setMarker: async (
      input: { worktreePath: string; marker: string | null; wtBinaryPath?: string },
      context: { signal: AbortSignal },
    ) => {
      if (!pathExists(input.worktreePath)) {
        return { ok: false };
      }
      const binary = resolveWtBinary(input.wtBinaryPath);
      const result = await run(binary, buildMarkerArgs(input.worktreePath, input.marker), {
        signal: context.signal,
        timeoutMs: QUERY_TIMEOUT_MS,
      });
      if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || `wt config state marker failed with exit code ${result.exitCode}`);
      }
      return { ok: true };
    },
  };
}

export default experimental_defineHostEntry({
  contract: hostContract,
  experimental_signals: hostSignals,
  handlers: createHostHandlers(),
});
