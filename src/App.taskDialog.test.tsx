import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

// The progress dialog as part of the app window (R2).
const view = vi.hoisted(
  (): ConfigView => ({
    config: { version: 1, theme: "dark", shell: "powershell.exe", lastRunning: [], apps: [] },
    status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
    jobWarning: null,
  }),
);

vi.mock("./api/tauri", () => ({
  api: {
    getConfig: vi.fn(async () => view),
    terminalStates: vi.fn(async () => []),
    pathsExist: vi.fn(async () => []),
    listShells: vi.fn(async () => []),
    gitInfo: vi.fn(async () => null),
    checkUpdate: vi.fn(async () => null),
    touchWorkspace: vi.fn(async () => undefined),
  },
  onStdinPrompt: vi.fn(async () => () => {}),
  attachTerminal: vi.fn(async () => undefined),
  onUpdateProgress: vi.fn(async () => () => {}),
  onTerminalState: vi.fn(async () => () => {}),
  onCloseRequested: vi.fn(async () => () => {}),
  pickFolder: vi.fn(async () => null),
  errorText: (e: unknown) => String(e),
}));
vi.mock("./api/resources", () => {
  const reading = { state: "ready", total: { cpuPercent: 1, memoryBytes: 1 }, breakdown: [] };
  return {
    resourceApi: {
      usage: vi.fn(async () => reading),
      onUsage: vi.fn(async (cb: (usage: typeof reading) => void) => {
        cb(reading);
        return () => {};
      }),
    },
  };
});
vi.mock("./api/editor", () => ({
  editorApi: {
    list: vi.fn(async () => ({ open: [], bin: [] })),
    takePending: vi.fn(async () => []),
    onOpen: vi.fn(async () => () => {}),
  },
}));
vi.mock("./api/browser", () => {
  const page = async (workspaceId: string) => ({
    workspaceId,
    url: "about:blank",
    canBack: false,
    canForward: false,
    live: true,
    loading: false,
  });
  return {
    browserApi: {
      open: vi.fn(page),
      state: vi.fn(page),
      onState: vi.fn(async () => () => {}),
      setBounds: vi.fn(async () => undefined),
      setVisible: vi.fn(async () => undefined),
    },
  };
});

import { App } from "./App";
import { resourceApi } from "./api/resources";
import { api } from "./api/tauri";
import { taskRegistry } from "./shared/tasks/taskRegistry";

afterEach(() => {
  act(() => taskRegistry.reset());
  // The app remembers the open workspace; each test starts from the home view.
  localStorage.clear();
});

describe("progress dialog in the app", () => {
  it("R2: silent background work never lists a task or opens the dialog", async () => {
    view.config.apps = [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [] }];
    const listed = vi.fn();
    const unsubscribe = taskRegistry.subscribe(listed);
    render(<App />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 1_500)));
    unsubscribe();

    expect(api.checkUpdate).toHaveBeenCalled();
    expect(api.gitInfo).toHaveBeenCalled();
    expect(resourceApi.onUsage).toHaveBeenCalled();
    expect(listed).not.toHaveBeenCalled();
    expect(taskRegistry.getSnapshot()).toEqual([]);
    expect(screen.queryByRole("dialog", { name: "Work in progress" })).toBeNull();
  });

  it("R2: long work from anywhere opens it, and zen mode keeps it on show", async () => {
    render(<App />);
    await screen.findAllByRole("button");
    act(() => void taskRegistry.start({ key: "x", label: "Long job" }));
    const dialog = await screen.findByRole("dialog", { name: "Work in progress" }, { timeout: 3000 });
    expect(dialog).toHaveTextContent("Long job");
    expect(dialog.closest("[hidden]")).toBeNull();

    fireEvent.keyDown(window, { key: "p", ctrlKey: true, shiftKey: true });
    fireEvent.click(await screen.findByText("Enter zen mode"));
    expect(screen.getByRole("dialog", { name: "Work in progress" })).toBe(dialog);
    expect(dialog.closest("[hidden]")).toBeNull();
  });

  it("R2: while the browser page is on show, the dialog is docked beside it, not floating over it", async () => {
    view.config.apps = [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [] }];
    render(<App />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    act(() => void taskRegistry.start({ key: "x", label: "Long job" }));
    const dialog = await screen.findByRole("dialog", { name: "Work in progress" }, { timeout: 3000 });
    expect(dialog.parentElement?.className).toMatch(/floating/);

    fireEvent.click(screen.getByRole("tab", { name: "Browser" }));
    await screen.findByLabelText("Address bar", undefined, { timeout: 10_000 });
    const holder = () => screen.getByRole("dialog", { name: "Work in progress" }).parentElement?.className;
    expect(holder()).toMatch(/docked/);

    // A pane over the Browser tab hides the page, so the dialog must not sit in flow under its buttons.
    fireEvent.keyDown(window, { key: "p", ctrlKey: true, shiftKey: true });
    fireEvent.click(await screen.findByText("Help"));
    expect(holder()).toMatch(/floating/);
  }, 20_000);
});
