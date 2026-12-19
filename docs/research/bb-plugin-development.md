# BB Plugin Development & Multi-Plugin Monorepo Research

Primary-source technical reference gathered from BB `0.52.0` skills, `get-bb/bb` source code, npm registry metadata, and official BB schemas.

## 1. Plugin Manifest (`package.json`)

BB plugins use `package.json` directly as their manifest (there is no separate `bb-plugin.json`).

- `name`: `@lystran/bb-plugin-<id>` or `bb-plugin-<id>`. BB derives the plugin ID by stripping the npm scope and leading `bb-plugin-`, lowercasing, and normalizing non-`[a-z0-9-]` characters to `-`.
- `type`: `"module"` (ESM required).
- `keywords`: must include `"bb-plugin"` for npm marketplace discovery (additional kebab-case keywords become up to 10 tags).
- `engines`: optional `bb` and `bbPluginSdk` semver ranges checked during load and update selection.
- `bb`:
  - `name` (required): display title.
  - `description` (required): concise store hook (~140 chars or fewer).
  - `branding` (required): `icon` (canonical BB icon name or `./icon.svg`) and/or `logo: { light, dark }`.
  - `server` (required): backend entry (`./server.ts`), `export default async function(bb: BbPluginApi)`.
  - `app` (optional): React frontend entry (`./app.tsx`), `export default definePluginApp(...)`.
  - `host` (optional): full-trust Node 22 ESM host RPC / provider-bridge entry (`./host.ts`).
  - `skills` (optional): directories containing `<skill>/SKILL.md` (defaults to `skills/`; set `[]` to opt out).
  - `themes` (optional): appearance palettes and code themes.
- `bbMarketplace` (optional): `category`, `secondaryCategories` (max 3), and `screenshots` (max 6, PNG/JPEG/WebP, `>=1200px` wide, `<=2 MiB`).
- `PLUGIN_OVERVIEW.md` beside `package.json`: store overview (`<=4000` chars, start with `##` headings, no raw HTML/images/tables).

## 2. SDK & Dependency Rules

- Official SDK package: `@get-bb/plugin-sdk` (public exports: `.`, `./app`, `./host`, `./provider-bridge`, `./provider-bridge/acp`, `./provider-bridge/testing`, `./machine-provider`, `./environment-provider`, `./testing`, `./testing/app`, `./testing/host`, `./testing/vitest-global-setup`).
- Official headless CLI/build package: `bb-app` (`engines.node`: `^22.19.0 || ^24.0.0 || ^26.0.0`).
- **`@get-bb/plugin-sdk` placement**:
  - Keep exact-pinned in `devDependencies` when `server.ts`/`host.ts` only import bare `@get-bb/plugin-sdk` helpers or types and `app.tsx` imports `@get-bb/plugin-sdk/app`.
  - Move to `dependencies` when `server.ts` or `host.ts` performs a runtime import of an SDK subpath (e.g. `@get-bb/plugin-sdk/provider-bridge` or `@get-bb/plugin-sdk/host`).
  - Verify with `bb plugin types --check <pluginDir>`.
- **Runtime-shimmed frontend packages (`devDependencies` only, never `dependencies`)**:
  `react`, `react-dom`, `@radix-ui/react-alert-dialog`, `@radix-ui/react-context-menu`, `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-hover-card`, `@radix-ui/react-menubar`, `@radix-ui/react-navigation-menu`, `@radix-ui/react-popover`, `@radix-ui/react-select`, `@radix-ui/react-tooltip`, `sonner`, `vaul`, `@pierre/diffs`, `clsx`, `tailwind-merge`, `class-variance-authority`.
- **Forbidden dependencies**: `better-sqlite3` (externalized by server build; use `bb.storage.database()`) and private `@bb/*` packages.
- **Normal runtime dependencies** (e.g. `zod`, `lucide-react`) must live in each plugin's own `dependencies`.

## 3. Build, Styling & Testing

- **Build**: `bb plugin build <pluginDir>` compiles `dist/server.js`, `dist/app.js`, `dist/app.css`, `dist/host.js`, source maps, and `*.meta.json` via BB's pinned esbuild + Tailwind CSS v4 toolchain (`~/.bb/plugins/toolchain-*`). In CI, unset `BB_CLI` and isolate `BB_DATA_DIR` to a temp directory.
- **Styling**: Tailwind CSS v4 utilities backed by BB theme variables (`bg-card`, `text-foreground`, `border-border`, etc.). Avoid custom `@theme` color overrides and hardcoded `oklch(...)` values.
- **Testing**: Vitest with `globalSetup: ["@get-bb/plugin-sdk/testing/vitest-global-setup"]`:
  - Backend: `createFakePluginHost()` from `@get-bb/plugin-sdk/testing`.
  - Host entry: `experimental_createHostEntryHarness()` from `@get-bb/plugin-sdk/testing/host`.
  - Frontend: `loadPluginApp()` / `renderSlot()` from `@get-bb/plugin-sdk/testing/app` (`jsdom` + `@testing-library/react`).
  - Boundary guard: `experimental_scanPublicSdkOnly(packageRoot)`.

## 4. Multi-Plugin Monorepo Constraints

- **Collection manifest (`.bb/plugins.json`)**:
  - Schema: `https://getbb.app/schemas/plugins.schema.json` (`schemaVersion: 1`, `additionalProperties: false`, `plugins` requires `minItems: 1`).
  - Only directories listed in `.bb/plugins.json` are discovered by the `bb-community` marketplace crawler.
- **Isolated Git installs**:
  - BB installs Git plugins by running `npm install --prefix <pluginDir> --ignore-scripts --omit=dev --omit=optional` inside the plugin subdirectory and deleting `.npmrc`/`.yarnrc*`.
  - Therefore, plugins cannot use `workspace:*` or relative imports escaping `plugins/<name>/`.
- **npm vs Git distribution**:
  - Git/path installs ignore committed `dist/` and rebuild locally.
  - npm installs require prebuilt `dist/` + `PLUGIN_OVERVIEW.md` + icon + screenshots listed in `package.json#files`.
  - If published to both npm and GitHub, the marketplace crawler indexes the npm package once.
- **Git tags for multi-plugin repos**:
  - Changesets creates `<pkg>@<version>` tags, which BB's Git installer does not recognize.
  - Multi-plugin repositories must push immutable `<dir>/vX.Y.Z` annotated tags (e.g. `notes/v0.1.0`).
  - Enable GitHub repo topic `bb-plugin` once the repository is public and ready for marketplace indexing.

## 5. Local Development Loop

```bash
bb plugin new <name>
bb plugin install ./plugins/<name> --yes
bb plugin dev ./plugins/<name>
bb plugin logs <id> -f
bb plugin types --check ./plugins/<name>
bb plugin build ./plugins/<name>
bb plugin publish --check --offline ./plugins/<name>
```
