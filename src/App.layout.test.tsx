import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown,
  states: [] as unknown[],
  repo: null as unknown,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("./api/tauri", () => {
  const names = [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings", "gitSwitch", "gitFetch", "gitPull", "gitPush", "gitSync",
  ];
  for (const n of names) h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitLog", "gitCommitFiles"])
    h.api[n] = vi.fn(async () => []);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (p: string[]) => p.map(() => true));
  h.api.gitInfo = vi.fn(async () => h.repo);
  h.api.listShells = vi.fn(async () => [
    { id: "powershell.exe", name: "Windows PowerShell", path: "a" },
    { id: "pwsh.exe", name: "PowerShell 7", path: "b" },
  ]);
  return {
    api: h.api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    pickFolder: vi.fn(async () => null),
    errorText: (e: unknown) => String(e),
  };
});

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({ terminalId, visible }: { terminalId: string; visible: boolean }) => (
    <div data-testid={`host-${terminalId}`} data-visible={String(visible)} />
  ),
}));

// The Files explorer reads one level per root; a quiet empty listing keeps these suites as they were (A3).
vi.mock("./api/explorer", () => ({
  explorerApi: {
    list: vi.fn(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false })),
    drives: vi.fn(async () => []),
    home: vi.fn(async () => null),
  },
}));

vi.mock("./api/editor", () => {
  for (const n of ["list", "open", "newDoc", "load", "snapshot", "save", "close", "restore", "discard", "takePending", "touch", "pickOpenPaths", "pickSavePath", "readBytes"])
    h.ed[n] = vi.fn();
  h.ed.onOpen = vi.fn(async () => () => {});
  return { editorApi: h.ed };
});

vi.mock("./features/editor/CodeSurface", () => ({
  default: ({ value }: { value: string }) => <div data-testid="surface">{value}</div>,
}));

import { App } from "./App";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const view = (apps = [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "web")] }]): ConfigView => ({
  config: { version: 1, theme: "dark", shell: "powershell.exe", lastRunning: [], apps },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});
const repo = (o: object = {}) => ({
  toplevel: "E:\\q", branch: "main", detached: false, head: "abc1234", dirty: false, hasUpstream: true, ahead: 0, behind: 0, ...o,
});

