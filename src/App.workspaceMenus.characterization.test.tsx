// Characterization tests for the existing App workspace wiring (A6), written before App.tsx is
// changed to mount the new context menus and workspace-switch loader (R1, R3, R5).
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as Array<{ terminalId: string; state: unknown }>,
  stateCb: null as null | ((p: { terminalId: string; state: unknown }) => void),
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {} as Record<string, ReturnType<typeof vi.fn>>,
  browser: {} as Record<string, ReturnType<typeof vi.fn>>,
  clip: vi.fn(async (_text: string) => true),
  autoBanner: false,
  hosts: {} as Record<
    string,
    {
      visible: boolean;
      onFirstOutput?: () => void;
      onStatusBannerShown?: () => void;
      onStart?: () => void;
      onStop?: () => void;
      onRestart?: () => void;
    }
  >,
}));

vi.mock("./api/tauri", () => {
  for (const n of [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings", "gitSwitch", "gitFetch", "gitPull", "gitPush", "gitSync", "gitDeleteBranch",
    "gitStage", "gitUnstage", "gitDiscard", "gitMerge", "gitCheckoutCommit", "gitCreateBranch", "gitRenameBranch", "gitCreateTag",
    "gitDeleteTag", "gitPushTag", "gitDeleteRemoteTag", "gitReadConflictFile", "gitAcceptResolution", "hakiriProposeConflictResolution",
    "hakiriCancelGenerate",
  ])
    h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitLog", "gitCommitFiles"])
    h.api[n] = vi.fn(async () => []);
  h.api.gitCommit = vi.fn(async () => "abc1234");
  h.api.gitBranches = vi.fn(async () => ({ current: "main", local: [], remote: [] }));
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
  return { explorerApi: h.ex };
});

vi.mock("./api/browser", () => {
  for (const n of [
    "open", "navigate", "back", "forward", "reload", "setBounds", "setVisible", "offload", "forget", "state", "onState",
  ])
    h.browser[n] = vi.fn();
  return { browserApi: h.browser };
});

vi.mock("./features/explorer/clipboard", () => ({ copyText: h.clip }));

vi.mock("./features/editor/CodeSurface", () => ({
  default: ({ value }: { value: string }) => <div data-testid="surface">{value}</div>,
}));

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: (props: {
    terminalId: string;
    visible: boolean;
    onFirstOutput?: () => void;
    onStatusBannerShown?: () => void;
    onStart?: () => void;
    onStop?: () => void;
    onRestart?: () => void;
  }) => {
    h.hosts[props.terminalId] = props;
    useEffect(() => {
      if (h.autoBanner) props.onStatusBannerShown?.();
      // Runs once per mount, mirroring TerminalHost reporting its mounted status banner.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <div data-testid={`host-${props.terminalId}`} data-visible={String(props.visible)} />;
  },
}));

import { App } from "./App";
import { resetOperationGates } from "./features/git/operationGate";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const view = (
  apps: ConfigView["config"]["apps"] = [
    { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "web")] },
    { id: "a2", name: "Beta", root: "E:\\b", terminals: [T("b1", "api")] },
  ],
): ConfigView => ({
  config: { version: 1, theme: "dark", shell: "powershell.exe", lastRunning: [], apps },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});
const entry = (id: string, path: string, title = id) => ({ id, path, title, dirty: false, eol: "lf", encoding: "utf-8" });
const doc = (id: string, path: string, title = id, content = "text") => ({
  id,
  path,
  title,
  content,
  dirty: false,
  eol: "lf",
  encoding: "utf-8",
});

const nav = () => screen.getByRole("navigation", { name: "Workspaces" });
const openFromHome = async (name: string) => {
  const region = await screen.findByRole("region", { name: "All workspaces" });
  await userEvent.click(within(region).getByRole("button", { name: `Open ${name}` }));
};

