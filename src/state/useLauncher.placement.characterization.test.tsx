// Characterization of the launcher's load, selection and save-failure behaviour before placement
// filtering is added (USR-004, A1).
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
  localStorage.clear();
});

describe("useLauncher placement characterization", () => {
  it("loads the saved workspace and selects its first terminal", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.config?.apps.map((a) => a.id)).toEqual(["a1"]);
    expect(result.current.selectedTerminalId).toBe("t1");
  });

  it("skips a FAB-placed terminal tab when choosing the selection fallback", async () => {
    const base = h.view.config.apps[0];
    h.view = {
      ...h.view,
      config: {
        ...h.view.config,
        apps: [
          {
            ...base,
            terminals: [
              { ...base.terminals[0], placement: "fab" },
              base.terminals[1],
            ],
          },
        ],
      },
    };
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    expect(result.current.selectedTerminalId).toBe("t2");
  });

  it("keeps the saved workspaces and reports the error when a save fails", async () => {
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    h.api.saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));
    let saved = true;
    await act(async () => {
      saved = await result.current.saveWorkspaces(result.current.config!.apps);
    });

    expect(saved).toBe(false);
    expect(result.current.error).toBe("disk full");
    expect(result.current.config?.apps[0].terminals.map((t) => t.name)).toEqual(["api", "web"]);
  });
});
