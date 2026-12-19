import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

interface CollectionEntry {
  name: string;
  source: string;
}

interface CollectionManifest {
  plugins?: CollectionEntry[];
}

interface PackageJson {
  name?: string;
  version?: string;
}

export interface PluginTagTarget {
  tag: string;
  pluginName: string;
  version: string;
  dir: string;
}

export function computeMissingPluginTags(rootDir: string, existingTags: Set<string>): PluginTagTarget[] {
  const collectionPath = join(rootDir, ".bb", "plugins.json");
  if (!existsSync(collectionPath)) return [];

  const collection = JSON.parse(readFileSync(collectionPath, "utf8")) as CollectionManifest;
  const targets: PluginTagTarget[] = [];

  for (const entry of collection.plugins ?? []) {
    const manifestPath = join(rootDir, entry.source, "package.json");
    if (!existsSync(manifestPath)) {
      throw new Error(`Missing package.json for plugin "${entry.name}" at ${manifestPath}`);
    }

    const pkg = JSON.parse(readFileSync(manifestPath, "utf8")) as PackageJson;
    if (!pkg.version) {
      throw new Error(`Missing version in ${manifestPath}`);
    }

    // BB requires immutable "<dir>/vX.Y.Z" tags for multi-plugin repositories.
    const tag = `${entry.name}/v${pkg.version}`;
    if (!existingTags.has(tag)) {
      targets.push({
        tag,
        pluginName: pkg.name ?? entry.name,
        version: pkg.version,
        dir: entry.source,
      });
    }
  }

  return targets;
}

function runGit(args: string[], cwd: string): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed:\n${result.stderr.trim() || result.stdout.trim()}`);
  }
  return result.stdout;
}

function main(): void {
  const rootDir = process.cwd();
  const dryRun = process.argv.includes("--dry-run");
  const existingTags = new Set(
    runGit(["tag", "--list"], rootDir)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  );

  const missingTags = computeMissingPluginTags(rootDir, existingTags);
  if (missingTags.length === 0) {
    console.log("No new BB plugin tags to create.");
    return;
  }

  if (dryRun) {
    for (const item of missingTags) {
      console.log(`[dry-run] Would create and push tag ${item.tag} (${item.pluginName}@${item.version})`);
    }
    return;
  }

  for (const item of missingTags) {
    runGit(["tag", "-a", item.tag, "-m", `${item.pluginName} v${item.version}`], rootDir);
    console.log(`Created tag ${item.tag}`);
  }

  const githubToken = process.env.GITHUB_TOKEN;
  const githubRepo = process.env.GITHUB_REPOSITORY;
  const remote =
    githubToken && githubRepo ? `https://x-access-token:${githubToken}@github.com/${githubRepo}.git` : "origin";

  runGit(["push", remote, ...missingTags.map((item) => item.tag)], rootDir);
  console.log(`Pushed ${missingTags.length} BB plugin tag(s)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