beforeEach(() => {
  resetOperationGates();
  h.view = view();
  h.states = [];
  h.stateCb = null;
  h.hosts = {};
  h.autoBanner = false;
  h.clip.mockClear();
  for (const fn of Object.values(h.api)) fn.mockReset();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  for (const fn of Object.values(h.ex)) fn.mockReset();
  for (const fn of Object.values(h.browser)) fn.mockReset();
  for (const fn of Object.values(h.api)) fn.mockResolvedValue(undefined);
  for (const fn of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitLog", "gitCommitFiles"])
    h.api[fn].mockResolvedValue([]);
  h.api.pathsExist.mockImplementation(async (paths: string[]) => paths.map(() => true));
  h.api.getConfig.mockImplementation(async () => h.view);
  h.api.terminalStates.mockImplementation(async () => h.states);
  h.api.listShells.mockResolvedValue([{ id: "powershell.exe", name: "Windows PowerShell", path: "a" }]);
  for (const fn of Object.values(h.browser)) fn.mockResolvedValue(undefined);
  h.api.gitInfo.mockResolvedValue(null);
  h.api.gitChanges.mockResolvedValue([]);
  h.api.gitLog.mockResolvedValue([]);
  h.api.gitBranches.mockResolvedValue({ current: "main", local: [], remote: [] });
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.load.mockImplementation(async (id: string) => doc(id, `E:/q/${id}.md`, id, "text"));
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  localStorage.clear();
});

describe("App workspace wiring characterization (A6)", () => {
  it("A6: opening a workspace from Home selects its first terminal and switching workspaces swaps the visible terminal without remounting the old one", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openFromHome("Qonsol");
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await waitFor(() => expect(screen.getByTestId("host-t1").dataset.visible).toBe("true"));
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(h.hosts.t1?.visible).toBe(true);

    await userEvent.click(within(nav()).getByRole("button", { name: /^Beta/ }));
    await screen.findByRole("button", { name: "Edit Beta" });
    await waitFor(() => expect(screen.getByTestId("host-b1").dataset.visible).toBe("true"));
    expect(screen.getByTestId("host-t1").dataset.visible).toBe("false");
    expect(h.hosts.b1?.visible).toBe(true);
    expect(h.hosts.t1?.visible).toBe(false);
    expect(h.api.touchWorkspace).toHaveBeenCalledWith("a1");
    expect(h.api.touchWorkspace).toHaveBeenCalledWith("a2");
  });

  it("A6: Home card star and Start all and sidebar terminal row keep calling the existing actions", async () => {
    render(<App />);
    const region = await screen.findByRole("region", { name: "All workspaces" });
    await userEvent.click(within(region).getByRole("button", { name: "Add Qonsol to favourites" }));
    expect(h.api.setFavourite).toHaveBeenCalledWith("a1", true);
    await userEvent.click(within(region).getByRole("button", { name: "Start all in Qonsol" }));
    expect(h.api.startAll).toHaveBeenCalledWith("a1");

    await openFromHome("Qonsol");
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await userEvent.click(within(nav()).getByRole("button", { name: "Expand Qonsol" }));
    await userEvent.click(within(nav()).getByRole("button", { name: /^Stopped web$/ }));
    await waitFor(() => expect(screen.getByTestId("host-t2").dataset.visible).toBe("true"));
    expect(screen.getByRole("tab", { name: /web/ })).toHaveAttribute("aria-selected", "true");
    expect(h.hosts.t2?.visible).toBe(true);
    act(() => h.hosts.t2?.onStart?.());
    expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "t2");
    act(() => h.hosts.t2?.onStop?.());
    expect(h.api.stopTerminal).toHaveBeenCalledWith("a1", "t2");
    act(() => h.hosts.t2?.onRestart?.());
    expect(h.api.restartTerminal).toHaveBeenCalledWith("a1", "t2");
  });

  it("A6: Edit workspace opens the existing pane and Delete goes through the confirmation, where Cancel changes nothing and Delete saves the remaining workspaces", async () => {
    render(<App />);
    await openFromHome("Qonsol");
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    expect(await screen.findByRole("complementary", { name: "Edit workspace" })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Delete workspace" }));
    const first = await screen.findByRole("dialog", { name: "Delete Qonsol?" });
    await userEvent.click(within(first).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete Qonsol?" })).toBeNull());
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete workspace" }));
    const second = await screen.findByRole("dialog", { name: "Delete Qonsol?" });
    await userEvent.click(within(second).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as Array<{ id: string }>;
    expect(saved.map((a) => a.id)).toEqual(["a2"]);
    expect(await screen.findByRole("heading", { name: "Home", level: 2 })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Qonsol" })).toBeNull();
  });

  it("A6: a workspace-owned editor tab mounts the one editor surface with its loaded text", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\notes.md", "notes.md")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\notes.md", "notes.md", "# notes"));
    render(<App />);
    await openFromHome("Qonsol");
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await userEvent.click(await screen.findByRole("tab", { name: /notes\.md/ }));
    expect(await screen.findByTestId("surface")).toHaveTextContent("# notes");
  });
});

