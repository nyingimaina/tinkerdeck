import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDef, ConfigView, TerminalDef } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as Array<{ terminalId: string; state: unknown }>,
  seq: 0,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("./api/tauri", () => {
  const names = [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings", "setSwitchAnimations",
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
    onTerminalState: vi.fn(async () => () => {}),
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
  default: () => <div data-testid="surface" />,
}));

import { App } from "./App";
import { FAB_CLEARANCE_PX } from "./features/terminals/BackgroundTerminalMenu";
import { taskRegistry } from "./shared/tasks/taskRegistry";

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

const baseApps = (): AppDef[] => [
  {
    id: "a1",
    name: "Qonsol",
    root: "E:\\q",
    terminals: [
      T("t1", "api", { command: "dotnet run" }),
      T("t2", "worker", { command: "npm run worker" }),
      T("t3", "db", { placement: "fab" }),
    ],
  },
];

const doc = (id: string, path: string, title = id, content = "text", dirty = false) => ({
  id,
  path,
  title,
  content,
  dirty,
  eol: "lf",
  encoding: "utf-8",
});

async function openWorkspace(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

const terminalRow = (pane: HTMLElement, n: number) =>
  within(pane).getByRole("group", { name: `Terminal ${n}` });

beforeEach(() => {
  h.view = view(baseApps());
  h.states = [];
  h.seq = 0;
  for (const fn of Object.values(h.api)) fn.mockClear();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  for (const fn of Object.values(h.ex)) fn.mockReset();
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.load.mockImplementation(async (id: string) => doc(id, `E:\\q\\${id}.txt`));
  h.ed.close.mockResolvedValue(undefined);
  h.ed.pickSavePath.mockResolvedValue(null);
  h.api.saveWorkspaces.mockImplementation(async () => undefined);
  h.api.getConfig.mockImplementation(async () => h.view);
  h.api.terminalStates.mockImplementation(async () => h.states);
  h.api.gitInfo.mockImplementation(async () => null);
  localStorage.clear();
  document.documentElement.dataset.theme = "dark";
});

afterEach(() => {
  act(() => taskRegistry.reset());
});

describe("round background-terminals button clearance (R9)", () => {
  const shell = () => screen.getByRole("main").parentElement?.parentElement as HTMLElement;
  const clearance = () => shell().style.getPropertyValue("--fab-clearance");

  it("R9: sets the clearance only while the round button shows, and clears it in zen", async () => {
    render(<App />);
    await openWorkspace();
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();
    expect(clearance()).toBe(`${FAB_CLEARANCE_PX}px`);
    expect(screen.getByRole("main").style.paddingRight).toBe(`${FAB_CLEARANCE_PX}px`);

    fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
    await waitFor(() => expect(clearance()).toBe("0px"));
  });

  it("R9: when the round button is not showing, the strip reserves no empty space for it", async () => {
    const noFab = baseApps()[0];
    h.view = view([
      { ...noFab, terminals: noFab.terminals.filter((t) => t.placement !== "fab") },
    ]);
    render(<App />);
    await openWorkspace();
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(clearance()).toBe("0px");
    expect(screen.getByRole("main").style.paddingRight).toBe("");
  });

  it("R9: with several tasks running and the dialog open, Stop, the dialog and the round button all stay usable", async () => {
    const first = vi.fn();
    const second = vi.fn();
    render(<App />);
    await openWorkspace();
    act(() => {
      taskRegistry.start({ key: "r9-a", label: "Quality check", workspaceId: "a1", cancel: first });
      taskRegistry.start({ key: "r9-b", label: "Git push", workspaceId: "a1", cancel: second });
    });
    const dialog = await screen.findByRole(
      "dialog",
      { name: "Work in progress" },
      { timeout: 3000 },
    );
    const strip = await screen.findByRole("status", { name: "Background tasks" });
    expect(within(strip).getAllByRole("button", { name: /^Stop / })).toHaveLength(2);
    fireEvent.click(within(strip).getByRole("button", { name: "Stop Quality check, Qonsol" }));
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    const fabMenu = await openBackgroundMenu("Background terminals (1)");
    expect(within(fabMenu).getByRole("menuitem", { name: /db/ })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(dialog).toBeInTheDocument();
  });
});

describe("workspace placement wiring (R1, R2, R4, A1)", () => {
  it("R4/R1: saving Show in FAB moves the selected terminal off selection, keeps its shell host and leaves other placements alone", async () => {
    render(<App />);
    await openWorkspace();
    const host = await screen.findByTestId("host-t1");
    const instance = host.dataset.instance;
    expect(host).toHaveAttribute("data-visible", "true");

    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    const pane = await screen.findByRole("complementary", { name: "Edit workspace" });
    await userEvent.click(
      within(terminalRow(pane, 1)).getByRole("radio", { name: "Show in FAB" }),
    );
    await userEvent.click(within(pane).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(saved.map((a) => a.id)).toEqual(["a1"]);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "tab"],
      ["t3", "fab"],
    ]);
    expect(saved[0].terminals[0]).toMatchObject({
      id: "t1",
      name: "api",
      command: "dotnet run",
      cwd: ".",
      env: {},
    });

    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Edit workspace" })).toBeNull(),
    );
    // The moved terminal's host stayed the same mounted instance and is no longer selected; the
    // next Show In Tab terminal is selected instead and the FAB terminal is never selected.
    expect(host).toBe(screen.getByTestId("host-t1"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "false");
    expect(await screen.findByTestId("host-t2")).toHaveAttribute("data-visible", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R1: moving a non-selected terminal to the FAB leaves the current terminal selected", async () => {
    render(<App />);
    await openWorkspace();
    const host = await screen.findByTestId("host-t1");

    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    const pane = await screen.findByRole("complementary", { name: "Edit workspace" });
    await userEvent.click(
      within(terminalRow(pane, 2)).getByRole("radio", { name: "Show in FAB" }),
    );
    await userEvent.click(within(pane).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Edit workspace" })).toBeNull(),
    );
    expect(host).toHaveAttribute("data-visible", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R2/R4: saving Show In Tab for a FAB terminal in another workspace switches there, selects it and shows it in the main area", async () => {
    h.view = view([
      ...baseApps(),
      {
        id: "a2",
        name: "Beta",
        root: "E:\\b",
        terminals: [
          T("t9", "mkdocs", { placement: "fab", command: "mkdocs serve" }),
          T("t10", "site"),
        ],
      },
    ]);
    render(<App />);
    await openWorkspace();
    const nav = screen.getByRole("navigation", { name: "Workspaces" });
    fireEvent.contextMenu(within(nav).getByRole("button", { name: /^Beta/ }), { clientX: 12, clientY: 12 });
    const workspaceMenu = await screen.findByRole("menu", { name: "Workspace actions" });
    await userEvent.click(within(workspaceMenu).getByRole("menuitem", { name: "Edit workspace" }));
    const pane = await screen.findByRole("complementary", { name: "Edit workspace" });

    await userEvent.click(
      within(terminalRow(pane, 1)).getByRole("radio", { name: "Show In Tab" }),
    );
    await userEvent.click(within(pane).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(saved[1].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t9", "tab"],
      ["t10", "tab"],
    ]);

    const host = await screen.findByTestId("host-t9");
    expect(host).toHaveAttribute("data-visible", "true");
    expect(within(screen.getByRole("banner")).getByTitle("E:\\b")).toHaveTextContent("Beta");
    expect(screen.getByRole("tab", { name: /mkdocs/ })).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R4/A1: re-saving a terminal's other settings keeps its FAB placement and every other terminal's fields", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    const pane = await screen.findByRole("complementary", { name: "Edit workspace" });

    const name = within(terminalRow(pane, 3)).getByLabelText("Terminal 3 name");
    await userEvent.clear(name);
    await userEvent.type(name, "database");
    await userEvent.click(within(pane).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(saved[0].terminals[2]).toMatchObject({ id: "t3", name: "database", placement: "fab" });
    expect(saved[0].terminals[0]).toMatchObject({ id: "t1", name: "api", command: "dotnet run" });
    expect(saved[0].terminals[1]).toMatchObject({ id: "t2", name: "worker", command: "npm run worker" });
    expect(saved[0].terminals[0].placement).toBe("tab");
    expect(saved[0].terminals[1].placement).toBe("tab");
  });

  it("R4/R1: a failed save shows the error, leaves the editor open and selection unchanged, and a retry succeeds", async () => {
    render(<App />);
    await openWorkspace();
    const host = await screen.findByTestId("host-t1");
    expect(host).toHaveAttribute("data-visible", "true");
    h.api.saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));

    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    const pane = await screen.findByRole("complementary", { name: "Edit workspace" });
    await userEvent.click(
      within(terminalRow(pane, 1)).getByRole("radio", { name: "Show in FAB" }),
    );
    await userEvent.click(within(pane).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("disk full")).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Edit workspace" })).toBeInTheDocument();
    expect(host).toHaveAttribute("data-visible", "true");
    expect(screen.queryByTestId("host-t2")).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();

    // The editor still holds the user's chosen placement, so trying Save again applies it once.
    await userEvent.click(within(pane).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole("complementary", { name: "Edit workspace" })).toBeNull(),
    );
    const saved = h.api.saveWorkspaces.mock.calls[1][0] as AppDef[];
    expect(saved[0].terminals[0].placement).toBe("fab");
    expect(host).toHaveAttribute("data-visible", "false");
    expect(await screen.findByTestId("host-t2")).toHaveAttribute("data-visible", "true");
  });
});

