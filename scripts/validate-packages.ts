import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { pathToFileURL } from "node:url";

export interface PluginManifest {
  name?: string;
  version?: string;
  private?: boolean;
  type?: string;
  keywords?: string[];
  files?: string[];
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  bb?: {
    name?: string;
    description?: string;
    server?: string;
    app?: string;
    host?: string;
    branding?: {
      icon?: string;
      logo?: {
        light?: string;
        dark?: string;
      };
    };
  };
}

export interface CollectionManifest {
  $schema?: string;
  schemaVersion?: number;
  name?: string;
  plugins?: Array<{
    name?: string;
    source?: string;
  }>;
}

const COLLECTION_SCHEMA_URL = "https://getbb.app/schemas/plugins.schema.json";
const PLUGIN_NAME_PREFIX = "@lystran/bb-plugin-";
const KEBAB_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

// Runtime-shimmed frontend packages injected by BB's plugin host; declaring them
// in dependencies duplicates runtime modules or breaks isolated Git installs.
const RUNTIME_SHIMMED_PACKAGES = new Set([
  "react",
  "react-dom",
  "@radix-ui/react-alert-dialog",
  "@radix-ui/react-context-menu",
  "@radix-ui/react-dialog",
  "@radix-ui/react-dropdown-menu",
  "@radix-ui/react-hover-card",
  "@radix-ui/react-menubar",
  "@radix-ui/react-navigation-menu",
  "@radix-ui/react-popover",
  "@radix-ui/react-select",
  "@radix-ui/react-tooltip",
  "sonner",
  "vaul",
  "@pierre/diffs",
  "clsx",
  "tailwind-merge",
  "class-variance-authority",
]);

const FORBIDDEN_RUNTIME_PACKAGES = new Set(["better-sqlite3"]);
const DISALLOWED_DEP_PROTOCOLS = ["workspace:", "file:", "link:"];

export function listPluginDirectories(rootDir: string): string[] {
  const pluginsRoot = join(rootDir, "plugins");
  if (!existsSync(pluginsRoot)) return [];

  return readdirSync(pluginsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(pluginsRoot, entry.name, "package.json")))
    .map((entry) => join(pluginsRoot, entry.name))
    .sort();
}

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

function validateRelativeFile(directory: string, relPath: string, fieldName: string, location: string): string[] {
  if (!relPath.startsWith("./")) {
    return [`${location}: ${fieldName} must be a plugin-relative path starting with "./"`];
  }
  if (!existsSync(join(directory, relPath))) {
    return [`${location}: ${fieldName} target "${relPath}" does not exist`];
  }
  return [];
}

export function validatePlugin(rootDir: string, directory: string, manifest: PluginManifest): string[] {
  const errors: string[] = [];
  const dirName = basename(directory);
  const location = relative(rootDir, directory);
  const expectedName = `${PLUGIN_NAME_PREFIX}${dirName}`;

  if (!KEBAB_ID_PATTERN.test(dirName)) {
    errors.push(`${location}: plugin directory name "${dirName}" must be lowercase kebab-case`);
  }
  if (manifest.name !== expectedName) {
    errors.push(`${location}: package name must be "${expectedName}" (got "${manifest.name ?? ""}")`);
  }
  if (manifest.private) {
    errors.push(`${location}: plugin package must be publishable (private must not be true)`);
  }
  if (manifest.type !== "module") {
    errors.push(`${location}: type must be "module"`);
  }
  if (!manifest.keywords?.includes("bb-plugin")) {
    errors.push(`${location}: keywords must include "bb-plugin"`);
  }
  if (!manifest.files?.includes("dist")) {
    errors.push(`${location}: files must include "dist" for npm publishing`);
  }

  const bb = manifest.bb;
  if (!bb) {
    errors.push(`${location}: missing required "bb" manifest field`);
  } else {
    if (!bb.name?.trim()) errors.push(`${location}: bb.name is required`);
    if (!bb.description?.trim()) errors.push(`${location}: bb.description is required`);

    if (!bb.server) {
      errors.push(`${location}: bb.server is required`);
    } else {
      errors.push(...validateRelativeFile(directory, bb.server, "bb.server", location));
    }

    if (bb.app) errors.push(...validateRelativeFile(directory, bb.app, "bb.app", location));
    if (bb.host) errors.push(...validateRelativeFile(directory, bb.host, "bb.host", location));

    const icon = bb.branding?.icon;
    const logoLight = bb.branding?.logo?.light;
    if (!icon && !logoLight) {
      errors.push(`${location}: bb.branding.icon or bb.branding.logo.light is required`);
    }
    if (icon?.startsWith("./")) {
      errors.push(...validateRelativeFile(directory, icon, "bb.branding.icon", location));
    }
    if (logoLight) {
      errors.push(...validateRelativeFile(directory, logoLight, "bb.branding.logo.light", location));
    }
    if (bb.branding?.logo?.dark) {
      errors.push(...validateRelativeFile(directory, bb.branding.logo.dark, "bb.branding.logo.dark", location));
    }
  }

  for (const [depName, spec] of Object.entries(manifest.dependencies ?? {})) {
    if (DISALLOWED_DEP_PROTOCOLS.some((protocol) => spec.startsWith(protocol))) {
      errors.push(`${location}: dependency "${depName}" uses "${spec}", which breaks standalone BB Git installs`);
    }
    if (RUNTIME_SHIMMED_PACKAGES.has(depName)) {
      errors.push(
        `${location}: "${depName}" is runtime-shimmed by BB and must be in devDependencies, not dependencies`,
      );
    }
    if (FORBIDDEN_RUNTIME_PACKAGES.has(depName)) {
      errors.push(`${location}: "${depName}" is externalized by BB and must not be declared in dependencies`);
    }
    if (depName.startsWith("@bb/")) {
      errors.push(`${location}: private package "${depName}" must not be imported or depended on`);
    }
  }

  return errors;
}

