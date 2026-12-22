// Window-level revision 4 guarantees (R14, R15, R16, R17, A1, A2, A3, A4): a failed placement
// save leaves saved and shown placement untouched, Show in FAB terminals are never auto-displayed
// from the tab strip or sidebar, prompt data and terminal names/status stay inside the window,
// and the FAB/footer menus and prompt queue stay bounded at 100 entries and 10 prompts.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDef, ConfigView, StatePayload, TerminalDef } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as StatePayload[],
  stateCb: null as null | ((p: StatePayload) => void),
  stdinCb: null as null | ((event: unknown) => void),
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
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitLog", "gitBranches", "gitCommitFiles"])
    h.api[n] = vi.fn(async () => []);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (paths: string[]) => paths.map(() => true));
  h.api.gitInfo = vi.fn(async () => null);
  h.api.listShells = vi.fn(async () => [{ id: "powershell.exe", name: "Windows PowerShell", path: "a" }]);
  return {
    api: h.api,
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async (cb: (p: StatePayload) => void) => {
      h.stateCb = cb;
      return () => {};
    }),
    onCloseRequested: vi.fn(async () => () => {}),
    onStdinPrompt: vi.fn(async (cb: (event: unknown) => void) => {
      h.stdinCb = cb;
      return () => {};
    }),
    pickFolder: vi.fn(async () => null),
    errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  };
});

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({ terminalId, visible }: { terminalId: string; visible: boolean }) => (
    <div data-testid={`host-${terminalId}`} data-visible={String(visible)} />
  ),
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

vi.mock("./api/browser", () => ({
  browserApi: {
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
  },
}));

vi.mock("./features/explorer/clipboard", () => ({ copyText: vi.fn(async () => true) }));
vi.mock("./features/editor/CodeSurface", () => ({
  default: ({ value }: { value: string }) => <div data-testid="surface">{value}</div>,
}));

import { App } from "./App";

const T = (id: string, name: string, extra: Partial<TerminalDef> = {}): TerminalDef => ({
  id,
  name,
  cwd: ".",
  command: "",
  env: {},
  ...extra,
});

const view = (
  apps: AppDef[],
  status: Partial<ConfigView["status"]> = {},
): ConfigView => ({
  config: {
    version: 1,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps,
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json", ...status },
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
    ],
  },
];

