## Overview

Worktrunk adds a `worktrunk` environment provider to BB backed by the [Worktrunk (`wt`)](https://github.com/max-sixty/worktrunk) CLI. Threads created with Worktrunk honor your `~/.config/worktrunk/config.toml` path templates and repository `.config/wt.toml` hooks, keeping BB worktrees unified with terminal `wt list` and `wt switch`.

## Features

- Create new Worktrunk worktrees from the default branch or a chosen base branch, with optional custom branch names.
- Attach a thread to an existing Worktrunk worktree without taking ownership of its deletion.
- Restore archived threads back onto their previous branch when reopened.
- Clean up retired worktrees cleanly via `wt remove --foreground` after terminating lingering processes.
- Sync BB thread running, waiting, and error states to `wt config state marker` so terminal `wt list` reflects live BB agent activity.
- Automatically inform coding agents running inside Worktrunk threads that the workspace is managed by `wt` (distinguishing managed vs attached worktrees and guiding safe `wt merge --no-remove` workflows).
- Works across local and remote enrolled BB machines where `wt` is installed.

## Requirements

- [Worktrunk (`wt`)](https://worktrunk.dev) installed on the target machine (`wt` on `PATH`, `WORKTRUNK_BIN`, or configured in plugin settings).
- Git `>= 2.43`.

## Configuration

Open Settings -> Installed plugins -> Worktrunk to configure:

- **Worktrunk binary path**: Optional override for the `wt` executable path.
- **Project hook policy**: Auto-approve (`--yes`, default), require prior `wt config approvals`, or skip hooks (`--no-hooks`).
- **Branch deletion on remove**: Force-delete unmerged branches (`--delete-branch -D`, default), delete merged branches only, or always keep branches (`--no-delete-branch`).
- **Sync thread status markers**: Enable or disable updating `wt config state marker` on thread lifecycle events.
