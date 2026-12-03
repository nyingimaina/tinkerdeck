import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { notificationsApi } from "./notifications";

beforeEach(() => {
  invoke.mockReset();
});

describe("R8 notifications api", () => {
  it("sends a finished Console command to notify_console_finished with camelCase fields", async () => {
    invoke.mockResolvedValue(true);

    await expect(notificationsApi.consoleFinished("console-app:1", 61_000, 2)).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("notify_console_finished", {
      terminalId: "console-app:1",
      durationMs: 61_000,
      exitCode: 2,
    });
  });

  it("passes an unknown exit code as null", async () => {
    invoke.mockResolvedValue(false);

    await expect(notificationsApi.consoleFinished("console-app:1", 61_000, null)).resolves.toBe(false);
    expect(invoke).toHaveBeenCalledWith("notify_console_finished", {
      terminalId: "console-app:1",
      durationMs: 61_000,
      exitCode: null,
    });
  });
});
