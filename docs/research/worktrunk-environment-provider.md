# Worktrunk (`wt`) BB Environment Provider Research

Primary-source technical research combining BB's `@get-bb/plugin-sdk/environment-provider` architecture (`bb` `0.52.0` / `get-bb/bb`) and Worktrunk (`max-sixty/worktrunk`, local `v0.85.0` / upstream `v0.85.1`).

## 1. Feasibility & BB Platform Boundaries

- **Full Environment Provider support**: BB exposes the same `apiVersion: 2` environment provider API (`@get-bb/plugin-sdk/environment-provider` + `bb.experimental_environments.register`) used by the built-in `environment-git-worktree` plugin.
- **Arbitrary worktree paths**: BB core (`path-admission.ts`, `workspace-path-claims.ts`) accepts any unclaimed absolute path on the host — it does not require paths under BB's `dataDir`. Worktrunk's configured `worktree-path` templates (user `~/.config/worktrunk/config.toml` and per-repo `[projects]`) work unmodified and stay unified with CLI `wt list` / `wt switch`.
- **Full BB UI compatibility**: Git Diff, Changes view, Commit button (`bb--git`), GitHub PR Status (`bb--github-pr-status`), thread archive/delete retirement, and restore are all provider-agnostic when `create` returns `{ status: "created", path, ownsPath, mergeBaseBranch }`.
- **Local & remote machine execution**: Implementing `host.ts` via `experimental_defineHostEntry` deploys the `wt` runner automatically to whichever local or remote enrolled host `context.host.id` targets.
- **Replacing built-in `environment-git-worktree` — constraints**:
  - Do **not** register `id: "git-worktree"`: BB stores both `environmentProviderId` and `environmentProviderPluginId` on every environment row and enforces ownership on `remove` and `restore`. Hijacking `"git-worktree"` breaks teardown/restore of existing native worktrees.
  - Register a distinct ID (`id: "worktrunk"`, `displayName: "Worktrunk"`).
  - BB's New Thread Composer persists the last chosen provider per project (`"provider:worktrunk"`), so selecting Worktrunk once makes it the default for new threads in that project.
  - Limitation: BB has no global/project default environment provider setting yet; implicit `project-default` CLI/sub-thread spawns still fall back to `"git-worktree"`. Users can disable `environment-git-worktree`, or keep it enabled as a fallback while using `worktrunk` in the UI.

## 2. Worktrunk (`wt`) Programmatic CLI Contract

Invoke the `wt` binary directly via `execFile` (no shell integration or `WORKTRUNK_DIRECTIVE_CD_FILE` needed) with `windowsHide: true` and `-C <repoPath>`.

### Binary Resolution
- Check `process.env.WORKTRUNK_BIN` first (or plugin setting override).
- On Windows, skip `WindowsApps\wt.exe` (Windows Terminal alias exits 0 with a GUI error dialog); prefer `git-wt.exe` or non-WindowsApps `wt.exe`.
- On macOS/Linux, resolve `wt` from normalized `PATH`.

### Create / Attach (`wt switch`)
```bash
wt -C <repoPath> switch --create <branch> [--base <baseRef>] [--no-hooks] [--yes] --no-cd --format=json
wt -C <repoPath> switch <existingBranch> [--no-hooks] [--yes] --no-cd --format=json
```
- JSON stdout (`SwitchJsonOutput`): `{ action: "created" | "existing" | "already_at", branch?, path, created_branch?, base_branch?, from_remote? }`.
- **Partial-failure contract**: If worktree creation succeeds and a subsequent `pre-start` hook fails, `wt` still writes JSON containing `path` to `stdout` and exits non-zero. Callers must parse `stdout` even on non-zero exit to avoid leaking orphan worktrees.
- Canonicalize `path` with `realpathSync` to match BB's workspace path claims cleanly.

### List / Inspect (`wt list`)
```bash
wt -C <repoPath> list --minimal --format=json
```
- Schema 2 envelope (`https://worktrunk.dev/schema/list-v2.json`): `{ schema: 2, repo: { default_branch, forge }, collected: { minimal: true }, items: [{ branch, head, worktree?: { path, main, current, detached, locked?, prunable?, branch_mismatch } }] }`.
- Useful for listing existing worktrees in the BB inputs control (`existing` adoption mode) and resolving default branch.

