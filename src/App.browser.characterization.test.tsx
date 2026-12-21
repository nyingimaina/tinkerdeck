import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

// A6: these cases freeze what the workspace view did before the Browser tab was added, so the
// wiring change can be shown to be additive. They must pass against the unchanged app too.

const h = vi.hoisted(() => ({
  view: null as unknown,
  states: [] as unknown[],
  repo: null as unknown,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  browser: { offload: vi.fn(), forget: vi.fn() },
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
    <div data-testid={`host-${terminalId}`} data-visible={String(visible)} tabIndex={0} />
  ),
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

vi.mock("./api/browser", () => ({ browserApi: h.browser }));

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

async function openWorkspace(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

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
  h.browser.offload.mockReset().mockResolvedValue(undefined);
  h.browser.forget.mockReset().mockResolvedValue(undefined);
  localStorage.clear();
});

describe("workspace view characterization (A6)", () => {
  it("A6: opening a workspace shows its terminal tabs and selects the first terminal", async () => {
    render(<App />);
    await openWorkspace();

    const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent ?? "");
    expect(tabs[0]).toContain("api");
    expect(tabs[1]).toContain("Console");
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true"));
  });

  it("A6: selecting the Console tab selects the Console group and hides the terminal", async () => {
    render(<App />);
    await openWorkspace();
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "true"));

    await userEvent.click(screen.getByRole("tab", { name: /Console/ }));
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /Console/ })).toHaveAttribute("aria-selected", "true"),
    );
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByTestId("host-t1")).toHaveAttribute("data-visible", "false");
  });

  it("A6: selecting a workspace editor tab takes the selection from its terminal and back", async () => {
    h.ed.list.mockResolvedValue({
      open: [
        { id: "a", path: "E:/q/a.ts", title: "a.ts", dirty: false, eol: "lf", encoding: "utf-8", lastUsed: 1, binnedAt: null },
      ],
      bin: [],
    });
    h.ed.load.mockResolvedValue({
      id: "a", path: "E:/q/a.ts", title: "a.ts", content: "alpha", dirty: false, eol: "lf", encoding: "utf-8",
    });
    h.ed.touch.mockResolvedValue(undefined);
    render(<App />);
    await openWorkspace();

    // A calm visit selects the first terminal; the editor tab is present but not selected.
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /a\.ts/ })).toHaveAttribute("aria-selected", "false");

    await userEvent.click(screen.getByRole("tab", { name: /a\.ts/ }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /a\.ts/ })).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "false");

    await userEvent.click(screen.getByRole("tab", { name: /api/ }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("tab", { name: /a\.ts/ })).toHaveAttribute("aria-selected", "false");
  });

  it("A6: the command palette opens over the workspace as a dialog", async () => {
    render(<App />);
    await openWorkspace();

    fireEvent.keyDown(window, { key: "p", ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 })).toBeInTheDocument();
  });

  it("A6: zen hides the workspace chrome and shows the running-terminal taskbar", async () => {
    render(<App />);
    await openWorkspace();
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
    expect(await screen.findByRole("region", { name: "Running terminals" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Workspaces" })).toBeNull();

    fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull());
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
  });

  it("A6: choosing a workspace in the sidebar opens it and selects its first terminal", async () => {
    render(<App />);
    await openWorkspace();

    const nav = screen.getByRole("navigation", { name: "Workspaces" });
    await userEvent.click(within(nav).getByRole("button", { name: /^Beta\b/ }));
    await screen.findByRole("button", { name: "Edit Beta" });
    expect(screen.getByRole("tab", { name: /api/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(screen.getByTestId("host-b1")).toHaveAttribute("data-visible", "true"));
  });
});
