// Characterization of the launcher's existing load and window-close subscription before the
// combined exit prompt builds on it (USR-004, R10, A2).
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  offState: vi.fn(),
  offClose: vi.fn(),
  closeCb: null as null | ((p: { running: number; unsaved: number }) => void),
}));

vi.mock("../api/tauri", () => {
  for (const n of [
    "saveWorkspaces",
    "setTheme",
    "setShell",
    "setLastRunning",
    "ackConfig",
    "startTerminal",
    "stopTerminal",
    "restartTerminal",
    "startAll",
    "stopAll",
    "quitApp",
    "touchWorkspace",
    "setFavourite",
    "setUpdateSettings",
  ])
    h.api[n] = vi.fn(async () => undefined);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => []);
  return {
    api: h.api,
    errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
    onTerminalState: vi.fn(async () => h.offState),
    onCloseRequested: vi.fn(
      async (cb: (p: { running: number; unsaved: number }) => void) => {
        h.closeCb = cb;
        return h.offClose;
      },
    ),
  };
});

import { useLauncher } from "./useLauncher";

const view = (): ConfigView => ({
  config: {
    version: 1,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps: [
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }],
      },
    ],
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

beforeEach(() => {
  h.view = view();
  h.offState.mockClear();
  h.offClose.mockClear();
  h.closeCb = null;
  for (const fn of Object.values(h.api)) fn.mockClear();
});

describe("useLauncher characterization", () => {
  it("R10: loads the saved workspace and selects its first terminal", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.config?.apps.map((a) => a.id)).toEqual(["a1"]);
    expect(result.current.selectedTerminalId).toBe("t1");
  });

  it("R10/A2: registers one close-requested subscription, holds the pending close and releases it on unmount", async () => {
    const { result, unmount } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await waitFor(() => expect(h.closeCb).not.toBeNull());

    act(() => h.closeCb?.({ running: 2, unsaved: 1 }));
    expect(result.current.closeRequest).toEqual({ running: 2, unsaved: 1 });

    unmount();
    expect(h.offState).toHaveBeenCalledTimes(1);
    expect(h.offClose).toHaveBeenCalledTimes(1);
  });

  it("A2: answering the core's close request goes through quit_app with the chosen stop flag", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await waitFor(() => expect(h.closeCb).not.toBeNull());

    act(() => h.closeCb?.({ running: 1, unsaved: 0 }));
    await act(async () => {
      await result.current.answerClose(true);
    });
    expect(h.api.quitApp).toHaveBeenCalledWith(true);

    act(() => result.current.cancelClose());
    expect(result.current.closeRequest).toBeNull();
    expect(h.api.quitApp).toHaveBeenCalledTimes(1);
  });
});
