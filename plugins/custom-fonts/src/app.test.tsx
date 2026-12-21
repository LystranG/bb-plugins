// @vitest-environment jsdom
import { loadPluginApp, mountPluginContentScripts, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configStorageKey, writeStoredConfig } from "./client-store";
import { createDefaultConfig } from "./contract";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.head.innerHTML = "";
  document.documentElement.className = "";
  vi.restoreAllMocks();
});

describe("custom-fonts plugin app & content script", () => {
  it("mounts global typography styles, reacts to #bb-app-theme mutations, and cleans up on dispose", async () => {
    const themeStyle = document.createElement("style");
    themeStyle.id = "bb-app-theme";
    themeStyle.textContent = ":root { --text-sm: 13px; }";
    document.head.appendChild(themeStyle);

    const saved = createDefaultConfig();
    saved.terminal.families = ["Maple Mono NF", "PingFang SC"];
    saved.code.families = ["JetBrains Mono"];
    writeStoredConfig("custom-fonts", saved, "writer-1", localStorage);

    const app = await loadPluginApp(() => import("./app"));
    const mounted = await mountPluginContentScripts(app, { pluginId: "custom-fonts" });

    const injected = document.head.querySelector('style[data-bb-fonts-plugin="custom-fonts"]');
    expect(injected).toBeTruthy();
    expect(injected?.textContent).toContain('--font-terminal: "Maple Mono NF", "PingFang SC", monospace !important;');
    expect(injected?.textContent).toContain('--diffs-font-family: "JetBrains Mono", monospace !important;');
    // Positioned directly after #bb-app-theme so user font choices override palette defaults.
    expect(injected?.previousSibling).toBe(themeStyle);

    // Palette change inside #bb-app-theme triggers a refresh without error.
    themeStyle.textContent = ":root { --text-sm: 14px; }";
    await waitFor(() => {
      expect(document.head.querySelector('style[data-bb-fonts-plugin="custom-fonts"]')?.textContent).toContain(
        "--font-terminal",
      );
    });

    await mounted.lifecycle.dispose();
    expect(document.head.querySelector('style[data-bb-fonts-plugin="custom-fonts"]')).toBeNull();
  });

  it("renders the Custom Fonts settings section, live-previews terminal & code edits, saves, and handles discard", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const mounted = await mountPluginContentScripts(app, { pluginId: "custom-fonts" });

    const settingsRegistration = app.settingsSections[0];
    expect(settingsRegistration).toBeDefined();
    if (!settingsRegistration) throw new Error("Missing settingsSection registration");

    const slot = renderSlot(
      settingsRegistration,
      {},
      {
        pluginId: "custom-fonts",
        rpc: {
          listSystemFonts: async () => ({
            families: ["Maple Mono NF CN", "PingFang SC", "JetBrainsMono Nerd Font Mono"],
            platform: "darwin",
            source: "macos-appkit",
          }),
        },
      },
    );

    // Auto-loads local system fonts on mount and supports inline segment autocomplete in the combobox.
    await slot.findByRole("button", { name: /Refresh installed fonts \(3\)/i });

    // Switch to Terminal tab and verify inline autocomplete for primary + fallback segment.
    fireEvent.click(slot.getByRole("tab", { name: /Terminal/i }));
    const terminalInput = slot.getByRole("combobox", { name: /Terminal font family/i });
    fireEvent.focus(terminalInput);
    fireEvent.change(terminalInput, { target: { value: "Maple Mono NF C" } });

    await slot.findByText("Maple Mono NF CN");
    fireEvent.keyDown(terminalInput, { key: "Enter" });
    expect((terminalInput as HTMLInputElement).value).toBe("Maple Mono NF CN");

    // Now type a second fallback segment and complete it via Enter without overwriting the first family.
    fireEvent.change(terminalInput, { target: { value: "Maple Mono NF CN, Ping" } });
    await slot.findByText("PingFang SC");
    fireEvent.keyDown(terminalInput, { key: "Enter" });
    expect((terminalInput as HTMLInputElement).value).toBe("Maple Mono NF CN, PingFang SC");

    // Live preview immediately updates injected <style>
    await waitFor(() => {
      const styleText = document.head.querySelector('style[data-bb-fonts-plugin="custom-fonts"]')?.textContent ?? "";
      expect(styleText).toContain('--font-terminal: "Maple Mono NF CN", "PingFang SC", monospace !important;');
    });

    // Switch to Code & Diffs tab, set font size + line height + ligatures
    fireEvent.click(slot.getByRole("tab", { name: /Code & Diffs/i }));
    fireEvent.change(slot.getByLabelText(/Font size/i), { target: { value: "13.5" } });
    fireEvent.change(slot.getByLabelText(/Line height/i), { target: { value: "1.6" } });
    fireEvent.change(slot.getByLabelText(/Ligatures/i), { target: { value: "on" } });

    await waitFor(() => {
      const styleText = document.head.querySelector('style[data-bb-fonts-plugin="custom-fonts"]')?.textContent ?? "";
      expect(styleText).toContain("--diffs-font-size: 13.5px !important;");
      expect(styleText).toContain("--diffs-line-height: 21.6px !important;");
      expect(styleText).toContain('--diffs-font-features: "liga" 1, "calt" 1 !important;');
    });

    // Save persists under pluginId-scoped key
    fireEvent.click(slot.getByRole("button", { name: "Save settings" }));
    const persisted = localStorage.getItem(configStorageKey("custom-fonts"));
    expect(persisted).toBeTruthy();
    expect(persisted).toContain("Maple Mono NF CN");
    expect(persisted).toContain("13.5");

    // Switch to Serif, edit, then Discard and confirm preview reverts
    fireEvent.click(slot.getByRole("tab", { name: /Serif/i }));
    fireEvent.change(slot.getByRole("combobox", { name: /Serif font family/i }), { target: { value: "Newsreader" } });
    await waitFor(() => {
      const styleText = document.head.querySelector('style[data-bb-fonts-plugin="custom-fonts"]')?.textContent ?? "";
      expect(styleText).toContain('--font-serif: "Newsreader", serif !important;');
    });

    fireEvent.click(slot.getByRole("button", { name: "Discard" }));
    await waitFor(() => {
      const styleText = document.head.querySelector('style[data-bb-fonts-plugin="custom-fonts"]')?.textContent ?? "";
      expect(styleText).not.toContain("Newsreader");
      expect(styleText).toContain("Maple Mono NF CN");
    });

    slot.lifecycle.unmount();
    await mounted.lifecycle.dispose();
  });
});
