// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as Array<{ terminalId: string; state: unknown }>,
  stateCb: null as null | ((p: { terminalId: string; appId?: string; state: unknown }) => void),
  repo: null as null | {
    toplevel: string;
    branch: string | null;
    detached: boolean;
    head: string | null;
    dirty: boolean;
    hasUpstream: boolean;
    ahead: number;
    behind: number;
    mergeInProgress?: boolean;
  },
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("./api/tauri", () => {
  for (const n of [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings", "gitSwitch", "gitFetch", "gitPull", "gitPush", "gitSync", "gitDeleteBranch",
    "gitStage", "gitUnstage", "gitDiscard", "gitMerge", "gitCheckoutCommit",
  ])
    h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitLog", "gitCommitFiles"])
    h.api[n] = vi.fn(async () => []);
  h.api.gitCommit = vi.fn(async () => "abc1234");
  h.api.gitBranches = vi.fn(async () => ({ current: "main", local: ["main", "feature"], remote: [] }));
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (paths: string[]) => paths.map(() => true));
  h.api.gitInfo = vi.fn(async () => h.repo);
  h.api.listShells = vi.fn(async () => [{ id: "powershell.exe", name: "Windows PowerShell", path: "a" }]);
  return {
    api: h.api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async (cb: (p: { terminalId: string; appId?: string; state: unknown }) => void) => {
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

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({ terminalId, visible }: { terminalId: string; visible: boolean }) => (
    <div data-testid={`host-${terminalId}`} data-visible={String(visible)} />
  ),
}));

import { App } from "./App";
import { taskRegistry } from "./shared/tasks/taskRegistry";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const view = (apps = [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "web")] }]): ConfigView => ({
  config: { version: 1, theme: "dark", shell: "powershell.exe", lastRunning: [], apps },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});