const recencyApps = (): ConfigView["config"]["apps"] => [
  { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
  { id: "a2", name: "Beta", root: "E:\\b", terminals: [], lastOpened: 500 },
  { id: "a3", name: "Gamma", root: "E:\\g", terminals: [], lastOpened: 300 },
  { id: "a4", name: "Delta", root: "E:\\d", terminals: [], lastOpened: 200 },
];

const displayedOrder = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-workspace-id]")).map((row) => row.dataset.workspaceId);

describe("App sidebar recency order (R1)", () => {
  it("R1: opening a workspace from the sidebar updates its recency and immediately moves it into the recent block", async () => {
    h.view = view(recencyApps());
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(displayedOrder()).toEqual(["a2", "a3", "a4", "a1"]);

    await userEvent.click(within(nav()).getByRole("button", { name: /^Qonsol/ }));
    expect(h.api.touchWorkspace).toHaveBeenCalledWith("a1");
    expect(displayedOrder()).toEqual(["a1", "a2", "a3", "a4"]);
    expect(new Set(displayedOrder()).size).toBe(4);
    await screen.findByRole("button", { name: "Edit Qonsol" });
  });

  it("R1: selecting a sidebar terminal updates its workspace recency and immediately moves the group first", async () => {
    h.view = view(recencyApps());
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(displayedOrder()).toEqual(["a2", "a3", "a4", "a1"]);

    await userEvent.click(within(nav()).getByRole("button", { name: "Expand Qonsol" }));
    await userEvent.click(within(nav()).getByRole("button", { name: /Stopped api$/ }));
    expect(h.api.touchWorkspace).toHaveBeenCalledWith("a1");
    expect(displayedOrder()).toEqual(["a1", "a2", "a3", "a4"]);
    expect(new Set(displayedOrder()).size).toBe(4);
  });

  it("R5/R6: the collapsed rail mirrors the expanded recency order with Home first and reorders on use", async () => {
    h.view = view(recencyApps());
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(displayedOrder()).toEqual(["a2", "a3", "a4", "a1"]);

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    const rail = () => screen.getByRole("navigation", { name: "Workspaces (collapsed)" });
    const railOrder = () =>
      Array.from(rail().querySelectorAll<HTMLElement>("[data-workspace-id]")).map((el) => el.dataset.workspaceId);
    expect(railOrder()).toEqual(["a2", "a3", "a4", "a1"]);
    const home = within(rail()).getByRole("button", { name: "Home" });
    const firstWorkspace = within(rail()).getByRole("button", { name: "Open Beta" });
    expect(home.compareDocumentPosition(firstWorkspace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.click(within(rail()).getByRole("button", { name: "Open Qonsol" }));
    expect(h.api.touchWorkspace).toHaveBeenCalledWith("a1");
    expect(railOrder()).toEqual(["a1", "a2", "a3", "a4"]);
  });
});

describe("App workspace context menus (R1, R3)", () => {
  const homeCard = async () => {
    const region = await screen.findByRole("region", { name: "All workspaces" });
    const card = within(region).getByText("Qonsol", { selector: "span" }).closest<HTMLElement>("[data-workspace]");
    expect(card).not.toBeNull();
    return card as HTMLElement;
  };
  const sidebarRow = () => within(nav()).getByRole("button", { name: /^Qonsol/ });
  const openMenuOn = async (target: Element) => {
    fireEvent.contextMenu(target, { clientX: 12, clientY: 12 });
    return screen.findByRole("menu", { name: "Workspace actions" });
  };
  const closed = () => waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  const labels = ["Open", "Edit workspace", "Start all", "Add to favourites", "Copy path", "Reveal in File Explorer", "Delete"];

  it("R1/R3: the same workspace menu opens on a Home card and a sidebar row and reuses the existing actions", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const card = await homeCard();
    const homeMenu = await openMenuOn(card);
    const homeLabels = within(homeMenu).getAllByRole("menuitem").map((i) => i.textContent);
    expect(homeLabels).toEqual(labels);

    await userEvent.click(within(homeMenu).getByRole("menuitem", { name: "Copy path" }));
    expect(h.clip).toHaveBeenCalledWith("E:\\q");
    await closed();

    const editMenu = await openMenuOn(card);
    await userEvent.click(within(editMenu).getByRole("menuitem", { name: "Edit workspace" }));
    expect(await screen.findByRole("complementary", { name: "Edit workspace" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Edit workspace" })).toBeNull());

    const row = sidebarRow();
    const sideMenu = await openMenuOn(row);
    expect(within(sideMenu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual(homeLabels);
    await userEvent.click(within(sideMenu).getByRole("menuitem", { name: "Reveal in File Explorer" }));
    expect(h.ex.reveal).toHaveBeenCalledWith("E:\\q");
    await closed();

    const favMenu = await openMenuOn(row);
    await userEvent.click(within(favMenu).getByRole("menuitem", { name: "Add to favourites" }));
    expect(h.api.setFavourite).toHaveBeenCalledWith("a1", true);
    expect(h.ex.reveal).toHaveBeenCalledTimes(1);
    await closed();

    const startMenu = await openMenuOn(row);
    await userEvent.click(within(startMenu).getByRole("menuitem", { name: "Start all" }));
    expect(h.api.startAll).toHaveBeenCalledWith("a1");
    await closed();
    // Right-clicking a workspace row never changed the view or the selected workspace.
    expect(screen.getByRole("heading", { name: "Home", level: 2 })).toBeInTheDocument();
  });

  it("R3: Delete from a workspace row asks first, Cancel leaves the workspace unchanged and confirming saves the remaining workspaces", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    let menu = await openMenuOn(sidebarRow());
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    const first = await screen.findByRole("dialog", { name: "Delete Qonsol?" });
    await userEvent.click(within(first).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete Qonsol?" })).toBeNull());
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(within(nav()).getByRole("button", { name: /^Qonsol/ })).toBeInTheDocument();

    menu = await openMenuOn(sidebarRow());
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    const second = await screen.findByRole("dialog", { name: "Delete Qonsol?" });
    await userEvent.click(within(second).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = h.api.saveWorkspaces.mock.calls[0][0] as Array<{ id: string }>;
    expect(saved.map((a) => a.id)).toEqual(["a2"]);
    await waitFor(() => expect(within(nav()).queryByRole("button", { name: /^Qonsol/ })).toBeNull());
  });

  it("R3: a workspace whose folder is gone still opens its menu and the reveal failure does not crash", async () => {
    h.api.pathsExist.mockImplementation(async (paths: string[]) => paths.map(() => false));
    h.ex.reveal.mockRejectedValueOnce(new Error("That folder is gone."));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect((await screen.findAllByText("Folder not found")).length).toBeGreaterThan(0);
    const menu = await openMenuOn(await homeCard());
    expect(within(menu).getByRole("menuitem", { name: "Start all" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Reveal in File Explorer" }));
    expect(h.ex.reveal).toHaveBeenCalledWith("E:\\q");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("App workspace-switch loading indication (R5, A3, A4)", () => {
  const loader = () => screen.queryByRole("status", { name: "Switching workspace…" });
  const openCard = async (name: string) => {
    const region = await screen.findByRole("region", { name: "All workspaces" });
    return within(region).getByRole("button", { name: `Open ${name}` });
  };
  const flush = async () => {
    await act(async () => {
      await Promise.resolve();
    });
  };

  it("R5: a Home-to-workspace switch shows nothing for 149 ms, appears at 150 ms, and hides on the running terminal's first output without waiting for git", async () => {
    h.states = [{ terminalId: "b1", state: { kind: "running" } }];
    h.api.gitInfo.mockImplementation(() => new Promise(() => {}));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const open = await openCard("Beta");

    vi.useFakeTimers();
    try {
      fireEvent.click(open);
      await flush();
      expect(loader()).toBeNull();
      act(() => {
        vi.advanceTimersByTime(149);
      });
      expect(loader()).toBeNull();
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(loader()).toBeInTheDocument();
      expect(h.hosts.b1?.onFirstOutput).toBeTypeOf("function");

      act(() => h.hosts.b1?.onFirstOutput?.());
      expect(loader()).toBeNull();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(loader()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("R5: a stopped active terminal that starts during the switch becomes ready on its first output", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const open = await openCard("Beta");

    vi.useFakeTimers();
    try {
      fireEvent.click(open);
      await flush();
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(loader()).toBeInTheDocument();
      act(() => h.hosts.b1?.onFirstOutput?.());
      expect(loader()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("R5: a running active terminal that fails or exits during the switch becomes ready on its status banner without waiting for output", async () => {
    h.states = [{ terminalId: "b1", state: { kind: "running" } }];
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const open = await openCard("Beta");

    vi.useFakeTimers();
    try {
      fireEvent.click(open);
      await flush();
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(loader()).toBeInTheDocument();
      act(() => h.hosts.b1?.onStatusBannerShown?.());
      expect(loader()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("R5/A4: switching to a workspace whose active editor tab is still opening waits for the editor to finish loading", async () => {
    let finish: ((value: ReturnType<typeof doc>) => void) | null = null;
    h.ed.takePending.mockResolvedValue(["E:\\q\\notes.md"]);
    h.ed.open.mockResolvedValue({
      id: "e1",
      path: "E:\\q\\notes.md",
      title: "notes.md",
      dirty: false,
      eol: "lf",
      encoding: "utf-8",
    });
    h.ed.load.mockImplementation(
      () =>
        new Promise<ReturnType<typeof doc>>((resolve) => {
          finish = resolve;
        }),
    );
    render(<App />);
    expect(await screen.findByRole("tab", { name: /notes\.md/ })).toBeInTheDocument();
    await waitFor(() => expect(loader()).toBeInTheDocument());
    act(() => finish?.(doc("e1", "E:\\q\\notes.md", "notes.md", "# notes")));
    await waitFor(() => expect(loader()).toBeNull());
    expect(screen.getByTestId("surface")).toHaveTextContent("# notes");
  });

  it("R5: a stopped terminal whose status banner appears while it mounts marks the switch ready without waiting out a stuck loader", async () => {
    h.autoBanner = true;
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const open = await openCard("Beta");

    vi.useFakeTimers();
    try {
      fireEvent.click(open);
      await flush();
      expect(h.hosts.b1?.visible).toBe(true);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(loader()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("R5/A4: a newer switch cancels the previous timer, and an already-opened terminal is ready immediately without showing the loader", async () => {
    h.view = view([
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
      { id: "a2", name: "Beta", root: "E:\\b", terminals: [T("b1", "api")] },
      { id: "a3", name: "Gamma", root: "E:\\g", terminals: [T("g1", "api")] },
    ]);
    h.states = [
      { terminalId: "t1", state: { kind: "running" } },
      { terminalId: "b1", state: { kind: "running" } },
      { terminalId: "g1", state: { kind: "running" } },
    ];
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const open = await openCard("Beta");

    vi.useFakeTimers();
    try {
      fireEvent.click(open);
      await flush();
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(loader()).toBeNull();

      const gamma = within(nav()).getByRole("button", { name: /^Gamma/ });
      fireEvent.click(gamma);
      await flush();
      act(() => {
        vi.advanceTimersByTime(60);
      });
      // Beta's earlier timer would have fired by now; it must not show for Gamma.
      expect(loader()).toBeNull();
      act(() => {
        vi.advanceTimersByTime(90);
      });
      expect(loader()).toBeInTheDocument();

      act(() => h.hosts.g1?.onFirstOutput?.());
      expect(loader()).toBeNull();

      // Returning to Beta, whose terminal was already opened, is ready at once.
      const beta = within(nav()).getByRole("button", { name: /^Beta/ });
      fireEvent.click(beta);
      await flush();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(loader()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
