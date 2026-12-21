import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { validateApp, type AppDef, type ConfigView, type TerminalDef } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as Array<{ terminalId: string; state: unknown }>,
  stateCb: null as null | ((p: { terminalId: string; state: unknown }) => void),
  seq: 0,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {} as Record<string, ReturnType<typeof vi.fn>>,
  shells: [] as Array<{ id: string; name: string; path: string }>,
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
  h.api.listShells = vi.fn(async () => h.shells);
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
  TerminalHost: ({
    terminalId,
    visible,
    onStatusBannerShown,
  }: {
    terminalId: string;
    visible: boolean;
    onStatusBannerShown?: () => void;
  }) => {
    const instance = useRef(++h.seq);
    useEffect(() => {
      onStatusBannerShown?.();
    }, []);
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

const T = (id: string, name: string): TerminalDef => ({ id, name, cwd: ".", command: "", env: {} });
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

const strip = () => {
  const el = document.querySelector<HTMLElement>('[class*="_strip_"]');
  if (!el) throw new Error("tab strip not found");
  return el;
};
const workspaceTabs = () =>
  [...document.querySelectorAll<HTMLElement>('[role="tab"][data-value]')].map((t) => t.dataset.value ?? "");

async function openChooser() {
  fireEvent.dblClick(strip());
  return screen.findByRole("button", { name: "Close new tab" });
}

async function openTabMenu(name: string | RegExp) {
  fireEvent.contextMenu(screen.getByRole("tab", { name }), { clientX: 10, clientY: 10 });
  return screen.findByRole("menu", { name: "Tab actions" });
}

const savedCalls = () => h.api.saveWorkspaces.mock.calls.map((c) => c[0] as AppDef[]);
const shellsGroup = () => screen.getByRole("group", { name: "Installed shells" });

beforeEach(() => {
  h.view = baseView();
  h.states = [];
  h.stateCb = null;
  h.seq = 0;
  h.shells = [
    { id: "powershell.exe", name: "Windows PowerShell", path: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" },
    { id: "cmd.exe", name: "Command Prompt", path: "C:\\Windows\\System32\\cmd.exe" },
  ];
  for (const fn of Object.values(h.api)) fn.mockReset();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  for (const fn of Object.values(h.ex)) fn.mockReset();
  for (const n of ["setTheme", "setShell", "setLastRunning", "ackConfig", "stopTerminal", "restartTerminal", "startAll", "stopAll",
    "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate", "downloadUpdate",
    "applyUpdate", "setUpdateSettings"]) h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers"]) h.api[n] = vi.fn(async () => []);
  h.api.startTerminal = vi.fn(async () => undefined);
  h.api.saveWorkspaces = vi.fn(async () => undefined);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (paths: string[]) => paths.map(() => true));
  h.api.gitInfo = vi.fn(async () => null);
  h.api.listShells = vi.fn(async () => h.shells);
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  localStorage.clear();
});

describe("New-tab chooser Terminal flow (R9, A3)", () => {
  it("R9/A3: double-clicking blank strip space opens the chooser, picking Terminal asks for a shell, and the chosen shell is saved before the new terminal starts in the workspace root", async () => {
    let resolveSave!: () => void;
    h.api.saveWorkspaces.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        resolveSave = resolve;
      }),
    );
    render(<App />);
    await openWorkspace();
    expect(workspaceTabs()[0]).toBe("t1");

    await openChooser();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(within(shellsGroup()).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Windows PowerShell",
      "Command Prompt",
    ]);

    await userEvent.click(within(shellsGroup()).getByRole("button", { name: "Command Prompt" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));

    const saved = savedCalls()[0];
    const workspace = saved.find((a) => a.id === "a1");
    expect(workspace?.root).toBe("E:\\q");
    expect(workspace?.terminals).toHaveLength(3);
    const created = workspace!.terminals[2];
    expect(created.shell).toBe("cmd.exe");
    expect(created.cwd).toBe(".");
    expect(created.command).toBe("");
    expect(created.executable).toBe(true);
    expect(created.name.trim()).not.toBe("");
    expect(created.name.length).toBeLessThanOrEqual(40);
    expect(new Set(workspace!.terminals.map((t) => t.name.toLowerCase())).size).toBe(3);
    expect(new Set(workspace!.terminals.map((t) => t.id)).size).toBe(3);
    expect(validateApp(workspace!).ok).toBe(true);

    // A3: the workspace is saved through save_workspaces before the new terminal is started.
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    act(() => resolveSave());
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", created.id));
    expect(h.api.saveWorkspaces.mock.invocationCallOrder[0]).toBeLessThan(
      h.api.startTerminal.mock.invocationCallOrder[0],
    );
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();

    // The new tab is selected and sits leftmost in the strip.
    await waitFor(() => {
      const tabs = workspaceTabs();
      expect(tabs[0]).toBe(created.id);
      expect(document.querySelector(`[role="tab"][data-value="${created.id}"]`)).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
    expect(screen.getByRole("tab", { name: new RegExp(created.name) })).toBeInTheDocument();
  });

  it("R9: a single installed shell is still presented as the choice rather than opening without asking", async () => {
    h.shells = [{ id: "pwsh.exe", name: "PowerShell 7", path: "C:\\pwsh.exe" }];
    render(<App />);
    await openWorkspace();
    await openChooser();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));

    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    const shells = shellsGroup();
    expect(within(shells).getAllByRole("button").map((b) => b.textContent)).toEqual(["PowerShell 7"]);

    await userEvent.click(within(shells).getByRole("button", { name: "PowerShell 7" }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalled());
    const saved = savedCalls()[0].find((a) => a.id === "a1")!;
    expect(saved.terminals[2].shell).toBe("pwsh.exe");
    expect(saved.terminals[2].cwd).toBe(".");
  });

  it("R9: with no installed shells the picker says so, opens no terminal and leaves selection unchanged", async () => {
    h.shells = [];
    render(<App />);
    await openWorkspace();
    await openChooser();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));

    expect(screen.getByRole("status")).toHaveTextContent(/No installed shells/);
    expect(screen.queryByRole("group", { name: "Installed shells" })).toBeNull();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    const t1 = document.querySelector('[role="tab"][data-value="t1"]');
    expect(t1).toHaveAttribute("aria-selected", "true");
  });

  it("R9: cancelling or dismissing the shell picker opens no terminal, saves nothing and leaves selection unchanged", async () => {
    render(<App />);
    await openWorkspace();

    await openChooser();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close new tab" })).toBeNull());
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute("aria-selected", "true");

    await openChooser();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close new tab" })).toBeNull());
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute("aria-selected", "true");
  });

  it("R9/A3: choosing the same shell twice opens two separate terminals with distinct names and ids, both saved and started", async () => {
    render(<App />);
    await openWorkspace();

    await openChooser();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    await userEvent.click(within(shellsGroup()).getByRole("button", { name: "Windows PowerShell" }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledTimes(1));
    const firstSaved = savedCalls()[0].find((a) => a.id === "a1")!;
    const first = firstSaved.terminals[2];

    await openChooser();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    await userEvent.click(within(shellsGroup()).getByRole("button", { name: "Windows PowerShell" }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledTimes(2));

    const secondSaved = savedCalls()[1].find((a) => a.id === "a1")!;
    expect(secondSaved.terminals).toHaveLength(4);
    const second = secondSaved.terminals[3];
    expect(second.id).not.toBe(first.id);
    expect(second.name).not.toBe(first.name);
    expect(second.name.trim()).not.toBe("");
    expect(second.name.length).toBeLessThanOrEqual(40);
    expect(second.shell).toBe("powershell.exe");
    expect(second.cwd).toBe(".");
    expect(validateApp(secondSaved).ok).toBe(true);
    expect(new Set(secondSaved.terminals.map((t) => t.name.toLowerCase())).size).toBe(4);
    expect(new Set(secondSaved.terminals.map((t) => t.id)).size).toBe(4);

    expect(h.api.startTerminal).toHaveBeenCalledWith("a1", first.id);
    expect(h.api.startTerminal).toHaveBeenCalledWith("a1", second.id);
    await waitFor(() => {
      expect(workspaceTabs()[0]).toBe(second.id);
      expect(document.querySelector(`[role="tab"][data-value="${second.id}"]`)).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(document.querySelector(`[role="tab"][data-value="${first.id}"]`)).toBeInTheDocument();
    });
  });

  it("A3: the chooser terminal joins the same workspace lifecycle as saved terminals (menu actions and edit form)", async () => {
    render(<App />);
    await openWorkspace();
    await openChooser();
    await userEvent.click(screen.getByRole("button", { name: "Terminal" }));
    await userEvent.click(within(shellsGroup()).getByRole("button", { name: "Windows PowerShell" }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledTimes(1));
    const created = savedCalls()[0].find((a) => a.id === "a1")!.terminals[2];

    const tabEl = await screen.findByRole("tab", { name: new RegExp(created.name) });
    fireEvent.contextMenu(tabEl, { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    for (const name of ["Start", "Stop", "Restart"]) {
      expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
    }
    expect(within(menu).getByRole("menuitem", { name: "Start" })).not.toHaveAttribute("aria-disabled", "true");
    h.api.startTerminal.mockClear();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Start" }));
    expect(h.api.startTerminal).toHaveBeenCalledWith("a1", created.id);

    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    const dialog = await screen.findByRole("complementary", { name: "Edit workspace" });
    expect(within(dialog).getByLabelText("Terminal 3 name")).toHaveValue(created.name);
    await waitFor(() => expect(within(dialog).getByLabelText("Terminal 3 shell")).toHaveValue("powershell.exe"));
    expect(within(dialog).getByLabelText("Terminal 3 folder")).toHaveValue(".");
  });
});

describe("Recency order, blank strip menu and restored chooser terminal in the window (R6, R7, R8)", () => {
  it("R6: clicking a tab moves it leftmost and right-clicking does not change the order", async () => {
    render(<App />);
    await openWorkspace();
    expect(workspaceTabs()).toEqual(["t1", "t2", "console-a1", "browser:a1"]);

    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    expect(workspaceTabs()).toEqual(["t2", "t1", "console-a1", "browser:a1"]);

    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    expect(workspaceTabs()).toEqual(["console-a1", "t2", "t1", "browser:a1"]);

    fireEvent.contextMenu(screen.getByRole("tab", { name: "Browser" }), { clientX: 10, clientY: 10 });
    await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.keyboard("{Escape}");
    expect(workspaceTabs()).toEqual(["console-a1", "t2", "t1", "browser:a1"]);
  });

  it("R6: clicking the already-selected tab keeps its order, mounted terminal and running state unchanged", async () => {
    h.states = [{ terminalId: "t1", state: { kind: "running" } }];
    render(<App />);
    await openWorkspace();
    expect(workspaceTabs()).toEqual(["t1", "t2", "console-a1", "browser:a1"]);
    const host = await screen.findByTestId("host-t1");
    const instance = host.getAttribute("data-instance");
    expect(host).toHaveAttribute("data-visible", "true");
    h.api.startTerminal.mockClear();
    h.api.stopTerminal.mockClear();
    h.api.restartTerminal.mockClear();

    await userEvent.click(screen.getByRole("tab", { name: /api/ }));

    expect(workspaceTabs()).toEqual(["t1", "t2", "console-a1", "browser:a1"]);
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("host-t1")).toBe(host);
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-instance", instance);
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R6: reopening a closed Console tab places it leftmost and selects it", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    await waitFor(() => expect(workspaceTabs()).toEqual(["t1", "t2", "browser:a1"]));

    fireEvent.contextMenu(strip(), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Reopen Console" }));

    await waitFor(() =>
      expect(workspaceTabs()).toEqual(["console-a1", "t1", "t2", "browser:a1"]),
    );
    expect(document.querySelector('[role="tab"][data-value="console-a1"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R6: reopening a closed Git tab places it leftmost and selects it", async () => {
    h.api.gitInfo = vi.fn(async () => ({
      toplevel: "E:\\q",
      branch: "main",
      detached: false,
      head: "abc1234",
      dirty: false,
      hasUpstream: true,
      ahead: 0,
      behind: 0,
    }));
    h.api.gitChanges = vi.fn(async () => []);
    h.api.gitLog = vi.fn(async () => []);
    h.api.gitBranches = vi.fn(async () => ({ current: "main", local: ["main"], remote: [] }));
    render(<App />);
    await openWorkspace();

    await openChooser();
    await userEvent.click(
      within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Git" }),
    );
    await waitFor(() =>
      expect(workspaceTabs()).toEqual(["git:a1", "t1", "t2", "console-a1", "browser:a1"]),
    );
    expect(document.querySelector('[role="tab"][data-value="git:a1"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );

    const menu = await openTabMenu("Git");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() =>
      expect(workspaceTabs()).toEqual(["t1", "t2", "console-a1", "browser:a1"]),
    );
    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();

    await openChooser();
    await userEvent.click(
      within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Git" }),
    );
    await waitFor(() =>
      expect(workspaceTabs()).toEqual(["git:a1", "t1", "t2", "console-a1", "browser:a1"]),
    );
    expect(document.querySelector('[role="tab"][data-value="git:a1"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
  });

  it("R6: with zero or one tab open the strip stays usable and does not reorder", async () => {
    render(<App />);
    await openWorkspace();
    fireEvent.contextMenu(strip(), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close all" }));
    expect(workspaceTabs()).toEqual([]);
    expect(screen.getByText("No tabs open")).toBeInTheDocument();

    fireEvent.contextMenu(strip(), { clientX: 12, clientY: 12 });
    const emptyMenu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(emptyMenu).getByRole("menuitem", { name: "Reopen Console" }));
    await waitFor(() => expect(workspaceTabs()).toEqual(["console-a1"]));
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(document.querySelector('[role="tab"][data-value="console-a1"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    expect(workspaceTabs()).toEqual(["console-a1"]);
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(document.querySelector('[role="tab"][data-value="console-a1"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("R6: hidden session terminal tabs are absent and do not change the visible recency order", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    expect(workspaceTabs()).toEqual(["t2", "t1", "console-a1", "browser:a1"]);

    await userEvent.click(screen.getByRole("button", { name: "Close worker" }));
    await waitFor(() => expect(workspaceTabs()).toEqual(["t1", "console-a1", "browser:a1"]));
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(h.api.stopTerminal).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    expect(workspaceTabs()).toEqual(["console-a1", "t1", "browser:a1"]);
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: /api/ }));
    expect(workspaceTabs()).toEqual(["t1", "console-a1", "browser:a1"]);
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
  });

  it("R6: Close to the left and Close to the right follow the recency order and keep the remaining tabs' relative order", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    await userEvent.click(screen.getByRole("tab", { name: "Browser" }));
    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    expect(workspaceTabs()).toEqual(["console-a1", "browser:a1", "t2", "t1"]);
    expect(document.querySelector('[role="tab"][data-value="console-a1"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );

    const menu = await openTabMenu(/worker/);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close to the left" }));
    await waitFor(() => expect(workspaceTabs()).toEqual(["t2", "t1"]));
    expect(document.querySelector('[role="tab"][data-value="t2"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();

    const rightMenu = await openTabMenu(/worker/);
    await userEvent.click(within(rightMenu).getByRole("menuitem", { name: "Close to the right" }));
    await waitFor(() => expect(workspaceTabs()).toEqual(["t2"]));
    expect(document.querySelector('[role="tab"][data-value="t2"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R6: closing the selected tab selects the next tab in recency order and Close all clears the strip", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    await userEvent.click(screen.getByRole("tab", { name: "Browser" }));
    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    expect(workspaceTabs()).toEqual(["console-a1", "browser:a1", "t2", "t1"]);

    const menu = await openTabMenu(/Console/);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Hide console" }));
    await waitFor(() => expect(workspaceTabs()).toEqual(["browser:a1", "t2", "t1"]));
    expect(document.querySelector('[role="tab"][data-value="browser:a1"]')).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();

    fireEvent.contextMenu(strip(), { clientX: 12, clientY: 12 });
    const blankMenu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(blankMenu).getByRole("menuitem", { name: "Close all" }));
    expect(workspaceTabs()).toEqual([]);
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R7: right-clicking blank strip space offers only Close all and Reopen Console, closes every tab and keeps selection", async () => {
    render(<App />);
    await openWorkspace();
    fireEvent.contextMenu(strip(), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Close all",
      "Reopen Console",
    ]);
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute("aria-selected", "true");

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close all" }));
    expect(workspaceTabs()).toHaveLength(0);
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();

    fireEvent.contextMenu(strip(), { clientX: 12, clientY: 12 });
    const emptyMenu = await screen.findByRole("menu", { name: "Tab actions" });
    expect(within(emptyMenu).getByRole("menuitem", { name: "Close all" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(emptyMenu).getByRole("menuitem", { name: "Reopen Console" }));
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
  });

  it("R7: Close all from the blank-strip menu closes Browser and Git tabs along with every other tab", async () => {
    h.api.gitInfo = vi.fn(async () => ({
      toplevel: "E:\\q",
      branch: "main",
      detached: false,
      head: "abc1234",
      dirty: false,
      hasUpstream: true,
      ahead: 0,
      behind: 0,
    }));
    h.api.gitChanges = vi.fn(async () => []);
    h.api.gitLog = vi.fn(async () => []);
    h.api.gitBranches = vi.fn(async () => ({ current: "main", local: ["main"], remote: [] }));
    render(<App />);
    await openWorkspace();
    expect(screen.getByRole("tab", { name: "Browser" })).toBeInTheDocument();

    await openChooser();
    await userEvent.click(within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Git" }));
    await waitFor(() => expect(workspaceTabs()[0]).toBe("git:a1"));
    expect(screen.getByRole("tab", { name: "Git" })).toBeInTheDocument();
    expect(workspaceTabs()).toEqual(["git:a1", "t1", "t2", "console-a1", "browser:a1"]);

    fireEvent.contextMenu(strip(), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Close all",
      "Reopen Console",
    ]);
    expect(document.querySelector('[role="tab"][data-value="git:a1"]')).toHaveAttribute("aria-selected", "true");

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close all" }));
    expect(workspaceTabs()).toEqual([]);
    expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R9: a saved chooser terminal is restored as a tab with the same name after relaunch", async () => {
    const savedTerminal: TerminalDef = {
      id: "chosen-1",
      name: "Git Bash",
      cwd: ".",
      command: "",
      shell: "git-bash.exe",
      env: {},
      executable: true,
    };
    h.view = {
      ...baseView(),
      config: {
        ...baseView().config,
        apps: [
          {
            id: "a1",
            name: "Qonsol",
            root: "E:\\q",
            terminals: [T("t1", "api"), savedTerminal],
          },
        ],
      },
    };
    render(<App />);
    await openWorkspace();
    expect(screen.getByRole("tab", { name: /Git Bash/ })).toBeInTheDocument();
    expect(document.querySelector('[role="tab"][data-value="chosen-1"]')).toBeInTheDocument();
  });
});

describe("Ctrl+T chooser shortcut and first-save prompt in the window (R8, R10, A1)", () => {
  it("R8: choosing Console, Browser or Git from the chooser opens the workspace tab when closed and selects the existing tab without duplicating it when open", async () => {
    render(<App />);
    await openWorkspace();

    fireEvent.contextMenu(strip(), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close all" }));
    expect(workspaceTabs()).toEqual([]);

    await openChooser();
    await userEvent.click(within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Console" }));
    await waitFor(() => expect(workspaceTabs()).toEqual(["console-a1"]));
    expect(document.querySelector('[role="tab"][data-value="console-a1"]')).toHaveAttribute("aria-selected", "true");

    await openChooser();
    await userEvent.click(within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Browser" }));
    await waitFor(() => expect(workspaceTabs()).toEqual(["browser:a1", "console-a1"]));
    expect(screen.getAllByRole("tab", { name: "Browser" })).toHaveLength(1);
    expect(document.querySelector('[role="tab"][data-value="browser:a1"]')).toHaveAttribute("aria-selected", "true");
    expect(document.querySelector('[role="tab"][data-value="console-a1"]')).toHaveAttribute("aria-selected", "false");

    await openChooser();
    await userEvent.click(within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Git" }));
    await waitFor(() => expect(workspaceTabs()[0]).toBe("git:a1"));
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
    expect(workspaceTabs()).toHaveLength(3);

    await openChooser();
    await userEvent.click(within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Console" }));
    await waitFor(() => expect(workspaceTabs()[0]).toBe("console-a1"));
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(document.querySelector('[role="tab"][data-value="console-a1"]')).toHaveAttribute("aria-selected", "true");
    expect(workspaceTabs()).toHaveLength(3);

    await openChooser();
    await userEvent.click(within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Browser" }));
    await waitFor(() => expect(workspaceTabs()[0]).toBe("browser:a1"));
    expect(screen.getAllByRole("tab", { name: "Browser" })).toHaveLength(1);
    expect(document.querySelector('[role="tab"][data-value="browser:a1"]')).toHaveAttribute("aria-selected", "true");
    expect(workspaceTabs()).toHaveLength(3);

    await openChooser();
    await userEvent.click(within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Git" }));
    await waitFor(() => expect(workspaceTabs()[0]).toBe("git:a1"));
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
    expect(workspaceTabs()).toHaveLength(3);
  });

  it("R8: Ctrl+T opens the chooser in a workspace view and does nothing on Home", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    fireEvent.keyDown(window, { key: "t", ctrlKey: true });
    expect(screen.queryByRole("button", { name: "Close new tab" })).toBeNull();

    await openWorkspace();
    fireEvent.keyDown(window, { key: "t", ctrlKey: true });
    expect(await screen.findByRole("button", { name: "Close new tab" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "New tab options" })).toBeInTheDocument();
  });

  it("R8: with no tabs open, double-clicking blank strip space still opens the chooser", async () => {
    render(<App />);
    await openWorkspace();
    fireEvent.contextMenu(strip(), { clientX: 12, clientY: 12 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close all" }));
    expect(workspaceTabs()).toEqual([]);
    expect(screen.getByText("No tabs open")).toBeInTheDocument();

    fireEvent.dblClick(strip());
    expect(await screen.findByRole("button", { name: "Close new tab" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "New tab options" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Terminal", "Editor", "Console", "Browser", "Git"]);
  });

  it("R8: opening the chooser while a tab is selected keeps its selection until dismissed, and dismissing changes nothing", async () => {
    render(<App />);
    await openWorkspace();
    expect(workspaceTabs()).toEqual(["t1", "t2", "console-a1", "browser:a1"]);
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute("aria-selected", "true");

    await openChooser();
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute("aria-selected", "true");
    expect(workspaceTabs()).toEqual(["t1", "t2", "console-a1", "browser:a1"]);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Close new tab" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close new tab" })).toBeNull());
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute("aria-selected", "true");
    expect(workspaceTabs()).toEqual(["t1", "t2", "console-a1", "browser:a1"]);

    await openChooser();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close new tab" })).toBeNull());
    expect(document.querySelector('[role="tab"][data-value="t1"]')).toHaveAttribute("aria-selected", "true");
    expect(workspaceTabs()).toEqual(["t1", "t2", "console-a1", "browser:a1"]);
  });

  it("R8: opening the chooser while it is already open does not open a second one", async () => {
    render(<App />);
    await openWorkspace();
    await openChooser();

    fireEvent.dblClick(strip());
    fireEvent.keyDown(window, { key: "t", ctrlKey: true });

    expect(screen.getAllByRole("button", { name: "Close new tab" })).toHaveLength(1);
    expect(screen.getAllByRole("group", { name: "New tab options" })).toHaveLength(1);
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();

    await userEvent.click(
      within(screen.getByRole("group", { name: "New tab options" })).getByRole("button", { name: "Console" }),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close new tab" })).toBeNull());
    expect(document.querySelector('[role="tab"][data-value="console-a1"]')).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
  });

  it("R8: Ctrl+T in the global editor view opens no chooser and leaves the editor view alone", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Editor" }));
    expect(await screen.findByRole("button", { name: "Open\u2026" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "t", ctrlKey: true });

    expect(screen.queryByRole("button", { name: "Close new tab" })).toBeNull();
    expect(screen.queryByRole("group", { name: "New tab options" })).toBeNull();
    expect(h.ed.newDoc).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Open\u2026" })).toBeInTheDocument();
  });

  it("R10/A1: saving an untitled editor asks for the extension before opening the save dialog", async () => {
    const untitled: TerminalDef = T("t1", "api");
    h.view = { ...baseView(), config: { ...baseView().config, apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [untitled] }] } };
    h.ed.newDoc.mockResolvedValue({
      id: "n",
      path: null,
      title: "new 1",
      content: "",
      dirty: false,
      eol: "lf",
      encoding: "utf-8",
      homeWorkspaceId: "a1",
    });
    h.ed.pickSavePath.mockResolvedValue("C:/x/new 1.md");
    h.ed.save.mockResolvedValue({
      id: "n",
      path: "C:/x/new 1.md",
      title: "new 1.md",
      content: "",
      dirty: false,
      eol: "lf",
      encoding: "utf-8",
    });
    render(<App />);
    await openWorkspace();
    await openChooser();
    await userEvent.click(screen.getByRole("button", { name: "Editor" }));
    await screen.findByRole("tab", { name: /new 1/ });

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const dialog = await screen.findByRole("dialog", { name: "File extension" });
    expect(h.ed.pickSavePath).not.toHaveBeenCalled();
    expect(h.ed.save).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByRole("alert")).toBeInTheDocument();
    expect(h.ed.pickSavePath).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByRole("textbox", { name: "File extension" }), "md");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.ed.pickSavePath).toHaveBeenCalledWith("new 1.md"));
    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("n", "", "C:/x/new 1.md"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "File extension" })).toBeNull());
  });
});
