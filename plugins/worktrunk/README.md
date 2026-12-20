# @lystran/bb-plugin-worktrunk

BB environment provider plugin that creates, attaches, restores, and cleans up thread worktrees using [Worktrunk (`wt`)](https://github.com/max-sixty/worktrunk) instead of raw `git worktree`.

## Features

- Registers a `worktrunk` BB environment provider (`apiVersion: 2`) for local and remote enrolled machines.
- Honors `~/.config/worktrunk/config.toml` (`worktree-path` templates, per-repo overrides) and `.config/wt.toml` project hooks (`pre-start`, `post-start`, `pre-remove`, `post-remove`).
- Supports creating fresh worktrees (default or chosen base branch, optional custom branch name) or attaching to existing Worktrunk worktrees.
- Automatically terminates lingering processes and runs `wt remove --foreground` when BB retires a thread environment.
- Syncs live BB thread status (`🤖` active, `💬` waiting/idle, `⚠️` failed, cleared on archive/delete) via `wt config state marker`.
- Injects per-thread agent instructions via `bb.agents.configure` only for Worktrunk environments so agents know to use `wt` (and `wt merge --no-remove`) instead of deleting an active thread's working directory.

## Prerequisites

Install [Worktrunk (`wt`)](https://github.com/max-sixty/worktrunk) on the machine(s) running BB environments (Git `>= 2.43` required).

## Installation

```bash
bb plugin install npm:@lystran/bb-plugin-worktrunk
```

Or from this repository:

```bash
bb plugin install git:https://github.com/LystranG/bb-plugins.git@main --plugin worktrunk
```

## Local Development

```bash
pnpm install
bb plugin install ./plugins/worktrunk --yes
bb plugin dev ./plugins/worktrunk
```
