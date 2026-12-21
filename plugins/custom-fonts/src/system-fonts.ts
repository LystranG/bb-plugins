import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { sanitizeFontFamilyName } from "./contract";

const execFileAsync = promisify(execFile);

export type CommandRunner = (file: string, args: readonly string[], timeoutMs: number) => Promise<{ stdout: string }>;

const defaultRunner: CommandRunner = async (file, args, timeoutMs) => {
  const { stdout } = await execFileAsync(file, [...args], {
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  });
  return { stdout };
};

export interface SystemFontsResult {
  families: string[];
  platform: string;
  source: string;
}

function dedupeAndSort(rawNames: readonly string[]): string[] {
  const byLower = new Map<string, string>();
  for (const raw of rawNames) {
    const cleaned = sanitizeFontFamilyName(raw);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!byLower.has(key)) {
      byLower.set(key, cleaned);
    }
  }
  return [...byLower.values()].sort((a, b) => a.localeCompare(b));
}

function parseJsonFontArray(stdout: string): string[] {
  const parsed: unknown = JSON.parse(stdout.trim() || "[]");
  if (typeof parsed === "string") return [parsed];
  if (Array.isArray(parsed)) {
    return parsed.filter((item): item is string => typeof item === "string");
  }
  return [];
}

function parseFcListOutput(stdout: string): string[] {
  const names: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    for (const segment of line.split(",")) {
      const trimmed = segment.trim();
      if (trimmed) names.push(trimmed);
    }
  }
  return names;
}

export async function enumerateSystemFonts(
  platform: NodeJS.Platform = process.platform,
  run: CommandRunner = defaultRunner,
): Promise<SystemFontsResult> {
  if (platform === "darwin") {
    try {
      const { stdout } = await run(
        "osascript",
        [
          "-l",
          "JavaScript",
          "-e",
          'ObjC.import("AppKit"); JSON.stringify(ObjC.deepUnwrap($.NSFontManager.sharedFontManager.availableFontFamilies))',
        ],
        8_000,
      );
      return {
        families: dedupeAndSort(parseJsonFontArray(stdout)),
        platform,
        source: "macos-appkit",
      };
    } catch {
      // Fall back to fc-list if Fontconfig is installed on macOS.
      const { stdout } = await run("fc-list", ["--format=%{family}\n"], 8_000);
      return {
        families: dedupeAndSort(parseFcListOutput(stdout)),
        platform,
        source: "fc-list",
      };
    }
  }

  if (platform === "win32") {
    const { stdout } = await run(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families.Name | ConvertTo-Json -Compress",
      ],
      10_000,
    );
    return {
      families: dedupeAndSort(parseJsonFontArray(stdout)),
      platform,
      source: "windows-drawing",
    };
  }

  const { stdout } = await run("fc-list", ["--format=%{family}\n"], 8_000);
  return {
    families: dedupeAndSort(parseFcListOutput(stdout)),
    platform,
    source: "fc-list",
  };
}