async function openWorkspace(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

async function emitPrompt(event: {
  terminalId?: string;
  workspaceId?: string;
  prompt: string;
  inputType?: "text" | "number" | "date" | "select";
  options?: string[];
}) {
  await waitFor(() => expect(h.stdinCb).toBeTypeOf("function"));
  act(() => {
    h.stdinCb?.({
      terminalId: "t1",
      workspaceId: "a1",
      inputType: "text",
      options: [],
      ...event,
    });
  });
}

const bytesText = (data: number[]) => new TextDecoder().decode(new Uint8Array(data));
const savedApps = (call: number) => h.api.saveWorkspaces.mock.calls[call]?.[0] as AppDef[];
const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const running = (): StatePayload["state"] => ({ kind: "running" });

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

function storedText() {
  return [
    ...Array.from({ length: localStorage.length }, (_, i) => {
      const key = localStorage.key(i) ?? "";
      return `${key}=${localStorage.getItem(key) ?? ""}`;
    }),
    ...Array.from({ length: sessionStorage.length }, (_, i) => {
      const key = sessionStorage.key(i) ?? "";
      return `${key}=${sessionStorage.getItem(key) ?? ""}`;
    }),
  ].join("\n");
}

function guardNetworkAndLogs() {
  const fetchSpy = vi.fn(async () => {
    throw new Error("network is not allowed");
  });
  const wsSpy = vi.fn();
  const beacon = vi.fn(() => true);
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("WebSocket", wsSpy);
  vi.stubGlobal("EventSource", vi.fn());
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  const logs = [
    vi.spyOn(console, "log").mockImplementation(() => {}),
    vi.spyOn(console, "warn").mockImplementation(() => {}),
    vi.spyOn(console, "error").mockImplementation(() => {}),
    vi.spyOn(console, "info").mockImplementation(() => {}),
  ];
  return { fetchSpy, wsSpy, beacon, logs };
}

function expectNoNetwork(guard: ReturnType<typeof guardNetworkAndLogs>) {
  expect(guard.fetchSpy).not.toHaveBeenCalled();
  expect(guard.wsSpy).not.toHaveBeenCalled();
  expect(guard.beacon).not.toHaveBeenCalled();
}

function expectLogsQuiet(guard: ReturnType<typeof guardNetworkAndLogs>, secrets: string[]) {
  for (const log of guard.logs) {
    const text = log.mock.calls.flat().map(String).join(" ");
    for (const secret of secrets) expect(text).not.toContain(secret);
  }
}

beforeEach(() => {
  h.view = view(baseApps());
  h.states = [
    { terminalId: "t1", workspaceId: "a1", state: running() },
    { terminalId: "t2", workspaceId: "a1", state: running() },
  ];
  h.stateCb = null;
  h.stdinCb = null;
  for (const fn of [...Object.values(h.api), ...Object.values(h.ed), ...Object.values(h.ex)]) fn.mockReset();
  for (const n of [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings", "setSwitchAnimations",
  ])
    h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitLog", "gitBranches", "gitCommitFiles"])
    h.api[n] = vi.fn(async () => []);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (paths: string[]) => paths.map(() => true));
  h.api.gitInfo = vi.fn(async () => null);
  h.api.listShells = vi.fn(async () => [{ id: "powershell.exe", name: "Windows PowerShell", path: "a" }]);
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.dataset.theme = "dark";
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("revision 4 placement failures and selection guarantees (R14, R15, A3, A4)", () => {
  it("R14/A3: a failed Move to FAB reports the error, keeps the tab selected and showed host, never touches a shell, and a retry saves only the intended change", async () => {
    render(<App />);
    await openWorkspace();
    const host = await screen.findByTestId("host-t1");
    expect(host).toHaveAttribute("data-visible", "true");
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");

    h.api.saveWorkspaces.mockRejectedValueOnce(new Error("disk full"));
    await userEvent.click(
      within(await openTabMenu(tab(/api/))).getByRole("menuitem", { name: "Move to FAB" }),
    );
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("disk full")).toBeInTheDocument();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(host).toHaveAttribute("data-visible", "true");
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();

    // Retry succeeds, moving only the selected terminal and leaving the other's fields intact.
    await userEvent.click(
      within(await openTabMenu(tab(/api/))).getByRole("menuitem", { name: "Move to FAB" }),
    );
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saved = savedApps(1);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
    ]);
    expect(saved[0].terminals[0]).toMatchObject({ id: "t1", name: "api", command: "dotnet run" });
    expect(saved[0].terminals[1]).toEqual(T("t2", "worker", { command: "npm run worker" }));
    expect(savedApps(0)[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
    ]);
    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    expect(host).toHaveAttribute("data-visible", "false");
    expect(tab(/worker/)).toHaveAttribute("aria-selected", "true");
  });

  it("R14/A4: a locked/corrupt saved config fails restoring a FAB terminal clearly, leaves it in the FAB and both menus, and changes nothing else", async () => {
    h.view = view(
      [
        {
          id: "a1",
          name: "Qonsol",
          root: "E:\\q",
          terminals: [
            T("t1", "api", { command: "dotnet run" }),
            T("t2", "worker", { command: "npm run worker", placement: "fab" }),
          ],
        },
      ],
      { locked: true, permanent: true, message: "Saving is locked until the corrupt file is acknowledged." },
    );
    h.states = [];
    render(<App />);
    await openWorkspace();
    expect(
      await screen.findByText("Saving is locked until the corrupt file is acknowledged."),
    ).toBeInTheDocument();
    const failure = "Saving is locked: the saved workspaces file could not be read or overwritten.";
    h.api.saveWorkspaces.mockRejectedValueOnce(new Error(failure));

    const fabMenu = await openBackgroundMenu("Background terminals (1)");
    await moveToTab(within(fabMenu).getByRole("menuitem", { name: "worker — Stopped" }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(failure)).toBeInTheDocument();
    const saved = savedApps(0);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", undefined],
      ["t2", "tab"],
    ]);
    expect(saved[0].terminals[0]).toEqual(T("t1", "api", { command: "dotnet run" }));
    expect(saved[0].terminals[1]).toMatchObject({ id: "t2", name: "worker", command: "npm run worker" });

    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
    expect(tab(/api/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("contentinfo", { name: "Status" })).getByRole("button", {
        name: "Background (1) in this workspace",
      }),
    ).toBeInTheDocument();
    const stillListed = await openBackgroundMenu("Background (1) in this workspace");
    expect(within(stillListed).getByRole("menuitem", { name: "worker — Stopped" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R15/A3: choosing a FAB terminal in the sidebar keeps the tree listing order, restores its tab with output host, selects it and saves Show In Tab", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [T("t1", "api"), T("t2", "worker"), T("t3", "db")],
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

    await userEvent.click(
      within(await openTabMenu(tab(/api/))).getByRole("menuitem", { name: "Move to FAB" }),
    );
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /api/ })).toBeNull());
    expect(listed()).toEqual(["api", "worker", "db"]);
    expect(screen.queryByTestId("host-t1")).not.toBeNull();
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "false");

    await userEvent.click(within(nav).getByRole("button", { name: /api/ }));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(2));
    const saved = savedApps(1);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "tab"],
      ["t2", undefined],
      ["t3", undefined],
    ]);
    await waitFor(() => expect(tab(/api/)).toHaveAttribute("aria-selected", "true"));
    expect(await screen.findByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    expect(listed()).toEqual(["api", "worker", "db"]);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R15: a saved session whose selected tab is a FAB terminal reloads without showing that FAB terminal and selects the first Show In Tab terminal", async () => {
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
    expect(document.querySelector('[data-testid="host-t1"][data-visible="true"]')).toBeNull();
    expect(await screen.findByTestId("host-t2")).toHaveAttribute("data-visible", "true");
    expect(screen.getByRole("button", { name: "Background terminals (1)" })).toBeInTheDocument();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R15: a zero-terminal workspace shows the existing empty state and no background link, while an all-FAB workspace displays no FAB terminal and lists them in both menus", async () => {
    h.view = view([{ id: "a1", name: "Empty", root: "E:\\e", terminals: [] }]);
    const empty = render(<App />);
    await openWorkspace("Empty");
    expect(screen.getByText("This workspace has no terminals.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Background terminals/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /in this workspace/ })).toBeNull();
    empty.unmount();

    localStorage.clear();
    h.api.saveWorkspaces.mockClear();
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("bg1", "api", { placement: "fab", command: "dotnet run" }),
          T("bg2", "worker", { placement: "fab" }),
        ],
      },
    ]);
    render(<App />);
    await openWorkspace();
    expect(screen.queryByRole("tab", { name: /api|worker/ })).toBeNull();
    expect(screen.queryByRole("tab", { selected: true })).toBeNull();
    expect(document.querySelector('[data-testid^="host-"][data-visible="true"]')).toBeNull();
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reopen Console" })).toBeInTheDocument();
    expect(screen.queryByText("This workspace has no terminals.")).toBeNull();
    expect(screen.getByRole("button", { name: "Background terminals (2)" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("contentinfo", { name: "Status" })).getByRole("button", {
        name: "Background (2) in this workspace",
      }),
    ).toBeInTheDocument();
    const fab = await openBackgroundMenu("Background terminals (2)");
    expect(within(fab).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["api", "worker"]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("R15: restoring an all-FAB workspace shows the existing empty state with no FAB terminal displayed while both menus list them", async () => {
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [
          T("bg1", "api", { placement: "fab", command: "dotnet run" }),
          T("bg2", "worker", { placement: "fab" }),
        ],
      },
    ]);
    localStorage.setItem("td.session.view", "app");
    localStorage.setItem("td.session.workspace", "a1");
    localStorage.setItem("td.session.tabs", JSON.stringify({ a1: "bg1" }));

    render(<App />);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(screen.queryByRole("tab", { name: /api|worker/ })).toBeNull();
    expect(screen.queryByRole("tab", { selected: true })).toBeNull();
    expect(document.querySelector('[data-testid^="host-"][data-visible="true"]')).toBeNull();
    expect(screen.getByText("No tabs open")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reopen Console" })).toBeInTheDocument();
    expect(screen.queryByText("This workspace has no terminals.")).toBeNull();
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

describe("revision 4 prompt privacy and memory bounds (R16, R17, A1, A2)", () => {
  it("R16/A2: a secret answer is never echoed into config, storage, logs or error text, and the only saved change is the placement", async () => {
    const guard = guardNetworkAndLogs();
    const secretPrompt = "Enter the production vault password";
    const secretAnswer = "hunter2-SECRET-answer";
    render(<App />);
    await openWorkspace();
    await emitPrompt({ prompt: secretPrompt, inputType: "text" });
    expect(await screen.findByText(secretPrompt)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: secretAnswer } });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(h.api.writeInput).toHaveBeenCalledTimes(1));
    expect(bytesText(h.api.writeInput.mock.calls[0][1])).toBe(`${secretAnswer}\r`);
    await waitFor(() => expect(screen.queryByText(secretPrompt)).toBeNull());
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();

    await userEvent.click(
      within(await openTabMenu(tab(/api/))).getByRole("menuitem", { name: "Move to FAB" }),
    );
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalledTimes(1));
    const saved = savedApps(0);
    expect(saved[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", undefined],
    ]);
    const serialized = JSON.stringify(saved);
    for (const secret of [secretPrompt, secretAnswer, "Answer"]) {
      expect(serialized).not.toContain(secret);
      expect(storedText()).not.toContain(secret);
    }
    expect(document.body.textContent ?? "").not.toContain(secretAnswer);
    expectLogsQuiet(guard, [secretPrompt, secretAnswer]);
    expectNoNetwork(guard);
  });

  it("R16/A2: a failed prompt delivery reports only a generic error that never quotes the answer or backend detail", async () => {
    const guard = guardNetworkAndLogs();
    const secretPrompt = "Paste the deploy token";
    const secretAnswer = "tok-SECRET-9981";
    h.api.writeInput.mockRejectedValueOnce(
      new Error(`write failed for ${secretAnswer}: backend socket closed`),
    );
    render(<App />);
    await openWorkspace();
    await emitPrompt({ prompt: secretPrompt });
    expect(await screen.findByText(secretPrompt)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: secretAnswer } });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));

    const inline = await screen.findByText("Could not send the answer.");
    expect(inline).toHaveAttribute("role", "alert");
    expect(inline).not.toHaveTextContent(secretAnswer);
    expect(inline).not.toHaveTextContent("backend socket");
    expect(inline).not.toHaveTextContent("write failed");
    expect(screen.getByText(secretPrompt)).toBeInTheDocument();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent ?? "").join(" ");
    expect(alerts).not.toContain(secretAnswer);
    expect(alerts).not.toContain("backend socket");
    expect(storedText()).not.toContain(secretPrompt);
    expect(storedText()).not.toContain(secretAnswer);
    expectLogsQuiet(guard, [secretPrompt, secretAnswer, "backend socket"]);
    expectNoNetwork(guard);
  });

  it("R16/A2: after the app closes, an unanswered prompt and any entered but unsubmitted value are gone from memory and storage", async () => {
    const guard = guardNetworkAndLogs();
    const promptText = "Unanswered vault question";
    const typed = "typed-but-never-submitted-123";
    const first = render(<App />);
    await openWorkspace();
    await emitPrompt({ prompt: promptText });
    expect(await screen.findByText(promptText)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: typed } });
    expect(screen.getByLabelText("Answer")).toHaveValue(typed);
    expect(storedText()).not.toContain(promptText);
    expect(storedText()).not.toContain(typed);

    first.unmount();
    expect(document.body.textContent ?? "").not.toContain(promptText);
    expect(document.body.textContent ?? "").not.toContain(typed);
    expect(h.api.writeInput).not.toHaveBeenCalled();

    render(<App />);
    await waitFor(() => expect(h.stdinCb).toBeTypeOf("function"));
    expect(screen.queryByText(promptText)).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
    expect(screen.queryByDisplayValue(typed)).toBeNull();
    expect(storedText()).not.toContain(promptText);
    expect(storedText()).not.toContain(typed);
    expectLogsQuiet(guard, [promptText, typed]);
    expectNoNetwork(guard);
  });

  it("R17/A1: a terminal declaring 12 prompts keeps only the first 10 pending in arrival order and ignores the 11th and 12th without an extra entry", async () => {
    render(<App />);
    await openWorkspace();
    await emitPrompt({ prompt: "Question 0" });
    expect(await screen.findByText("Question 0")).toBeInTheDocument();
    for (let i = 1; i < 12; i += 1) await emitPrompt({ prompt: `Question ${i}` });

    expect(await screen.findByText("Question 0")).toBeInTheDocument();
    expect(screen.queryByText("Question 1")).toBeNull();
    expect(screen.queryByText("Question 10")).toBeNull();
    expect(screen.queryByText("Question 11")).toBeNull();

    for (let i = 0; i < 10; i += 1) {
      expect(await screen.findByText(`Question ${i}`)).toBeInTheDocument();
      expect(screen.queryByText("Question 10")).toBeNull();
      expect(screen.queryByText("Question 11")).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByText(`Question ${i}`)).toBeNull());
    }
    expect(screen.queryByText(/^Question /)).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
    expect(h.api.writeInput).not.toHaveBeenCalled();
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(storedText()).not.toContain("Question 0");
    expect(storedText()).not.toContain("Question 10");
  });

  it("R17/A2: a 1,000+ character prompt and a 100-option dropdown render in the window form and deliver the answer in memory only", async () => {
    const guard = guardNetworkAndLogs();
    const longPrompt = `Explain this deployment: ${"q".repeat(1100)}`;
    expect(longPrompt.length).toBeGreaterThanOrEqual(1000);
    const options = Array.from({ length: 100 }, (_, i) => `option-${String(i).padStart(3, "0")}`);
    render(<App />);
    await openWorkspace();
    await emitPrompt({ prompt: longPrompt, inputType: "select", options });
    expect(await screen.findByText(longPrompt)).toBeInTheDocument();
    const select = screen.getByLabelText("Answer");
    expect(select.querySelectorAll("option")).toHaveLength(101);
    expect(screen.getByRole("button", { name: "Submit" })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: options[99] } });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(h.api.writeInput).toHaveBeenCalledTimes(1));
    expect(bytesText(h.api.writeInput.mock.calls[0][1])).toBe(`${options[99]}\r`);
    await waitFor(() => expect(screen.queryByText(longPrompt)).toBeNull());
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
    expect(storedText()).not.toContain(longPrompt);
    expect(storedText()).not.toContain(options[99]);
    expectLogsQuiet(guard, [longPrompt, options[99]]);
    expectNoNetwork(guard);
  });
});

