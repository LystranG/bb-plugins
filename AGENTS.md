# Repository Guidelines

This repository is a pnpm TypeScript monorepo for developing and publishing independent [BB](https://getbb.app) plugins.

## Language

- Default to English for all repository content: source comments, documentation, READMEs, `PLUGIN_OVERVIEW.md`, CLI/UI strings, changelogs, and commit messages.

## Plugin Layout & Manifest Rules

- Each plugin lives in `plugins/<name>/` where `<name>` is lowercase kebab-case.
- Package name must be `@lystran/bb-plugin-<name>` (BB derives plugin ID `<name>` by stripping the scope and `bb-plugin-` prefix).
- Every plugin directory in `plugins/` must be indexed in `.bb/plugins.json` with `{ "name": "<name>", "source": "./plugins/<name>" }`. Do not commit an empty `.bb/plugins.json` (`plugins.schema.json` requires `minItems: 1`).
- Every plugin `package.json` must set `"type": "module"`, include `"bb-plugin"` in `keywords`, include `"dist"` (plus `PLUGIN_OVERVIEW.md`, icons, and screenshots) in `files`, and define `bb.name`, `bb.description`, `bb.server`, and `bb.branding`.
- Do not commit `plugins/*/dist/`; `bb plugin build` generates it on demand and during release publishing.

## Dependency & Isolation Rules

BB's Git installer runs `npm install --prefix <pluginDir> --ignore-scripts --omit=dev --omit=optional` inside each plugin directory in isolation:

- Keep every plugin completely self-contained. Never use `workspace:*`, `file:`, or `link:` in `dependencies`, and never import files outside `plugins/<name>/`.
- Declare every non-shimmed runtime dependency (e.g. `zod`, `lucide-react`) in the plugin's own `dependencies`.
- Keep `@get-bb/plugin-sdk` pinned in `devDependencies` by default; move it to `dependencies` only when `server.ts` or `host.ts` has a runtime import of an SDK subpath (such as `@get-bb/plugin-sdk/provider-bridge` or `@get-bb/plugin-sdk/host`). Verify with `pnpm run types:check`.
- Never place BB runtime-shimmed frontend packages (`react`, `react-dom`, portal `@radix-ui/react-*` packages, `sonner`, `vaul`, `@pierre/diffs`, `clsx`, `tailwind-merge`, `class-variance-authority`) in `dependencies`; keep them type-only in `devDependencies`.
- Never depend on `better-sqlite3` (externalized by BB; use `bb.storage.database()`) or private `@bb/*` packages.

## Tech Stack, Build & Testing

- Target Node.js `>=22.19.0`, strict TypeScript, ESM (`"type": "module"`).
- Do not configure custom bundlers (Vite/esbuild/tsup); use `bb plugin build` via the workspace `bb-app` dependency.
- Use Tailwind CSS v4 utilities backed by BB theme tokens (no custom `@theme` colors or hardcoded `oklch(...)` values).
- Write tests with Vitest and `@get-bb/plugin-sdk/testing*` (`createFakePluginHost`, `experimental_createHostEntryHarness`, `loadPluginApp`, and `experimental_scanPublicSdkOnly`). Configure `globalSetup: ["@get-bb/plugin-sdk/testing/vitest-global-setup"]` in each plugin's `vitest.config.ts`.
- Format and lint with Biome (`pnpm run check` / `pnpm run check:write`).

## Releases & Verification

- Record user-facing plugin changes with `pnpm run changeset`. Do not manually edit `CHANGELOG.md` or bump package versions.
- `.github/workflows/release.yml` builds and publishes packages to npm via Changesets and pushes immutable `<name>/vX.Y.Z` Git tags via `pnpm run tag:plugins`.
- Run `pnpm run verify` before opening a PR or merging to `main`.
