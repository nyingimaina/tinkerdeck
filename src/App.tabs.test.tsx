import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  clip: { copyText: vi.fn(async () => true) },
  selectCalls: [] as Array<{ appId: string; terminalId: string }>,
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

vi.mock("./features/explorer/clipboard", () => ({ copyText: h.clip.copyText }));
vi.mock("./features/editor/CodeSurface", () => ({
  default: ({
    docId,
    value,
    onChange,
  }: {
    docId: string;
    value: string;
    onChange: (id: string, text: string) => void;
  }) => (
    <div>
      <div data-testid="surface">{value}</div>
      <textarea
        data-testid="surface-editor"
        aria-label="surface editor"
        value={value}
        onChange={(e) => onChange(docId, e.target.value)}
      />
    </div>
  ),
}));
vi.mock("./state/useLauncher", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./state/useLauncher")>();
  return {
    useLauncher: () => {
      const launcher = actual.useLauncher();
      return {
        ...launcher,
        selectTerminal: (appId: string, terminalId: string) => {
          h.selectCalls.push({ appId, terminalId });
          launcher.selectTerminal(appId, terminalId);
        },
      };
    },
  };
});

import { App } from "./App";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const baseView = (over: Partial<ConfigView["config"]> = {}): ConfigView => ({
  config: {
    version: 1,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "worker")] }],
    ...over,
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

const entry = (id: string, path: string, title = id, dirty = false) => ({
  id,
  path,
  title,
  dirty,
  eol: "lf",
  encoding: "utf-8",
});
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

async function expandWorkspace(name = "Qonsol") {
  await userEvent.click(within(tree()).getByRole("button", { name: `Expand ${name}` }));
}

const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const tabNode = (value: string) =>
  document.querySelector<HTMLElement>(`[role="tab"][data-value="${value}"]`);
const tree = () => screen.getByRole("navigation", { name: "Workspaces" });
const treeTerminal = (name: string) => within(tree()).getByRole("button", { name: new RegExp(name) });
const treeDot = (name: string) => treeTerminal(name).querySelector("[data-kind]");
const menu = () => screen.getByRole("menu", { name: "Tab actions" });
const menuItem = (name: string | RegExp) => within(menu()).getByRole("menuitem", { name });

async function openTabMenu(el: Element) {
  fireEvent.contextMenu(el, { clientX: 12, clientY: 12 });
  return screen.findByRole("menu", { name: "Tab actions" });
}

beforeEach(() => {
  h.view = baseView();
  h.states = [];
  h.stateCb = null;
  h.seq = 0;
  for (const fn of Object.values(h.api)) fn.mockClear();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  for (const fn of Object.values(h.ex)) fn.mockReset();
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  h.clip.copyText.mockClear();
  h.selectCalls = [];
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.load.mockImplementation(async (id: string) => doc(id, `E:\\q\\${id}.txt`));
  h.ed.save.mockImplementation(async (id: string, content: string, path: string | null) => {
    const known: Record<string, [string, string]> = {
      e1: ["E:\\q\\a.txt", "a.txt"],
      e2: ["E:\\q\\b.md", "b.md"],
      e3: ["E:\\q\\c.txt", "c.txt"],
    };
    const [fallbackPath, title] = known[id] ?? [`E:\\q\\${id}.txt`, id];
    return doc(id, path ?? fallbackPath, title, content, false);
  });
  h.ed.close.mockResolvedValue(undefined);
  h.ed.pickSavePath.mockResolvedValue(null);
  h.api.getConfig.mockImplementation(async () => h.view);
  h.api.terminalStates.mockImplementation(async () => h.states);
  localStorage.clear();
  document.documentElement.dataset.theme = "";
});

describe("Console group tab close and session marks (R1, R2, A1, A2)", () => {
  it("R1/A1: choosing x removes the Console tab without stopping or prompting, keeps its host and reopens with Reopen Console", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(tab(/Console/));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    act(() => h.stateCb?.({ terminalId: "console-a1:1", state: { kind: "running" } }));
    const host = await screen.findByTestId("host-console-a1:1");
    const instance = host.dataset.instance;
    expect(host).toHaveAttribute("data-visible", "true");

    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));

    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(host).toBe(screen.getByTestId("host-console-a1:1"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "false");
    expect(h.api.startTerminal).toHaveBeenCalledTimes(1);

    h.api.startTerminal.mockClear();
    await openTabMenu(tab(/api/));
    expect(menuItem("Reopen Console")).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(menuItem("Reopen Console"));

    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    expect(host).toBe(screen.getByTestId("host-console-a1:1"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "true");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R1: removing the Console tab in a workspace with no consoles removes it and shows the no-terminals empty state", async () => {
    h.view = baseView({
      apps: [{ id: "a1", name: "Empty", root: "E:\\e", terminals: [] }],
    });
    render(<App />);
    await openWorkspace("Empty");
    expect(screen.getByText("This workspace has no terminals.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));

    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(screen.getByText("This workspace has no terminals.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a terminal" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { selected: true })).toBeNull();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(screen.queryByTestId(/host-console/)).toBeNull();
  });

  it("R1: choosing x when the Console tab is the only open tab shows the No tabs open note with Reopen Console", async () => {
    h.view = baseView({
      apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] }],
    });
    render(<App />);
    await openWorkspace();

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    act(() => h.stateCb?.({ terminalId: "console-a1:1", state: { kind: "running" } }));
    const host = await screen.findByTestId("host-console-a1:1");
    const instance = host.dataset.instance;

    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));

    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reopen Console" })).toBeInTheDocument();
    expect(screen.queryByText("This workspace has no terminals.")).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
    const savedClose = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(savedClose[0].terminals.map((t) => [t.id, t.placement])).toEqual([["t1", "fab"]]);

    h.api.startTerminal.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Reopen Console" }));

    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText("No tabs open")).toBeNull();
    expect(host).toBe(screen.getByTestId("host-console-a1:1"));
    expect(host.dataset.instance).toBe(instance);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("A2: reopening a workspace after moving its selected terminal tab to the FAB selects a visible terminal, not the FAB one", async () => {
    h.view = baseView({
      apps: [
        { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "worker")] },
        { id: "a2", name: "Other", root: "E:\\o", terminals: [T("t9", "run")] },
      ],
    });
    render(<App />);
    await openWorkspace("Qonsol");
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(tab(/worker/)).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByTitle("E:\\o"));
    await screen.findByRole("button", { name: "Edit Other" });
    expect(tab(/run/)).toHaveAttribute("aria-selected", "true");
    h.selectCalls = [];
    await userEvent.click(screen.getByTitle("E:\\q"));
    await screen.findByRole("button", { name: "Edit Qonsol" });

    expect(h.selectCalls).toContainEqual({ appId: "a1", terminalId: "t2" });
    expect(h.selectCalls).not.toContainEqual({ appId: "a1", terminalId: "t1" });
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(tab(/worker/)).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
    const savedReopen = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(savedReopen[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
    ]);
  });

  it("R1: the ConsoleNav Hide console button stays a panel-only hide and leaves the Console tab in the strip", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(tab(/Console/));
    expect(await screen.findByRole("complementary", { name: "Consoles" })).toBeInTheDocument();
    const host = screen.getByTestId("host-console-a1:1");

    await userEvent.click(screen.getByRole("button", { name: "Hide console" }));

    expect(screen.queryByRole("complementary", { name: "Consoles" })).toBeNull();
    expect(tab(/Console/)).toBeInTheDocument();
    expect(screen.getByTestId("host-console-a1:1")).toBe(host);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R1/A2: Close all on the Console menu removes the group tab, moves terminals to the FAB and closes editors without stopping any shell", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\a.txt", "a.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\a.txt", "a.txt"));
    render(<App />);
    await openWorkspace();
    await userEvent.click(tab(/Console/));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    const host = await screen.findByTestId("host-console-a1:1");
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();

    await openTabMenu(screen.getByRole("tab", { name: /Console/ }));
    expect(menuItem("Reopen Console")).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(menuItem("Close all"));

    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    await waitFor(() => expect(h.ed.close).toHaveBeenCalledWith("e1"));
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
    const savedCloseAll = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(savedCloseAll[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "fab"],
    ]);
    expect(screen.getByTestId("host-console-a1:1")).toBe(host);
  });
});

