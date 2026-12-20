---
"@lystran/bb-plugin-worktrunk": patch
---

- Include plugin TypeScript entry and runtime source files in `package.json#files` so `bb plugin install npm:@lystran/bb-plugin-worktrunk` passes BB's manifest file validation.
- Redesign the New Thread Worktrunk inputs control as a compact native-style trigger and popover matching BB's built-in Worktree picker (branch search, local/remote branch list, existing worktree picker, optional custom branch name, and shortcut to Worktrunk settings).
- Inject dynamic agent instructions via `bb.agents.configure` scoped strictly to Worktrunk environments so agents recognize Worktrunk-managed and attached worktrees and use safe `wt merge --no-remove` workflows.
