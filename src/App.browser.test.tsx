import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { beforeEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";
import type { BrowserState } from "./api/browser";

const h = vi.hoisted(() => ({
  view: null as unknown,
  states: [] as unknown[],
  repo: null as unknown,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  seq: 0,
  stateCb: null as null | ((p: { terminalId: string; state: unknown }) => void),
  browser: {} as Record<string, ReturnType<typeof vi.fn>>,
  browserListeners: [] as Array<(state: BrowserState) => void>,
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
    onTerminalState: vi.fn(async (cb: (p: { terminalId: string; state: unknown }) => void) => {
      h.stateCb = cb;
      return () => {};
    }),
    onCloseRequested: vi.fn(async () => () => {}),
    pickFolder: vi.fn(async () => null),
    errorText: (e: unknown) => String(e),
  };
});

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({ terminalId, visible }: { terminalId: string; visible: boolean }) => {
    const instance = useRef(++h.seq);
    return (
      <div data-testid={`host-${terminalId}`} data-visible={String(visible)} data-instance={instance.current} tabIndex={0} />
    );
  },
}));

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

vi.mock("./api/browser", () => {
  const names = [
    "open", "navigate", "back", "forward", "reload", "setBounds", "setVisible", "offload", "forget", "state", "onState",
  ];
  for (const n of names) h.browser[n] = vi.fn();
  return { browserApi: h.browser };
});