const tab = (name: string | RegExp) => screen.getByRole("tab", { name });

async function openTabMenu(el: Element) {
  fireEvent.contextMenu(el, { clientX: 12, clientY: 12 });
  return screen.findByRole("menu", { name: "Tab actions" });
}

async function openBackgroundMenu(buttonName: string) {
  await userEvent.click(screen.getByRole("button", { name: buttonName }));
  return screen.findByRole("menu", { name: "Background terminals" });
}

async function moveToTab(row: HTMLElement) {
  fireEvent.keyDown(row, { key: "ArrowRight" });
  await userEvent.click(await screen.findByRole("menuitem", { name: "Move to tab" }));
}

describe("Move to FAB from the terminal tab menu and the FAB/footer menus (R1, R2, R3, R5, A2)", () => {
  it("R5/R1/A2: Move to FAB moves the tab to the FAB and current workspace footer menus, keeps the shell host and selects the next tab", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [T("t1", "api", { command: "dotnet run" }), T("t2", "worker")],
      },
    ]);
    render(<App />);
    await openWorkspace();
    const host = await screen.findByTestId("host-t1");
    const instance = host.dataset.instance;
    expect(host).toHaveAttribute("data-visible", "true");
    // No FAB terminal yet, so neither background menu is shown.
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();

    const menu = await openTabMenu(tab(/api/));
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Copy tab name",
      "Close",
      "Close others",
      "Close all",
      "Close to the left",
      "Close to the right",
      "Reopen Console",
      "Start",
      "Stop",
      "Restart",
      "Move to FAB",
    ]);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Move to FAB" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(saved[0]).toMatchObject({ id: "a1", name: "Qonsol", root: "E:\\q" });
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
    ]);
    expect(saved[0].terminals[0]).toMatchObject({ id: "t1", name: "api", command: "dotnet run" });
    expect(saved[0].terminals[1]).toEqual(T("t2", "worker"));

    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    expect(host).toBe(screen.getByTestId("host-t1"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "false");
    expect(tab(/worker/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("host-t2")).toHaveAttribute("data-visible", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();

    // Both menus list the moved terminal once (A2), even though it has no tab any more.
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    const fabTrigger = screen.getByRole("button", { name: "Background terminals (1)" });
    const footerTrigger = within(footer).getByRole("button", {
      name: "Background (1) in this workspace",
    });
    expect(footer).not.toContainElement(fabTrigger);

    const fabMenu = await openBackgroundMenu("Background terminals (1)");
    expect(within(fabMenu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "api",
    ]);
    expect(within(fabMenu).getByRole("menuitem", { name: "api — Stopped" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(fabTrigger).toHaveFocus();

    const footerMenu = await openBackgroundMenu("Background (1) in this workspace");
    expect(within(footerMenu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "api",
    ]);
    expect(within(footerMenu).getByRole("img", { name: "Stopped" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(footerTrigger).toHaveFocus();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalledWith("a1", "t1");

    // Restoring from the footer menu puts the same mounted terminal host back in the main area
    // with its running shell and output intact (R2), and both menus disappear again (A2).
    const restoreMenu = await openBackgroundMenu("Background (1) in this workspace");
    await moveToTab(within(restoreMenu).getByRole("menuitem", { name: "api — Stopped" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const restored = h.api.saveWorkspaces.mock.calls[1][0] as AppDef[];
    expect(restored[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "tab"],
      ["t2", undefined],
    ]);
    await screen.findByRole("tab", { name: /api/ });
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(host).toBe(screen.getByTestId("host-t1"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "true");
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R1: clicking a FAB menu row starts that console app, keeps it in the FAB, adds no tab and changes no selection or placement", async () => {
    render(<App />);
    await openWorkspace();
    const selected = tab(/api/);
    expect(selected).toHaveAttribute("aria-selected", "true");

    const fabMenu = await openBackgroundMenu("Background terminals (1)");
    await userEvent.click(within(fabMenu).getByRole("menuitem", { name: "db — Stopped" }));
    expect(h.api.startTerminal).toHaveBeenCalledTimes(1);
    expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "t3");
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    expect(screen.queryByRole("tab", { name: /db/ })).toBeNull();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("host-t3")).toBeNull();
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R3: clicking a footer menu task starts that console app, keeps it in the menu, adds no tab and changes no selection or placement", async () => {
    render(<App />);
    await openWorkspace();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    const footerMenu = await openBackgroundMenu("Background (1) in this workspace");
    await userEvent.click(within(footerMenu).getByRole("menuitem", { name: "db — Stopped" }));
    expect(h.api.startTerminal).toHaveBeenCalledTimes(1);
    expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "t3");
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    expect(screen.queryByRole("tab", { name: /db/ })).toBeNull();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("host-t3")).toBeNull();
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(
      within(footer).getByRole("button", { name: "Background (1) in this workspace" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R1: moving the selected terminal when only the Console tab remains selects Console, never the FAB terminal", async () => {
    h.view = view([
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
    ]);
    render(<App />);
    await openWorkspace();
    const host = await screen.findByTestId("host-t1");
    expect(host).toHaveAttribute("data-visible", "true");

    await userEvent.click(within(await openTabMenu(tab(/api/))).getByRole("menuitem", { name: "Move to FAB" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    expect(host).toHaveAttribute("data-visible", "false");
    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();
  });

  it("R2/A2: choosing a FAB terminal in another workspace restores its tab there, selects it, shows its host and updates both menus", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Shop",
        root: "E:\\q",
        terminals: [T("t1", "api"), T("t2", "worker", { placement: "fab" })],
      },
      {
        id: "a2",
        name: "Docs",
        root: "E:\\b",
        terminals: [
          T("t3", "mkdocs", { placement: "fab", command: "mkdocs serve" }),
          T("t4", "site"),
        ],
      },
    ]);
    render(<App />);
    await openWorkspace("Shop");

    // The footer menu is scoped to Shop; the FAB lists both workspaces with workspace labels.
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    const footerMenu = await openBackgroundMenu("Background (1) in this workspace");
    expect(within(footerMenu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "worker",
    ]);
    expect(within(footerMenu).queryByText("Shop")).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(footer).toContainElement(screen.getByRole("button", { name: "Background (1) in this workspace" }));

    const fabMenu = await openBackgroundMenu("Background terminals (2)");
    expect(within(fabMenu).getByRole("group", { name: "Shop" })).toBeInTheDocument();
    expect(within(fabMenu).getByRole("group", { name: "Docs" })).toBeInTheDocument();
    expect(
      within(fabMenu).getAllByRole("menuitem").map((item) => item.getAttribute("aria-label")),
    ).toEqual(["worker — Shop — Stopped", "mkdocs — Docs — Stopped"]);

    await moveToTab(within(fabMenu).getByRole("menuitem", { name: "mkdocs — Docs — Stopped" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "fab"],
    ]);
    expect(saved[1].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t3", "tab"],
      ["t4", undefined],
    ]);
    expect(saved[1].terminals[0]).toMatchObject({
      id: "t3",
      name: "mkdocs",
      command: "mkdocs serve",
      placement: "tab",
    });

    // The app switches to Docs, restores and selects mkdocs, and shows its terminal host.
    await screen.findByRole("button", { name: "Edit Docs" });
    expect(await screen.findByTestId("host-t3")).toHaveAttribute("data-visible", "true");
    expect(tab(/mkdocs/)).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();

    // Docs has no FAB terminals any more; the remaining FAB terminal (worker in Shop) is still listed.
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();
    const remaining = await openBackgroundMenu("Background terminals (1)");
    expect(within(remaining).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "worker",
    ]);
    expect(within(remaining).queryByRole("menuitem", { name: /mkdocs/ })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("R3: reserves right clearance on the main area whenever the FAB is shown so it never covers terminal content or the Console Hide control", async () => {
    const { unmount } = render(<App />);
    await openWorkspace();
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();
    expect(screen.getByRole("main").style.paddingRight).toBe(`${FAB_CLEARANCE_PX}px`);

    unmount();
    localStorage.clear();
    const noFab = baseApps()[0];
    h.view = view([
      { ...noFab, terminals: noFab.terminals.filter((t) => t.placement !== "fab") },
    ]);
    render(<App />);
    await openWorkspace();
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(screen.getByRole("main").style.paddingRight).toBe("");
  });
});

describe("choosing a FAB terminal from the sidebar and zen taskbar restores it (R2)", () => {
  it("R2: choosing a FAB terminal in the sidebar saves Show In Tab and shows it selected with its shell host", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    const nav = screen.getByRole("navigation", { name: "Workspaces" });
    await userEvent.click(within(nav).getByRole("button", { name: /db/ }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", undefined],
      ["t3", "tab"],
    ]);
    await screen.findByRole("tab", { name: /db/ });
    expect(tab(/db/)).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByTestId("host-t3")).toHaveAttribute("data-visible", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R2: choosing a FAB terminal in the zen taskbar saves Show In Tab and shows it selected with its shell host", async () => {
    h.states = [{ terminalId: "t3", state: { kind: "running" } }];
    render(<App />);
    await openWorkspace();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
    const region = await screen.findByRole("region", { name: "Running terminals" }, { timeout: 5000 });
    await userEvent.click(within(region).getByRole("button", { name: "Qonsol: db, Running" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as AppDef[];
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", undefined],
      ["t3", "tab"],
    ]);
    await screen.findByRole("tab", { name: /db/ });
    expect(tab(/db/)).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByTestId("host-t3")).toHaveAttribute("data-visible", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });
});

const savedApps = (call: number) => h.api.saveWorkspaces.mock.calls[call]?.[0] as AppDef[];

describe("saved terminal placement across reloads (R6)", () => {
  const twoTerminalView = () =>
    view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [T("t1", "api", { command: "dotnet run" }), T("t2", "worker")],
      },
    ]);

  it("R6: a terminal moved to the FAB stays in the FAB and both background menus after a reload even while stopped", async () => {
    h.view = twoTerminalView();
    const first = render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    const pane = await screen.findByRole("complementary", { name: "Edit workspace" });
    await userEvent.click(within(terminalRow(pane, 1)).getByRole("radio", { name: "Show in FAB" }));
    await userEvent.click(within(pane).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = savedApps(0);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "tab"],
    ]);
    expect(saved[0].terminals[0]).toMatchObject({
      id: "t1",
      name: "api",
      command: "dotnet run",
      cwd: ".",
      env: {},
      placement: "fab",
    });
    expect(saved[0].terminals[1]).toMatchObject({ id: "t2", name: "worker", command: "" });
    first.unmount();

    h.view = view(saved);
    h.states = [];
    h.api.saveWorkspaces.mockClear();
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /worker/ })).toHaveAttribute("aria-selected", "true");
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(
      within(footer).getByRole("button", { name: "Background (1) in this workspace" }),
    ).toBeInTheDocument();
    const fabTrigger = screen.getByRole("button", { name: "Background terminals (1)" });
    await userEvent.click(fabTrigger);
    const fabMenu = await screen.findByRole("menu", { name: "Background terminals" });
    expect(within(fabMenu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "api",
    ]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await userEvent.click(
      within(footer).getByRole("button", { name: "Background (1) in this workspace" }),
    );
    const footerMenu = await screen.findByRole("menu", { name: "Background terminals" });
    expect(within(footerMenu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "api",
    ]);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R6: a terminal returned from the FAB to the tab strip stays a tab after a reload", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("t1", "api", { command: "dotnet run", placement: "fab" }),
          T("t2", "worker"),
        ],
      },
    ]);
    const first = render(<App />);
    await openWorkspace();
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    await userEvent.click(
      within(footer).getByRole("button", { name: "Background (1) in this workspace" }),
    );
    const menu = await screen.findByRole("menu", { name: "Background terminals" });
    await moveToTab(within(menu).getByRole("menuitem", { name: "api — Stopped" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = savedApps(0);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "tab"],
      ["t2", undefined],
    ]);
    expect(saved[0].terminals[0]).toMatchObject({
      id: "t1",
      name: "api",
      command: "dotnet run",
      placement: "tab",
    });
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true"),
    );
    expect(await screen.findByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    first.unmount();

    h.view = view(saved);
    h.states = [];
    h.api.saveWorkspaces.mockClear();
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.getByRole("tab", { name: /api/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /worker/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R6: moving one terminal to the FAB and another back to the tab strip in the same session persists both choices", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("t1", "api", { placement: "fab" }),
          T("t2", "worker"),
          T("t3", "db"),
        ],
      },
    ]);
    const first = render(<App />);
    await openWorkspace();
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    await userEvent.click(
      within(footer).getByRole("button", { name: "Background (1) in this workspace" }),
    );
    let menu = await screen.findByRole("menu", { name: "Background terminals" });
    await moveToTab(within(menu).getByRole("menuitem", { name: "api — Stopped" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    expect(savedApps(0)[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "tab"],
      ["t2", undefined],
      ["t3", undefined],
    ]);

    await userEvent.click(screen.getByRole("tab", { name: /db/ }));
    const tabMenu = await openTabMenu(screen.getByRole("tab", { name: /db/ }));
    await userEvent.click(within(tabMenu).getByRole("menuitem", { name: "Move to FAB" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saved = savedApps(1);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "tab"],
      ["t2", undefined],
      ["t3", "fab"],
    ]);
    await waitFor(() => expect(screen.queryByRole("tab", { name: /db/ })).toBeNull());
    first.unmount();

    h.view = view(saved);
    h.states = [];
    h.api.saveWorkspaces.mockClear();
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.getByRole("tab", { name: /api/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /worker/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /db/ })).toBeNull();
    const footerAfter = screen.getByRole("contentinfo", { name: "Status" });
    await userEvent.click(
      within(footerAfter).getByRole("button", { name: "Background (1) in this workspace" }),
    );
    const menuAfter = await screen.findByRole("menu", { name: "Background terminals" });
    expect(within(menuAfter).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "db",
    ]);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R6: an older workspace file without placement fields loads every terminal in the tab strip without saving or adding placeholders", async () => {
    const legacy = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [T("t1", "api", { command: "dotnet run" }), T("t2", "worker")],
      },
    ]);
    h.view = legacy;
    render(<App />);
    await openWorkspace();

    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /worker/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(legacy.config.apps[0].terminals.every((t) => !("placement" in t))).toBe(true);
    expect(Object.keys(legacy.config.apps[0].terminals[0]).sort()).toEqual([
      "command",
      "cwd",
      "env",
      "id",
      "name",
    ]);
  });
});

