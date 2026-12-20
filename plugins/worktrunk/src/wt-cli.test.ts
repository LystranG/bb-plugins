import { describe, expect, it } from "vitest";
import {
  buildMarkerArgs,
  buildRemoveArgs,
  buildSwitchAttachArgs,
  buildSwitchCreateArgs,
  parseListOutput,
  parseRemoveOutput,
  parseSwitchOutput,
  parseWtVersion,
  resolveWtBinary,
  validateBranchName,
} from "./wt-cli";

describe("resolveWtBinary", () => {
  it("prefers explicit custom path over WORKTRUNK_BIN and PATH", () => {
    expect(
      resolveWtBinary("/custom/bin/wt", {
        env: { WORKTRUNK_BIN: "/env/wt", PATH: "/usr/bin" },
        platform: "darwin",
      }),
    ).toBe("/custom/bin/wt");
  });

  it("uses WORKTRUNK_BIN when custom path is empty", () => {
    expect(
      resolveWtBinary("", {
        env: { WORKTRUNK_BIN: "/env/bin/wt", PATH: "/usr/bin" },
        platform: "linux",
      }),
    ).toBe("/env/bin/wt");
  });

  it("skips WindowsApps wt.exe and prefers git-wt.exe on Windows", () => {
    const existing = new Set([
      "C:\\Users\\dev\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe",
      "C:\\Program Files\\Worktrunk\\wt.exe",
    ]);
    expect(
      resolveWtBinary("", {
        env: {
          PATH: "C:\\Users\\dev\\AppData\\Local\\Microsoft\\WindowsApps:C:\\Program Files\\Worktrunk",
        },
        platform: "win32",
        existsCheck: (candidate) => existing.has(candidate),
      }),
    ).toContain("wt.exe");
  });
});

describe("CLI argument builders", () => {
  it("builds switch --create args with auto-approve (--yes)", () => {
    expect(
      buildSwitchCreateArgs({
        repositoryPath: "/repo",
        branch: "feat/demo",
        baseBranch: "main",
        hookPolicy: "auto-approve",
      }),
    ).toEqual([
      "-C",
      "/repo",
      "--yes",
      "switch",
      "--create",
      "feat/demo",
      "--base",
      "main",
      "--no-cd",
      "--format=json",
    ]);
  });

  it("builds switch attach args with skip hooks (--no-hooks)", () => {
    expect(
      buildSwitchAttachArgs({
        repositoryPath: "/repo",
        branch: "feat/demo",
        hookPolicy: "skip",
      }),
    ).toEqual(["-C", "/repo", "switch", "feat/demo", "--no-hooks", "--no-cd", "--format=json"]);
  });

  it("builds remove args for each branch deletion policy", () => {
    expect(
      buildRemoveArgs({
        repositoryPath: "/repo",
        target: "/repo.feat",
        hookPolicy: "auto-approve",
        branchDeletePolicy: "force-delete",
      }),
    ).toEqual([
      "-C",
      "/repo",
      "--yes",
      "remove",
      "--foreground",
      "--force",
      "--delete-branch",
      "-D",
      "--format=json",
      "/repo.feat",
    ]);

    expect(
      buildRemoveArgs({
        repositoryPath: "/repo",
        target: "/repo.feat",
        hookPolicy: "require-approval",
        branchDeletePolicy: "merged-only",
      }),
    ).toEqual(["-C", "/repo", "remove", "--foreground", "--force", "--format=json", "/repo.feat"]);

    expect(
      buildRemoveArgs({
        repositoryPath: "/repo",
        target: "/repo.feat",
        hookPolicy: "skip",
        branchDeletePolicy: "keep",
      }),
    ).toEqual([
      "-C",
      "/repo",
      "remove",
      "--foreground",
      "--force",
      "--no-delete-branch",
      "--no-hooks",
      "--format=json",
      "/repo.feat",
    ]);
  });

  it("builds marker set and clear args", () => {
    expect(buildMarkerArgs("/repo.feat", "🤖")).toEqual(["-C", "/repo.feat", "config", "state", "marker", "set", "🤖"]);
    expect(buildMarkerArgs("/repo.feat", null)).toEqual(["-C", "/repo.feat", "config", "state", "marker", "clear"]);
  });
});

describe("JSON & version parsers", () => {
  it("parses switch JSON output", () => {
    const parsed = parseSwitchOutput(
      JSON.stringify({
        action: "created",
        branch: "feat/x",
        path: "/tmp/repo.feat-x",
        created_branch: true,
        base_branch: "main",
      }),
    );
    expect(parsed).toEqual({
      action: "created",
      branch: "feat/x",
      path: "/tmp/repo.feat-x",
      created_branch: true,
      base_branch: "main",
    });
  });

  it("parses Schema 2 list output and filters non-worktree entries", () => {
    const parsed = parseListOutput(
      JSON.stringify({
        schema: 2,
        repo: { default_branch: "main" },
        items: [
          { branch: "main", worktree: { path: "/repo", main: true, detached: false } },
          { branch: "feat/a", worktree: { path: "/repo.feat-a", main: false, locked: { reason: "busy" } } },
          { branch: "branch-only" },
        ],
      }),
    );
    expect(parsed).toEqual({
      defaultBranch: "main",
      worktrees: [
        { path: "/repo", branch: "main", main: true, detached: false, locked: false, prunable: false },
        { path: "/repo.feat-a", branch: "feat/a", main: false, detached: false, locked: true, prunable: false },
      ],
    });
  });

  it("parses remove array output and version strings", () => {
    expect(parseRemoveOutput(JSON.stringify([{ kind: "worktree", branch_outcome: "deleted" }]))).toEqual({
      branchOutcome: "deleted",
    });
    expect(parseWtVersion("wt v0.85.0\n")).toBe("v0.85.0");
  });

  it("validates git branch names", () => {
    expect(validateBranchName("feat/my-branch")).toBeNull();
    expect(validateBranchName("-bad")).not.toBeNull();
    expect(validateBranchName("has space")).not.toBeNull();
    expect(validateBranchName("a..b")).not.toBeNull();
    expect(validateBranchName("bad.lock")).not.toBeNull();
  });
});
