import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createFakePluginHost, experimental_scanPublicSdkOnly } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, vi } from "vitest";
import plugin from "./server";
import { enumerateSystemFonts } from "./system-fonts";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("custom-fonts server plugin", () => {
  it("uses only public BB SDK exports and local files", async () => {
    const scan = await experimental_scanPublicSdkOnly(packageRoot, {
      allow: [/^react$/, /^react-dom$/, /^vitest(\/config)?$/, /^@testing-library\/react$/],
    });
    expect(scan.violations).toEqual([]);
    expect(scan.privateDependencies).toEqual([]);
  });

  it("registers the listSystemFonts RPC handler and logs startup", async () => {
    const { bb, harness } = createFakePluginHost({ pluginId: "custom-fonts" });
    await plugin(bb);
    expect(harness.logEntries.some((entry) => entry.message.includes("Custom Fonts plugin loaded"))).toBe(true);
    expect(harness.registrations.rpcMethods).toContain("listSystemFonts");
  });
});

describe("enumerateSystemFonts", () => {
  it("enumerates and deduplicates macOS AppKit font families", async () => {
    const runner = vi.fn(async () => ({
      stdout: JSON.stringify([".SF NS Text", "PingFang SC", "Maple Mono NF", "pingfang sc"]),
    }));
    const result = await enumerateSystemFonts("darwin", runner);
    expect(result).toEqual({
      families: ["Maple Mono NF", "PingFang SC"],
      platform: "darwin",
      source: "macos-appkit",
    });
  });

  it("falls back to fc-list on macOS when osascript fails and parses Linux fc-list aliases", async () => {
    const darwinFallback = vi
      .fn()
      .mockRejectedValueOnce(new Error("osascript unavailable"))
      .mockResolvedValueOnce({ stdout: "JetBrains Mono,JetBrains Mono NL\nPingFang SC\n" });

    const macRes = await enumerateSystemFonts("darwin", darwinFallback);
    expect(macRes).toEqual({
      families: ["JetBrains Mono", "JetBrains Mono NL", "PingFang SC"],
      platform: "darwin",
      source: "fc-list",
    });

    const linuxRes = await enumerateSystemFonts("linux", async () => ({
      stdout: "Noto Sans CJK SC,Noto Sans\nFira Code\n",
    }));
    expect(linuxRes).toEqual({
      families: ["Fira Code", "Noto Sans", "Noto Sans CJK SC"],
      platform: "linux",
      source: "fc-list",
    });
  });

  it("enumerates Windows fonts via PowerShell JSON output", async () => {
    const winRes = await enumerateSystemFonts("win32", async () => ({
      stdout: JSON.stringify(["Cascadia Code", "Microsoft YaHei"]),
    }));
    expect(winRes).toEqual({
      families: ["Cascadia Code", "Microsoft YaHei"],
      platform: "win32",
      source: "windows-drawing",
    });
  });
});
