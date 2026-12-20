# Repository Guidelines (`bb-plugins`)

This repository is a pnpm TypeScript monorepo for developing, verifying, and publishing independent [BB](https://getbb.app) plugins under the `@lystran` npm scope.

## Language

- Default to **English** for all repository content: source code, inline comments, `README.md`, `PLUGIN_OVERVIEW.md`, `AGENTS.md`, `docs/`, CLI/UI strings, changesets, changelogs, and commit messages.
- Write concise inline comments only when explaining _why_ (non-obvious invariants, platform workarounds, or protocol constraints), not _what_ the code does.

## Repository Overview & File Structure

```text
.
├── .bb-env-setup.sh           # BB managed worktree setup hook (installs workspace dependencies)
├── .bb/
│   └── plugins.json           # BB collection manifest indexing every plugins/<name> (minItems: 1)
├── .changeset/
│   ├── config.json            # Changesets config ("access": "public", "format": false)
│   └── *.md                   # Pending release changesets (NEVER formatted by Biome)
├── .config/
│   └── wt.toml                # Worktrunk project hooks (pre-start deps install, pre-merge verify)
├── .github/workflows/
│   ├── ci.yml                 # PR / main verification workflow
│   └── release.yml            # Changesets version PR, npm OIDC publish, and <name>/vX.Y.Z tagging
├── docs/research/             # Primary-source technical research notes (<topic>.md)
├── plugins/
│   └── <name>/                # Self-contained, independently publishable BB plugin package
│       ├── package.json       # BB plugin manifest (@lystran/bb-plugin-<name>)
│       ├── tsconfig.json      # Strict bundler + react-jsx TypeScript config
│       ├── vitest.config.ts   # Vitest config with BB testing globalSetup
│       ├── PLUGIN_OVERVIEW.md # BB Marketplace store description (<=4000 chars)
│       ├── README.md          # User & developer documentation
│       ├── src/
│       │   ├── contract.ts    # Shared Zod schemas & RPC contracts (browser-safe, no Node APIs)
│       │   ├── server.ts      # Required backend plugin factory (`export default async function(bb)`)
│       │   ├── host.ts        # Optional full-trust Node 22 host entry (`experimental_defineHostEntry`)
│       │   ├── app.tsx        # Optional React frontend entry (`definePluginApp`)
│       │   └── *.test.ts(x)   # Co-located unit, host, server, and UI tests
│       └── assets/            # Optional local SVG icons or screenshots (>=1200px, <=2 MiB)
├── scripts/
│   ├── validate-packages.ts   # Manifest, collection, build, typecheck, pack, and publish checks
│   ├── tag-plugins.ts         # Creates and pushes immutable <name>/vX.Y.Z Git tags on release
│   └── scripts.test.ts        # Unit tests for workspace scripts
├── biome.json                 # Formatter & linter configuration
├── package.json               # Root workspace scripts & shared devDependencies
├── pnpm-workspace.yaml        # Workspace globs (`plugins/*`) & pnpm `allowBuilds` allowlist
└── tsconfig.json              # Root TypeScript config for `scripts/`
```

### Structure Rules

- **No shared `packages/` directory**: BB's Git installer installs each `plugins/<name>/` in isolation. Do not introduce workspace-internal shared packages or relative imports escaping `plugins/<name>/`.
- **No build artifacts in Git**: Never commit `plugins/*/dist/`, `coverage/`, or `*.tgz`. `bb plugin build` generates `dist/` on demand and during release publishing.
- **No empty `.bb/plugins.json`**: BB's `plugins.schema.json` enforces `minItems: 1`. Every directory in `plugins/` with a `package.json` must have a matching `{ "name": "<name>", "source": "./plugins/<name>" }` entry in `.bb/plugins.json`.

## Plugin Manifest & Marketplace Rules

- Directory name `<name>` must be lowercase kebab-case (`^[a-z0-9][a-z0-9-]*$`).
- Package name must be `@lystran/bb-plugin-<name>` (BB derives plugin ID `<name>` by stripping the scope and `bb-plugin-` prefix).
- Every plugin `package.json` must declare:
  - `"type": "module"`, `"license": "MIT"`, `"publishConfig": { "access": "public" }`, and `"repository"` with `"directory": "plugins/<name>"`.
  - `"keywords"` containing `"bb-plugin"` plus up to 10 lowercase kebab-case search tags.
  - `"engines"` with `"node": ">=22.19.0"` (and optional `"bb"` / `"bbPluginSdk"`).
  - `"files"` including `"dist"`, every declared `bb.server` / `bb.host` / `bb.app` entry file and its runtime source modules (BB's npm installer checks that manifest entry files exist on disk alongside `dist/`), `"PLUGIN_OVERVIEW.md"`, `"README.md"`, and any referenced icons/screenshots.
  - `"bb"` with `name`, concise `description` (`<=140` chars), `server`, `branding` (`icon` or `logo.light`), optional `app` / `host` / `skills` (`[]` to opt out if none).
  - `"bbMarketplace"` with a valid live Marketplace `category` (e.g. `cloud-and-remote`, `code-and-reviews`, `agents-and-providers`, `thread-content`, `thread-management`, `tasks-and-workflows`, `utilities`, etc. — verify live categories with `bb plugin publish --check --source npm --json ./plugins/<name>`).
- `PLUGIN_OVERVIEW.md` must be UTF-8, `<=4000` characters, start with `##` headings (no `#` title), contain no raw HTML/images/tables, and use HTTPS links only.

## Dependency & Isolation Rules

BB's Git installer runs `npm install --prefix <pluginDir> --ignore-scripts --omit=dev --omit=optional` inside each plugin directory and deletes `.npmrc`/`.yarnrc*`:

- Keep every plugin **100% self-contained**. Never use `workspace:*`, `file:`, or `link:` in `dependencies`, and never import files outside `plugins/<name>/`.
- Declare every non-shimmed runtime dependency (e.g. `zod`) in the plugin's own `dependencies`.
- **`@get-bb/plugin-sdk` placement** (exact version pinned to match workspace `bb-app`):
  - Keep in `devDependencies` by default.
  - Move to `dependencies` **only** when `server.ts` or `host.ts` has a runtime import of an SDK subpath (such as `@get-bb/plugin-sdk/host` or `@get-bb/plugin-sdk/provider-bridge`). Always verify with `pnpm run types:check`.
- **Never** place BB runtime-shimmed frontend packages (`react`, `react-dom`, portal `@radix-ui/react-*` packages, `sonner`, `vaul`, `@pierre/diffs`, `clsx`, `tailwind-merge`, `class-variance-authority`) in `dependencies`; keep them type-only in `devDependencies`.
- **Never** declare `better-sqlite3` in `dependencies` (externalized by BB; use `bb.storage.database()`, keep `better-sqlite3` in `devDependencies` only for Vitest fake host tests) and **never** import private `@bb/*` packages.
- If a new dependency requires native build scripts in pnpm (such as `better-sqlite3` or `esbuild`), record it explicitly in `pnpm-workspace.yaml` under `allowBuilds`.

## Coding, Architecture & UI Conventions

- Target Node.js `>=22.19.0`, strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), and ESM.
- Use the `node:` prefix for all Node.js built-in modules (`node:fs`, `node:path`, `node:child_process`).
- Do **not** configure custom bundlers (Vite, esbuild, tsup, tsdown); BB compiles plugins via `bb plugin build` using the workspace `bb-app` dependency.
- Keep `contract.ts` strictly browser-safe (Zod schemas and `defineRpcContract` only; no Node imports) so `server.ts`, `host.ts`, and `app.tsx` can share types cleanly.
- In `host.ts`:
  - Always define the entry with `experimental_defineHostEntry`.
  - Mark read-only host RPC methods with `experimental_retryable: true`.
  - Pass explicit `timeoutMs` (e.g. `15 * 60 * 1000`) from `server.ts` for long-running mutations (BB's default host RPC timeout is 30s).
  - Call `experimental_killProcessesWithCwdUnder({ directories })` before deleting owned directories.
  - Do not swallow errors or mask failures with silent fallbacks.
- In `app.tsx`:
  - Style with Tailwind CSS v4 utilities backed by BB theme tokens (`bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `border-border`, `text-destructive`). Do not define custom `@theme` colors or hardcode `oklch(...)` values.
  - Prefer `bb.settings.define(...)` declarative settings over custom form boilerplate; use `app.slots.settingsSection` only for dynamic status or custom controls.
- Format and lint with Biome (`pnpm run check` / `pnpm run check:write`). Never add `.changeset/**/*.md` to `biome.json#files.includes` because Biome's Markdown formatter corrupts YAML frontmatter.

## Testing & Verification

- Every plugin must have its own `vitest.config.ts` with `globalSetup: ["@get-bb/plugin-sdk/testing/vitest-global-setup"]` and a `"test": "vitest run"` script.
- Use `@get-bb/plugin-sdk/testing*` harnesses:
  - Backend (`server.ts`): `createFakePluginHost` and `experimental_scanPublicSdkOnly` (mandatory in every plugin's `server.test.ts` to guard import boundaries).
  - Host (`host.ts`): `experimental_createHostEntryHarness` with injectable command runners (no live network or real external side effects in unit tests).
  - Frontend (`app.tsx`): `loadPluginApp` and `renderSlot` under `// @vitest-environment jsdom`.
- Run `pnpm run verify` before committing, opening a PR, or merging to `main`. It executes:
  1. `pnpm run check` (Biome lint + format)
  2. `pnpm run typecheck` (root `scripts/` + every plugin `tsconfig.json`)
  3. `pnpm run test` (workspace script tests + every plugin's Vitest suite)
  4. `pnpm run validate:packages` (manifest, dependency isolation, and `.bb/plugins.json` checks)
  5. `pnpm run types:check` (`bb plugin types --check` in isolated temp `BB_DATA_DIR` with `BB_CLI` unset)
  6. `pnpm run pack:check` (`bb plugin build` + `npm pack --dry-run --json`)
  7. `pnpm run publish:check` (`bb plugin publish --check --offline`)

## Local Development & Worktrees

- `.bb-env-setup.sh` installs workspace dependencies (`pnpm install --frozen-lockfile`) automatically when BB creates a managed worktree.
- `.config/wt.toml` runs `pnpm install --frozen-lockfile` on `pre-start` (when creating a Worktrunk worktree) and `pnpm run verify` on `pre-merge`.
- Local BB plugin loop:

  ```bash
  bb plugin install ./plugins/<name> --yes
  bb plugin dev ./plugins/<name>
  bb plugin logs <name> -f
  ```

## Research & Documentation

- When investigating new BB SDK APIs, marketplace rules, or third-party integrations, prefer primary sources (installed BB skills under `~/.bb/runtime/`, `@get-bb/plugin-sdk/bundled-types/`, `get-bb/bb` source, and local CLI output). Record durable findings in `docs/research/<topic>.md`.
- Whenever a plugin gains user-facing behavior or configuration changes, update both `plugins/<name>/README.md` and `plugins/<name>/PLUGIN_OVERVIEW.md` in the same change.

## Releases & CI/CD

- Record user-facing plugin changes with `pnpm run changeset`. Never manually edit `CHANGELOG.md` or bump plugin versions.
- Keep `"format": false` in `.changeset/config.json` to avoid the upstream `@changesets/format` bug that runs `pnpm exec @biomejs/biome` instead of `biome`.
- Merging to `main` triggers `.github/workflows/release.yml`:
  - Opens/updates a `chore: version packages` PR when `.changeset/*.md` files are present.
  - When merged, runs `pnpm run build && changeset publish` using **npm OIDC Trusted Publishing** (`environment: npm-publish`, `id-token: write`, no `NPM_TOKEN`, and no `registry-url` in `setup-node`), then pushes immutable `<name>/vX.Y.Z` Git tags via `pnpm run tag:plugins`.
- For each **brand-new** plugin package, publish the initial version once manually so it exists on npm, then bind the Trusted Publisher (`LystranG/bb-plugins`, `release.yml`, `npm-publish`, direct `npm publish` permission) on npmjs.com before relying on automated OIDC releases.