export function validateCollectionManifest(rootDir: string, pluginDirectories: string[]): string[] {
  const manifestPath = join(rootDir, ".bb", "plugins.json");
  const exists = existsSync(manifestPath);

  if (pluginDirectories.length === 0) {
    if (!exists) return [];
    const manifest = readJson<CollectionManifest>(manifestPath);
    if (!manifest.plugins || manifest.plugins.length === 0) {
      return [".bb/plugins.json: BB schema requires at least one plugin entry; omit the file until a plugin is added"];
    }
  }

  if (!exists) {
    return [".bb/plugins.json: missing collection manifest required when plugins/* contains plugins"];
  }

  const errors: string[] = [];
  const manifest = readJson<CollectionManifest>(manifestPath);

  if (manifest.$schema !== COLLECTION_SCHEMA_URL) {
    errors.push(`.bb/plugins.json: $schema must be "${COLLECTION_SCHEMA_URL}"`);
  }
  if (manifest.schemaVersion !== 1) {
    errors.push(".bb/plugins.json: schemaVersion must be 1");
  }
  if (!manifest.name || !KEBAB_ID_PATTERN.test(manifest.name)) {
    errors.push(".bb/plugins.json: name must be lowercase kebab-case");
  }
  if (!Array.isArray(manifest.plugins) || manifest.plugins.length === 0) {
    errors.push(".bb/plugins.json: plugins must be a non-empty array");
    return errors;
  }

  const expectedByName = new Map(
    pluginDirectories.map((directory) => {
      const dirName = basename(directory);
      return [dirName, `./plugins/${dirName}`];
    }),
  );
  const seenNames = new Set<string>();

  for (const entry of manifest.plugins) {
    if (!entry.name || !KEBAB_ID_PATTERN.test(entry.name)) {
      errors.push(`.bb/plugins.json: invalid plugin entry name "${entry.name ?? ""}"`);
      continue;
    }
    if (seenNames.has(entry.name)) {
      errors.push(`.bb/plugins.json: duplicate plugin entry "${entry.name}"`);
    }
    seenNames.add(entry.name);

    const expectedSource = expectedByName.get(entry.name);
    if (!expectedSource) {
      errors.push(`.bb/plugins.json: entry "${entry.name}" has no matching plugins/${entry.name}/package.json`);
    } else if (entry.source !== expectedSource) {
      errors.push(
        `.bb/plugins.json: entry "${entry.name}" source must be "${expectedSource}" (got "${entry.source ?? ""}")`,
      );
    }
  }

  for (const dirName of expectedByName.keys()) {
    if (!seenNames.has(dirName)) {
      errors.push(`.bb/plugins.json: missing entry for plugins/${dirName}`);
    }
  }

  return errors;
}

export function validateWorkspace(rootDir: string): string[] {
  const pluginDirectories = listPluginDirectories(rootDir);
  const errors: string[] = [...validateCollectionManifest(rootDir, pluginDirectories)];

  for (const directory of pluginDirectories) {
    const manifest = readJson<PluginManifest>(join(directory, "package.json"));
    errors.push(...validatePlugin(rootDir, directory, manifest));
  }

  return errors;
}

