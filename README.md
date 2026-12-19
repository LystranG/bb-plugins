# BB Plugins Workspace

pnpm workspace monorepo for developing, verifying, and publishing [BB](https://getbb.app) plugins in TypeScript.

## Structure

- `plugins/`: Independently publishable `@lystran/bb-plugin-<name>` packages
- `.bb/plugins.json`: BB collection manifest indexing every plugin in `plugins/` (created when the first plugin is added)
- `scripts/`: Workspace validation and release tagging utilities
- `docs/research/`: Primary-source technical research notes

## Common Commands

```bash
pnpm install
pnpm run check
pnpm run typecheck
pnpm run test
pnpm run validate:packages
pnpm run build
pnpm run types:check
pnpm run pack:check
pnpm run publish:check
pnpm run verify
```

Use `pnpm run changeset` to record release notes and version bumps for published plugins.

## Adding a Plugin

1. Scaffold with `bb plugin new <name>` and move it into `plugins/<name>/` (or create it manually).
2. Set `package.json#name` to `@lystran/bb-plugin-<name>`, include `"bb-plugin"` in `keywords`, include `"dist"` and `"PLUGIN_OVERVIEW.md"` in `files`, and declare `bb` / `bbMarketplace` metadata.
3. Add `{ "name": "<name>", "source": "./plugins/<name>" }` to `.bb/plugins.json`.
4. Add a `PLUGIN_OVERVIEW.md` store overview and Vitest tests using `@get-bb/plugin-sdk/testing*`.
5. Run `pnpm install && pnpm run verify`.

See `AGENTS.md` for full repository conventions and `docs/research/bb-plugin-development.md` for BB SDK and distribution details.

## Local Development

```bash
bb plugin install ./plugins/<name> --yes
bb plugin dev ./plugins/<name>
```

## Releases

Merging changesets to `main` triggers `.github/workflows/release.yml`, which:

1. Runs `pnpm run verify`.
2. Uses `changesets/action` to open a version PR or build and publish updated `@lystran/bb-plugin-*` packages to npm.
3. Creates and pushes immutable `<name>/vX.Y.Z` annotated tags so BB's Git installer and marketplace crawler can resolve each plugin version.
