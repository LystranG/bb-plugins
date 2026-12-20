# @lystran/bb-plugin-worktrunk

## 0.1.3

### Patch Changes

- f64b124: - Move plugin TypeScript source modules into `src/` and pack runtime `src/` files alongside prebuilt `dist/` artifacts while excluding test files.

## 0.1.2

### Patch Changes

- ca0875b: - Include plugin TypeScript entry and runtime source files in `package.json#files` so `bb plugin install npm:@lystran/bb-plugin-worktrunk` passes BB's manifest file validation.
  - Redesign the New Thread Worktrunk inputs control as a compact native-style trigger and popover matching BB's built-in Worktree picker (branch search, local/remote branch list, existing worktree picker, optional custom branch name, and shortcut to Worktrunk settings).
  - Inject dynamic agent instructions via `bb.agents.configure` scoped strictly to Worktrunk environments so agents recognize Worktrunk-managed and attached worktrees and use safe `wt merge --no-remove` workflows.

## 0.1.1

### Patch Changes

- 46dadb2: Document key Worktrunk provider constraints and lifecycle invariants with inline comments.