describe("Close actions move targeted terminals to the FAB in one save (A2, R7)", () => {
  const closeView = () =>
    view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("t1", "api", { command: "dotnet run", cwd: "src" }),
          T("t2", "worker", { command: "npm run worker" }),
          T("t3", "db", { command: "docker start db" }),
        ],
      },
      {
        id: "a2",
        name: "Docs",
        root: "E:\\b",
        terminals: [T("t9", "mkdocs", { command: "mkdocs serve" })],
      },
    ]);

  it("A2/R7: Close others on a terminal tab saves Show in FAB for every targeted terminal in one write and keeps their hosts and other fields", async () => {
    h.view = closeView();
    h.states = [
      { terminalId: "t1", state: { kind: "running" } },
      { terminalId: "t2", state: { kind: "running" } },
      { terminalId: "t3", state: { kind: "running" } },
    ];
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("tab", { name: /api/ }));
    const host1 = await screen.findByTestId("host-t1");
    const instance1 = host1.dataset.instance;
    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    const host2 = await screen.findByTestId("host-t2");
    const instance2 = host2.dataset.instance;
    await userEvent.click(screen.getByRole("tab", { name: /db/ }));
    const host3 = await screen.findByTestId("host-t3");
    const instance3 = host3.dataset.instance;

    const menu = await openTabMenu(screen.getByRole("tab", { name: /worker/ }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close others" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = savedApps(0);
    expect(saved.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
      ["t3", "fab"],
    ]);
    expect(saved[0].terminals[0]).toEqual({
      ...closeView().config.apps[0].terminals[0],
      placement: "fab",
    });
    expect(saved[0].terminals[2]).toEqual({
      ...closeView().config.apps[0].terminals[2],
      placement: "fab",
    });
    expect(saved[0].terminals[1]).toEqual(closeView().config.apps[0].terminals[1]);
    expect(saved[1]).toEqual(closeView().config.apps[1]);

    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    await waitFor(() => expect(screen.queryByRole("tab", { name: /db/ })).toBeNull());
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /worker/ })).toHaveAttribute("aria-selected", "true");
    expect(host1).toBe(screen.getByTestId("host-t1"));
    expect(host1.dataset.instance).toBe(instance1);
    expect(host1).toHaveAttribute("data-visible", "false");
    expect(host2).toBe(screen.getByTestId("host-t2"));
    expect(host2.dataset.instance).toBe(instance2);
    expect(host2).toHaveAttribute("data-visible", "true");
    expect(host3).toBe(screen.getByTestId("host-t3"));
    expect(host3.dataset.instance).toBe(instance3);
    expect(host3).toHaveAttribute("data-visible", "false");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Background terminals (2)" })).toBeInTheDocument();
  });

  it("A2: if the terminal Close placement save fails, placements stay unchanged and non-terminal Close still behaves as before", async () => {
    h.view = closeView();
    render(<App />);
    await openWorkspace();
    const host = await screen.findByTestId("host-t1");
    const instance = host.dataset.instance;
    h.api.saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("disk full")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("host-t1")).toBe(host);
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "true");
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull());
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(host).toHaveAttribute("data-visible", "true");
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });
});

