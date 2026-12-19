// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

describe("worktrunk app UI", () => {
  it("emits ready defaults and switches between new and existing worktree modes", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const inputRegistration = app.environmentProviderInputs[0];
    expect(inputRegistration).toBeDefined();
    if (!inputRegistration) throw new Error("Missing environmentProviderInputs registration");

    const onChange = vi.fn();
    const slot = renderSlot(
      inputRegistration,
      {
        projectId: "proj_1",
        target: { kind: "existing-host", hostId: "host_1" },
        value: null,
        onChange,
      },
      {
        rpc: {
          listProjectWorktrees: async () => ({
            available: true,
            version: "v0.85.0",
            defaultBranch: "main",
            worktrees: [
              { path: "/repos/demo", branch: "main", main: true, detached: false, locked: false, prunable: false },
              {
                path: "/repos/demo.feat-ui",
                branch: "feat/ui",
                main: false,
                detached: false,
                locked: false,
                prunable: false,
              },
            ],
            error: null,
          }),
        },
      },
    );

    expect(onChange).toHaveBeenCalledWith({
      status: "ready",
      value: { kind: "create", baseBranch: { kind: "default" } },
    });

    await slot.findByText("Existing (1)");

    const branchInput = slot.getByLabelText("Branch name");
    fireEvent.change(branchInput, { target: { value: "feat/custom" } });
    expect(onChange).toHaveBeenLastCalledWith({
      status: "ready",
      value: {
        kind: "create",
        baseBranch: { kind: "default" },
        branchName: "feat/custom",
      },
    });

    fireEvent.change(branchInput, { target: { value: "bad branch" } });
    expect(onChange).toHaveBeenLastCalledWith({
      status: "blocked",
      reason: "Branch name cannot contain whitespace.",
    });

    fireEvent.click(slot.getByText("Existing (1)"));
    expect(onChange).toHaveBeenLastCalledWith({
      status: "ready",
      value: {
        kind: "existing",
        path: "/repos/demo.feat-ui",
        branch: "feat/ui",
      },
    });

    slot.lifecycle.unmount();
  });

  it("renders enrolled machine statuses in the settings section", async () => {
    const app = await loadPluginApp(() => import("./app"));
    const settingsRegistration = app.settingsSections[0];
    expect(settingsRegistration).toBeDefined();
    if (!settingsRegistration) throw new Error("Missing settingsSection registration");

    const slot = renderSlot(
      settingsRegistration,
      {},
      {
        rpc: {
          listHostStatuses: async () => ({
            hosts: [
              {
                hostId: "host_1",
                name: "Local Mac",
                online: true,
                available: true,
                version: "v0.85.0",
                binaryPath: "/opt/homebrew/bin/wt",
                error: null,
              },
              {
                hostId: "host_2",
                name: "Remote Linux",
                online: false,
                available: false,
                version: null,
                binaryPath: null,
                error: "Machine is offline",
              },
            ],
          }),
        },
      },
    );

    await slot.findByText("Local Mac");
    expect(slot.getByText("Ready (v0.85.0)")).toBeTruthy();
    expect(slot.getByText("Remote Linux")).toBeTruthy();
    expect(slot.getByText("Offline")).toBeTruthy();

    slot.lifecycle.unmount();
  });
});