const repo = (o: Partial<NonNullable<typeof h.repo>> = {}) => ({
  toplevel: "E:\\q",
  branch: "main" as string | null,
  detached: false,
  head: "abc1234" as string | null,
  dirty: false,
  hasUpstream: true,
  ahead: 0,
  behind: 0,
  ...o,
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

async function openApp(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

async function openGitTab() {
  await userEvent.click(screen.getByRole("button", { name: "Git" }));
  return screen.findByRole("region", { name: "Git" }, { timeout: 5000 });
}

async function openTabMenu(el: Element) {
  fireEvent.contextMenu(el, { clientX: 10, clientY: 10 });
  return screen.findByRole("menu", { name: "Tab actions" });
}
const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const workspaceTabs = () =>
  [...document.querySelectorAll<HTMLElement>('[role="tab"][data-value]')].map((t) => t.dataset.value ?? "");

beforeEach(() => {
  taskRegistry.reset();
  h.view = view();
  h.states = [];
  h.stateCb = null;
  h.repo = null;
  for (const fn of Object.values(h.api)) fn.mockClear();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  for (const fn of Object.values(h.ex)) fn.mockReset();
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.load.mockImplementation(async (id: string) => doc(id, `E:/q/${id}.md`, id, "text"));
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  h.api.getConfig.mockImplementation(async () => h.view);
  h.api.gitInfo.mockImplementation(async () => h.repo);
  h.api.gitChanges = vi.fn(async () => []);
  h.api.gitLog = vi.fn(async () => []);
  h.api.gitBranches = vi.fn(async () => ({ current: "main", local: ["main", "feature"], remote: [] }));
  h.api.gitCommit = vi.fn(async () => "abc1234");
  localStorage.clear();
});

describe("revision 1 window integration (R2, R3, R4, R5, A1, A2)", () => {
  it("R2: a workspace view puts its name, controls and selected tab actions in the top bar and removes the old header and Git bar rows", async () => {
    render(<App />);
    await openApp();

    const banner = screen.getByRole("banner");
    expect(screen.getAllByRole("banner")).toHaveLength(1);
    expect(within(banner).getByText("Qonsol")).toBeInTheDocument();
    expect(within(banner).queryByText("Tinkerdeck")).toBeNull();
    const controls = within(banner).getByRole("group", { name: "Workspace" });
    expect(within(controls).getByRole("button", { name: /Start all/ })).toBeInTheDocument();
    expect(within(controls).getByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(within(controls).getByRole("button", { name: "Git" })).toBeInTheDocument();
    const actions = within(banner).getByRole("group", { name: "Tab actions" });
    expect(within(actions).getByRole("button", { name: /Start/ })).toBeEnabled();
    expect(within(actions).getByRole("button", { name: /Stop/ })).toBeDisabled();
    expect(within(actions).getByRole("button", { name: /Restart/ })).toBeEnabled();

    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Show git tools|Hide git tools|Close git panel/ })).toBeNull();
  });

  it("R2: Home and the editor view keep Tinkerdeck and offer no workspace-only top-bar controls", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const homeBanner = screen.getByRole("banner");
    expect(within(homeBanner).getByText("Tinkerdeck")).toBeInTheDocument();
    expect(within(homeBanner).queryByRole("group", { name: "Workspace" })).toBeNull();
    expect(within(homeBanner).queryByRole("group", { name: "Tab actions" })).toBeNull();
    expect(within(homeBanner).queryByRole("button", { name: "Git" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Editor" }));
    expect(await screen.findByRole("button", { name: "Open\u2026" })).toBeInTheDocument();
    const editorBanner = screen.getByRole("banner");
    expect(within(editorBanner).getByText("Tinkerdeck")).toBeInTheDocument();
    expect(within(editorBanner).queryByRole("group", { name: "Workspace" })).toBeNull();
    expect(within(editorBanner).queryByRole("button", { name: /Edit Qonsol/ })).toBeNull();
  });

  it("R2: selecting terminal, editor, Console and Browser tabs updates the top-bar action area, with none for Console and Browser", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\notes.md", "notes.md")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\notes.md", "notes.md", "# notes"));
    render(<App />);
    await openApp();
    const actions = () => screen.getByRole("group", { name: "Tab actions" });

    expect(within(actions()).getByRole("button", { name: /Start/ })).toBeInTheDocument();
    expect(within(actions()).queryByRole("toolbar", { name: "Editor actions" })).toBeNull();

    const editorTab = await screen.findByRole("tab", { name: /notes\.md/ });
    await userEvent.click(editorTab);
    const toolbar = await within(actions()).findByRole("toolbar", { name: "Editor actions" });
    expect(within(toolbar).getByRole("button", { name: "Save" })).toBeEnabled();
    expect(within(toolbar).getByRole("button", { name: /Save as/ })).toBeEnabled();
    expect(within(toolbar).getByRole("button", { name: "Raw" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "Preview" })).toBeInTheDocument();
    expect(within(actions()).queryByRole("button", { name: /Start|Stop|Restart/ })).toBeNull();

    await userEvent.click(tab(/Console/));
    await waitFor(() => expect(within(actions()).queryAllByRole("button")).toHaveLength(0));
    expect(within(actions()).queryByRole("toolbar", { name: "Editor actions" })).toBeNull();

    await userEvent.click(tab("Browser"));
    await waitFor(() => expect(within(actions()).queryAllByRole("button")).toHaveLength(0));
    expect(within(actions()).queryByRole("toolbar", { name: "Editor actions" })).toBeNull();
  });

  it("R2: a workspace with no terminals disables Start all and its Git button still opens the Git tab; a binary editor tab disables Save and Save as", async () => {
    h.view = view([{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [] }]);
    const first = render(<App />);
    await openApp();
    const controls = screen.getByRole("group", { name: "Workspace" });
    expect(within(controls).getByRole("button", { name: /Start all/ })).toBeDisabled();
    expect(within(controls).getByRole("button", { name: "Git" })).toBeEnabled();
    await openGitTab();
    expect(screen.queryByText("This workspace has no terminals.")).toBeNull();
    first.unmount();

    h.view = view();
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\logo.png", "logo.png")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("e1", "E:\\q\\logo.png", "logo.png", ""));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await userEvent.click(await screen.findByRole("tab", { name: /logo\.png/ }));
    const toolbar = await screen.findByRole("toolbar", { name: "Editor actions" });
    expect(within(toolbar).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(within(toolbar).getByRole("button", { name: /Save as/ })).toBeDisabled();
    expect(within(toolbar).queryByRole("button", { name: /Raw|Preview/ })).toBeNull();
  });

  it("R3: the top-bar Git button opens one Git tab with all existing Git tooling and no drawer or bar, and the button or footer branch reopens it", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    h.api.gitLog = vi.fn(async () => [
      { hash: "abc1234", short: "abc1234", parents: [], subject: "init", author: "Nyingi", date: 0, refs: [] },
    ]);
    render(<App />);
    await openApp();

    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(await within(footer).findByRole("button", { name: /main/ })).toBeInTheDocument();
    expect(within(screen.getByRole("banner")).queryByText("main")).toBeNull();

    let region = await openGitTab();
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
    expect(tab("Git")).toHaveAttribute("aria-selected", "true");
    expect(within(region).getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
    for (const name of [/Switch branch, current main/, "Refresh", "Fetch", /Pull/, /Push/, /Sync/, /Changes/, "History", /Console/]) {
      expect(within(region).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(await within(region).findByLabelText("a.txt")).toBeInTheDocument();
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_sidePane"]')).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Git" })).toBeNull();

    await userEvent.click(within(region).getByRole("button", { name: "History" }));
    expect(await within(region).findByText("init")).toBeInTheDocument();
    expect(within(region).getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");

    let menu = await openTabMenu(tab("Git"));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Git" })).toBeNull());
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();

    await userEvent.click(within(footer).getByRole("button", { name: /main/ }));
    region = await screen.findByRole("region", { name: "Git" }, { timeout: 5000 });
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
    expect(within(region).getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");

    menu = await openTabMenu(tab("Git"));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Git" })).toBeNull());
    await openGitTab();
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
  }, 15000);

  it("R3: the Git tab is a full-width flex column that never clips the tree or forces horizontal scrolling at 900px", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/git/Git.module.css`, "utf8");
    const gitTab = /\.gitTab\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(gitTab).toMatch(/flex:\s*1 1 auto/);
    expect(gitTab).toMatch(/min-width:\s*0/);
    expect(gitTab).toMatch(/min-height:\s*0/);
    expect(gitTab).toMatch(/overflow-y:\s*auto/);
    expect(gitTab).toMatch(/overflow-x:\s*hidden/);
    expect(css).toMatch(/\.gitTab\[hidden\]\s*\{[^}]*display:\s*none/);
  });

  it("R3/A2: closing the selected Git tab moves selection to the remaining tab in visible order and reopening restores its view and busy status in one UI", async () => {
    h.repo = repo();
    let finishFetch!: (value: string) => void;
    h.api.gitFetch = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finishFetch = resolve;
        }),
    );
    render(<App />);
    await openApp();
    const region = await openGitTab();
    await userEvent.click(within(region).getByRole("tab", { name: "History" }));
    await waitFor(() => expect(within(region).getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true"));
    await userEvent.click(within(region).getByRole("button", { name: "Fetch" }));
    expect(await within(region).findByRole("status")).toHaveTextContent(/Fetch/);
    expect(document.querySelectorAll('section[aria-label="Git"]')).toHaveLength(1);

    const menu = await openTabMenu(tab("Git"));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Git" })).toBeNull());
    await waitFor(() => expect(tab(/api/)).toHaveAttribute("aria-selected", "true"));
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(document.querySelectorAll('section[aria-label="Git"]')).toHaveLength(1);

    const reopened = await openGitTab();
    expect(within(reopened).getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");
    expect(within(reopened).getByRole("status")).toHaveTextContent(/Fetch/);
    expect(screen.getAllByRole("region", { name: "Git" })).toHaveLength(1);
    expect(document.querySelectorAll('section[aria-label="Git"]')).toHaveLength(1);

    await act(async () => {
      finishFetch("Fetched.");
    });
    expect(await within(reopened).findByText("Fetched.")).toBeInTheDocument();
  });

  it("R3/A2: switching to another workspace shows that workspace's Git tab state rather than the previous workspace's", async () => {
    h.view = view([
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
      { id: "a2", name: "Other", root: "E:\\o", terminals: [T("t2", "api")] },
    ]);
    h.repo = repo();
    h.api.gitLog = vi.fn(async () => [
      { hash: "abc1234", short: "abc1234", parents: [], subject: "init", author: "Nyingi", date: 0, refs: [] },
    ]);
    render(<App />);
    await openApp("Qonsol");
    let region = await openGitTab();
    await userEvent.click(within(region).getByRole("tab", { name: "History" }));
    expect(await within(region).findByText("init")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /^Other/ }));
    await screen.findByRole("button", { name: "Edit Other" });
    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /^Qonsol/ }));
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(tab("Git")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    await userEvent.click(tab("Git"));
    region = await screen.findByRole("region", { name: "Git" }, { timeout: 5000 });
    expect(within(region).getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");
    expect(await within(region).findByText("init")).toBeInTheDocument();
  });

  it("R4: the footer branch is absent without a current branch, opens or selects the Git tab without a Git operation, and is absent on Home and editor", async () => {
    h.repo = repo({ branch: null, detached: false, head: null });
    const first = render(<App />);
    await openApp();
    let footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(within(footer).queryByRole("button", { name: /main/ })).toBeNull();
    expect(
      within(footer)
        .getAllByRole("button")
        .filter((b) => !(b.getAttribute("aria-label") ?? "").startsWith("Resource usage"))
        .map((b) => b.textContent),
    ).toEqual([expect.stringContaining("Sidebar")]);
    first.unmount();

    h.repo = repo({ branch: "main" });
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    footer = screen.getByRole("contentinfo", { name: "Status" });
    const branch = await within(footer).findByRole("button", { name: /main/ });
    await userEvent.click(branch);
    const region = await screen.findByRole("region", { name: "Git" }, { timeout: 5000 });
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
    expect(tab("Git")).toHaveAttribute("aria-selected", "true");
    expect(within(region).getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
    expect(h.api.gitSwitch).not.toHaveBeenCalled();
    expect(h.api.gitFetch).not.toHaveBeenCalled();
    expect(h.api.gitPull).not.toHaveBeenCalled();
    expect(h.api.gitPush).not.toHaveBeenCalled();
    expect(h.api.gitSync).not.toHaveBeenCalled();

    await userEvent.click(within(footer).getByRole("button", { name: /main/ }));
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: /Home/ }));
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(within(screen.getByRole("contentinfo", { name: "Status" })).queryByRole("button", { name: /main/ })).toBeNull();
  });

  it("R4: switching branches with running terminals updates the footer branch when confirmed and leaves it unchanged when cancelled", async () => {
    h.repo = repo();
    let branch = "main";
    h.states = [{ terminalId: "t1", state: { kind: "running" } }];
    h.api.gitInfo = vi.fn(async () => repo({ branch }));
    h.api.gitSwitch = vi.fn(async () => {
      branch = "feature";
    });
    h.api.stopTerminal.mockImplementation(async () => {
      h.stateCb?.({ terminalId: "t1", appId: "a1", state: { kind: "stopped" } });
    });
    render(<App />);
    await openApp();
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    expect(await within(footer).findByRole("button", { name: /main/ })).toBeInTheDocument();

    const region = await openGitTab();
    const switchMenu = async () => {
      await userEvent.click(within(region).getByRole("button", { name: /Switch branch, current/ }));
      return within(await screen.findByRole("dialog", { name: "Switch branch" }));
    };
    let menu = await switchMenu();
    await userEvent.click(menu.getByRole("button", { name: "feature" }));
    const dialog = await screen.findByRole("dialog", { name: "Switch to feature?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(h.api.gitSwitch).not.toHaveBeenCalled();
    expect(within(footer).getByRole("button", { name: /main/ })).toBeInTheDocument();

    menu = await switchMenu();
    await userEvent.click(menu.getByRole("button", { name: "feature" }));
    const confirm = await screen.findByRole("dialog", { name: "Switch to feature?" });
    await userEvent.click(within(confirm).getByRole("button", { name: "Stop all, switch, Start all" }));
    await waitFor(() => expect(h.api.gitSwitch).toHaveBeenCalledWith("a1", "feature"));
    await waitFor(() => expect(within(footer).getByRole("button", { name: /feature/ })).toBeInTheDocument());
  });

  it("R5: right-clicking does not select, Close others on Git leaves only Git, and Close others on Browser closes Git and all others leaving Browser selected", async () => {
    h.repo = repo();
    const first = render(<App />);
    await openApp();
    await openGitTab();
    let menu = await openTabMenu(tab("Git"));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close others" }));
    expect(workspaceTabs()).toHaveLength(1);
    expect(workspaceTabs()[0]).toMatch(/^git:/);
    expect(tab("Git")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull();
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    first.unmount();

    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await openGitTab();
    const browserTab = tab("Browser");
    const gitTab = tab("Git");
    menu = await openTabMenu(browserTab);
    expect(browserTab).toHaveAttribute("aria-selected", "false");
    expect(gitTab).toHaveAttribute("aria-selected", "true");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close others" }));
    expect(workspaceTabs()).toHaveLength(1);
    expect(tab("Browser")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R5: Close all with Browser and Git tabs open closes both and every other tab leaving the strip empty, and the Git button reopens Git", async () => {
    h.repo = repo();
    render(<App />);
    await openApp();
    await openGitTab();
    expect(tab("Browser")).toBeInTheDocument();
    const menu = await openTabMenu(tab("Git"));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close all" }));
    expect(workspaceTabs()).toHaveLength(0);
    expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();

    await openGitTab();
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
  });

  it("R5/R6: Close to the left and Close to the right on the edge tabs close nothing, and Close to the left on Browser closes Git and every tab to its left", async () => {
    h.repo = repo();
    render(<App />);
    await openApp();
    await openGitTab();
    const all = workspaceTabs();
    expect(all).toEqual(["git:a1", "t1", "t2", "console-a1", "browser:a1"]);

    let menu = await openTabMenu(tab("Git"));
    expect(within(menu).getByRole("menuitem", { name: "Close to the left" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");
    expect(workspaceTabs()).toEqual(all);

    menu = await openTabMenu(tab("Browser"));
    expect(within(menu).getByRole("menuitem", { name: "Close to the right" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close to the left" }));
    expect(workspaceTabs()).toHaveLength(1);
    expect(tab("Browser")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R5/R6: Close to the right on the Browser tab is disabled at the right edge, while Close to the right on Console closes Browser", async () => {
    h.repo = repo();
    render(<App />);
    await openApp();
    await openGitTab();

    let menu = await openTabMenu(tab("Browser"));
    expect(within(menu).getByRole("menuitem", { name: "Close to the right" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");

    menu = await openTabMenu(tab(/Console/));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close to the right" }));
    expect(screen.queryByRole("tab", { name: "Browser" })).toBeNull();
    expect(tab("Git")).toHaveAttribute("aria-selected", "true");
    expect(tab(/Console/)).toBeInTheDocument();
    expect(tab(/api/)).toBeInTheDocument();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("A2: switching away from the Git tab and back keeps the typed commit message", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    render(<App />);
    await openApp();
    await openGitTab();
    const box = await screen.findByLabelText("Commit message");
    await userEvent.type(box, "wip keep me");
    expect(box).toHaveValue("wip keep me");

    await userEvent.click(tab(/api/));
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    await userEvent.click(tab("Git"));
    expect(await screen.findByLabelText("Commit message")).toHaveValue("wip keep me");
  });

  it("A2: while hidden or closed the Git tab starts no Changes or History loads or polls and mounts no second Git UI", async () => {
    h.repo = repo({ dirty: true });
    h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
    h.api.gitLog = vi.fn(async () => [
      { hash: "abc1234", short: "abc1234", parents: [], subject: "init", author: "Nyingi", date: 0, refs: [] },
    ]);
    render(<App />);
    await openApp();
    await openGitTab();
    await waitFor(() => expect(h.api.gitChanges).toHaveBeenCalled());
    const changes = h.api.gitChanges.mock.calls.length;

    await userEvent.click(tab(/api/));
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
    fireEvent.focus(window);
    await new Promise((r) => setTimeout(r, 50));
    expect(h.api.gitChanges.mock.calls.length).toBe(changes);
    expect(document.querySelectorAll('section[aria-label="Git"]')).toHaveLength(1);

    await userEvent.click(tab("Git"));
    const visible = await screen.findByRole("region", { name: "Git" }, { timeout: 5000 });
    await userEvent.click(within(visible).getByRole("tab", { name: "History" }));
    await waitFor(() => expect(h.api.gitLog).toHaveBeenCalled());
    const logs = h.api.gitLog.mock.calls.length;
    const changesAfterHistory = h.api.gitChanges.mock.calls.length;

    const menu = await openTabMenu(tab("Git"));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("tab", { name: "Git" })).toBeNull());
    fireEvent.focus(window);
    await new Promise((r) => setTimeout(r, 50));
    expect(h.api.gitLog.mock.calls.length).toBe(logs);
    expect(h.api.gitChanges.mock.calls.length).toBe(changesAfterHistory);
    expect(document.querySelectorAll('section[aria-label="Git"]')).toHaveLength(1);
    expect(screen.queryByRole("region", { name: "Git" })).toBeNull();
  });
});