describe("footer background-terminal link and menu (R8)", () => {
  it("R8: the footer link is scoped to the current workspace, sits beside existing footer controls, closes with Escape or outside click returning focus, and hides in zen", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Shop",
        root: "E:\\q",
        terminals: [T("t1", "api"), T("t2", "worker")],
      },
      {
        id: "a2",
        name: "Docs",
        root: "E:\\b",
        terminals: [T("t3", "mkdocs", { placement: "fab" })],
      },
    ]);
    h.api.gitInfo.mockImplementation(async () => ({
      toplevel: "E:\\b",
      branch: "main",
      detached: false,
      head: "abc1234",
      dirty: false,
      hasUpstream: true,
      ahead: 0,
      behind: 0,
    }));
    render(<App />);
    await openWorkspace("Shop");
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(within(footer).getByRole("button", { name: "Toggle sidebar" })).toBeInTheDocument();
    expect(within(footer).getByText("Tinkerdeck")).toBeInTheDocument();
    expect(within(footer).getByTitle("Tinkerdeck version")).toBeInTheDocument();
    expect(within(footer).queryByRole("button", { name: /in this workspace/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();

    await userEvent.click(screen.getByTitle("E:\\b"));
    await screen.findByRole("button", { name: "Edit Docs" });
    await waitFor(() =>
      expect(within(screen.getByRole("contentinfo", { name: "Status" })).getByRole("button", { name: /main/ })).toBeInTheDocument(),
    );
    const docsFooter = screen.getByRole("contentinfo", { name: "Status" });
    expect(within(docsFooter).getByRole("button", { name: "Toggle sidebar" })).toBeInTheDocument();
    expect(within(docsFooter).getByText("Tinkerdeck")).toBeInTheDocument();
    expect(within(docsFooter).getByTitle("Tinkerdeck version")).toBeInTheDocument();
    const link = within(docsFooter).getByRole("button", {
      name: "Background (1) in this workspace",
    });
    await userEvent.click(link);
    const menu = await screen.findByRole("menu", { name: "Background terminals" });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "mkdocs",
    ]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(link).toHaveFocus();

    await userEvent.click(link);
    await screen.findByRole("menu", { name: "Background terminals" });
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(link).toHaveFocus();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
    expect(document.querySelector("footer")?.closest("[hidden]")).not.toBeNull();
    expect(screen.queryByRole("contentinfo", { name: "Status" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Background (1) in this workspace" }),
    ).toBeNull();
  });

  it("R8/R3: Move to tab in the footer menu restores its tab, selection and host, saves Show In Tab, removes its entry and survives a reload", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [T("t1", "api"), T("t2", "worker", { command: "npm run worker" })],
      },
    ]);
    const first = render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    const host = await screen.findByTestId("host-t2");
    const instance = host.dataset.instance;
    expect(host).toHaveAttribute("data-visible", "true");

    const moveMenu = await openTabMenu(screen.getByRole("tab", { name: /worker/ }));
    await userEvent.click(within(moveMenu).getByRole("menuitem", { name: "Move to FAB" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull());
    expect(host).toBe(screen.getByTestId("host-t2"));
    expect(host).toHaveAttribute("data-visible", "false");

    const footer = screen.getByRole("contentinfo", { name: "Status" });
    const link = within(footer).getByRole("button", {
      name: "Background (1) in this workspace",
    });
    await userEvent.click(link);
    const menu = await screen.findByRole("menu", { name: "Background terminals" });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "worker",
    ]);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    await moveToTab(within(menu).getByRole("menuitem", { name: "worker — Stopped" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saved = savedApps(1);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "tab"],
    ]);
    expect(saved[0].terminals[1]).toMatchObject({
      id: "t2",
      name: "worker",
      command: "npm run worker",
      placement: "tab",
    });
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /worker/ })).toHaveAttribute("aria-selected", "true"),
    );
    expect(host).toBe(screen.getByTestId("host-t2"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "true");
    expect(within(footer).queryByRole("button", { name: /in this workspace/ })).toBeNull();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    first.unmount();

    h.view = view(saved);
    h.states = [];
    h.api.saveWorkspaces.mockClear();
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.getByRole("tab", { name: /worker/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });
});

