import { execFile } from "node:child_process";
import { accessSync, constants, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { z } from "zod";
import type { BranchDeletePolicy, HookPolicy, WorktreeSummary } from "./contract";

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandRunner = (
  binary: string,
  args: string[],
  options: { signal?: AbortSignal; timeoutMs?: number },
) => Promise<CommandResult>;

const switchOutputSchema = z.object({
  action: z.enum(["created", "existing", "already_at"]),
  branch: z.string().optional(),
  path: z.string().min(1),
  created_branch: z.boolean().optional(),
  base_branch: z.string().optional(),
  from_remote: z.string().optional(),
});
export type SwitchOutput = z.infer<typeof switchOutputSchema>;

const listItemSchema = z.object({
  branch: z.string().nullable().optional(),
  worktree: z
    .object({
      path: z.string().min(1),
      main: z.boolean().optional(),
      detached: z.boolean().optional(),
      locked: z.unknown().optional(),
      prunable: z.unknown().optional(),
    })
    .optional(),
});

const listOutputSchema = z.object({
  schema: z.number().optional(),
  repo: z
    .object({
      default_branch: z.string().nullable().optional(),
    })
    .optional(),
  items: z.array(listItemSchema),
});

const removeItemSchema = z.object({
  kind: z.string().optional(),
  branch: z.string().nullable().optional(),
  path: z.string().optional(),
  branch_outcome: z.string().nullable().optional(),
});

const approvalsOutputSchema = z.object({
  state: z.enum(["no_commands", "approval_required", "approved"]),
  commands: z
    .array(
      z.object({
        phase: z.string(),
        name: z.string().optional(),
        template: z.string(),
        approved: z.boolean(),
      }),
    )
    .default([]),
});

const WINDOWS_APPS_PATTERN = /[\\/]WindowsApps[\\/]/i;

function isExecutableFile(candidate: string, platform: NodeJS.Platform): boolean {
  try {
    const stats = lstatSync(candidate);
    if (!stats.isFile() && !stats.isSymbolicLink()) return false;
    if (platform === "win32") return true;
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveWtBinary(
  customPath?: string,
  options?: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    homeDir?: string;
    existsCheck?: (candidate: string, platform: NodeJS.Platform) => boolean;
  },
): string {
  const trimmedCustom = customPath?.trim();
  if (trimmedCustom) return trimmedCustom;

  const env = options?.env ?? process.env;
  const envOverride = env.WORKTRUNK_BIN?.trim();
  if (envOverride) return envOverride;

  const platform = options?.platform ?? process.platform;
  const check = options?.existsCheck ?? isExecutableFile;
  const pathEntries = (env.PATH ?? "").split(delimiter).filter(Boolean);

  if (platform === "win32") {
    // WindowsApps\wt.exe is the Windows Terminal alias, which exits 0 with a GUI popup.
    for (const dir of pathEntries) {
      const gitWt = join(dir, "git-wt.exe");
      if (check(gitWt, platform)) return gitWt;
    }
    for (const dir of pathEntries) {
      const candidate = join(dir, "wt.exe");
      if (WINDOWS_APPS_PATTERN.test(candidate)) continue;
      if (check(candidate, platform)) return candidate;
    }
    return "git-wt.exe";
  }

  const home = options?.homeDir ?? homedir();
  const extraDirs = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(home, ".cargo", "bin"),
    join(home, ".local", "bin"),
    join(home, ".local", "share", "mise", "shims"),
  ];
  const searchDirs = [...new Set([...pathEntries, ...extraDirs])];

  for (const dir of searchDirs) {
    const candidate = join(dir, "wt");
    if (check(candidate, platform)) return candidate;
  }

  return "wt";
}

export function hookPolicyFlags(hookPolicy: HookPolicy): string[] {
  switch (hookPolicy) {
    case "auto-approve":
      return ["--yes"];
    case "require-approval":
      return [];
    case "skip":
      return ["--no-hooks"];
  }
}

export function branchDeleteFlags(policy: BranchDeletePolicy): string[] {
  switch (policy) {
    case "force-delete":
      // Pass --delete-branch alongside -D so user config `delete-branch = false` does not conflict.
      return ["--delete-branch", "-D"];
    case "merged-only":
      return [];
    case "keep":
      return ["--no-delete-branch"];
  }
}

export function buildSwitchCreateArgs(params: {
  repositoryPath: string;
  branch: string;
  baseBranch?: string | null;
  hookPolicy: HookPolicy;
}): string[] {
  const args = ["-C", params.repositoryPath];
  if (params.hookPolicy === "auto-approve") args.push("--yes");
  args.push("switch", "--create", params.branch);
  if (params.baseBranch) args.push("--base", params.baseBranch);
  if (params.hookPolicy === "skip") args.push("--no-hooks");
  args.push("--no-cd", "--format=json");
  return args;
}

export function buildSwitchAttachArgs(params: {
  repositoryPath: string;
  branch: string;
  hookPolicy: HookPolicy;
}): string[] {
  const args = ["-C", params.repositoryPath];
  if (params.hookPolicy === "auto-approve") args.push("--yes");
  args.push("switch", params.branch);
  if (params.hookPolicy === "skip") args.push("--no-hooks");
  args.push("--no-cd", "--format=json");
  return args;
}

export function buildListArgs(repositoryPath: string): string[] {
  return ["-C", repositoryPath, "list", "--minimal", "--format=json"];
}

export function buildRemoveArgs(params: {
  repositoryPath: string;
  target: string;
  hookPolicy: HookPolicy;
  branchDeletePolicy: BranchDeletePolicy;
}): string[] {
  const args = ["-C", params.repositoryPath];
  if (params.hookPolicy === "auto-approve") args.push("--yes");
  args.push("remove", "--foreground", "--force", ...branchDeleteFlags(params.branchDeletePolicy));
  if (params.hookPolicy === "skip") args.push("--no-hooks");
  args.push("--format=json", params.target);
  return args;
}

export function buildMarkerArgs(worktreePath: string, marker: string | null): string[] {
  if (marker === null) {
    return ["-C", worktreePath, "config", "state", "marker", "clear"];
  }
  return ["-C", worktreePath, "config", "state", "marker", "set", marker];
}

export function parseSwitchOutput(stdout: string): SwitchOutput | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  const parsedJson: unknown = JSON.parse(trimmed);
  return switchOutputSchema.parse(parsedJson);
}

