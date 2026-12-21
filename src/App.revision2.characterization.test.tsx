// Characterization of the existing App tab behaviour before revision 2 wiring (USR-004).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as Array<{ terminalId: string; state: unknown }>,
  stateCb: null as null | ((p: { terminalId: string; state: unknown }) => void),
  seq: 0,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("./api/tauri", () => {
  const names = [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings",
  ];
  for (const n of names) h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers"]) h.api[n] = vi.fn(async () => []);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (paths: string[]) => paths.map(() => true));
  h.api.gitInfo = vi.fn(async () => null);
  h.api.listShells = vi.fn(async () => [{ id: "powershell.exe", name: "Windows PowerShell", path: "a" }]);
  return {
    api: h.api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async (cb: (p: { terminalId: string; state: unknown }) => void) => {
      h.stateCb = cb;
      return () => {};
    }),
    onCloseRequested: vi.fn(async () => () => {}),
    pickFolder: vi.fn(async () => null),
    errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  };
});

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({ terminalId, visible }: { terminalId: string; visible: boolean }) => {
    const instance = useRef(++h.seq);
    return <div data-testid={`host-${terminalId}`} data-visible={String(visible)} data-instance={instance.current} />;
  },
}));

vi.mock("./api/editor", () => {
  for (const n of [
    "list", "open", "newDoc", "load", "snapshot", "save", "close", "restore", "discard", "takePending", "touch",
    "pickOpenPaths", "pickSavePath", "readBytes",
  ])
    h.ed[n] = vi.fn();
  h.ed.onOpen = vi.fn(async () => () => {});
  return { editorApi: h.ed };
});

vi.mock("./api/explorer", () => {
  for (const n of ["list", "drives", "home", "reveal", "create", "rename", "move", "remove", "files", "find", "cancel"])
    h.ex[n] = vi.fn();
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  return { explorerApi: h.ex };
});

vi.mock("./api/browser", () => {
  const browser = {
    open: vi.fn(async (workspaceId: string) => ({ workspaceId, url: "", canBack: false, canForward: false, live: true, loading: false })),
    navigate: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    reload: vi.fn(),
    setBounds: vi.fn(async () => undefined),
    setVisible: vi.fn(async () => undefined),
    offload: vi.fn(async (workspaceId: string) => ({ workspaceId, url: "", canBack: false, canForward: false, live: false, loading: false })),
    forget: vi.fn(async () => undefined),
    state: vi.fn(),
    onState: vi.fn(async () => () => {}),
  };
  return { browserApi: browser };
});

vi.mock("./features/explorer/clipboard", () => ({ copyText: vi.fn(async () => true) }));
vi.mock("./features/editor/CodeSurface", () => ({
  default: ({ value }: { value: string }) => <div data-testid="surface">{value}</div>,
}));

import { App } from "./App";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const baseView = (): ConfigView => ({
  config: {
    version: 1,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "worker")] }],
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

async function openWorkspace(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const tabNode = (value: string) =>
  document.querySelector<HTMLElement>(`[role="tab"][data-value="${value}"]`);

beforeEach(() => {
  h.view = baseView();
  h.states = [];
  h.stateCb = null;
  h.seq = 0;
  for (const fn of Object.values(h.api)) fn.mockClear();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  for (const fn of Object.values(h.ex)) fn.mockReset();
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  h.api.getConfig.mockImplementation(async () => h.view);
  h.api.terminalStates.mockImplementation(async () => h.states);
  localStorage.clear();
});

describe("App workspace tab characterization", () => {
  it("opening a workspace shows its terminal tabs with the first selected", async () => {
    render(<App />);
    await openWorkspace();
    expect(screen.getAllByRole("tab", { name: /api|worker/ }).map((t) => t.dataset.value)).toEqual([
      "t1",
      "t2",
    ]);
    expect(tabNode("t1")).toHaveAttribute("aria-selected", "true");
    expect(tabNode("t2")).toHaveAttribute("aria-selected", "false");
  });

  it("clicking another terminal tab selects it without starting, stopping or saving anything", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(tab(/worker/));
    expect(tabNode("t2")).toHaveAttribute("aria-selected", "true");
    expect(tabNode("t1")).toHaveAttribute("aria-selected", "false");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("right-clicking a tab opens its menu without selecting it and closes it to the FAB from the menu", async () => {
    render(<App />);
    await openWorkspace();
    fireEvent.contextMenu(tab(/worker/), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    expect(within(menu).getByRole("menuitem", { name: "Close" })).toBeInTheDocument();
    expect(tabNode("t1")).toHaveAttribute("aria-selected", "true");
    expect(tabNode("t2")).toHaveAttribute("aria-selected", "false");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull());
    expect(tabNode("t1")).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "fab"],
    ]);
  });

  it("the drawn close control moves a terminal tab to the FAB without stopping it", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Close worker" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull());
    expect(tabNode("t1")).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "fab"],
    ]);
  });
});
