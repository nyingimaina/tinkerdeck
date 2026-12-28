// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { notificationsApi } from "./notifications";

beforeEach(() => {
  invoke.mockReset();
  listen.mockReset();
});

describe("R5 retired window finish trigger", () => {
  it("R5/A3: the api exposes no consoleFinished trigger and never invokes notify_console_finished", async () => {
    expect("consoleFinished" in notificationsApi).toBe(false);
    expect(Object.keys(notificationsApi)).toEqual(["onFallback"]);

    await notificationsApi.onFallback(() => {});
    expect(invoke).not.toHaveBeenCalled();
  });

  it("R5: the window notification api has no reference to the retired command", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const source = readFileSync(`${cwd}/src/api/notifications.ts`, "utf8");
    expect(source).not.toContain("notify_console_finished");
    expect(source).not.toContain("consoleFinished");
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