function normalizeRelativePath(relPath: string): string {
  return relPath.replace(/^\.\//, "");
}

export function validatePackContents(location: string, manifest: PluginManifest, packedFiles: Set<string>): string[] {
  const errors: string[] = [];
  const bb = manifest.bb;
  if (!bb) return errors;

  // BB's npm installer validates that manifest entry files exist on disk alongside prebuilt dist/ bundles.
  if (bb.server) {
    const serverPath = normalizeRelativePath(bb.server);
    if (!packedFiles.has(serverPath)) {
      errors.push(`${location}: npm tarball is missing bb.server file "${serverPath}" (add it to package.json#files)`);
    }
    for (const artifact of ["dist/server.js", "dist/server.meta.json"]) {
      if (!packedFiles.has(artifact)) {
        errors.push(`${location}: npm tarball is missing prebuilt "${artifact}"`);
      }
    }
  }

  if (bb.host) {
    const hostPath = normalizeRelativePath(bb.host);
    if (!packedFiles.has(hostPath)) {
      errors.push(`${location}: npm tarball is missing bb.host file "${hostPath}" (add it to package.json#files)`);
    }
    for (const artifact of ["dist/host.js", "dist/host.meta.json"]) {
      if (!packedFiles.has(artifact)) {
        errors.push(`${location}: npm tarball is missing prebuilt "${artifact}"`);
      }
    }
  }

  if (bb.app) {
    const appPath = normalizeRelativePath(bb.app);
    if (!packedFiles.has(appPath)) {
      errors.push(`${location}: npm tarball is missing bb.app file "${appPath}" (add it to package.json#files)`);
    }
    for (const artifact of ["dist/app.js", "dist/app.css", "dist/app.meta.json"]) {
      if (!packedFiles.has(artifact)) {
        errors.push(`${location}: npm tarball is missing prebuilt "${artifact}"`);
      }
    }
  }

  return errors;
}

function runPackCheck(directory: string, location: string, manifest: PluginManifest): string[] {
  const result = spawnSync("npm", ["pack", "--dry-run", "--json"], {
    cwd: directory,
    env: process.env,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const details = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n");
    return [`${location}: npm pack --dry-run failed:\n${details || `exit code ${result.status ?? "unknown"}`}`];
  }

  try {
    const parsed = JSON.parse(result.stdout) as Array<{ files?: Array<{ path: string }> }>;
    const packedFiles = new Set((parsed[0]?.files ?? []).map((file) => file.path));
    return validatePackContents(location, manifest, packedFiles);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [`${location}: failed to parse npm pack --dry-run --json output: ${message}`];
  }
}

function runCommand(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, label: string): string[] {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8" });
  if (result.status === 0) return [];

  const details = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n");
  return [`${label} failed:\n${details || `exit code ${result.status ?? "unknown"}`}`];
}

function resolveBin(rootDir: string, name: string): string {
  const localBin = join(rootDir, "node_modules", ".bin", name);
  return existsSync(localBin) ? localBin : name;
}

function createIsolatedBbEnv(dataDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, BB_DATA_DIR: dataDir };
  // Unset BB_CLI so local `bb-app` executes cleanly instead of re-execing an external desktop binary.
  delete env.BB_CLI;
  return env;
}

function main(): void {
  const rootDir = process.cwd();
  const flags = new Set(process.argv.slice(2));
  const runTypecheck = flags.has("--typecheck");
  const runBuild = flags.has("--build");
  const runTypesCheck = flags.has("--types-check");
  const runPublishCheck = flags.has("--publish-check");
  const runPack = flags.has("--pack");
  const runChecksOnly = runTypecheck || runBuild || runTypesCheck || runPublishCheck || runPack;

  const pluginDirectories = listPluginDirectories(rootDir);
  const errors: string[] = runChecksOnly ? [] : validateWorkspace(rootDir);

  if (pluginDirectories.length > 0 && runChecksOnly) {
    const bbBin = resolveBin(rootDir, "bb");
    const tscBin = resolveBin(rootDir, "tsc");
    const needsIsolatedBb = runBuild || runTypesCheck || runPublishCheck;
    const tempDataDir = needsIsolatedBb ? mkdtempSync(join(tmpdir(), "bb-plugins-ci-")) : undefined;
    const bbEnv = tempDataDir ? createIsolatedBbEnv(tempDataDir) : process.env;

    try {
      for (const directory of pluginDirectories) {
        const location = relative(rootDir, directory);
        if (runTypecheck && existsSync(join(directory, "tsconfig.json"))) {
          errors.push(
            ...runCommand(
              tscBin,
              ["--noEmit", "-p", join(directory, "tsconfig.json")],
              rootDir,
              process.env,
              `${location}: typecheck`,
            ),
          );
        }
        if (runBuild) {
          errors.push(
            ...runCommand(bbBin, ["plugin", "build", directory], rootDir, bbEnv, `${location}: bb plugin build`),
          );
        }
        if (runTypesCheck) {
          errors.push(
            ...runCommand(
              bbBin,
              ["plugin", "types", "--check", directory],
              rootDir,
              bbEnv,
              `${location}: bb plugin types --check`,
            ),
          );
        }
        if (runPack) {
          const manifest = readJson<PluginManifest>(join(directory, "package.json"));
          errors.push(...runPackCheck(directory, location, manifest));
        }
        if (runPublishCheck) {
          errors.push(
            ...runCommand(
              bbBin,
              ["plugin", "publish", "--check", "--offline", directory],
              rootDir,
              bbEnv,
              `${location}: bb plugin publish --check`,
            ),
          );
        }
      }
    } finally {
      if (tempDataDir) rmSync(tempDataDir, { recursive: true, force: true });
    }
  }

  if (errors.length > 0) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
    return;
  }

  console.log(`Validated ${pluginDirectories.length} BB plugin package(s)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