describe("shared tab close control (R2)", () => {
  it("R2: editor, terminal and Console tabs all use the drawn close control; closing hides/closes without selecting or stopping", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\a.txt", "a.txt", true)], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\a.txt", "a.txt", "text", true));
    render(<App />);
    await openWorkspace();
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();

    for (const name of ["Close api", "Close worker", "Close Console", "Close a.txt"]) {
      const button = screen.getByRole("button", { name });
      expect(button.querySelector("svg path")).not.toBeNull();
      expect(button).not.toHaveTextContent("×");
    }

    await userEvent.click(screen.getByRole("button", { name: "Close worker" }));
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Close a.txt" }));
    await waitFor(() => expect(h.ed.close).toHaveBeenCalledWith("e1"));
    expect(screen.queryByRole("tab", { name: /a\.txt/ })).toBeNull();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
    const savedCloseControl = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(savedCloseControl[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "fab"],
    ]);
  });
});

describe("tab context menus (R3, R4, A1, A3)", () => {
  it("R3/R4: right-click opens the right menu for each kind without changing selection; kind overrides stay isolated", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\notes.md", "notes.md", false)], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\notes.md", "notes.md"));
    render(<App />);
    await openWorkspace();
    expect(await screen.findByRole("tab", { name: /notes\.md/ })).toBeInTheDocument();

    const terminalMenu = await openTabMenu(tab(/worker/));
    expect(within(terminalMenu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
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
    expect(within(terminalMenu).getByRole("menuitem", { name: "Reopen Console" })).not.toHaveAttribute("aria-disabled", "true");
    expect(tabNode("t1")).toHaveAttribute("aria-selected", "true");
    expect(tabNode("t2")).toHaveAttribute("aria-selected", "false");
    await userEvent.keyboard("{Escape}");

    const consoleMenu = await openTabMenu(tab(/Console/));
    expect(within(consoleMenu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Copy tab name",
      "Hide console",
      "Close others",
      "Close all",
      "Close to the left",
      "Close to the right",
      "Reopen Console",
      "New console",
    ]);
    expect(within(consoleMenu).getByRole("menuitem", { name: "Reopen Console" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");

    const editorMenu = await openTabMenu(tab(/notes\.md/));
    expect(within(editorMenu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Copy tab name",
      "Close",
      "Close others",
      "Close all",
      "Close to the left",
      "Close to the right",
      "Reopen Console",
      "Save",
      "Save as...",
      "Refresh",
      "Show preview",
      "Copy path",
      "Copy relative path",
      "Reveal in File Explorer",
    ]);
    expect(within(editorMenu).getByRole("menuitem", { name: "Save" })).toHaveAttribute("aria-disabled", "true");
    expect(within(editorMenu).getByRole("menuitem", { name: "Close" })).toBeInTheDocument();
    expect(within(editorMenu).getByRole("menuitem", { name: "Reopen Console" })).not.toHaveAttribute("aria-disabled", "true");
    expect(tabNode("t1")).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Escape}");

    const browserMenu = await openTabMenu(tab("Browser"));
    expect(within(browserMenu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Copy tab name",
      "Close",
      "Close others",
      "Close all",
      "Close to the left",
      "Close to the right",
      "Reopen Console",
      "Refresh",
    ]);
    await userEvent.keyboard("{Escape}");
  });

  it("R3: Console menu New console adds a console and Hide console (shared Close) removes the group tab without stopping shells", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(tab(/Console/));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    const firstHost = await screen.findByTestId("host-console-a1:1");

    await openTabMenu(tab(/Console/));
    await userEvent.click(menuItem("New console"));
    await waitFor(() => expect(screen.getByTestId("host-console-a1:2")).toBeInTheDocument());
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:2"));

    h.api.stopTerminal.mockClear();
    await openTabMenu(tab(/Console/));
    await userEvent.click(menuItem("Hide console"));
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(screen.getByTestId("host-console-a1:1")).toBe(firstHost);
    expect(screen.getByTestId("host-console-a1:2")).toBeInTheDocument();
  });

  it("R3: terminal Start/Stop/Restart reflect that tab's state and act on the right-clicked tab, not the selected one", async () => {
    h.view = baseView({
      apps: [
        {
          id: "a1",
          name: "Qonsol",
          root: "E:\\q",
          terminals: [T("t1", "api"), T("t2", "worker"), T("t3", "starting")],
        },
      ],
    });
    h.states = [
      { terminalId: "t2", state: { kind: "running" } },
      { terminalId: "t3", state: { kind: "starting" } },
    ];
    render(<App />);
    await openWorkspace();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    await openTabMenu(tab(/worker/));
    expect(menuItem("Start")).toHaveAttribute("aria-disabled", "true");
    expect(menuItem("Stop")).not.toHaveAttribute("aria-disabled", "true");
    expect(menuItem("Restart")).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(menuItem("Stop"));
    expect(h.api.stopTerminal).toHaveBeenCalledWith("a1", "t2");
    expect(h.api.stopTerminal).not.toHaveBeenCalledWith("a1", "t1");
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    await openTabMenu(tab(/starting/));
    expect(menuItem("Start")).toHaveAttribute("aria-disabled", "true");
    expect(menuItem("Stop")).toHaveAttribute("aria-disabled", "true");
    expect(within(menu()).queryByRole("menuitem", { name: "Restart" })).toBeNull();
    await userEvent.keyboard("{Escape}");

    await openTabMenu(tab(/api/));
    await userEvent.click(menuItem("Start"));
    expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "t1");
  });

  it("R3: editor menu items act on the right-clicked editor, gate Save by dirty, and show copy/reveal actions", async () => {
    h.ed.list.mockResolvedValue({
      open: [
        entry("e1", "E:\\q\\a.txt", "a.txt", true),
        entry("e2", "E:\\q\\b.md", "b.md", false),
        entry("e3", "E:\\q\\c.txt", "c.txt", false),
      ],
      bin: [],
    });
    const docs: Record<string, ReturnType<typeof doc>> = {
      e1: doc("e1", "E:\\q\\a.txt", "a.txt", "dirty text", true),
      e2: doc("e2", "E:\\q\\b.md", "b.md", "# markdown", false),
      e3: doc("e3", "E:\\q\\c.txt", "c.txt", "plain", false),
    };
    h.ed.load.mockImplementation(async (id: string) => docs[id]!);
    render(<App />);
    await openWorkspace();
    await screen.findByRole("tab", { name: /a\.txt/ });

    await userEvent.click(tab(/a\.txt/));
    await waitFor(() => expect(h.ed.load).toHaveBeenCalledWith("e1"));
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("dirty text"));
    await userEvent.click(tab(/b\.md/));
    await waitFor(() => expect(h.ed.load).toHaveBeenCalledWith("e2"));
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("# markdown"));
    expect(tab(/b\.md/)).toHaveAttribute("aria-selected", "true");

    await openTabMenu(tab(/a\.txt/));
    expect(menuItem("Save")).not.toHaveAttribute("aria-disabled", "true");
    expect(menuItem("Save as...")).not.toHaveAttribute("aria-disabled", "true");
    expect(within(menu()).queryByRole("menuitem", { name: /Show preview|Show raw/ })).toBeNull();
    await userEvent.click(menuItem("Save"));
    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("e1", "dirty text", null));
    expect(tab(/b\.md/)).toHaveAttribute("aria-selected", "true");

    await openTabMenu(tab(/c\.txt/));
    expect(menuItem("Save")).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");

    await openTabMenu(tab(/a\.txt/));
    await userEvent.click(menuItem("Copy path"));
    expect(h.clip.copyText).toHaveBeenCalledWith("E:\\q\\a.txt");

    await openTabMenu(tab(/a\.txt/));
    await userEvent.click(menuItem("Copy relative path"));
    expect(h.clip.copyText).toHaveBeenLastCalledWith("a.txt");

    await openTabMenu(tab(/a\.txt/));
    await userEvent.click(menuItem("Reveal in File Explorer"));
    expect(h.ex.reveal).toHaveBeenCalledWith("E:\\q\\a.txt");

    await openTabMenu(tab(/b\.md/));
    expect(menuItem("Show preview")).toBeInTheDocument();
    await userEvent.click(menuItem("Show preview"));
    expect(tab(/b\.md/)).toHaveAttribute("aria-selected", "true");

    h.ed.pickSavePath.mockResolvedValueOnce(null);
    await openTabMenu(tab(/a\.txt/));
    await userEvent.click(menuItem("Save as..."));
    await waitFor(() => expect(h.ed.pickSavePath).toHaveBeenCalledWith("a.txt"));
  }, 20_000);

  it("R6: a dirty editor tab shows its existing items in order without Refresh, and Refresh returns after saving", async () => {
    h.ed.list.mockResolvedValue({
      open: [entry("e1", "E:\\q\\a.txt", "a.txt", true)],
      bin: [],
    });
    h.ed.load.mockImplementation(async () =>
      doc("e1", "E:\\q\\a.txt", "a.txt", "dirty text", true),
    );
    render(<App />);
    await openWorkspace();
    await userEvent.click(await screen.findByRole("tab", { name: /a\.txt/ }));
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("dirty text"));

    const dirtyMenu = await openTabMenu(tab(/a\.txt/));
    expect(within(dirtyMenu).queryByRole("menuitem", { name: "Refresh" })).toBeNull();
    expect(within(dirtyMenu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Copy tab name",
      "Close",
      "Close others",
      "Close all",
      "Close to the left",
      "Close to the right",
      "Reopen Console",
      "Save",
      "Save as...",
      "Copy path",
      "Copy relative path",
      "Reveal in File Explorer",
    ]);
    expect(h.ed.discard).not.toHaveBeenCalled();
    expect(screen.getByTestId("surface")).toHaveTextContent("dirty text");

    await userEvent.click(within(dirtyMenu).getByRole("menuitem", { name: "Save" }));
    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("e1", "dirty text", null));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const cleanMenu = await openTabMenu(tab(/a\.txt/));
    await waitFor(() => expect(within(cleanMenu).getByRole("menuitem", { name: "Refresh" })).toBeInTheDocument());
    expect(within(cleanMenu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Copy tab name",
      "Close",
      "Close others",
      "Close all",
      "Close to the left",
      "Close to the right",
      "Reopen Console",
      "Save",
      "Save as...",
      "Refresh",
      "Copy path",
      "Copy relative path",
      "Reveal in File Explorer",
    ]);
  });

  it("R6: a clean editor tab shows Refresh, hides it after the first in-session edit and shows it again after saving", async () => {
    h.ed.list.mockResolvedValue({
      open: [entry("e1", "E:\\q\\a.txt", "a.txt", false)],
      bin: [],
    });
    h.ed.load.mockImplementation(async () =>
      doc("e1", "E:\\q\\a.txt", "a.txt", "clean text", false),
    );
    render(<App />);
    await openWorkspace();
    await userEvent.click(await screen.findByRole("tab", { name: /a\.txt/ }));
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("clean text"));

    const cleanMenu = await openTabMenu(tab(/a\.txt/));
    expect(within(cleanMenu).getByRole("menuitem", { name: "Refresh" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Tab actions" })).toBeNull());

    fireEvent.change(screen.getByRole("textbox", { name: "surface editor" }), {
      target: { value: "unsaved edit" },
    });
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("unsaved edit"));
    expect(h.ed.save).not.toHaveBeenCalled();

    const dirtyMenu = await openTabMenu(tab(/a\.txt/));
    expect(within(dirtyMenu).queryByRole("menuitem", { name: "Refresh" })).toBeNull();
    expect(within(dirtyMenu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Copy tab name",
      "Close",
      "Close others",
      "Close all",
      "Close to the left",
      "Close to the right",
      "Reopen Console",
      "Save",
      "Save as...",
      "Copy path",
      "Copy relative path",
      "Reveal in File Explorer",
    ]);
    expect(h.ed.discard).not.toHaveBeenCalled();

    await userEvent.click(within(dirtyMenu).getByRole("menuitem", { name: "Save" }));
    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("e1", "unsaved edit", null));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const savedMenu = await openTabMenu(tab(/a\.txt/));
    await waitFor(() => expect(within(savedMenu).getByRole("menuitem", { name: "Refresh" })).toBeInTheDocument());
  });

  it("R6: a clean editor tab that becomes dirty while its context menu is open keeps its unsaved text and hides Refresh", async () => {
    h.ed.list.mockResolvedValue({
      open: [entry("e1", "E:\\q\\a.txt", "a.txt", false)],
      bin: [],
    });
    h.ed.load.mockImplementation(async () =>
      doc("e1", "E:\\q\\a.txt", "a.txt", "clean text", false),
    );
    render(<App />);
    await openWorkspace();
    await userEvent.click(await screen.findByRole("tab", { name: /a\.txt/ }));
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("clean text"));

    const openMenu = await openTabMenu(tab(/a\.txt/));
    const staleRefresh = within(openMenu).getByRole("menuitem", { name: "Refresh" });
    const loadsBefore = h.ed.load.mock.calls.length;

    fireEvent.change(screen.getByTestId("surface-editor"), {
      target: { value: "unsaved while menu open" },
    });
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("unsaved while menu open"));
    await waitFor(() => expect(within(openMenu).queryByRole("menuitem", { name: "Refresh" })).toBeNull());
    expect(within(openMenu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Copy tab name",
      "Close",
      "Close others",
      "Close all",
      "Close to the left",
      "Close to the right",
      "Reopen Console",
      "Save",
      "Save as...",
      "Copy path",
      "Copy relative path",
      "Reveal in File Explorer",
    ]);

    fireEvent.click(staleRefresh);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(h.ed.load.mock.calls.length).toBe(loadsBefore);
    expect(h.ed.save).not.toHaveBeenCalled();
    expect(h.ed.discard).not.toHaveBeenCalled();
    expect(screen.getByTestId("surface")).toHaveTextContent("unsaved while menu open");
    expect(screen.getByTestId("surface-editor")).toHaveValue("unsaved while menu open");
    expect(tabNode("e1")).toHaveAttribute("aria-selected", "true");
  });

  it("R3/A2: Close to the right, Close to the left and Close others follow each tab kind's close meaning and move selection", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\a.txt", "a.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\a.txt", "a.txt"));
    render(<App />);
    await openWorkspace();
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();

    await openTabMenu(tab(/api/));
    await userEvent.click(menuItem("Close to the right"));

    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    await waitFor(() => expect(h.ed.close).toHaveBeenCalledWith("e1"));
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
    const savedCloseRight = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(savedCloseRight[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "fab"],
    ]);
  });

  it("R3/A2: Close others hides closed terminals and removes the Console group while selection moves to the right-clicked tab", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\a.txt", "a.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\a.txt", "a.txt"));
    render(<App />);
    await openWorkspace();
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    await openTabMenu(tab(/worker/));
    await userEvent.click(menuItem("Close others"));

    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(tab(/worker/)).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(h.ed.close).toHaveBeenCalledWith("e1"));
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R3/A2: Close to the left on an editor closes terminals and removes the Console group, leaving the editor selected", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\a.txt", "a.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\a.txt", "a.txt"));
    render(<App />);
    await openWorkspace();
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();

    await openTabMenu(tab(/a\.txt/));
    await userEvent.click(menuItem("Close to the left"));

    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(tab(/a\.txt/)).toHaveAttribute("aria-selected", "true");
    expect(h.ed.close).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("REV-1/QA-1: the Browser tab is in the strip order for Close to the left, Close all and selection", async () => {
    await import("./features/browser/WorkspaceBrowser");
    render(<App />);
    await openWorkspace();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    await openTabMenu(tab("Browser"));
    expect(menuItem("Close to the left")).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(menuItem("Close to the left"));
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(tab("Browser")).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();

    await openTabMenu(tab("Browser"));
    await userEvent.click(menuItem("Close all"));
    expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull();
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("REV-1/QA-1: closing the selected terminal selects the Browser tab when it is the remaining neighbour", async () => {
    await import("./features/browser/WorkspaceBrowser");
    h.view = baseView({
      apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] }],
    });
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(tab("Browser")).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("characterization: the workspace tree lists every terminal with its live dot and selecting a visible terminal selects it without touching shells or saving", async () => {
    h.states = [
      { terminalId: "t1", state: { kind: "running" } },
      { terminalId: "t2", state: { kind: "failedToStart", reason: "bad" } },
    ];
    render(<App />);
    await openWorkspace();
    await expandWorkspace();
    expect(treeTerminal("api")).toBeInTheDocument();
    expect(treeTerminal("worker")).toBeInTheDocument();
    expect(treeDot("api")).toHaveAttribute("data-kind", "green");
    expect(treeDot("worker")).toHaveAttribute("data-kind", "red");

    await userEvent.click(treeTerminal("worker"));

    expect(tab(/worker/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/api/)).toHaveAttribute("aria-selected", "false");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R6: choosing a FAB terminal in the sidebar tree reopens its tab without starting, restarting or stopping the shell", async () => {
    h.states = [
      { terminalId: "t1", state: { kind: "running" } },
      { terminalId: "t2", state: { kind: "stopped" } },
    ];
    render(<App />);
    await openWorkspace();
    await expandWorkspace();
    const host = await screen.findByTestId("host-t1");
    const instance = host.dataset.instance;
    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    expect(treeTerminal("api")).toBeInTheDocument();
    expect(treeDot("api")).toHaveAttribute("data-kind", "green");
    expect(host).toBe(screen.getByTestId("host-t1"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "false");

    await userEvent.click(treeTerminal("api"));

    await waitFor(() => expect(tab(/api/)).toHaveAttribute("aria-selected", "true"));
    expect(treeDot("api")).toHaveAttribute("data-kind", "green");
    expect(host).toBe(screen.getByTestId("host-t1"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "true");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saves = h.api.saveWorkspaces.mock.calls.map((c) => c[0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>);
    expect(saves[0][0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
    ]);
    expect(saves[1][0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "tab"],
      ["t2", undefined],
    ]);
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
  });

  it("A3: keyboard opens the focused tab's menu and closing returns focus to it", async () => {
    render(<App />);
    await openWorkspace();
    const apiTab = tab(/api/);
    apiTab.focus();
    fireEvent.keyDown(apiTab, { key: "F10", shiftKey: true });
    expect(await screen.findByRole("menu", { name: "Tab actions" })).toBeInTheDocument();
    expect(menuItem("Start")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Tab actions" })).toBeNull());
    expect(apiTab).toHaveFocus();

    apiTab.focus();
    fireEvent.keyDown(apiTab, { key: "ContextMenu" });
    expect(await screen.findByRole("menu", { name: "Tab actions" })).toBeInTheDocument();
    await userEvent.click(menuItem("Copy tab name"));
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Tab actions" })).toBeNull());
    expect(apiTab).toHaveFocus();
    expect(h.clip.copyText).toHaveBeenCalledWith("api");
  });
});

describe("terminal tab hiding and workspace tree reopen (R5, R6)", () => {
  it("R5/R6: closing a terminal tab moves it to the FAB without stopping, restarting or prompting, keeps the host mounted and updates its tree dot", async () => {
    h.states = [
      { terminalId: "t1", state: { kind: "running" } },
      { terminalId: "t2", state: { kind: "stopped" } },
    ];
    render(<App />);
    await openWorkspace();
    await expandWorkspace();
    const host = await screen.findByTestId("host-t1");
    const instance = host.dataset.instance;

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));

    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const savedPlaced = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(savedPlaced[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
    ]);
    expect(host).toBe(screen.getByTestId("host-t1"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "false");
    expect(treeTerminal("api")).toBeInTheDocument();
    expect(treeDot("api")).toHaveAttribute("data-kind", "green");

    act(() => h.stateCb?.({ terminalId: "t1", state: { kind: "stopping" } }));
    expect(treeDot("api")).toHaveAttribute("data-kind", "amber");
    act(() => h.stateCb?.({ terminalId: "t1", state: { kind: "running" } }));
    expect(treeDot("api")).toHaveAttribute("data-kind", "green");
    expect(host).toBe(screen.getByTestId("host-t1"));
    expect(host.dataset.instance).toBe(instance);
  });

  it("R5: closing the selected terminal tab moves selection to a neighbour without reopening it, and closing the last tab shows No tabs open with Reopen Console", async () => {
    h.view = baseView({
      apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] }],
    });
    render(<App />);
    await openWorkspace();
    await expandWorkspace();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    expect(treeTerminal("api")).toBeInTheDocument();
    expect(treeDot("api")).toHaveAttribute("data-kind", "grey");

    h.api.startTerminal.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull());
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reopen Console" })).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
    expect(treeDot("api")).toHaveAttribute("data-kind", "grey");
  });

  it("R6: with every terminal tab closed the tree still lists every terminal with its running, starting, stopping, stopped and failed live dots", async () => {
    h.view = baseView({
      apps: [
        {
          id: "a1",
          name: "Qonsol",
          root: "E:\\q",
          terminals: [T("t1", "run"), T("t2", "start"), T("t3", "stop"), T("t4", "halt"), T("t5", "fail")],
        },
      ],
    });
    h.states = [
      { terminalId: "t1", state: { kind: "running" } },
      { terminalId: "t2", state: { kind: "starting" } },
      { terminalId: "t3", state: { kind: "stopping" } },
      { terminalId: "t4", state: { kind: "stopped" } },
      { terminalId: "t5", state: { kind: "failedToStart", reason: "no such shell" } },
    ];
    render(<App />);
    await openWorkspace();
    await expandWorkspace();
    for (const name of ["run", "start", "stop", "halt", "fail"]) {
      expect(treeTerminal(name)).toBeInTheDocument();
    }

    await openTabMenu(tab(/run/));
    await userEvent.click(menuItem("Close all"));

    await waitFor(() => {
      for (const name of ["run", "start", "stop", "halt", "fail"]) {
        expect(screen.queryByRole("tab", { name: new RegExp(name) })).toBeNull();
      }
    });
    for (const name of ["run", "start", "stop", "halt", "fail"]) {
      expect(treeTerminal(name)).toBeInTheDocument();
    }
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(treeDot("run")).toHaveAttribute("data-kind", "green");
    expect(treeDot("start")).toHaveAttribute("data-kind", "amber");
    expect(treeDot("stop")).toHaveAttribute("data-kind", "amber");
    expect(treeDot("halt")).toHaveAttribute("data-kind", "grey");
    expect(treeDot("fail")).toHaveAttribute("data-kind", "red");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const savedAll = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(savedAll[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "fab"],
      ["t3", "fab"],
      ["t4", "fab"],
      ["t5", "fab"],
    ]);
  });

  it("R6: reopening a FAB terminal from the sidebar tree shows it without starting it", async () => {
    render(<App />);
    await openWorkspace();
    await expandWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Close worker" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull());
    expect(treeDot("worker")).toHaveAttribute("data-kind", "grey");
    h.api.startTerminal.mockClear();

    await userEvent.click(treeTerminal("worker"));

    await waitFor(() => expect(tab(/worker/)).toHaveAttribute("aria-selected", "true"));
    expect(treeDot("worker")).toHaveAttribute("data-kind", "grey");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saves = h.api.saveWorkspaces.mock.calls.map((c) => c[0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>);
    expect(saves[0][0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "fab"],
    ]);
    expect(saves[1][0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "tab"],
    ]);
  });

  it("R6: switching workspaces and back keeps FAB placement saved and the removed Console tab for the session", async () => {
    h.view = baseView({
      apps: [
        { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "worker")] },
        { id: "a2", name: "Other", root: "E:\\o", terminals: [T("t9", "run")] },
      ],
    });
    render(<App />);
    await openWorkspace("Qonsol");
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());

    await userEvent.click(screen.getByTitle("E:\\o"));
    await screen.findByRole("button", { name: "Edit Other" });
    expect(tab(/run/)).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByTitle("E:\\q"));
    await screen.findByRole("button", { name: "Edit Qonsol" });

    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(tab(/worker/)).toHaveAttribute("aria-selected", "true");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const savedSwitch = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      id: string;
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(savedSwitch.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(savedSwitch[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
    ]);
    expect(savedSwitch[1]).toEqual(h.view.config.apps[1]);
  });

  it("R6: reopening a workspace skips its FAB terminals in openApp's calm-start fallback", async () => {
    h.view = baseView({
      apps: [
        { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "worker")] },
        { id: "a2", name: "Other", root: "E:\\o", terminals: [T("t9", "run")] },
      ],
    });
    render(<App />);
    await openWorkspace("Qonsol");
    await expandWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await userEvent.click(screen.getByRole("button", { name: "Close worker" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    await waitFor(() => expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull());

    await userEvent.click(screen.getByTitle("E:\\o"));
    await screen.findByRole("button", { name: "Edit Other" });
    h.api.startTerminal.mockClear();
    h.selectCalls = [];
    await userEvent.click(screen.getByTitle("E:\\q"));
    await screen.findByRole("button", { name: "Edit Qonsol" });

    expect(h.selectCalls).toContainEqual({ appId: "a1", terminalId: "" });
    expect(h.selectCalls.some((c) => c.appId === "a1" && (c.terminalId === "t1" || c.terminalId === "t2"))).toBe(false);
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    expect(screen.queryByRole("tab", { selected: true })).toBeNull();
    expect(treeTerminal("api")).toBeInTheDocument();
    expect(treeTerminal("worker")).toBeInTheDocument();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saves = h.api.saveWorkspaces.mock.calls.map((c) => c[0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>);
    expect(saves.map((s) => s[0].terminals.map((t) => [t.id, t.placement]))).toEqual([
      [
        ["t1", "fab"],
        ["t2", undefined],
      ],
      [
        ["t1", "fab"],
        ["t2", "fab"],
      ],
    ]);
  });
});