import { App } from "./App";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const view: ConfigView = {
  config: {
    version: 1,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps: [
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
      { id: "a2", name: "Beta", root: "E:\\b", terminals: [T("b1", "api")] },
    ],
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
};

function stateOf(workspaceId: string, over: Partial<BrowserState> = {}): BrowserState {
  return {
    workspaceId,
    url: "about:blank",
    canBack: false,
    canForward: false,
    live: true,
    loading: false,
    ...over,
  };
}

const emit = (next: BrowserState) =>
  act(() => {
    for (const listener of [...h.browserListeners]) listener(next);
  });

async function openWorkspace(name: string, user = userEvent.setup()) {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await user.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

async function switchWorkspace(name: string) {
  const nav = screen.getByRole("navigation", { name: "Workspaces" });
  await userEvent.click(within(nav).getByRole("button", { name: new RegExp(`^${name}\\b`) }));
  await screen.findByRole("button", { name: `Edit ${name}` });
}

async function openBrowserTab() {
  await userEvent.click(screen.getByRole("tab", { name: "Browser" }));
  await screen.findByLabelText("Address bar");
  await waitFor(() => expect(h.browser.open).toHaveBeenCalled());
}

beforeAll(async () => {
  // Warm the code-split browser pane once so its first visit in a test does not pay the import.
  await import("./features/browser/WorkspaceBrowser");
}, 20_000);

beforeEach(() => {
  Object.values(h.api).forEach((f) => f.mockClear());
  for (const f of Object.values(h.ed)) f.mockReset();
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.view = view;
  h.states = [
    { terminalId: "t1", appId: "a1", state: { kind: "running" } },
    { terminalId: "b1", appId: "a2", state: { kind: "running" } },
  ];
  h.repo = null;
  h.seq = 0;
  h.stateCb = null;
  h.browserListeners.length = 0;
  for (const fn of Object.values(h.browser)) fn.mockReset();
  h.browser.open.mockImplementation(async (workspaceId: string) => stateOf(workspaceId));
  h.browser.navigate.mockImplementation(async (workspaceId: string, url: string) => stateOf(workspaceId, { url }));
  h.browser.back.mockImplementation(async (workspaceId: string) => stateOf(workspaceId));
  h.browser.forward.mockImplementation(async (workspaceId: string) => stateOf(workspaceId));
  h.browser.reload.mockImplementation(async (workspaceId: string) => stateOf(workspaceId));
  h.browser.setBounds.mockResolvedValue(undefined);
  h.browser.setVisible.mockResolvedValue(undefined);
  h.browser.offload.mockImplementation(async (workspaceId: string) => stateOf(workspaceId, { url: "https://example.com", live: false }));
  h.browser.forget.mockImplementation(async (workspaceId: string) => stateOf(workspaceId));
  h.browser.state.mockImplementation(async (workspaceId: string) => stateOf(workspaceId));
  h.browser.onState.mockImplementation(async (cb: (state: BrowserState) => void) => {
    h.browserListeners.push(cb);
    return () => {};
  });
  localStorage.clear();
});

describe("workspace browser wiring", () => {
  it("R1: the Browser tab exists but creates no page until its first visit", async () => {
    render(<App />);
    await openWorkspace("Qonsol");

    expect(screen.getByRole("tab", { name: "Browser" })).toBeInTheDocument();
    expect(h.browser.open).not.toHaveBeenCalled();

    await openBrowserTab();
    expect(h.browser.open).toHaveBeenCalledWith("a1", expect.objectContaining({ width: expect.any(Number) }));
  });

  it("R1: a workspace with no terminals still shows its Browser tab", async () => {
    h.view = {
      ...view,
      config: {
        ...view.config,
        apps: [{ id: "a3", name: "Empty", root: "E:\\e", terminals: [] }],
      },
    };
    h.states = [];
    render(<App />);
    await openWorkspace("Empty");

    expect(screen.getByRole("tab", { name: "Browser" })).toBeInTheDocument();
    await openBrowserTab();
    expect(h.browser.open).toHaveBeenCalledWith("a3", expect.anything());
  });

  it("R1: switching workspaces never shows one workspace's page or address under another", async () => {
    render(<App />);
    await openWorkspace("Qonsol");
    await openBrowserTab();
    emit(stateOf("a1", { url: "https://alpha.example/", live: true }));
    await waitFor(() =>
      expect(screen.getByLabelText("Address bar")).toHaveValue("https://alpha.example/"),
    );

    await switchWorkspace("Beta");
    await openBrowserTab();
    expect(h.browser.open).toHaveBeenCalledWith("a2", expect.anything());
    expect(screen.getByLabelText("Address bar")).toHaveValue("");

    // A's navigation event must not leak into B's address bar.
    emit(stateOf("a1", { url: "https://alpha.example/late", live: true }));
    expect(screen.getByLabelText("Address bar")).toHaveValue("");
  });

  it("R5: the address bar follows redirects and typed input navigates the workspace's page", async () => {
    render(<App />);
    await openWorkspace("Qonsol");
    await openBrowserTab();

    emit(stateOf("a1", { url: "https://final.example/after-redirect", live: true }));
    await waitFor(() =>
      expect(screen.getByLabelText("Address bar")).toHaveValue("https://final.example/after-redirect"),
    );

    await userEvent.clear(screen.getByLabelText("Address bar"));
    await userEvent.type(screen.getByLabelText("Address bar"), "example.com{Enter}");
    await waitFor(() =>
      expect(h.browser.navigate).toHaveBeenCalledWith("a1", "https://example.com", expect.anything()),
    );
  });

  it("A4: zen hides the native pane and returning to the same page does not reload it", async () => {
    render(<App />);
    await openWorkspace("Qonsol");
    await openBrowserTab();
    emit(stateOf("a1", { url: "https://example.com/", live: true }));
    await waitFor(() => expect(h.browser.setVisible).toHaveBeenCalledWith("a1", true));
    h.browser.setVisible.mockClear();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
    await waitFor(() => expect(h.browser.setVisible).toHaveBeenCalledWith("a1", false));
    expect(h.browser.offload).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
    await waitFor(() => expect(h.browser.setVisible).toHaveBeenCalledWith("a1", true));
    expect(h.browser.open).toHaveBeenCalledTimes(1);
  });

  it("R8: the new-tab chooser hides the native pane while open and shows it unchanged when closed", async () => {
    render(<App />);
    await openWorkspace("Qonsol");
    await openBrowserTab();
    emit(stateOf("a1", { url: "https://example.com/", live: true }));
    await waitFor(() => expect(h.browser.setVisible).toHaveBeenCalledWith("a1", true));
    h.browser.setVisible.mockClear();

    const strip = document.querySelector<HTMLElement>('[class*="_strip_"]');
    if (!strip) throw new Error("tab strip not found");
    fireEvent.dblClick(strip);
    await screen.findByRole("button", { name: "Close new tab" });
    await waitFor(() => expect(h.browser.setVisible).toHaveBeenCalledWith("a1", false));
    expect(h.browser.offload).not.toHaveBeenCalled();
    expect(h.browser.navigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Address bar")).toHaveValue("https://example.com/");

    h.browser.setVisible.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Close new tab" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close new tab" })).toBeNull());
    await waitFor(() => expect(h.browser.setVisible).toHaveBeenCalledWith("a1", true));
    expect(h.browser.setVisible).not.toHaveBeenCalledWith("a1", false);
    expect(h.browser.offload).not.toHaveBeenCalled();
    expect(h.browser.open).toHaveBeenCalledTimes(1);
    expect(h.browser.navigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Address bar")).toHaveValue("https://example.com/");
  });

  it("R2: leaving a workspace starts the grace delay instead of tearing the page down at once", async () => {
    render(<App />);
    await openWorkspace("Qonsol");
    await openBrowserTab();
    await waitFor(() => expect(h.browser.open).toHaveBeenCalledWith("a1", expect.anything()));

    await switchWorkspace("Beta");
    expect(h.browser.offload).not.toHaveBeenCalled();
    // The page stops painting the moment its workspace is left (A4), not 60 seconds later.
    expect(h.browser.setVisible).toHaveBeenCalledWith("a1", false);
  });

  it("R2: a failing offload is silent, with no dialog, banner or error and the workspace still usable", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    const confirmSpy = vi.spyOn(window, "confirm").mockImplementation(() => true);
    try {
      render(<App />);
      await openWorkspace("Qonsol");
      await openBrowserTab();
      // The teardown request fails; the developer must never see it (R2).
      h.browser.offload.mockRejectedValue(new Error("offload failed"));

      vi.useFakeTimers();
      try {
        const nav = screen.getByRole("navigation", { name: "Workspaces" });
        fireEvent.click(within(nav).getByRole("button", { name: /^Beta\b/ }));
        await act(async () => {
          vi.advanceTimersByTime(60_000);
        });
      } finally {
        vi.useRealTimers();
      }

      expect(h.browser.offload).toHaveBeenCalledWith("a1");
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(alertSpy).not.toHaveBeenCalled();
      expect(confirmSpy).not.toHaveBeenCalled();
      // The workspace the developer moved to is untouched and usable.
      expect(screen.getByRole("button", { name: "Edit Beta" })).toBeInTheDocument();
    } finally {
      alertSpy.mockRestore();
      confirmSpy.mockRestore();
    }
  });

  it("R2: offloading a workspace leaves its running terminal and the other workspace untouched", async () => {
    render(<App />);
    await openWorkspace("Qonsol");
    await openBrowserTab();

    vi.useFakeTimers();
    try {
      const nav = screen.getByRole("navigation", { name: "Workspaces" });
      fireEvent.click(within(nav).getByRole("button", { name: /^Beta\b/ }));
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
    } finally {
      vi.useRealTimers();
    }

    // Only the workspace being left is torn down, never the one now on screen.
    expect(h.browser.offload).toHaveBeenCalledWith("a1");
    expect(h.browser.offload).not.toHaveBeenCalledWith("a2");
    // An offload never stops, starts or restarts a terminal (R2 edge case).
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.stopAll).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    // B's terminals stay live and its workspace stays usable.
    expect(screen.getByRole("button", { name: "Edit Beta" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("host-b1")).toHaveAttribute("data-visible", "true"));
  });

  it("R3: an offloaded page is rebuilt at its last address on return", async () => {
    render(<App />);
    await openWorkspace("Qonsol");
    await openBrowserTab();
    emit(stateOf("a1", { url: "https://example.com/kept", live: true }));
    await waitFor(() =>
      expect(screen.getByLabelText("Address bar")).toHaveValue("https://example.com/kept"),
    );

    // Leave the workspace with the grace timer under fake time, so the 60-second teardown fires
    // without the test having to wait a real minute.
    vi.useFakeTimers();
    try {
      const nav = screen.getByRole("navigation", { name: "Workspaces" });
      fireEvent.click(within(nav).getByRole("button", { name: /^Beta\b/ }));
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(h.browser.offload).toHaveBeenCalledWith("a1");
    } finally {
      vi.useRealTimers();
    }

    // Coming back re-creates the page at the address it was last on, with no command-driven reload.
    h.browser.open.mockImplementation(async (workspaceId: string) =>
      stateOf(workspaceId, { url: "https://example.com/kept", live: true }),
    );
    await switchWorkspace("Qonsol");
    await waitFor(() =>
      expect(screen.getByLabelText("Address bar")).toHaveValue("https://example.com/kept"),
    );
    expect(h.browser.navigate).not.toHaveBeenCalled();
  });

  it("A2: deleting a workspace through the delete flow forgets its browser and destroys its live page", async () => {
    // No terminals are up, so the delete flow reaches forgetWorkspace without the terminal-stop
    // wait; the point is that the browser record and its live page are cleaned up (A2).
    h.states = [];
    render(<App />);
    await openWorkspace("Qonsol");
    await openBrowserTab();
    await waitFor(() => expect(h.browser.open).toHaveBeenCalledWith("a1", expect.anything()));

    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete workspace" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete Qonsol?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    // The live page is forgotten (the core then closes its webview) and the workspace is saved out.
    await waitFor(() => expect(h.browser.forget).toHaveBeenCalledWith("a1"));
    await waitFor(() => expect(h.api.saveWorkspaces).toHaveBeenCalled());
  });
});
