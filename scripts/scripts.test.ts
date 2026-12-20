import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeMissingPluginTags } from "./tag-plugins.ts";
import { validatePackContents, validateWorkspace } from "./validate-packages.ts";

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "bb-plugins-test-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "plugins"), { recursive: true });
  return dir;
}

function writeJson(filePath: string, value: unknown): void {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function scaffoldValidPlugin(rootDir: string, id: string, version = "0.1.0"): string {
  const pluginDir = join(rootDir, "plugins", id);
  mkdirSync(pluginDir, { recursive: true });
  writeFileSync(join(pluginDir, "server.ts"), "export default async function () {}\n", "utf8");
  writeJson(join(pluginDir, "package.json"), {
    name: `@lystran/bb-plugin-${id}`,
    version,
    type: "module",
    keywords: ["bb-plugin"],
    files: ["dist", "PLUGIN_OVERVIEW.md"],
    bb: {
      name: "Demo",
      description: "Provide demo capabilities for BB.",
      server: "./server.ts",
      branding: { icon: "Zap" },
    },
  });
  return pluginDir;
}

function writeCollection(rootDir: string, entries: Array<{ name: string; source: string }>): void {
  mkdirSync(join(rootDir, ".bb"), { recursive: true });
  writeJson(join(rootDir, ".bb", "plugins.json"), {
    $schema: "https://getbb.app/schemas/plugins.schema.json",
    schemaVersion: 1,
    name: "bb-plugins",
    plugins: entries,
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("validateWorkspace", () => {
  it("passes when no plugins exist and .bb/plugins.json is omitted", () => {
    const rootDir = makeTempRepo();
    expect(validateWorkspace(rootDir)).toEqual([]);
  });

  it("passes for a valid plugin indexed in .bb/plugins.json", () => {
    const rootDir = makeTempRepo();
    scaffoldValidPlugin(rootDir, "demo");
    writeCollection(rootDir, [{ name: "demo", source: "./plugins/demo" }]);

    expect(validateWorkspace(rootDir)).toEqual([]);
  });

  it("rejects forbidden runtime dependencies and collection mismatches", () => {
    const rootDir = makeTempRepo();
    const pluginDir = scaffoldValidPlugin(rootDir, "broken");
    writeJson(join(pluginDir, "package.json"), {
      name: "wrong-name",
      version: "0.1.0",
      type: "module",
      keywords: [],
      files: ["src"],
      dependencies: {
        react: "^19.0.0",
        "better-sqlite3": "^12.0.0",
        "@lystran/shared": "workspace:*",
      },
      bb: {
        name: "Broken",
        description: "Broken manifest.",
        server: "./missing.ts",
      },
    });

    const errors = validateWorkspace(rootDir);
    expect(errors.some((line) => line.includes(".bb/plugins.json: missing"))).toBe(true);
    expect(errors.some((line) => line.includes('package name must be "@lystran/bb-plugin-broken"'))).toBe(true);
    expect(errors.some((line) => line.includes('keywords must include "bb-plugin"'))).toBe(true);
    expect(errors.some((line) => line.includes('files must include "dist"'))).toBe(true);
    expect(errors.some((line) => line.includes("runtime-shimmed by BB"))).toBe(true);
    expect(errors.some((line) => line.includes("better-sqlite3"))).toBe(true);
    expect(errors.some((line) => line.includes("workspace:*"))).toBe(true);
  });
});

describe("computeMissingPluginTags", () => {
  it("returns only missing <dir>/v<version> tags", () => {
    const rootDir = makeTempRepo();
    scaffoldValidPlugin(rootDir, "alpha", "1.2.0");
    scaffoldValidPlugin(rootDir, "beta", "0.3.1");
    writeCollection(rootDir, [
      { name: "alpha", source: "./plugins/alpha" },
      { name: "beta", source: "./plugins/beta" },
    ]);

    const missing = computeMissingPluginTags(rootDir, new Set(["alpha/v1.2.0"]));
    expect(missing).toEqual([
      {
        tag: "beta/v0.3.1",
        pluginName: "@lystran/bb-plugin-beta",
        version: "0.3.1",
        dir: "./plugins/beta",
      },
    ]);
  });
});

describe("validatePackContents", () => {
  it("flags missing manifest entry source files or prebuilt dist artifacts", () => {
    const errors = validatePackContents(
      "plugins/demo",
      {
        bb: {
          server: "./server.ts",
          host: "./host.ts",
          app: "./app.tsx",
        },
      },
      new Set(["dist/server.js", "dist/server.meta.json", "dist/host.js", "dist/host.meta.json"]),
    );

    expect(errors.some((line) => line.includes('missing bb.server file "server.ts"'))).toBe(true);
    expect(errors.some((line) => line.includes('missing bb.host file "host.ts"'))).toBe(true);
    expect(errors.some((line) => line.includes('missing bb.app file "app.tsx"'))).toBe(true);
    expect(errors.some((line) => line.includes('missing prebuilt "dist/app.js"'))).toBe(true);
  });
});
