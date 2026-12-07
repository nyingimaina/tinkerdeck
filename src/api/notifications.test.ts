import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { notificationsApi } from "./notifications";

beforeEach(() => {
  invoke.mockReset();
  listen.mockReset();
});

describe("R8 notifications api", () => {
  it("R12: sends a finished Console command to notify_console_finished with camelCase fields", async () => {
    invoke.mockResolvedValue(true);

    await expect(notificationsApi.consoleFinished("console-app:1", 61_000, 2)).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("notify_console_finished", {
      terminalId: "console-app:1",
      durationMs: 61_000,
      exitCode: 2,
    });
  });

  it("R10: passes an unknown exit code as null", async () => {
    invoke.mockResolvedValue(false);

    await expect(notificationsApi.consoleFinished("console-app:1", 61_000, null)).resolves.toBe(false);
    expect(invoke).toHaveBeenCalledWith("notify_console_finished", {
      terminalId: "console-app:1",
      durationMs: 61_000,
      exitCode: null,
    });
  });

  it("R10/A1: carries the Console and workspace display names from the window", async () => {
    invoke.mockResolvedValue(true);

    await expect(
      notificationsApi.consoleFinished("console-app:1", 61_000, 0, {
        taskName: "Console 1",
        workspaceName: "Web App",
      })
    ).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("notify_console_finished", {
      terminalId: "console-app:1",
      durationMs: 61_000,
      exitCode: 0,
      taskName: "Console 1",
      workspaceName: "Web App",
    });
  });
});

describe("R6/A1 fallback event api", () => {
  it("R6/A1: listens for the notification-fallback event and forwards its title and body", async () => {
    const stop = vi.fn();
    listen.mockResolvedValue(stop);
    const received: { title: string; body: string }[] = [];

    const unlisten = await notificationsApi.onFallback((alert) => received.push(alert));

    expect(listen).toHaveBeenCalledWith("notification-fallback", expect.any(Function));
    const handler = listen.mock.calls[0][1] as (event: { payload: { title: string; body: string } }) => void;
    handler({ payload: { title: "Tinkerdeck task finished", body: "Build succeeded after 2m 3s." } });
    expect(received).toEqual([{ title: "Tinkerdeck task finished", body: "Build succeeded after 2m 3s." }]);
    expect(unlisten).toBe(stop);
  });
});
