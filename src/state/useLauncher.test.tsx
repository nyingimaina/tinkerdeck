import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  closeCb: null as null | ((payload: { running: number; unsaved: number }) => void),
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
    "setSwitchAnimations",
  ])
    h.api[n] = vi.fn(async () => undefined);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => []);
  return {
    api: h.api,
    errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
    onTerminalState: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(
      async (cb: (payload: { running: number; unsaved: number }) => void) => ((h.closeCb = cb), () => {}),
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
        terminals: [
          { id: "t1", name: "api", cwd: ".", command: "", env: {} },
          { id: "t2", name: "web", cwd: ".", command: "", env: {} },
        ],
      },
    ],
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

beforeEach(() => {
  h.view = view();
  h.closeCb = null;
  for (const fn of Object.values(h.api)) fn.mockClear();
  h.api.getConfig.mockImplementation(async () => h.view);
  h.api.terminalStates.mockResolvedValue([]);
});

describe("session-only workspace tab marks (R1, A1, A2)", () => {
  it("R1/A1: hiding a terminal tab is session state only, stops nothing and skips it when selecting", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.selectedTerminalId).toBe("t1");

    act(() => result.current.hideTerminalTab("a1", "t1"));

    expect(result.current.hiddenTerminalIds.a1).toEqual(["t1"]);
    expect(result.current.selectedTerminalId).toBe("t2");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();

    act(() => result.current.showTerminalTab("a1", "t1"));
    expect(result.current.hiddenTerminalIds.a1).toBeUndefined();
  });

  it("A2: hiding every terminal tab leaves no terminal selected", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    act(() => {
      result.current.hideTerminalTab("a1", "t1");
      result.current.hideTerminalTab("a1", "t2");
    });

    expect(result.current.selectedTerminalId).toBeNull();
  });

  it("R1/A1/A2: removing the Console tab keeps consoles running and never selects a console while removed", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    let id = "";
    act(() => {
      id = result.current.addConsole("a1", null);
    });
    expect(result.current.selectedTerminalId).toBe(id);

    act(() => result.current.removeConsoleTab("a1"));
    expect(result.current.consoleRemoved.a1).toBe(true);
    expect(result.current.selectedTerminalId).toBe("t1");
    expect(result.current.consoles.a1).toHaveLength(1);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();

    act(() => {
      result.current.reopenConsoleTab("a1");
    });
    expect(result.current.consoleRemoved.a1).toBeUndefined();
    expect(result.current.selectedTerminalId).toBe(id);
    expect(result.current.consoles.a1.map((c) => c.id)).toEqual([id]);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });
});

describe("session-only tab marks and Reopen Console (R5, R6, R7, R8)", () => {
  it("R5: hiding the same terminal tab twice is idempotent and never stops, restarts or saves", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    act(() => {
      result.current.hideTerminalTab("a1", "t1");
      result.current.hideTerminalTab("a1", "t1");
    });

    expect(result.current.hiddenTerminalIds.a1).toEqual(["t1"]);
    expect(result.current.stateOf("t1")).toEqual({ kind: "stopped" });
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R5/R6: closed terminal marks and a removed Console tab reset on a fresh mount and are never saved", async () => {
    localStorage.clear();
    const first = renderHook(() => useLauncher());
    await waitFor(() => expect(first.result.current.loaded).toBe(true));
    act(() => {
      first.result.current.hideTerminalTab("a1", "t1");
      first.result.current.removeConsoleTab("a1");
    });
    expect(first.result.current.hiddenTerminalIds.a1).toEqual(["t1"]);
    expect(first.result.current.consoleRemoved.a1).toBe(true);
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    first.unmount();

    const second = renderHook(() => useLauncher());
    await waitFor(() => expect(second.result.current.loaded).toBe(true));
    expect(second.result.current.hiddenTerminalIds).toEqual({});
    expect(second.result.current.consoleRemoved).toEqual({});
    expect(second.result.current.selectedTerminalId).toBe("t1");
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R6: the launcher's terminals[0] fallback skips closed ids rather than reselecting a hidden terminal", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.selectedTerminalId).toBe("t1");

    act(() => result.current.hideTerminalTab("a1", "t1"));
    expect(result.current.selectedTerminalId).toBe("t2");
    act(() => result.current.hideTerminalTab("a1", "t2"));
    expect(result.current.selectedTerminalId).toBeNull();
    act(() => result.current.showTerminalTab("a1", "t1"));
    expect(result.current.selectedTerminalId).toBe("t1");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R7/R8: reopening the Console with no instances creates one without starting any terminal and repeating adds no second", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    act(() => result.current.removeConsoleTab("a1"));
    let id = "";
    act(() => {
      id = result.current.reopenConsoleTab("a1");
    });
    expect(result.current.consoleRemoved.a1).toBeUndefined();
    expect(result.current.consoles.a1.map((c) => c.id)).toEqual([id]);
    expect(result.current.selectedTerminalId).toBe(id);

    act(() => {
      id = result.current.reopenConsoleTab("a1");
    });
    expect(result.current.consoles.a1).toHaveLength(1);
    expect(result.current.selectedTerminalId).toBe(id);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });
});