describe("background terminal status icons in the window (R9, A1)", () => {
  it("R9/A1: both background menus show the live status icon for each entry and never claim Requires user input without a pending prompt", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("t1", "api"),
          T("t3", "db", { placement: "fab" }),
          T("t4", "cache", { placement: "fab" }),
          T("t5", "queue", { placement: "fab" }),
          T("t6", "unknown", { placement: "fab" }),
        ],
      },
    ]);
    h.states = [
      { terminalId: "t3", state: { kind: "running" } },
      { terminalId: "t4", state: { kind: "exited", code: 0 } },
      { terminalId: "t5", state: { kind: "failedToStart", reason: "no shell" } },
    ];
    render(<App />);
    await openWorkspace("Qonsol");
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    const link = within(footer).getByRole("button", {
      name: "Background (4) in this workspace",
    });

    for (const trigger of [link, screen.getByRole("button", { name: "Background terminals (4)" })]) {
      await userEvent.click(trigger);
      const menu = await screen.findByRole("menu", { name: "Background terminals" });
      const icon = (name: string, label: string) =>
        within(within(menu).getByRole("menuitem", { name })).getByRole("img", { name: label });
      expect(icon("db — Working", "Working")).toHaveAttribute("data-status", "working");
      expect(icon("cache — Finished", "Finished")).toHaveAttribute("data-status", "finished");
      expect(icon("queue — Error", "Error")).toHaveAttribute("data-status", "error");
      expect(icon("unknown — Stopped", "Stopped")).toHaveAttribute("data-status", "stopped");
      expect(within(menu).queryByRole("img", { name: "Requires user input" })).toBeNull();
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(trigger).toHaveFocus();
    }
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });
});

