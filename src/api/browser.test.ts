import { beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { BROWSER_STATE_EVENT, browserApi, type BrowserState } from "./browser";

const bounds = { x: 0, y: 0, width: 800, height: 600 };

const state: BrowserState = {
  workspaceId: "ws",
  url: "about:blank",
  canBack: false,
  canForward: false,
  live: true,
  loading: false,
};

beforeEach(() => {
  invoke.mockReset();
  listen.mockReset();
  invoke.mockResolvedValue(state);
});

describe("browser api", () => {
  it("mirrors every core command one for one, with camelCase arguments", async () => {
    await browserApi.open("ws", bounds);
    await browserApi.navigate("ws", "https://example.com", bounds);
    await browserApi.back("ws");
    await browserApi.forward("ws");
    await browserApi.reload("ws");
    await browserApi.setBounds("ws", bounds);
    await browserApi.setVisible("ws", false);
    await browserApi.offload("ws");
    await browserApi.forget("ws");
    await browserApi.state("ws");

    expect(invoke.mock.calls).toEqual([
      ["browser_open", { workspaceId: "ws", bounds }],
      ["browser_navigate", { workspaceId: "ws", url: "https://example.com", bounds }],
      ["browser_back", { workspaceId: "ws" }],
      ["browser_forward", { workspaceId: "ws" }],
      ["browser_reload", { workspaceId: "ws" }],
      ["browser_set_bounds", { workspaceId: "ws", bounds }],
      ["browser_set_visible", { workspaceId: "ws", visible: false }],
      ["browser_offload", { workspaceId: "ws" }],
      ["browser_forget", { workspaceId: "ws" }],
      ["browser_state", { workspaceId: "ws" }],
    ]);
  });

  it("A3: follows navigation through the browser-state event from the core", async () => {
    const stop = vi.fn();
    listen.mockResolvedValue(stop);
    const received: BrowserState[] = [];

    const unlisten = await browserApi.onState((next) => received.push(next));

    expect(listen).toHaveBeenCalledWith(BROWSER_STATE_EVENT, expect.any(Function));
    expect(BROWSER_STATE_EVENT).toBe("browser-state");
    const handler = listen.mock.calls[0][1] as (event: { payload: BrowserState }) => void;
    handler({ payload: state });
    expect(received).toEqual([state]);
    expect(unlisten).toBe(stop);
  });
});