describe("close-requested payload and exit actions (R10, A2)", () => {
  it("R10/A2: keeps both running and unsaved counts from the core close request and clears them on cancel", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await waitFor(() => expect(h.closeCb).not.toBeNull());

    act(() => h.closeCb?.({ running: 2, unsaved: 3 }));
    expect(result.current.closeRequest).toEqual({ running: 2, unsaved: 3 });

    act(() => result.current.cancelClose());
    expect(result.current.closeRequest).toBeNull();
    expect(h.api.quitApp).not.toHaveBeenCalled();
  });

  it("R10/A2: answering the close request exits through quit_app with whether to stop terminals", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await waitFor(() => expect(h.closeCb).not.toBeNull());

    act(() => h.closeCb?.({ running: 0, unsaved: 2 }));
    await act(async () => {
      await result.current.answerClose(false);
    });
    expect(h.api.quitApp).toHaveBeenLastCalledWith(false);

    act(() => h.closeCb?.({ running: 1, unsaved: 1 }));
    await act(async () => {
      await result.current.answerClose(true);
    });
    expect(h.api.quitApp).toHaveBeenLastCalledWith(true);
  });
});

describe("switch animation preferences (R8, A1, A2)", () => {
  it("R8/A1: saves one flag at a time and updates only that field, leaving the other and every other setting alone", async () => {
    const base = view();
    const before = base.config;
    h.view = {
      ...base,
      config: { ...before, workspaceSwitchAnimation: true, tabSwitchAnimation: true },
    };
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.setSwitchAnimations({ workspaceSwitchAnimation: false });
    });
    expect(h.api.setSwitchAnimations).toHaveBeenCalledWith({ workspaceSwitchAnimation: false });
    expect(result.current.config?.workspaceSwitchAnimation).toBe(false);
    expect(result.current.config?.tabSwitchAnimation).toBe(true);
    expect(result.current.config?.apps).toBe(before.apps);
    expect(result.current.config?.theme).toBe(before.theme);

    await act(async () => {
      await result.current.setSwitchAnimations({ tabSwitchAnimation: false });
    });
    expect(result.current.config?.workspaceSwitchAnimation).toBe(false);
    expect(result.current.config?.tabSwitchAnimation).toBe(false);
  });

  it("R8/A2: a rejected save shows the error and leaves the previous configuration untouched", async () => {
    const base = view();
    h.view = {
      ...base,
      config: { ...base.config, workspaceSwitchAnimation: true, tabSwitchAnimation: false },
    };
    h.api.setSwitchAnimations.mockRejectedValueOnce(new Error("disk is full"));
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.setSwitchAnimations({ workspaceSwitchAnimation: false });
    });
    expect(result.current.error).toBe("disk is full");
    expect(result.current.config?.workspaceSwitchAnimation).toBe(true);
    expect(result.current.config?.tabSwitchAnimation).toBe(false);
  });
});