async function openApp(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

async function expandGit() {
  await userEvent.click(await screen.findByRole("button", { name: "Git" }));
  return screen.findByRole("region", { name: "Git" }, { timeout: 5000 });
}

beforeEach(() => {
  Object.values(h.api).forEach((f) => f.mockClear());
  for (const f of Object.values(h.ed)) f.mockReset();
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.load.mockImplementation(async (id: string) => ({
    id, path: `C:/tmp/${id}.ts`, title: `${id}.ts`, content: "alpha", dirty: false, eol: "lf", encoding: "utf-8",
  }));
  h.view = view();
  h.states = [];
  h.repo = null;
  localStorage.clear();
});

describe("Palette and remembered layout", () => {
  it("R6: the footer toggle and Ctrl+B keep the sidebar and footer in step, and the footer stays while tools are hidden", async () => {
    h.repo = repo();
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const toggle = () => screen.getByRole("button", { name: "Toggle sidebar" });
    expect(toggle()).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(toggle());
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    expect(toggle()).toHaveAttribute("aria-pressed", "true");

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(toggle()).toHaveAttribute("aria-pressed", "false");

    await openApp();
    await expandGit();
    expect(screen.getByRole("button", { name: "Fetch" })).toBeInTheDocument();
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Git" }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Fetch" })).toBeNull());
    expect(screen.getByRole("contentinfo", { name: "Status" })).toBeInTheDocument();
  }, 15000);

  it("R7: the palette lists app-level commands and shows an empty result when a query matches none", async () => {
    h.repo = repo();
    render(<App />);
    await openApp();
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    for (const name of [/Toggle sidebar/, /Reset layout/, /Edit workspace/, /Open console/]) {
      expect(within(dialog).getByRole("button", { name })).toBeInTheDocument();
    }
    await userEvent.type(within(dialog).getByLabelText("Search commands"), "no-such-command");
    expect(within(dialog).getByText("No commands match.")).toBeInTheDocument();
  });

  it("R8: Reset layout returns the calm default without stopping a running terminal", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    h.states = [{ terminalId: "t1", appId: "a1", state: { kind: "running" } }];
    render(<App />);
    await openApp();
    await userEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    await expandGit();
    expect(await screen.findByRole("region", { name: "Git" }, { timeout: 5000 })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.click(within(dialog).getByRole("button", { name: /Reset layout/ }));

    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle sidebar" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Consoles" })).toBeNull();
    expect(screen.getByTestId("host-console-a1:1")).toHaveAttribute("data-visible", "false");
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    expect(screen.getByRole("button", { name: "Git" })).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("A2: closing the Git tab keeps an in-progress commit message when the Git button reopens it", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    render(<App />);
    await openApp();
    await expandGit();
    const box = await screen.findByLabelText("Commit message");
    await userEvent.type(box, "wip: keep me");
    expect(box).toHaveValue("wip: keep me");

    fireEvent.contextMenu(screen.getByRole("tab", { name: "Git" }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Git" })).toBeNull());
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();

    await expandGit();
    expect(await screen.findByLabelText("Commit message")).toHaveValue("wip: keep me");
  });

  it("R3/R5: closing the Git tab with its tab menu hides the Git region and leaves the tab strip usable", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    render(<App />);
    await openApp();
    await expandGit();

    fireEvent.contextMenu(screen.getByRole("tab", { name: "Git" }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Git" })).toBeNull());
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(screen.getByRole("tab", { name: /api/ })).toBeInTheDocument();
  });

  it("R8: a console that is the only workspace cannot be hidden, so Reset layout leaves it on screen", async () => {
    h.view = view([{ id: "a1", name: "Empty", root: "C:\\e", terminals: [] }]);
    render(<App />);
    await openApp("Empty");
    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    const hideConsole = within(dialog).getByRole("button", { name: /Hide console/ });
    expect(hideConsole).toBeDisabled();
    expect(hideConsole).toHaveTextContent("Only workspace");
    await userEvent.click(within(dialog).getByRole("button", { name: /Reset layout/ }));
    expect(screen.getByTestId("host-console-a1:1")).toHaveAttribute("data-visible", "true");
    expect(screen.getByRole("complementary", { name: "Consoles" })).toBeInTheDocument();
  });

  it("R8: Reset layout leaves banners without a Dismiss action on screen", async () => {
    h.view = {
      ...view(),
      status: { locked: true, permanent: false, message: "Config problem", path: "C:\\cfg.json" },
      jobWarning: "A job could not be cleaned up",
    };
    render(<App />);
    await screen.findByText(/Config problem/);
    expect(screen.getByText("A job could not be cleaned up")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.click(within(dialog).getByRole("button", { name: /Reset layout/ }));

    expect(screen.getByText(/Config problem/)).toBeInTheDocument();
    expect(screen.getByText("A job could not be cleaned up")).toBeInTheDocument();
  });

  it("R8: Reset layout does not close an app edit form or discard its unsaved input", async () => {
    render(<App />);
    await openApp();
    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    const nameInput = await screen.findByLabelText("Workspace name");
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "Renamed");

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.click(within(dialog).getByRole("button", { name: /Reset layout/ }));

    expect(screen.getByRole("complementary", { name: "Edit workspace" })).toBeInTheDocument();
    expect(screen.getByLabelText("Workspace name")).toHaveValue("Renamed");
  });

  it("R9: the sidebar state survives a restart and a corrupt saved value falls back to the calm default", async () => {
    const first = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    first.unmount();

    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle sidebar" })).toHaveAttribute("aria-pressed", "true");
  });

  it("R9: an unreadable saved layout does not stop the app and starts expanded", async () => {
    localStorage.setItem("td.sidebarCollapsed", "\u0000not-a-flag");
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle sidebar" })).toHaveAttribute("aria-pressed", "false");
  });

  it("R3: a console selected at close is restored as a fresh console session without old output", async () => {
    h.repo = repo();
    const first = render(<App />);
    await openApp();
    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    expect(screen.getByTestId("host-console-a1:1")).toHaveAttribute("data-visible", "true");
    first.unmount();
    h.api.startTerminal.mockClear();

    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    expect(screen.getByRole("tab", { name: /Console/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("host-console-a1:1")).toHaveAttribute("data-visible", "true");
    expect(h.api.startTerminal).toHaveBeenCalledTimes(1);
  });

  it("R9: a dialog, branch menu, theme finder, edit form and banner open at close are not reopened on restart", async () => {
    h.repo = repo();
    const first = render(<App />);
    await openApp();
    await expandGit();

    await userEvent.click(screen.getByRole("button", { name: /Switch branch, current main/ }));
    expect(await screen.findByRole("dialog", { name: "Switch branch" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Settings" }));
    const settings = await screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
    await userEvent.click(within(settings).getByRole("button", { name: /Find more themes/ }));
    expect(await screen.findByRole("dialog", { name: "Find themes" }, { timeout: 5000 })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    expect(await screen.findByRole("complementary", { name: "Edit workspace" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Check for updates" }));
    expect(await screen.findByText(/You have the latest version/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Help" }));
    expect(await screen.findByRole("dialog", { name: "Help" }, { timeout: 5000 })).toBeInTheDocument();

    first.unmount();
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });

    expect(screen.queryByRole("dialog", { name: "Switch branch" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Find themes" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Help" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Edit workspace" })).toBeNull();
    expect(screen.queryByText(/You have the latest version/)).toBeNull();
  }, 20000);

  it("R9: a newly created app opens in the calm default instead of carrying the previous app's git drawer", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    render(<App />);
    await openApp();
    await expandGit();
    expect(await screen.findByRole("region", { name: "Git" }, { timeout: 5000 })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "+ Workspace" }));
    const pane = await screen.findByRole("complementary", { name: "Add workspace" });
    await userEvent.type(within(pane).getByLabelText("Workspace name"), "Fresh");
    await userEvent.type(within(pane).getByLabelText("Root folder"), "C:\\fresh");
    await userEvent.click(within(pane).getByRole("button", { name: "+ Add a terminal" }));
    await userEvent.click(within(pane).getByRole("button", { name: "Save" }));

    await screen.findByRole("button", { name: "Edit Fresh" });
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Consoles" })).toBeNull();
    fireEvent.focus(window); // refresh git state for the new app now rather than on the next poll
    expect(await screen.findByRole("button", { name: "Git" })).toBeInTheDocument();
    // The new app opens on its first terminal, not the app it was created from.
    const visible = document.querySelectorAll('[data-testid^="host-"][data-visible="true"]');
    expect(visible).toHaveLength(1);
    expect(visible[0]).not.toBe(screen.queryByTestId("host-t1"));
  });

  it("A2: opening an app reads no saved drawer or console state and writes only sidebar and session-selection keys", async () => {
    h.repo = repo({ dirty: true });
    localStorage.setItem("td.sidebarCollapsed", "0");
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Consoles" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Toggle sidebar" }));
    expect(localStorage.getItem("td.sidebarCollapsed")).toBe("1");
    expect(Object.keys(localStorage).sort()).toEqual([
      "td.session.tabs",
      "td.session.view",
      "td.session.workspace",
      "td.sidebarCollapsed",
    ]);
    expect(localStorage.getItem("td.session.view")).toBe("app");
    expect(localStorage.getItem("td.session.workspace")).toBe("a1");
    expect(JSON.parse(localStorage.getItem("td.session.tabs") ?? "null")).toEqual({ a1: "t1" });
  });
});

const zenKey = () => fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
const enterZen = async () => {
  zenKey();
  return screen.findByRole("region", { name: "Running terminals" });
};
const chromeHidden = () => {
  expect(screen.queryByRole("button", { name: "Utilities" })).toBeNull();
  expect(screen.queryByRole("navigation", { name: /Workspaces/ })).toBeNull();
  expect(screen.queryByRole("contentinfo", { name: "Status" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Switch branch, current/ })).toBeNull();
};
const chromeShown = () => {
  expect(screen.getByRole("button", { name: "Utilities" })).toBeInTheDocument();
  expect(screen.getByRole("navigation", { name: /Workspaces/ })).toBeInTheDocument();
  expect(screen.getByRole("contentinfo", { name: "Status" })).toBeInTheDocument();
};

describe("Zen mode layout (R1-R5, A1, A2, A4)", () => {
  it("R1/A1: zen hides the four chrome regions together and keeps the same work mounted and visible", async () => {
    h.repo = repo();
    h.states = [{ terminalId: "t1", appId: "a1", state: { kind: "running" } }];
    render(<App />);
    await openApp();
    await screen.findByRole("button", { name: /main/ });
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");

    await enterZen();
    chromeHidden();
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    expect(screen.queryByRole("button", { name: "Edit Qonsol" })).toBeNull();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();

    zenKey();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull());
    chromeShown();
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
  });

  it("R1: zen keeps an active Console visible instead of switching to a terminal", async () => {
    h.repo = repo();
    render(<App />);
    await openApp();
    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));

    await enterZen();
    chromeHidden();
    expect(screen.getByTestId("host-console-a1:1")).toHaveAttribute("data-visible", "true");
  });

  it("R1: zen keeps an active editor visible and usable instead of switching to a terminal", async () => {
    h.ed.list.mockResolvedValue({
      open: [{ id: "e1", path: "C:/tmp/a.ts", title: "a.ts", dirty: false, eol: "lf", encoding: "utf-8" }],
      bin: [],
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Editor" }));
    expect(await screen.findByTestId("surface")).toHaveTextContent("alpha");

    await enterZen();
    chromeHidden();
    expect(screen.getByTestId("surface")).toHaveTextContent("alpha");
    expect(screen.getByRole("toolbar", { name: "Editor actions" })).toBeInTheDocument();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R1/R3: with no repository the missing git bar leaves no gap and an empty taskbar still shows its empty state", async () => {
    render(<App />);
    await openApp();

    const region = await enterZen();
    chromeHidden();
    expect(within(region).getByText("No running terminals")).toBeInTheDocument();
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
  });

  it("R2/A4: with an empty taskbar the visible Start menu stays reachable and holds the Exit zen command", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await enterZen();

    const start = screen.getByRole("button", { name: /Start menu/ });
    await userEvent.click(start);
    const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    expect(within(dialog).getByRole("button", { name: /Exit zen mode/ })).toHaveTextContent("Ctrl+Alt+Z");
    await userEvent.click(within(dialog).getByRole("button", { name: /Exit zen mode/ }));

    await waitFor(() => expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull());
    chromeShown();
  });

  it("R2: pressing the zen shortcut twice quickly ends in the normal layout, not a half-toggled state", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    zenKey();
    zenKey();

    await waitFor(() => expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull());
    chromeShown();
  });

  it("R3: lists terminals of workspaces other than the one on screen and switches to the chosen one", async () => {
    h.view = {
      ...view([
        { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
        { id: "a2", name: "Beta", root: "E:\\b", terminals: [T("b1", "api")] },
      ]),
    };
    h.states = [
      { terminalId: "t1", appId: "a1", state: { kind: "running" } },
      { terminalId: "b1", appId: "a2", state: { kind: "running" } },
    ];
    render(<App />);
    await openApp("Qonsol");
    await waitFor(() => expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true"));
    const previousHost = screen.getByTestId("host-t1");

    const region = await enterZen();
    expect(within(region).getByRole("group", { name: "Qonsol: 1 running" })).toBeInTheDocument();
    expect(within(region).getByRole("group", { name: "Beta: 1 running" })).toBeInTheDocument();
    await userEvent.click(within(region).getByRole("button", { name: "Beta: api, Running" }));

    await waitFor(() => expect(screen.getByTestId("host-b1")).toHaveAttribute("data-visible", "true"));
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    // The previously running terminal stays mounted (hidden, not unmounted or restarted), with
    // exactly one host per terminal, so switching entries neither disturbs nor duplicates work (R3).
    expect(screen.getByTestId("host-t1")).toBe(previousHost);
    expect(screen.getAllByTestId("host-t1")).toHaveLength(1);
    expect(screen.getAllByTestId("host-b1")).toHaveLength(1);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R3: with no workspace open the empty taskbar is shown instead of a blank or blocking canvas", async () => {
    h.view = view([]);
    render(<App />);
    await screen.findByText(/No workspaces yet/);

    const region = await enterZen();
    expect(within(region).getByRole("status")).toHaveTextContent("No running terminals");
    expect(within(region).getByRole("button", { name: /Start menu/ })).toBeInTheDocument();
    expect(screen.getByText(/No workspaces yet/)).toBeInTheDocument();
  });

  it("R4: the start menu lists the same commands as the non-zen palette at that moment", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    let dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    const before = within(dialog)
      .getAllByRole("button")
      .map((b) => b.textContent ?? "")
      .filter((t) => !/zen mode/.test(t))
      .sort();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull());

    await enterZen();
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    const rows = within(dialog).getAllByRole("button");
    const during = rows
      .map((b) => b.textContent ?? "")
      .filter((t) => !/zen mode/.test(t))
      .sort();
    expect(during).toEqual(before);
    expect(within(dialog).getAllByRole("button", { name: /zen mode/ })).toHaveLength(1);
  });

  it("R4: choosing a command from the zen start menu closes it and runs that command", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await enterZen();

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.click(within(dialog).getByRole("button", { name: /^Help/ }));

    expect(await screen.findByRole("dialog", { name: "Help" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Command palette" })).toBeNull();
  });

  it("R4: with no workspace open a query that matches nothing shows an empty message", async () => {
    h.view = view([]);
    render(<App />);
    await screen.findByText(/No workspaces yet/);
    await enterZen();

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    await userEvent.type(within(dialog).getByLabelText("Search commands"), "zzzzzz");
    expect(within(dialog).getByText("No commands match.")).toBeInTheDocument();
  });

  it("R5: toggling zen changes only what the window renders, never the window itself", async () => {
    h.repo = repo();
    render(<App />);
    await openApp();
    const host = screen.getByTestId("host-t1");
    const width = window.innerWidth;
    const height = window.innerHeight;
    const x = window.screenX;
    const y = window.screenY;
    const starts = h.api.startTerminal.mock.calls.length;
    const stops = h.api.stopTerminal.mock.calls.length;

    await enterZen();
    zenKey();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull());

    expect(screen.getByTestId("host-t1")).toBe(host);
    expect(window.innerWidth).toBe(width);
    expect(window.innerHeight).toBe(height);
    expect(window.screenX).toBe(x);
    expect(window.screenY).toBe(y);
    expect(h.api.startTerminal.mock.calls.length).toBe(starts);
    expect(h.api.stopTerminal.mock.calls.length).toBe(stops);
  });

  it("A2: zen starts off, is never saved, and a restart shows the normal layout again", async () => {
    const first = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await enterZen();
    zenKey();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull());
    expect(Object.keys(localStorage)).toEqual([]);
    first.unmount();

    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull();
    chromeShown();
  });

  it("R13: closing while zen is on and reopening starts in the normal layout with no zen setting saved", async () => {
    const first = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await enterZen();
    expect(screen.getByRole("region", { name: "Running terminals" })).toBeInTheDocument();

    // Close the app with zen still on; nothing about it may be stored.
    first.unmount();
    expect(Object.keys(localStorage).filter((key) => /zen/i.test(key))).toEqual([]);

    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull();
    chromeShown();
    expect(Object.keys(localStorage).filter((key) => /zen/i.test(key))).toEqual([]);
  });
});
