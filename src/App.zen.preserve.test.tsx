import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown,
  states: [] as unknown[],
  repo: null as unknown,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  seq: 0,
  stateCb: null as null | ((p: { terminalId: string; state: unknown }) => void),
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

// TerminalHost keeps its own xterm instance; a remount would recreate it and lose output. This mock
// gives every mount a fresh instance id so the test can prove the same instance survives a toggle.
vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({ terminalId, visible }: { terminalId: string; visible: boolean }) => {
    const instance = useRef(++h.seq);
    return (
      <div
        data-testid={`host-${terminalId}`}
        data-visible={String(visible)}
        data-instance={instance.current}
        tabIndex={0}
      />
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

async function openApp(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

const zenKey = () => fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });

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
  localStorage.clear();
});

describe("Zen toggle preserves terminals (R9, A6)", () => {
  it("R9: toggling zen twice keeps the same hosts, the same visible terminal and calls no start, stop or restart", async () => {
    render(<App />);
    await openApp();
    await waitFor(() => expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true"));

    const before = screen.getByTestId("host-t1");
    const instance = before.getAttribute("data-instance");

    for (let cycle = 0; cycle < 2; cycle += 1) {
      zenKey();
      await screen.findByRole("region", { name: "Running terminals" }, { timeout: 5000 });
      expect(screen.getByTestId("host-t1")).toBe(before);
      expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
      expect(screen.getByTestId("host-t1")).toHaveAttribute("data-instance", instance ?? "");
      expect(screen.getAllByTestId("host-t1")).toHaveLength(1);

      zenKey();
      await waitFor(() => expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull());
      expect(screen.getByTestId("host-t1")).toBe(before);
      expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    }

    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R9: a Console in a workspace other than the one on screen stays mounted with its output while zen is on", async () => {
    render(<App />);
    await openApp("Qonsol");
    zenKey();
    const region = await screen.findByRole("region", { name: "Running terminals" }, { timeout: 5000 });

    // Open a Console in Beta, then choose Qonsol from the taskbar so Beta's Console is off screen.
    await userEvent.click(within(region).getByRole("button", { name: "Beta: api, Running" }));
    await waitFor(() => expect(screen.getByTestId("host-b1")).toHaveAttribute("data-visible", "true"));
    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a2", "console-a2:1"));
    await waitFor(() => expect(screen.getByTestId("host-console-a2:1")).toHaveAttribute("data-visible", "true"));
    await userEvent.click(within(region).getByRole("button", { name: "Qonsol: api, Running" }));
    await waitFor(() => expect(screen.getByTestId("host-console-a2:1")).toHaveAttribute("data-visible", "false"));

    const hidden = screen.getByTestId("host-console-a2:1");
    const instance = hidden.getAttribute("data-instance");
    // Only the toggle itself must not start or stop work; the Console was started above.
    h.api.startTerminal.mockClear();
    h.api.stopTerminal.mockClear();

    zenKey();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull());
    expect(screen.getByTestId("host-console-a2:1")).toBe(hidden);
    expect(screen.getByTestId("host-console-a2:1")).toHaveAttribute("data-instance", instance ?? "");
    expect(screen.getByTestId("host-console-a2:1")).toHaveAttribute("data-visible", "false");

    zenKey();
    expect(await screen.findByRole("region", { name: "Running terminals" }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByTestId("host-console-a2:1")).toBe(hidden);
    expect(screen.getByTestId("host-console-a2:1")).toHaveAttribute("data-visible", "false");
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R9: choosing taskbar entries rapidly never duplicates a terminal instance", async () => {
    render(<App />);
    await openApp();
    const region = await (async () => {
      zenKey();
      return screen.findByRole("region", { name: "Running terminals" }, { timeout: 5000 });
    })();

    const entry = within(region).getByRole("button", { name: "Beta: api, Running" });
    await userEvent.click(entry);
    await userEvent.click(entry);
    await userEvent.dblClick(entry);

    await waitFor(() => expect(screen.getAllByTestId("host-b1")).toHaveLength(1));
    expect(screen.getAllByTestId("host-t1")).toHaveLength(1);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });

  it("R9: a live taskbar update keeps a hidden terminal's output instance and the visible terminal's focus", async () => {
    render(<App />);
    await openApp();
    zenKey();
    const region = await screen.findByRole("region", { name: "Running terminals" }, { timeout: 5000 });

    // Visit Beta so its terminal host exists, then return to Qonsol so Beta's host is off screen.
    await userEvent.click(within(region).getByRole("button", { name: "Beta: api, Running" }));
    await waitFor(() => expect(screen.getByTestId("host-b1")).toHaveAttribute("data-visible", "true"));
    await userEvent.click(within(region).getByRole("button", { name: "Qonsol: api, Running" }));
    await waitFor(() => expect(screen.getByTestId("host-b1")).toHaveAttribute("data-visible", "false"));
    await waitFor(() => expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true"));

    const hidden = screen.getByTestId("host-b1");
    const hiddenInstance = hidden.getAttribute("data-instance");
    const visible = screen.getByTestId("host-t1");
    const visibleInstance = visible.getAttribute("data-instance");
    await waitFor(() => expect(h.stateCb).not.toBeNull());

    // A user typing into the visible Console has focus on its host.
    visible.focus();
    expect(document.activeElement).toBe(visible);

    // A terminal state change updates the taskbar while zen stays on (Beta's entry re-labels).
    act(() => h.stateCb?.({ terminalId: "b1", state: { kind: "starting" } }));
    await waitFor(() =>
      expect(within(region).getByRole("button", { name: "Beta: api, Starting" })).toBeInTheDocument(),
    );

    // The update must not recreate the hidden host (its scrollback lives in that instance), unmount
    // it, or pull focus away from the visible terminal.
    expect(screen.getByTestId("host-b1")).toBe(hidden);
    expect(screen.getByTestId("host-b1")).toHaveAttribute("data-instance", hiddenInstance ?? "");
    expect(screen.getByTestId("host-b1")).toHaveAttribute("data-visible", "false");
    expect(screen.getByTestId("host-t1")).toBe(visible);
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-instance", visibleInstance ?? "");
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true");
    expect(document.activeElement).toBe(visible);
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });
});
