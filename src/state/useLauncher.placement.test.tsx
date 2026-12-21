import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDef, ConfigView, TerminalDef } from "./model";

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

const T = (id: string, name: string, extra: Partial<TerminalDef> = {}): TerminalDef => ({
  id,
  name,
  cwd: ".",
  command: "",
  env: {},
  ...extra,
});

const view = (apps: AppDef[]): ConfigView => ({
  config: {
    version: 1,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps,
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

beforeEach(() => {
  for (const fn of Object.values(h.api)) fn.mockClear();
  h.api.saveWorkspaces.mockResolvedValue(undefined);
  h.api.terminalStates.mockResolvedValue([]);
  localStorage.clear();
});

describe("launcher placement-aware selection (R1, R2, R4, A1)", () => {
  it("R1/R4: a saved terminal without placement is selected as Show In Tab", async () => {
    h.view = view([{ id: "a1", name: "Shop", root: "E:\\q", terminals: [T("t1", "api")] }]);
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.selectedTerminalId).toBe("t1");
  });

  it("R1/R4: an unrecognized saved placement value still loads as Show In Tab", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Shop",
        root: "E:\\q",
        terminals: [T("t1", "api", { placement: "somewhere" as unknown as TerminalDef["placement"] })],
      },
    ]);
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.selectedTerminalId).toBe("t1");
  });

  it("R1: the default selection skips FAB terminals and picks the first Show In Tab terminal", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Shop",
        root: "E:\\q",
        terminals: [
          T("t1", "api", { placement: "fab" }),
          T("t2", "web"),
          T("t3", "db", { placement: "fab" }),
        ],
      },
    ]);
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.selectedTerminalId).toBe("t2");
  });

  it("R1/R2: a workspace with only FAB terminals selects nothing", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Shop",
        root: "E:\\q",
        terminals: [
          T("t1", "api", { placement: "fab" }),
          T("t2", "web", { placement: "fab" }),
        ],
      },
    ]);
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.selectedTerminalId).toBeNull();
  });

  it("R1: moving the selected terminal to the FAB leaves another Show In Tab terminal selected, never the FAB one", async () => {
    const apps = [
      {
        id: "a1",
        name: "Shop",
        root: "E:\\q",
        terminals: [T("t1", "api"), T("t2", "web")],
      },
    ];
    h.view = view(apps);
    const { result } = renderHook(() => useLauncher());
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.selectedTerminalId).toBe("t1");

    const moved = [
      {
        ...apps[0],
        terminals: [
          { ...apps[0].terminals[0], placement: "fab" as const },
          apps[0].terminals[1],
        ],
      },
    ];
    await act(async () => {
      await result.current.saveWorkspaces(moved);
    });

    expect(result.current.selectedTerminalId).toBe("t2");
    expect(result.current.selectedTerminalId).not.toBe("t1");
  });
});