describe("revision 4 background menus at scale (R16, R17)", () => {
  it("R17/R16: 100 FAB terminals list in both menus with long names kept accessible, and one status change updates its icon without rebuilding the other rows or polling", async () => {
    const guard = guardNetworkAndLogs();
    const longName = `long-${"x".repeat(120)}-terminal`;
    const fabTerminals = Array.from({ length: 100 }, (_, i) =>
      T(`bg-${i}`, i === 7 ? longName : `bg-${i}`, { placement: "fab" }),
    );
    h.view = view([
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [...fabTerminals, T("t1", "api", { command: "dotnet run" })],
      },
    ]);
    h.states = [];
    render(<App />);
    await openWorkspace();
    expect(screen.getByRole("button", { name: "Background terminals (100)" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("contentinfo", { name: "Status" })).getByRole("button", {
        name: "Background (100) in this workspace",
      }),
    ).toBeInTheDocument();

    const menu = await openBackgroundMenu("Background terminals (100)");
    const items = within(menu).getAllByRole("menuitem");
    expect(items).toHaveLength(100);
    expect(items[0]).toHaveAccessibleName("bg-0 — Stopped");
    expect(items[99]).toHaveAccessibleName("bg-99 — Stopped");
    const longItem = within(menu).getByRole("menuitem", { name: `${longName} — Stopped` });
    expect(longItem).toHaveAttribute("title", `${longName} — Stopped`);
    expect(longItem).toHaveTextContent(longName);

    // Opening the menu does not poll terminal states.
    const callsAfterOpen = h.api.terminalStates.mock.calls.length;
    const bg0Before = within(menu).getByRole("menuitem", { name: "bg-0 — Stopped" });
    const bg99Before = within(menu).getByRole("menuitem", { name: "bg-99 — Stopped" });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(h.api.terminalStates).toHaveBeenCalledTimes(callsAfterOpen);

    // One terminal's status changes: only its row and icon update; the other rows keep their DOM nodes.
    act(() => h.stateCb?.({ terminalId: "bg-42", workspaceId: "a1", state: { kind: "running" } }));
    expect(
      await within(menu).findByRole("menuitem", { name: "bg-42 — Working" }),
    ).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "bg-42 — Working" }).querySelector('[data-status="working"]')).not.toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "bg-0 — Stopped" })).toBe(bg0Before);
    expect(within(menu).getByRole("menuitem", { name: "bg-99 — Stopped" })).toBe(bg99Before);
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(100);
    expect(h.api.terminalStates).toHaveBeenCalledTimes(callsAfterOpen);
    expect(storedText()).not.toContain("bg-99");
    expectLogsQuiet(guard, [longName, "bg-99"]);
    expectNoNetwork(guard);

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const footerMenu = await openBackgroundMenu("Background (100) in this workspace");
    expect(within(footerMenu).getAllByRole("menuitem")).toHaveLength(100);
    expect(within(footerMenu).getByRole("menuitem", { name: "bg-42 — Working" })).toBeInTheDocument();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });
});