export function parseListOutput(stdout: string): { defaultBranch: string | null; worktrees: WorktreeSummary[] } {
  const parsed = listOutputSchema.parse(JSON.parse(stdout.trim()));
  const worktrees: WorktreeSummary[] = [];

  for (const item of parsed.items) {
    if (!item.worktree) continue;
    worktrees.push({
      path: item.worktree.path,
      branch: item.branch ?? null,
      main: item.worktree.main ?? false,
      detached: item.worktree.detached ?? false,
      locked: item.worktree.locked !== undefined && item.worktree.locked !== null,
      prunable: item.worktree.prunable !== undefined && item.worktree.prunable !== null,
    });
  }

  return {
    defaultBranch: parsed.repo?.default_branch ?? null,
    worktrees,
  };
}

export function parseRemoveOutput(stdout: string): { branchOutcome: string | null } {
  const trimmed = stdout.trim();
  if (!trimmed) return { branchOutcome: null };
  const items = z.array(removeItemSchema).parse(JSON.parse(trimmed));
  return { branchOutcome: items[0]?.branch_outcome ?? null };
}

export function parseWtVersion(stdout: string): string | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/);
  return match ? match[0] : (trimmed.split(/\r?\n/)[0] ?? null);
}

// Canonicalize symlinks (e.g. macOS /var -> /private/var) so BB path claims match `wt list`.
export function canonicalizePath(targetPath: string): string {
  try {
    return realpathSync(targetPath);
  } catch {
    return targetPath;
  }
}

export function validateBranchName(branch: string): string | null {
  const trimmed = branch.trim();
  if (!trimmed) return "Branch name cannot be empty.";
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

export const defaultCommandRunner: CommandRunner = (binary, args, options) =>
  new Promise<CommandResult>((resolve, reject) => {
    execFile(
      binary,
      args,
      {
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
        signal: options.signal,
        timeout: options.timeoutMs,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ exitCode: 0, stdout, stderr });
          return;
        }
        const nodeErr = error as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
        if (typeof nodeErr.code === "number") {
          resolve({ exitCode: nodeErr.code, stdout, stderr });
          return;
        }
        if (nodeErr.name === "AbortError") {
          reject(error);
          return;
        }
        reject(error);
      },
    );
  });

// In non-TTY host workers `wt` aborts on unapproved `.config/wt.toml` hooks; enrich the error with pending commands.
export async function formatApprovalError(
  binary: string,
  repositoryPath: string,
  stderr: string,
  run: CommandRunner,
  signal?: AbortSignal,
): Promise<string> {
  if (!/approval|non-interactive/i.test(stderr)) {
    return stderr.trim() || "Worktrunk command failed.";
  }
  try {
    const check = await run(binary, ["-C", repositoryPath, "config", "approvals", "list", "--format=json"], {
      signal,
      timeoutMs: 10_000,
    });
    if (check.exitCode === 0 && check.stdout.trim()) {
      const parsed = approvalsOutputSchema.parse(JSON.parse(check.stdout));
      const pending = parsed.commands.filter((cmd) => !cmd.approved);
      if (pending.length > 0) {
        const list = pending.map((cmd) => `[${cmd.phase}] ${cmd.template}`).join("; ");
        return `Worktrunk project hooks require approval (${list}). Run "wt config approvals add" in this repository or set Hook Policy to "Auto-approve" in Worktrunk plugin settings.`;
      }
    }
  } catch {
    // Fall back to stderr if approval listing fails.
  }
  return stderr.trim();
}