describe("No tabs open note and Reopen Console from the shared menu (R7, R8)", () => {
  it("R7: with every terminal and editor tab closed and the Console tab removed, No tabs open shows and Reopen Console restores the Console with its scrollback without touching shells", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\a.txt", "a.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\a.txt", "a.txt"));
    h.states = [{ terminalId: "t1", state: { kind: "running" } }];
    render(<App />);
    await openWorkspace();
    await expandWorkspace();
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();
    const terminalHost = await screen.findByTestId("host-t1");
    const terminalInstance = terminalHost.dataset.instance;

    await userEvent.click(tab(/Console/));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    act(() => h.stateCb?.({ terminalId: "console-a1:1", state: { kind: "running" } }));
    const consoleHost = await screen.findByTestId("host-console-a1:1");
    const consoleInstance = consoleHost.dataset.instance;

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await userEvent.click(screen.getByRole("button", { name: "Close worker" }));
    await userEvent.click(screen.getByRole("button", { name: "Close a.txt" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /a\.txt/ })).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));

    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /a\.txt/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();

    h.api.startTerminal.mockClear();
    h.api.stopTerminal.mockClear();
    h.api.restartTerminal.mockClear();
    h.api.saveWorkspaces.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Reopen Console" }));

    expect(screen.queryByText("No tabs open")).toBeNull();
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /a\.txt/ })).toBeNull();
    expect(await screen.findByRole("complementary", { name: "Consoles" })).toBeInTheDocument();
    expect(consoleHost).toBe(screen.getByTestId("host-console-a1:1"));
    expect(consoleHost.dataset.instance).toBe(consoleInstance);
    expect(consoleHost).toHaveAttribute("data-visible", "true");
    expect(terminalHost).toBe(screen.getByTestId("host-t1"));
    expect(terminalHost.dataset.instance).toBe(terminalInstance);
    expect(treeDot("api")).toHaveAttribute("data-kind", "green");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R7/R8: reopening the Console when every console is stopped shows the console group with each console stopped, not started", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(tab(/Console/));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    const host1 = await screen.findByTestId("host-console-a1:1");
    await openTabMenu(tab(/Console/));
    await userEvent.click(menuItem("New console"));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:2"));
    const host2 = await screen.findByTestId("host-console-a1:2");

    h.api.startTerminal.mockClear();
    h.api.stopTerminal.mockClear();
    h.api.restartTerminal.mockClear();
    await openTabMenu(tab(/Console/));
    await userEvent.click(menuItem("Close all"));
    await waitFor(() => expect(screen.getByText("No tabs open")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Reopen Console" }));

    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    const nav = await screen.findByRole("complementary", { name: "Consoles" });
    expect(within(nav).getByRole("button", { name: "Console 1, default shell" }).querySelector("[data-kind]")).toHaveAttribute("data-kind", "grey");
    expect(within(nav).getByRole("button", { name: "Console 2, default shell" }).querySelector("[data-kind]")).toHaveAttribute("data-kind", "grey");
    expect(host1).toBe(screen.getByTestId("host-console-a1:1"));
    expect(host2).toBe(screen.getByTestId("host-console-a1:2"));
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const savedReopen = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(savedReopen[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "fab"],
    ]);
  });

  it("R7: a zero-terminal workspace keeps This workspace has no terminals instead of No tabs open", async () => {
    h.view = baseView({
      apps: [{ id: "a1", name: "Empty", root: "E:\\e", terminals: [] }],
    });
    render(<App />);
    await openWorkspace("Empty");
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));

    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(screen.getByText("This workspace has no terminals.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a terminal" })).toBeInTheDocument();
    expect(screen.queryByText("No tabs open")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reopen Console" })).toBeNull();
  });

  it("R8: Reopen Console from a non-selected terminal or editor tab restores and selects the Console, leaves that tab in the strip, and repeated use adds no second Console tab", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\a.txt", "a.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\a.txt", "a.txt"));
    h.states = [{ terminalId: "t1", state: { kind: "running" } }];
    render(<App />);
    await openWorkspace();
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();
    const terminalHost = await screen.findByTestId("host-t1");
    const terminalInstance = terminalHost.dataset.instance;

    await userEvent.click(tab(/Console/));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    act(() => h.stateCb?.({ terminalId: "console-a1:1", state: { kind: "running" } }));
    const consoleHost = await screen.findByTestId("host-console-a1:1");
    const consoleInstance = consoleHost.dataset.instance;
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();

    h.api.startTerminal.mockClear();
    h.api.stopTerminal.mockClear();
    h.api.restartTerminal.mockClear();
    await userEvent.click(tab(/a\.txt/));
    await waitFor(() => expect(tab(/a\.txt/)).toHaveAttribute("aria-selected", "true"));
    const terminalMenu = await openTabMenu(tab(/api/));
    expect(within(terminalMenu).getByRole("menuitem", { name: "Reopen Console" })).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(terminalMenu).getByRole("menuitem", { name: "Reopen Console" }));

    expect(tab(/api/)).toBeInTheDocument();
    expect(tab(/a\.txt/)).toBeInTheDocument();
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    expect(consoleHost).toBe(screen.getByTestId("host-console-a1:1"));
    expect(consoleHost.dataset.instance).toBe(consoleInstance);
    expect(consoleHost).toHaveAttribute("data-visible", "true");
    expect(terminalHost).toBe(screen.getByTestId("host-t1"));
    expect(terminalHost.dataset.instance).toBe(terminalInstance);

    const repeatMenu = await openTabMenu(tab(/worker/));
    await userEvent.click(within(repeatMenu).getByRole("menuitem", { name: "Reopen Console" }));
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    await userEvent.click(tab(/api/));
    const editorMenu = await openTabMenu(tab(/a\.txt/));
    expect(within(editorMenu).getByRole("menuitem", { name: "Reopen Console" })).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(editorMenu).getByRole("menuitem", { name: "Reopen Console" }));

    expect(tab(/a\.txt/)).toBeInTheDocument();
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    expect(consoleHost).toBe(screen.getByTestId("host-console-a1:1"));
    expect(consoleHost.dataset.instance).toBe(consoleInstance);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R8: on the Console tab's own menu Reopen Console is disabled and choosing it does nothing", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(tab(/Console/));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    const host = await screen.findByTestId("host-console-a1:1");
    h.api.startTerminal.mockClear();
    h.api.stopTerminal.mockClear();
    h.api.restartTerminal.mockClear();

    const consoleMenu = await openTabMenu(tab(/Console/));
    const item = within(consoleMenu).getByRole("menuitem", { name: "Reopen Console" });
    expect(item).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(item);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    expect(host).toBe(screen.getByTestId("host-console-a1:1"));
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R8: Reopen Console in a workspace with no console instances creates the first console group without starting any unrelated terminal", async () => {
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    h.api.startTerminal.mockClear();

    const workerMenu = await openTabMenu(tab(/worker/));
    const item = within(workerMenu).getByRole("menuitem", { name: "Reopen Console" });
    expect(item).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(item);

    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(screen.getByTestId("host-console-a1:1")).toBeInTheDocument());
    expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1");
    expect(h.api.startTerminal).not.toHaveBeenCalledWith("a1", "t1");
    expect(h.api.startTerminal).not.toHaveBeenCalledWith("a1", "t2");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(tab(/api/)).toBeInTheDocument();
    expect(tab(/worker/)).toBeInTheDocument();
  });

  it("R7/R8: the No tabs open Reopen Console button is keyboard actionable and a disabled Reopen Console menu item reports disabled", async () => {
    h.view = baseView({
      apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] }],
    });
    render(<App />);
    await openWorkspace();
    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    h.api.startTerminal.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    const reopen = screen.getByRole("button", { name: "Reopen Console" });

    let reached = false;
    for (let i = 0; i < 120 && !reached; i++) {
      await userEvent.tab();
      if (document.activeElement === reopen) reached = true;
    }
    expect(reached).toBe(true);
    await userEvent.keyboard("{Enter}");
    expect(screen.queryByText("No tabs open")).toBeNull();
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(tab(/Console/)).toHaveAttribute("aria-selected", "true");

    const consoleMenu = await openTabMenu(tab(/Console/));
    const item = within(consoleMenu).getByRole("menuitem", { name: "Reopen Console" });
    expect(item).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(item);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R5/R7/R8: repeated closes, Close all and Reopen Console leave running and stopped shells unchanged and preserve every host", async () => {
    h.states = [
      { terminalId: "t1", state: { kind: "running" } },
      { terminalId: "t2", state: { kind: "stopped" } },
    ];
    render(<App />);
    await openWorkspace();
    await expandWorkspace();
    const terminalHost = await screen.findByTestId("host-t1");
    const terminalInstance = terminalHost.dataset.instance;
    await userEvent.click(tab(/Console/));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    act(() => h.stateCb?.({ terminalId: "console-a1:1", state: { kind: "running" } }));
    const consoleHost = await screen.findByTestId("host-console-a1:1");
    const consoleInstance = consoleHost.dataset.instance;

    h.api.startTerminal.mockClear();
    h.api.stopTerminal.mockClear();
    h.api.restartTerminal.mockClear();
    h.api.saveWorkspaces.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await userEvent.click(screen.getByRole("button", { name: "Close worker" }));
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Reopen Console" }));

    for (let i = 0; i < 2; i++) {
      await openTabMenu(tab(/Console/));
      await userEvent.click(menuItem("Hide console"));
      expect(screen.getByText("No tabs open")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Reopen Console" }));
    }

    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(terminalHost).toBe(screen.getByTestId("host-t1"));
    expect(terminalHost.dataset.instance).toBe(terminalInstance);
    expect(consoleHost).toBe(screen.getByTestId("host-console-a1:1"));
    expect(consoleHost.dataset.instance).toBe(consoleInstance);
    expect(treeDot("api")).toHaveAttribute("data-kind", "green");
    expect(treeDot("worker")).toHaveAttribute("data-kind", "grey");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saves = h.api.saveWorkspaces.mock.calls.map((c) => c[0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>);
    expect(saves.map((s) => s[0].terminals.map((t) => [t.id, t.placement]))).toEqual([
      [
        ["t1", "fab"],
        ["t2", undefined],
      ],
      [
        ["t1", "fab"],
        ["t2", "fab"],
      ],
    ]);
  });
});

