import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown,
  states: [] as unknown[],
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  browser: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("./api/tauri", () => {
  const names = [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings", "gitSwitch", "gitFetch", "gitPull", "gitPush", "gitSync", "gitDeleteBranch",
    "gitStage", "gitUnstage", "gitDiscard", "gitMerge", "gitCheckoutCommit",
  ];
  for (const n of names) h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitLog", "gitCommitFiles"])
    h.api[n] = vi.fn(async () => []);
  h.api.gitCommit = vi.fn(async () => "abc1234");
  h.api.gitBranches = vi.fn(async () => ({ current: "main", local: ["main"], remote: [] }));
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (p: string[]) => p.map(() => true));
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
    errorText: (e: unknown) => String(e),
  };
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

vi.mock("./api/editor", () => {
  for (const n of ["list", "open", "newDoc", "load", "snapshot", "save", "close", "restore", "discard", "takePending", "touch", "pickOpenPaths", "pickSavePath", "readBytes"])
    h.ed[n] = vi.fn();
  h.ed.onOpen = vi.fn(async () => () => {});
  return { editorApi: h.ed };
});

vi.mock("./api/browser", () => {
  for (const n of ["open", "navigate", "back", "forward", "reload", "setBounds", "setVisible", "offload", "forget", "state", "onState"])
    h.browser[n] = vi.fn();
  h.browser.open.mockImplementation(async (workspaceId: string) => ({ workspaceId, url: "", canBack: false, canForward: false, live: true, loading: false }));
  h.browser.setBounds.mockResolvedValue(undefined);
  h.browser.setVisible.mockResolvedValue(undefined);
  h.browser.offload.mockImplementation(async (workspaceId: string) => ({ workspaceId, url: "", canBack: false, canForward: false, live: false, loading: false }));
  h.browser.forget.mockResolvedValue(undefined);
  h.browser.state.mockImplementation(async (workspaceId: string) => ({ workspaceId, url: "", canBack: false, canForward: false, live: false, loading: false }));
  h.browser.onState.mockResolvedValue(() => {});
  return { browserApi: h.browser };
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

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const view = (apps = [
  { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "web")] },
  { id: "a2", name: "Other", root: "E:\\o", terminals: [T("t3", "shell"), T("t4", "logs")] },
]): ConfigView => ({
  config: { version: 1, theme: "dark", shell: "powershell.exe", lastRunning: [], apps },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

const entry = (id: string, path: string, title: string) => ({
  id,
  path,
  title,
  dirty: false,
  eol: "lf",
  encoding: "utf-8",
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const repo = () => ({
  toplevel: "E:\\q",
  branch: "main",
  detached: false,
  head: "abc1234",
  dirty: false,
  hasUpstream: true,
  ahead: 0,
  behind: 0,
});

beforeEach(() => {
  Object.values(h.api).forEach((f) => f.mockClear());
  for (const f of Object.values(h.ed)) f.mockReset();
  for (const f of Object.values(h.browser)) f.mockClear();
  for (const f of Object.values(h.ex)) f.mockReset();
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.load.mockImplementation(async (id: string) => ({
    id, path: `E:/q/${id}.md`, title: `${id}.md`, content: "text", dirty: false, eol: "lf", encoding: "utf-8",
  }));
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  h.api.getConfig.mockImplementation(async () => h.view);
  h.api.terminalStates.mockImplementation(async () => h.states);
  h.api.gitInfo.mockImplementation(async () => null);
  h.api.gitChanges.mockImplementation(async () => []);
  h.api.gitLog.mockImplementation(async () => []);
  h.view = view();
  h.states = [];
  localStorage.clear();
});

async function openApp(name: string) {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

const selectedTabs = () =>
  [...document.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]')].map((t) => t.dataset.value ?? "");

async function openTabMenu(el: Element) {
  fireEvent.contextMenu(el, { clientX: 10, clientY: 10 });
  return screen.findByRole("menu", { name: "Tab actions" });
}

async function refreshEverything() {
  fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
  const palette = await screen.findByRole("dialog", { name: "Command palette" });
  await userEvent.click(within(palette).getByRole("button", { name: /Refresh everything/ }));
}

describe("session selection restore and persist (R1, R2, R3)", () => {
  it("R1/R2/R3: restores the saved workspace, view and selected tab with no extra core request and no writes", async () => {
    localStorage.setItem("td.session.workspace", "a2");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a2: "t4" }));
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    render(<App />);
    await screen.findByRole("button", { name: "Edit Other" });

    expect(screen.getByRole("tab", { name: /logs/ })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByTestId("host-t4")).toHaveAttribute("data-visible", "true");
    expect(h.api.getConfig).toHaveBeenCalledTimes(1);
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.getItem("td.session.workspace")).toBe("a2");
    expect(localStorage.getItem("td.session.view")).toBe("app");
    expect(localStorage.getItem("td.session.tabs")).toBe('{"a2":"t4"}');
    setItem.mockRestore();
  });

  it("R1/R2: a fresh mount opens Home with the first workspace and writes no selection keys", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(Object.keys(localStorage)).toEqual([]);
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it("R1: a saved workspace that no longer exists falls back to the first configured workspace", async () => {
    localStorage.setItem("td.session.workspace", "removed");
    localStorage.setItem("td.session.view", "home");
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp("Qonsol");
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(h.api.getConfig).toHaveBeenCalledTimes(1);
  });

  it("R1: a configuration with no workspaces opens Home in its normal empty state", async () => {
    h.view = view([]);
    render(<App />);
    expect(await screen.findByText(/No workspaces yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add your first workspace" })).toBeInTheDocument();
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it("R1/R2/R3: with storage throwing the app opens, switches workspace and tab, and refreshes", async () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    try {
      render(<App />);
      await screen.findByRole("heading", { name: "Home", level: 2 });
      await openApp("Qonsol");
      await userEvent.click(screen.getByRole("button", { name: /^Other/ }));
      await screen.findByRole("button", { name: "Edit Other" });
      await userEvent.click(screen.getByRole("tab", { name: /logs/ }));
      expect(screen.getByRole("tab", { name: /logs/ })).toHaveAttribute("aria-selected", "true");

      const statesCalls = h.api.terminalStates.mock.calls.length;
      fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
      const palette = await screen.findByRole("dialog", { name: "Command palette" });
      await userEvent.click(within(palette).getByRole("button", { name: /Refresh everything/ }));
      await waitFor(() => expect(h.api.terminalStates.mock.calls.length).toBeGreaterThan(statesCalls));
      expect(screen.getByRole("button", { name: "Edit Other" })).toBeInTheDocument();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });

  it("R2: restores the editor view when an unowned editor tab is open and falls back to Home when none is", async () => {
    const loose = entry("e2", "C:\\loose\\a.md", "a.md");
    h.ed.list.mockResolvedValue({ open: [loose], bin: [] });
    h.ed.load.mockImplementation(async () => ({
      id: "e2", path: "C:\\loose\\a.md", title: "a.md", content: "# a", dirty: false, eol: "lf", encoding: "utf-8",
    }));
    localStorage.setItem("td.session.view", "editor");
    localStorage.setItem("td.session.workspace", "a1");
    const first = render(<App />);
    expect(await screen.findByRole("button", { name: "Open…" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Home", level: 2 })).toBeNull();
    first.unmount();

    h.ed.list.mockResolvedValue({ open: [], bin: [] });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
  });

  it("R2: a restored editor view paints no Home flash while the editor's open files load", async () => {
    const pending = deferred<{ open: unknown[]; bin: unknown[] }>();
    h.ed.list.mockReturnValue(pending.promise);
    h.ed.load.mockImplementation(async () => ({
      id: "e2", path: "C:\\loose\\a.md", title: "a.md", content: "# a", dirty: false, eol: "lf", encoding: "utf-8",
    }));
    localStorage.setItem("td.session.view", "editor");
    localStorage.setItem("td.session.workspace", "a1");
    render(<App />);
    await waitFor(() => expect(h.api.getConfig).toHaveBeenCalled());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Home", level: 2 })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open Qonsol" })).toBeNull();

    pending.resolve({ open: [entry("e2", "C:\\loose\\a.md", "a.md")], bin: [] });
    expect(await screen.findByRole("button", { name: "Open…" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Home", level: 2 })).toBeNull();
  });

  it("R2: restores the editor view with no configured workspaces and no Home flash while open files load", async () => {
    h.view = view([]);
    const pending = deferred<{ open: unknown[]; bin: unknown[] }>();
    h.ed.list.mockReturnValue(pending.promise);
    h.ed.load.mockImplementation(async () => ({
      id: "e2", path: "C:\\loose\\a.md", title: "a.md", content: "# a", dirty: false, eol: "lf", encoding: "utf-8",
    }));
    localStorage.setItem("td.session.view", "editor");
    localStorage.setItem("td.session.workspace", "removed");
    render(<App />);
    await waitFor(() => expect(h.api.getConfig).toHaveBeenCalled());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Home", level: 2 })).toBeNull();

    pending.resolve({ open: [entry("e2", "C:\\loose\\a.md", "a.md")], bin: [] });
    expect(await screen.findByRole("button", { name: "Open…" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Home", level: 2 })).toBeNull();
  });

  it("R2: a workspace view with a remembered editor tab paints no Home flash while open files load", async () => {
    const pending = deferred<{ open: unknown[]; bin: unknown[] }>();
    h.ed.list.mockReturnValue(pending.promise);
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "e1" }));
    render(<App />);
    await waitFor(() => expect(h.api.getConfig).toHaveBeenCalled());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Home", level: 2 })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Qonsol" })).toBeNull();

    pending.resolve({ open: [entry("e1", "E:\\q\\notes.md", "notes.md")], bin: [] });
    const tab = await screen.findByRole("tab", { name: /notes\.md/ });
    await waitFor(() => expect(tab).toHaveAttribute("aria-selected", "true"));
    expect(screen.queryByRole("heading", { name: "Home", level: 2 })).toBeNull();
  });

  it("R2: a saved workspace view whose workspace was removed opens Home, not another workspace", async () => {
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.workspace", "removed");
    localStorage.setItem("td.session.tabs", JSON.stringify({ removed: "t1" }));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.queryByRole("button", { name: "Edit Qonsol" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit Other" })).toBeNull();
  });

  it("R2: an unknown or malformed saved view opens Home", async () => {
    localStorage.setItem("td.session.view", "not-a-view");
    const first = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    first.unmount();

    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.workspace", "a1");
    const second = render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    second.unmount();

    localStorage.removeItem("td.session.view");
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
  });

  it("R3: restores a selected non-default terminal tab", async () => {
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "t2" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.getByRole("tab", { name: /web/ })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByTestId("host-t2")).toHaveAttribute("data-visible", "true");
  });

  it("R3: restores a selected Console tab as a fresh console session without starting other terminals", async () => {
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "console-a1" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1"));
    expect(screen.getAllByRole("tab", { name: /Console/ })).toHaveLength(1);
    expect(screen.getByRole("tab", { name: /Console/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("host-console-a1:1")).toHaveAttribute("data-visible", "true");
    expect(h.api.startTerminal).toHaveBeenCalledTimes(1);
    expect(h.api.startTerminal).not.toHaveBeenCalledWith("a1", "t1");
    expect(h.api.startTerminal).not.toHaveBeenCalledWith("a1", "t2");
  });

  it("R3: restores a selected Browser tab without duplicating it", async () => {
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "browser:a1" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.getAllByRole("tab", { name: "Browser" })).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Browser" })).toHaveAttribute("aria-selected", "true");
  });

  it("R3: restores a selected Git tab without duplicating it", async () => {
    h.api.gitInfo.mockImplementation(async () => repo());
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "git:a1" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(await screen.findByRole("region", { name: "Git" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByRole("tab", { name: "Git" })).toHaveLength(1);
    expect(screen.getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
  });

  it("R3: restores a workspace-owned editor tab before selecting it, after validating open files", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\notes.md", "notes.md")], bin: [] });
    h.ed.load.mockImplementation(async () => ({
      id: "e1", path: "E:\\q\\notes.md", title: "notes.md", content: "# notes", dirty: false, eol: "lf", encoding: "utf-8",
    }));
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "e1" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    const tab = await screen.findByRole("tab", { name: /notes\.md/ });
    await waitFor(() => expect(tab).toHaveAttribute("aria-selected", "true"));
    expect(h.ed.load).toHaveBeenCalledWith("e1");
  });

  it("R3: each workspace remembers its own selected tab and refreshing on B restores B's tab", async () => {
    localStorage.setItem("td.sidebarCollapsed", "0");
    const first = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp("Qonsol");
    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("td.session.tabs") ?? "null")).toEqual({ a1: "t2" }),
    );

    await userEvent.click(screen.getByRole("button", { name: /^Other/ }));
    await screen.findByRole("button", { name: "Edit Other" });
    await userEvent.click(screen.getByRole("tab", { name: /logs/ }));
    await waitFor(() =>
      expect(JSON.parse(localStorage.getItem("td.session.tabs") ?? "null")).toEqual({ a1: "t2", a2: "t4" }),
    );
    expect(localStorage.getItem("td.session.view")).toBe("app");
    expect(localStorage.getItem("td.session.workspace")).toBe("a2");
    expect(Object.keys(localStorage).sort()).toEqual([
      "td.session.tabs",
      "td.session.view",
      "td.session.workspace",
      "td.sidebarCollapsed",
    ]);
    first.unmount();

    render(<App />);
    await screen.findByRole("button", { name: "Edit Other" });
    expect(screen.getByRole("tab", { name: /logs/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /web/ })).toBeNull();
    expect(JSON.parse(localStorage.getItem("td.session.tabs") ?? "null")).toEqual({ a1: "t2", a2: "t4" });
  });

  it("R3: a stale or removed remembered tab falls back to the workspace default", async () => {
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "gone" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
  });

  it("R3: a stale editor tab falls back to the default terminal once files are checked", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\notes.md", "notes.md")], bin: [] });
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "e-closed" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await waitFor(() => expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("tab", { name: /e1\.md/ })).toHaveAttribute("aria-selected", "false");
  });

  it("R3: a malformed tab map or non-string entry is ignored and other workspaces' entries do not leak", async () => {
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", '{"a1": 4, "gone": "t2"}');
    const first = render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    first.unmount();

    localStorage.setItem("td.session.tabs", "not json");
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
  });

  it("R3: a zero-terminal workspace with no remembered tab restores no selected tab", async () => {
    h.view = view([{ id: "a1", name: "Empty", root: "C:\\e", terminals: [] }]);
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "gone" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Empty" });
    expect(screen.getByText("This workspace has no terminals.")).toBeInTheDocument();
    expect(selectedTabs()).toEqual([]);
  });

  it("R3: deleting a workspace removes only its stored tab entry", async () => {
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "t2", a2: "t4" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete workspace" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete Qonsol?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalled());
    expect(JSON.parse(localStorage.getItem("td.session.tabs") ?? "null")).toEqual({ a2: "t4" });
    await screen.findByRole("heading", { name: "Home", level: 2 });
  });

  it("R4: Refresh everything re-reads terminal states and shells while keeping the restored workspace, view and tab", async () => {
    localStorage.setItem("td.session.workspace", "a2");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a2: "t4" }));
    h.states = [{ terminalId: "t4", state: { kind: "stopped" } }];
    render(<App />);
    await screen.findByRole("button", { name: "Edit Other" });
    expect(screen.getByRole("tab", { name: /logs/ })).toHaveAttribute("aria-selected", "true");
    const actions = screen.getByRole("group", { name: "Tab actions" });
    expect(within(actions).getByRole("button", { name: /Stop/ })).toBeDisabled();

    const statesBefore = h.api.terminalStates.mock.calls.length;
    const shellsBefore = h.api.listShells.mock.calls.length;
    h.states = [{ terminalId: "t4", state: { kind: "running" } }];
    await refreshEverything();

    await waitFor(() => expect(h.api.terminalStates.mock.calls.length).toBeGreaterThan(statesBefore));
    expect(h.api.listShells.mock.calls.length).toBeGreaterThan(shellsBefore);
    expect(screen.getByRole("button", { name: "Edit Other" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /logs/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() =>
      expect(within(screen.getByRole("group", { name: "Tab actions" })).getByRole("button", { name: /Stop/ })).toBeEnabled(),
    );
    expect(localStorage.getItem("td.session.workspace")).toBe("a2");
    expect(localStorage.getItem("td.session.view")).toBe("app");
    expect(JSON.parse(localStorage.getItem("td.session.tabs") ?? "null")).toEqual({ a2: "t4" });
  });

  it("R4: refreshed data that removes the selected workspace or its tab falls back to a valid default", async () => {
    localStorage.setItem("td.session.workspace", "a2");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a2: "t4" }));
    const first = render(<App />);
    await screen.findByRole("button", { name: "Edit Other" });
    expect(screen.getByRole("tab", { name: /logs/ })).toHaveAttribute("aria-selected", "true");
    first.unmount();

    h.view = view([{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "web")] }]);
    const second = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.queryByRole("tab", { name: /logs/ })).toBeNull();
    second.unmount();

    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "removed-tab" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /removed-tab/ })).toBeNull();
  });

  it("R5: Browser tab Refresh reloads only that browser and keeps selection, tabs and other data", async () => {
    h.browser.reload.mockResolvedValue({
      workspaceId: "a1", url: "https://example.com", canBack: false, canForward: false, live: true, loading: false,
    });
    render(<App />);
    await openApp("Qonsol");
    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    expect(selectedTabs()).toEqual(["t2"]);
    const statesBefore = h.api.terminalStates.mock.calls.length;
    h.browser.reload.mockClear();

    const menu = await openTabMenu(screen.getByRole("tab", { name: "Browser" }));
    expect(within(menu).getByRole("menuitem", { name: "Refresh" })).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Refresh" }));
    await waitFor(() => expect(h.browser.reload).toHaveBeenCalledWith("a1"));
    expect(h.browser.reload).toHaveBeenCalledTimes(1);
    expect(selectedTabs()).toEqual(["t2"]);
    expect(screen.getByRole("tab", { name: "Browser" })).toHaveAttribute("aria-selected", "false");
    expect(h.api.terminalStates.mock.calls.length).toBe(statesBefore);

    h.browser.reload.mockClear();
    h.browser.reload.mockRejectedValueOnce(new Error("page unreachable"));
    const again = await openTabMenu(screen.getByRole("tab", { name: "Browser" }));
    await userEvent.click(within(again).getByRole("menuitem", { name: "Refresh" }));
    await waitFor(() => expect(h.browser.reload).toHaveBeenCalledWith("a1"));
    expect(selectedTabs()).toEqual(["t2"]);
    expect(screen.getByRole("tab", { name: "Browser" })).toBeInTheDocument();
    expect(h.api.terminalStates.mock.calls.length).toBe(statesBefore);
  });

  it("REV-1/R5: a failed Browser tab Refresh shows that tab's error alert while selection and other tabs stay unchanged", async () => {
    await import("./features/browser/WorkspaceBrowser");
    render(<App />);
    await openApp("Qonsol");
    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    expect(selectedTabs()).toEqual(["t2"]);
    const statesBefore = h.api.terminalStates.mock.calls.length;

    h.browser.reload.mockRejectedValueOnce(new Error("page unreachable"));
    const menu = await openTabMenu(screen.getByRole("tab", { name: "Browser" }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Refresh" }));
    await waitFor(() => expect(h.browser.reload).toHaveBeenCalledWith("a1"));
    expect(selectedTabs()).toEqual(["t2"]);
    expect(screen.getByRole("tab", { name: "Browser" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Browser" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("page unreachable");
    expect(h.api.terminalStates.mock.calls.length).toBe(statesBefore);
  });

  it("R5: Git tab Refresh re-reads only that repository and keeps the Git tab selected and other tabs untouched", async () => {
    h.api.gitInfo.mockImplementation(async () => repo());
    h.api.gitChanges.mockImplementation(async () => []);
    h.api.gitLog.mockImplementation(async () => []);
    h.api.gitBranches.mockImplementation(async () => ({ current: "main", local: ["main"], remote: [] }));
    render(<App />);
    await openApp("Qonsol");
    await userEvent.click(screen.getByRole("button", { name: "Git" }));
    await screen.findByRole("region", { name: "Git" }, { timeout: 5000 });
    await waitFor(() => expect(h.api.gitInfo).toHaveBeenCalledWith("a1"));
    expect(selectedTabs().filter(Boolean)).toEqual(["git:a1"]);

    h.api.gitInfo.mockClear();
    h.api.gitChanges.mockClear();
    h.api.gitLog.mockClear();
    h.api.gitBranches.mockClear();
    const statesBefore = h.api.terminalStates.mock.calls.length;
    const menu = await openTabMenu(screen.getByRole("tab", { name: "Git" }));
    expect(within(menu).getByRole("menuitem", { name: "Refresh" })).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Refresh" }));

    await waitFor(() => expect(h.api.gitInfo).toHaveBeenCalledWith("a1"));
    await waitFor(() => expect(h.api.gitChanges).toHaveBeenCalledWith("a1"));
    expect(h.api.gitInfo.mock.calls.every((c) => c[0] === "a1")).toBe(true);
    expect(h.api.gitChanges.mock.calls.every((c) => c[0] === "a1")).toBe(true);
    expect(selectedTabs().filter(Boolean)).toEqual(["git:a1"]);
    expect(screen.getByRole("region", { name: "Git" })).toBeInTheDocument();
    expect(h.api.terminalStates.mock.calls.length).toBe(statesBefore);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R5/A2: clean editor tab Refresh re-reads only that file and shows the new disk content without dirtying it", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\notes.md", "notes.md")], bin: [] });
    let reads = 0;
    h.ed.load.mockImplementation(async (id: string) => ({
      id,
      path: "E:\\q\\notes.md",
      title: "notes.md",
      content: ++reads === 1 ? "# old disk" : "# new disk",
      dirty: false,
      eol: "lf",
      encoding: "utf-8",
    }));
    render(<App />);
    await openApp("Qonsol");
    await userEvent.click(await screen.findByRole("tab", { name: /notes\.md/ }));
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("# old disk"));

    h.ed.load.mockClear();
    h.ed.snapshot.mockClear();
    h.ed.save.mockClear();
    const statesBefore = h.api.terminalStates.mock.calls.length;
    const menu = await openTabMenu(screen.getByRole("tab", { name: /notes\.md/ }));
    expect(within(menu).getByRole("menuitem", { name: "Refresh" })).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Refresh" }));

    await waitFor(() => expect(h.ed.load).toHaveBeenCalledWith("e1"));
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("# new disk"));
    expect(h.ed.snapshot).not.toHaveBeenCalled();
    expect(h.ed.save).not.toHaveBeenCalled();
    expect(selectedTabs()).toEqual(["e1"]);
    expect(screen.getByRole("tab", { name: /api/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /web/ })).toBeInTheDocument();
    expect(h.api.terminalStates.mock.calls.length).toBe(statesBefore);
  });

  it("R5: refreshing an editor tab that is not selected works on it without selecting it", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\notes.md", "notes.md")], bin: [] });
    h.ed.load.mockResolvedValue({
      id: "e1", path: "E:\\q\\notes.md", title: "notes.md", content: "# notes", dirty: false, eol: "lf", encoding: "utf-8",
    });
    render(<App />);
    await openApp("Qonsol");
    await userEvent.click(screen.getByRole("tab", { name: /web/ }));
    expect(selectedTabs()).toEqual(["t2"]);
    h.ed.load.mockClear();

    const menu = await openTabMenu(await screen.findByRole("tab", { name: /notes\.md/ }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Refresh" }));
    await waitFor(() => expect(h.ed.load).toHaveBeenCalledWith("e1"));
    expect(selectedTabs()).toEqual(["t2"]);
    expect(screen.getByRole("tab", { name: /notes\.md/ })).toHaveAttribute("aria-selected", "false");
  });

  it("R5: a failed editor refresh shows that tab's error state while tabs and selection stay unchanged", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("e1", "E:\\q\\notes.md", "notes.md")], bin: [] });
    h.ed.load.mockResolvedValueOnce({
      id: "e1", path: "E:\\q\\notes.md", title: "notes.md", content: "# notes", dirty: false, eol: "lf", encoding: "utf-8",
    });
    render(<App />);
    await openApp("Qonsol");
    await userEvent.click(await screen.findByRole("tab", { name: /notes\.md/ }));
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("# notes"));
    h.ed.load.mockRejectedValueOnce(new Error("The file was not found: E:\\q\\notes.md"));

    const menu = await openTabMenu(screen.getByRole("tab", { name: /notes\.md/ }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Refresh" }));
    await waitFor(() => expect(h.ed.load).toHaveBeenCalledWith("e1"));
    await waitFor(() => expect(screen.getAllByText(/not found/).length).toBeGreaterThan(0));
    expect(selectedTabs()).toEqual(["e1"]);
    expect(screen.getByRole("tab", { name: /api/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /web/ })).toBeInTheDocument();
  });

  it("R6: a dirty editor tab restored and refreshed keeps its unsaved edits and hides Refresh", async () => {
    h.ed.list.mockResolvedValue({
      open: [{ ...entry("e1", "E:\\q\\notes.md", "notes.md"), dirty: true }],
      bin: [],
    });
    h.ed.load.mockResolvedValue({
      id: "e1", path: "E:\\q\\notes.md", title: "notes.md", content: "# draft kept", dirty: true, eol: "lf", encoding: "utf-8",
    });
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "e1" }));
    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await waitFor(() => expect(screen.getByTestId("surface")).toHaveTextContent("# draft kept"));
    expect(selectedTabs()).toEqual(["e1"]);
    const statesBefore = h.api.terminalStates.mock.calls.length;
    await refreshEverything();
    await waitFor(() => expect(h.api.terminalStates.mock.calls.length).toBeGreaterThan(statesBefore));

    expect(screen.getByTestId("surface")).toHaveTextContent("# draft kept");
    expect(selectedTabs()).toEqual(["e1"]);
    expect(h.ed.save).not.toHaveBeenCalled();
    expect(h.ed.snapshot).not.toHaveBeenCalled();
    expect(h.ed.discard).not.toHaveBeenCalled();
    const menu = await openTabMenu(screen.getByRole("tab", { name: /notes\.md/ }));
    expect(within(menu).queryByRole("menuitem", { name: "Refresh" })).toBeNull();
  });
});
