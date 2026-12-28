import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import type { Config } from "../state/model";
import { RESOURCE_USAGE_EVENT, resourceApi, type ResourceUsage } from "./resources";

const reading: ResourceUsage = {
  state: "ready",
  total: { cpuPercent: 12.5, memoryBytes: 3_600_000_000 },
  breakdown: [
    { workspaceId: "ws", cpuPercent: 10, memoryBytes: 3_000_000_000 },
    { workspaceId: null, cpuPercent: 2.5, memoryBytes: 600_000_000 },
  ],
};

beforeEach(() => {
  invoke.mockReset();
  listen.mockReset();
  invoke.mockResolvedValue(reading);
});

describe("resources api", () => {
  it("mirrors the core commands one for one, with camelCase arguments", async () => {
    await resourceApi.usage();
    await resourceApi.setReadout(false);
    await resourceApi.setReadout(true);

    expect(invoke.mock.calls).toEqual([
      ["resource_usage"],
      ["set_resource_readout", { enabled: false }],
      ["set_resource_readout", { enabled: true }],
    ]);
  });

  it("R6/R8/R10: follows live samples through the resource-usage event from the core", async () => {
    const stop = vi.fn();
    listen.mockResolvedValue(stop);
    const received: ResourceUsage[] = [];

    const unlisten = await resourceApi.onUsage((next) => received.push(next));

    expect(listen).toHaveBeenCalledWith(RESOURCE_USAGE_EVENT, expect.any(Function));
    expect(RESOURCE_USAGE_EVENT).toBe("resource-usage");
    const handler = listen.mock.calls[0][1] as (event: { payload: ResourceUsage }) => void;
    handler({ payload: reading });
    expect(received).toEqual([reading]);
    expect(received[0].breakdown[1].workspaceId).toBeNull();
    expect(unlisten).toBe(stop);
  });

  it("R7: the shared Config model carries the optional resourceReadout preference", () => {
    const off: Config = {
      version: 2,
      theme: "dark",
      shell: "powershell.exe",
      lastRunning: [],
      apps: [],
      resourceReadout: false,
    };
    const older: Config = {
      version: 2,
      theme: "dark",
      shell: "powershell.exe",
      lastRunning: [],
      apps: [],
    };
    expect(off.resourceReadout).toBe(false);
    expect(older.resourceReadout).toBeUndefined();
  });
});