describe("revision 4 placement failure and selection guarantees (R14, R15)", () => {
  it("R14: a failed Move to FAB keeps the terminal's tab selected, reports the failure and leaves the FAB menus empty", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [T("t1", "api", { command: "dotnet run" }), T("t2", "worker")],
      },
    ]);
    render(<App />);
    await openWorkspace();
    const host = await screen.findByTestId("host-t1");
    expect(host).toHaveAttribute("data-visible", "true");
    h.api.saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));

    const menu = await openTabMenu(tab(/api/));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Move to FAB" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("disk full")).toBeInTheDocument();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(host).toHaveAttribute("data-visible", "true");
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R14: a failed restore from the background menu leaves the terminal in the FAB and in both menus, reports the failure and keeps the selection", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("t1", "api"),
          T("t2", "worker", { command: "npm run worker", placement: "fab" }),
        ],
      },
    ]);
    render(<App />);
    await openWorkspace();
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    h.api.saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));

    const fabMenu = await openBackgroundMenu("Background terminals (1)");
    await moveToTab(within(fabMenu).getByRole("menuitem", { name: "worker — Stopped" }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("disk full")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();
    expect(
      within(footer).getByRole("button", { name: "Background (1) in this workspace" }),
    ).toBeInTheDocument();

    const footerMenu = await openBackgroundMenu("Background (1) in this workspace");
    expect(within(footerMenu).getByRole("menuitem", { name: "worker — Stopped" })).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R15: a saved session whose selected tab became a FAB terminal restores the first Show In Tab terminal instead", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("t1", "api", { placement: "fab" }),
          T("t2", "worker"),
          T("t3", "db"),
        ],
      },
    ]);
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "t1" }));

    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });

    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(tab(/worker/)).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByTestId("host-t2")).toHaveAttribute("data-visible", "true");
    expect(document.querySelector('[data-testid="host-t1"][data-visible="true"]')).toBeNull();
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R15: a workspace with zero terminals shows the existing empty state and no background link", async () => {
    h.view = view([{ id: "a1", name: "Empty", root: "E:\\e", terminals: [] }]);
    render(<App />);
    await openWorkspace("Empty");

    expect(screen.getByText("This workspace has no terminals.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();
  });

  it("R15: the sidebar keeps listing a terminal in the same place after it moves to the FAB, and choosing it restores its tab and host", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("t1", "api", { command: "dotnet run" }),
          T("t2", "worker"),
          T("t3", "db"),
        ],
      },
    ]);
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    const nav = screen.getByRole("navigation", { name: "Workspaces" });
    const listed = () =>
      within(nav)
        .getAllByRole("button")
        .map((b) => b.textContent?.trim() ?? "")
        .filter((name) => ["api", "worker", "db"].includes(name));
    expect(listed()).toEqual(["api", "worker", "db"]);
    const host = await screen.findByTestId("host-t1");
    const instance = host.dataset.instance;

    await userEvent.click(
      within(await openTabMenu(tab(/api/))).getByRole("menuitem", { name: "Move to FAB" }),
    );
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    expect(listed()).toEqual(["api", "worker", "db"]);
    expect(host).toHaveAttribute("data-visible", "false");

    await userEvent.click(within(nav).getByRole("button", { name: /api/ }));

    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saved = h.api.saveWorkspaces.mock.calls[1][0] as AppDef[];
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "tab"],
      ["t2", undefined],
      ["t3", undefined],
    ]);
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true"),
    );
    expect(await screen.findByTestId("host-t1")).toBe(host);
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R15: a workspace whose terminals are all in the FAB opens with no tab or FAB terminal displayed while both menus list them", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("t1", "api", { placement: "fab", command: "dotnet run" }),
          T("t2", "worker", { placement: "fab" }),
        ],
      },
    ]);
    render(<App />);
    await openWorkspace();

    expect(screen.queryByRole("tab", { name: /api|worker/ })).toBeNull();
    expect(screen.queryByRole("tab", { selected: true })).toBeNull();
    expect(document.querySelector('[data-testid^="host-"][data-visible="true"]')).toBeNull();
    expect(screen.getByRole("button", { name: "Background terminals (2)" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("contentinfo", { name: "Status" })).getByRole("button", {
        name: "Background (2) in this workspace",
      }),
    ).toBeInTheDocument();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });
});