describe("terminal tab X and Close menu actions move to background (R7, A3)", () => {
  it("R7: X on a terminal tab sends it to the FAB in one save without stopping its shell, while Console and editor keep their own close behaviour", async () => {
    h.view = baseView({
      apps: [
        {
          id: "a1",
          name: "Qonsol",
          root: "E:\\q",
          terminals: [T("t1", "api"), T("t2", "worker"), T("t3", "db")],
        },
      ],
    });
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\a.txt", "a.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\a.txt", "a.txt"));
    render(<App />);
    await openWorkspace();
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();
    const host = await screen.findByTestId("host-t1");
    const instance = host.dataset.instance;
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    for (const name of ["Close api", "Close worker", "Close db", "Close Console", "Close a.txt"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
      ["t3", undefined],
    ]);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(host).toBe(screen.getByTestId("host-t1"));
    expect(host.dataset.instance).toBe(instance);
    expect(host).toHaveAttribute("data-visible", "false");
    const selected = screen
      .getAllByRole("tab")
      .filter((t) => t.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(1);
    expect(selected[0]).not.toHaveTextContent("api");

    // Console keeps its existing close meaning and does not write terminal placement.
    expect(tab(/Console/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull());
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();

    // Editor keeps its existing close meaning and does not write terminal placement.
    await userEvent.click(screen.getByRole("button", { name: "Close a.txt" }));
    await waitFor(() => expect(h.ed.close).toHaveBeenCalledWith("e1"));
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
  });

  it("R7: a stopped or exited terminal closed with X stays in the FAB with its status and last output instead of being deleted", async () => {
    h.states = [
      { terminalId: "t1", state: { kind: "stopped" } },
      { terminalId: "t2", state: { kind: "exited", code: 3 } },
    ];
    render(<App />);
    await openWorkspace();
    const host1 = await screen.findByTestId("host-t1");
    const instance1 = host1.dataset.instance;

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const host2 = await screen.findByTestId("host-t2");
    const instance2 = host2.dataset.instance;
    await userEvent.click(screen.getByRole("button", { name: "Close worker" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saves = h.api.saveWorkspaces.mock.calls.map((c) => c[0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>);
    expect(saves[1][0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "fab"],
    ]);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalledWith("a1", "t1");
    expect(h.api.startTerminal).not.toHaveBeenCalledWith("a1", "t2");
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(host1).toBe(screen.getByTestId("host-t1"));
    expect(host1.dataset.instance).toBe(instance1);
    expect(host2).toBe(screen.getByTestId("host-t2"));
    expect(host2.dataset.instance).toBe(instance2);

    // Output/status updates while backgrounded keep the same mounted host and do not stop or
    // restart its shell.
    act(() => h.stateCb?.({ terminalId: "t1", state: { kind: "running" } }));
    expect(host1).toBe(screen.getByTestId("host-t1"));
    expect(host1).toHaveAttribute("data-visible", "false");
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Background terminals (2)" }));
    const backgroundMenu = await screen.findByRole("menu", { name: "Background terminals" });
    const item = (name: string) => within(backgroundMenu).getByRole("menuitem", { name });
    expect(within(item("api — Working")).getByRole("img", { name: "Working" })).toBeInTheDocument();
    expect(within(item("worker — Error")).getByRole("img", { name: "Error" })).toBeInTheDocument();
  });

  it("R7: Close to the right on a terminal tab moves only the targeted terminals to the FAB in one save and keeps the clicked terminal selected", async () => {
    h.view = baseView({
      apps: [
        {
          id: "a1",
          name: "Qonsol",
          root: "E:\\q",
          terminals: [T("t1", "api"), T("t2", "worker"), T("t3", "db")],
        },
      ],
    });
    render(<App />);
    await openWorkspace();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    await openTabMenu(tab(/api/));
    await userEvent.click(menuItem("Close to the right"));

    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /db/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as Array<{
      terminals: Array<{ id: string; placement?: string }>;
    }>;
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "fab"],
      ["t3", "fab"],
    ]);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R7: closing the selected terminal with X selects a remaining editor, and with no tabs left selects nothing and never the backgrounded terminal", async () => {
    h.view = baseView({
      apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] }],
    });
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\a.txt", "a.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\a.txt", "a.txt"));
    const first = render(<App />);
    await openWorkspace();
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    await waitFor(() => expect(tab(/a\.txt/)).toHaveAttribute("aria-selected", "true"));
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1);
    first.unmount();

    localStorage.clear();
    h.view = baseView({
      apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] }],
    });
    h.ed.list.mockResolvedValue({ open: [], bin: [] });
    h.states = [];
    h.api.saveWorkspaces.mockClear();
    render(<App />);
    await openWorkspace();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    await openTabMenu(tab("Browser"));
    await userEvent.click(menuItem("Close"));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull());
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await waitFor(() => expect(screen.queryByRole("tab")).toBeNull());
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { selected: true })).toBeNull();
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });
});