### Remove (`wt remove`)
```bash
wt -C <repoPath> remove --foreground [--force] [-D] [--no-delete-branch] [--no-hooks] [--yes] --format=json <worktreePath>
```
- Always pass `--foreground` so deletion and branch cleanup finish before `remove()` returns (otherwise `wt` drains `.git/wt/trash/` asynchronously and reports `branch_outcome: "deferred"`).
- Pass `<worktreePath>` (not only branch name) so detached or mismatched worktrees are handled safely.
- Always run `experimental_killProcessesWithCwdUnder({ directories: [path] })` from `@get-bb/plugin-sdk/host` prior to `wt remove`.
- `--force` removes dirty worktrees while automatically backing up uncommitted changes to `refs/wt-backup/<branch>`.
- Without `-D`, `wt remove` deletes branches that pass its 6-stage integration check and retains unmerged branches (`branch_outcome: "retained_unmerged"`, exit code 0).
- `--format=json` always outputs a **JSON array** (`RemoveJsonItem[]`).

### Hook Approvals in Non-TTY Execution
- Project hooks in `.config/wt.toml` (`pre-switch`, `pre-start` [formerly `post-create`], `post-start`, `pre-remove`, `post-remove`, etc.) require prior approval; in non-TTY subprocesses `wt` fails immediately with `Cannot prompt for approval in non-interactive environment`.
- Non-mutating preflight check: `wt -C <repoPath> config approvals list --format=json` → `{ state: "no_commands" | "approval_required" | "approved", commands: [{ phase, name, template, approved }], stale }`.
- Avoid silently passing `--yes` by default unless explicitly opted in by the user.

### Optional Agent Marker Integration
- `wt -C <worktreePath> config state marker set "🤖"` / `"💬"` / `clear` surfaces BB thread activity in terminal `wt list` output.

## 3. BB Lifecycle Mapping (`@lystran/bb-plugin-worktrunk`)

| BB Lifecycle | Worktrunk Implementation |
| --- | --- |
| `availability({ host })` | Host RPC `checkAvailability` (`experimental_retryable: true`, short per-host cache): resolves `wt` and runs `wt --version`. Returns `setup-required` with install guidance if missing. |
| `locate({ inputs })` | When `inputs.kind === "existing"`, returns `{ path: inputs.path, reuse: true }`; otherwise `null`. |
| `validate({ projectCheckout, inputs })` | Validates explicit branch / existing worktree path and optionally checks hook approval policy. |
| `create(context)` | 1) Existing mode → validate path & return `ownsPath: false, resource: { adopted: true }`. 2) Fresh mode → determine branch name (explicit input or `await context.branchName()`), check hook approvals per policy, invoke host `wt switch --create ... --no-cd --format=json` (with 15m timeout + partial-failure cleanup/capture), return `{ status: "created", path, ownsPath: true, mergeBaseBranch, resource }`. |
| `restore(context)` | Re-attach `context.previous.environment.branchName` via `wt switch <branch> --no-cd --format=json` (or fallback create if branch was deleted). |
| `remove(context)` | If `resource.adopted`, return `{ status: "removed" }`. Otherwise kill processes under `path` and run `wt -C <repoPath> remove --foreground ... --format=json <path>`. |

## 4. Packaging & Dependency Notes

- Package name: `@lystran/bb-plugin-worktrunk` in `plugins/worktrunk/`, indexed in `.bb/plugins.json` as `{ "name": "worktrunk", "source": "./plugins/worktrunk" }`.
- Because `host.ts` has a runtime import of `@get-bb/plugin-sdk/host` (`experimental_killProcessesWithCwdUnder`), `@get-bb/plugin-sdk` must be exact-pinned in `dependencies` (verified by `pnpm run types:check`).
- `zod` goes in `dependencies`; `react`, `react-dom`, `@types/react`, etc. stay in `devDependencies`.
- Use `timeoutMs: 15 * 60 * 1000` on mutating host RPC calls (`create`, `remove`, `restore`) to override BB's 30s default RPC timeout.
