import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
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
    onTerminalState: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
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
