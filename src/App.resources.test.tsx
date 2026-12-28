import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResourceUsage } from "./api/resources";
import type { ConfigView } from "./state/model";
import type { Theme } from "./themes/types";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as Array<{ terminalId: string; state: unknown }>,
  repo: null as unknown,
  seq: 0,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  th: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  store: { active: null as string | null, imported: [] as Theme[] },
  res: {
    usage: vi.fn(),
    onUsage: vi.fn(),
    setReadout: vi.fn(),
    emit: null as ((usage: ResourceUsage) => void) | null,
  },
}));

vi.mock("./api/tauri", () => {
  const names = [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "setUpdateSettings",
    "setSwitchAnimations", "checkUpdate", "downloadUpdate", "applyUpdate", "gitSwitch", "gitFetch", "gitPull", "gitPush", "gitSync",
    "hakiriGenerateCommitMessage", "hakiriCancelGenerate", "setHakiriCommitMessageModel", "setHakiriCommitMessageSelection",
    "setHakiriExecutable", "gitStage", "gitUnstage", "gitDiscard", "gitCreateBranch", "gitRenameBranch", "gitDeleteBranch",
    "gitCreateTag", "gitDeleteTag", "gitPushTag", "gitDeleteRemoteTag", "gitMerge", "gitCheckoutCommit", "gitAcceptResolution",
  ];
  for (const n of names) h.api[n] = vi.fn(async () => undefined);
  for (const n of [
    "detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "gitChanges", "gitBranches", "gitLog",
    "gitCommitFiles", "listShells",
  ])
    h.api[n] = vi.fn(async () => []);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (p: string[]) => p.map(() => true));
  h.api.gitInfo = vi.fn(async () => h.repo);
  h.api.checkUpdate = vi.fn(async () => null);
  h.api.hakiriStatus = vi.fn(async () => ({ available: true, commitMessageModel: null, executablePath: null }));
  h.api.hakiriModels = vi.fn(async () => ({
    listed: true,
    tools: [{ id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["opus"], error: null }],
  }));
  return {
    api: h.api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    pickFolder: vi.fn(async () => null),
    pickExecutable: vi.fn(async () => null),
    errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  };
});

vi.mock("./api/resources", () => ({
  resourceApi: {
    usage: h.res.usage,
    onUsage: h.res.onUsage,
    setReadout: h.res.setReadout,
  },
}));

vi.mock("./api/themes", () => {
  h.th.load = vi.fn(async () => h.store);
  h.th.save = vi.fn(async () => undefined);
  h.th.searchOnline = vi.fn(async () => []);
  h.th.fetchOnline = vi.fn();
  h.th.scanLocal = vi.fn(async () => []);
  h.th.readLocal = vi.fn();
  return { themeApi: h.th };
});

vi.mock("./api/explorer", () => ({
  explorerApi: {
    list: vi.fn(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false })),
    drives: vi.fn(async () => []),
    home: vi.fn(async () => null),
    reveal: vi.fn(async () => undefined),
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

vi.mock("./features/editor/CodeSurface", () => ({
  default: ({ value }: { value: string }) => <div data-testid="surface">{value}</div>,
}));

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({
    terminalId,
    visible,
    onStatusBannerShown,
  }: {
    terminalId: string;
    visible: boolean;
    onStatusBannerShown?: () => void;
  }) => {
    const instance = useRef(++h.seq);
    useEffect(() => {
      onStatusBannerShown?.();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
      <div data-testid={`host-${terminalId}`} data-visible={String(visible)} data-instance={instance.current} />
    );
  },
}));

import { App } from "./App";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const view = (over: Partial<ConfigView["config"]> = {}): ConfigView => ({
  config: {
    version: 2,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps: [
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "web")] },
      { id: "a2", name: "Beta", root: "E:\\b", terminals: [T("b1", "worker")] },
    ],
    ...over,
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

const measuring: ResourceUsage = { state: "measuring", total: { cpuPercent: 0, memoryBytes: 0 }, breakdown: [] };
const unavailable: ResourceUsage = {
  state: "unavailable",
  total: { cpuPercent: 0, memoryBytes: 0 },
  breakdown: [],
};
const ready = (over: Partial<ResourceUsage> = {}): ResourceUsage => ({
  state: "ready",
  total: { cpuPercent: 12.5, memoryBytes: 1.5 * 1024 ** 3 },
  breakdown: [
    { workspaceId: "a1", cpuPercent: 10, memoryBytes: 1024 ** 3 },
    { workspaceId: "a2", cpuPercent: 1.5, memoryBytes: 256 * 1024 ** 2 },
    { workspaceId: null, cpuPercent: 1, memoryBytes: 256 * 1024 ** 2 },
  ],
  ...over,
});

async function openWorkspaceHome(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

async function openSettings() {
  await userEvent.click(screen.getByRole("button", { name: "Settings" }));
  return screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
}

const emitUsage = (usage: ResourceUsage) => {
  act(() => h.res.emit?.(usage));
};

const zenKey = () => fireEvent.keyDown(window, { key: "z", ctrlKey: true, altKey: true });

beforeEach(() => {
  Object.values(h.api).forEach((f) => f.mockClear());
  h.th.load?.mockReset();
  h.th.save?.mockReset();
  h.th.searchOnline?.mockReset();
  h.th.fetchOnline?.mockReset();
  h.th.scanLocal?.mockReset();
  h.th.readLocal?.mockReset();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  h.res.usage.mockReset();
  h.res.onUsage.mockReset();
  h.res.setReadout.mockReset();
  h.res.emit = null;
  h.res.usage.mockResolvedValue(measuring);
  h.res.onUsage.mockImplementation(async (cb: (usage: ResourceUsage) => void) => {
    h.res.emit = cb;
    return () => {};
  });
  h.res.setReadout.mockResolvedValue(undefined);
  h.view = view();
  h.states = [];
  h.repo = null;
  h.seq = 0;
  h.store = { active: null, imported: [] };
  h.th.load.mockImplementation(async () => h.store);
  h.th.save.mockImplementation(async () => undefined);
  h.th.searchOnline.mockResolvedValue([]);
  h.th.fetchOnline.mockResolvedValue(null);
  h.th.scanLocal.mockResolvedValue([]);
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.snapshot.mockResolvedValue(undefined);
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.close.mockResolvedValue(undefined);
  h.api.getConfig.mockImplementation(async () => h.view);
  h.api.terminalStates.mockImplementation(async () => h.states);
  h.api.listShells.mockResolvedValue([
    { id: "powershell.exe", name: "Windows PowerShell", path: "a" },
    { id: "pwsh.exe", name: "PowerShell 7", path: "b" },
  ]);
  h.api.hakiriStatus.mockImplementation(async () => ({
    available: true,
    commitMessageModel: null,
    executablePath: null,
  }));
  h.api.hakiriModels.mockImplementation(async () => ({
    listed: true,
    tools: [{ id: "claude", title: "Claude", found: true, ready: true, listsModels: true, models: ["opus"], error: null }],
  }));
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("App resource wiring (R7, R8, R9, R10)", () => {
  it("R8/R10: the footer readout sits left of the version, shows Measuring… then live figures, and refreshes with each sample", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await waitFor(() => expect(h.res.usage).toHaveBeenCalled());

    const footer = screen.getByRole("contentinfo", { name: "Status" });
    const version = within(footer).getByTitle("Tinkerdeck version");
    const button = await within(footer).findByRole("button", { name: "Resource usage: Measuring…" });
    expect(version.previousElementSibling).toContainElement(button);
    expect(button).toHaveTextContent("Measuring…");
    expect(button).not.toHaveTextContent("0.0%");

    emitUsage(ready());
    const live = await within(footer).findByRole("button", {
      name: "Resource usage: 12.5% CPU, 1.5 GB memory",
    });
    expect(live).toHaveTextContent("12.5%");
    expect(live).toHaveTextContent("1.5 GB");

    emitUsage(
      ready({
        total: { cpuPercent: 33.2, memoryBytes: 2 * 1024 ** 3 },
        breakdown: [{ workspaceId: null, cpuPercent: 33.2, memoryBytes: 2 * 1024 ** 3 }],
      }),
    );
    expect(
      within(footer).getByRole("button", { name: "Resource usage: 33.2% CPU, 2.0 GB memory" }),
    ).toHaveTextContent("2.0 GB");
  });

  it("R9/R10: clicking the footer stats opens one breakdown pane for the current workspace, refreshes live, and shows state messages instead of stale figures", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openWorkspaceHome("Qonsol");

    const footer = screen.getByRole("contentinfo", { name: "Status" });
    const readout = within(footer).getByRole("button", { name: "Resource usage: Measuring…" });
    await userEvent.click(readout);

    let dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(within(dialog).getByRole("status")).toHaveTextContent("Measuring…");
    expect(within(dialog).queryAllByRole("listitem")).toHaveLength(0);
    expect(dialog).not.toHaveTextContent("0.0%");

    emitUsage(unavailable);
    await waitFor(() =>
      expect(within(footer).getByRole("button", { name: "Resource usage: Usage unavailable" })).toBeInTheDocument(),
    );
    dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(within(dialog).getByRole("status")).toHaveTextContent("Usage unavailable");
    expect(within(dialog).queryAllByRole("listitem")).toHaveLength(0);
    expect(dialog).not.toHaveTextContent("GB");

    emitUsage(ready());
    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(3));
    const rows = within(dialog).getAllByRole("listitem");
    expect(rows.map((row) => row.firstElementChild?.textContent)).toEqual(["Qonsol", "Beta", "Tinkerdeck"]);
    expect(rows[0]).toHaveTextContent("10.0%");
    expect(rows[0]).toHaveTextContent("1.0 GB");
    expect(rows[2]).toHaveAccessibleName("Tinkerdeck base usage");
    expect(rows[2]).toHaveTextContent("1.0%");

    // Clicking the stats again toggles the single pane rather than opening a second one.
    await userEvent.click(within(footer).getByRole("button", { name: /Resource usage: 12\.5%/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Resource usage" })).toBeNull());
    await userEvent.click(within(footer).getByRole("button", { name: /Resource usage: 12\.5%/ }));
    dialog = screen.getByRole("dialog", { name: "Resource usage" });
    expect(screen.getAllByRole("dialog", { name: "Resource usage" })).toHaveLength(1);

    // The open pane follows the next 2-second sample.
    emitUsage(
      ready({
        total: { cpuPercent: 30, memoryBytes: 2 * 1024 ** 3 },
        breakdown: [
          { workspaceId: "a1", cpuPercent: 25, memoryBytes: 1.5 * 1024 ** 3 },
          { workspaceId: null, cpuPercent: 5, memoryBytes: 512 * 1024 ** 2 },
        ],
      }),
    );
    await waitFor(() => expect(within(dialog).getAllByRole("listitem")).toHaveLength(2));
    const updated = within(dialog).getAllByRole("listitem");
    expect(updated[0]).toHaveTextContent("25.0%");
    expect(updated[0]).toHaveTextContent("1.5 GB");
    expect(updated[1]).toHaveTextContent("5.0%");
  });

  it("R7/R8: turning the readout off in Settings closes the pane and removes the readout with no placeholder, then turning it back on restores it", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    emitUsage(ready());
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    await userEvent.click(
      await within(footer).findByRole("button", { name: /Resource usage: 12\.5%/ }),
    );
    expect(screen.getByRole("dialog", { name: "Resource usage" })).toBeInTheDocument();

    // An older config without the field still starts enabled.
    const settings = await openSettings();
    await userEvent.click(within(settings).getByRole("tab", { name: "Motion" }));
    const checkbox = within(settings).getByRole("checkbox", { name: "Resource usage readout" });
    expect(checkbox).toBeChecked();
    await userEvent.click(checkbox);
    expect(h.res.setReadout).toHaveBeenCalledWith(false);
    await waitFor(() => expect(checkbox).not.toBeChecked());
    await userEvent.click(within(settings).getByRole("button", { name: "Close" }));

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Resource usage/ })).toBeNull(),
    );
    expect(screen.queryByRole("dialog", { name: "Resource usage" })).toBeNull();
    const afterOff = screen.getByRole("contentinfo", { name: "Status" });
    expect(within(afterOff).getByTitle("Tinkerdeck version")).toHaveTextContent("v");
    expect(within(afterOff).getByTitle("Tinkerdeck version").previousElementSibling?.textContent).toBe("");

    const reopened = await openSettings();
    await userEvent.click(within(reopened).getByRole("tab", { name: "Motion" }));
    const again = within(reopened).getByRole("checkbox", { name: "Resource usage readout" });
    expect(again).not.toBeChecked();
    await userEvent.click(again);
    expect(h.res.setReadout).toHaveBeenLastCalledWith(true);
    await waitFor(() => expect(again).toBeChecked());
    await userEvent.click(within(reopened).getByRole("button", { name: "Close" }));

    expect(await screen.findByRole("button", { name: /^Resource usage:/ })).toBeInTheDocument();
    emitUsage(ready());
    expect(
      await screen.findByRole("button", { name: /Resource usage: 12\.5%/ }),
    ).toBeInTheDocument();
  });

  it("R7: a failed save keeps the checkbox and readout state and shows the save error", async () => {
    h.res.setReadout.mockRejectedValueOnce(new Error("config is locked"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    emitUsage(ready());

    const settings = await openSettings();
    await userEvent.click(within(settings).getByRole("tab", { name: "Motion" }));
    const checkbox = within(settings).getByRole("checkbox", { name: "Resource usage readout" });
    expect(checkbox).toBeChecked();
    await userEvent.click(checkbox);
    expect(await screen.findByRole("alert")).toHaveTextContent("config is locked");
    expect(checkbox).toBeChecked();
    await userEvent.click(within(settings).getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: /Resource usage: 12\.5%/ })).toBeInTheDocument();
  });

  it("R8/R9: entering zen while the breakdown pane is open hides the footer, readout and pane, and leaving zen restores only the readout", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    emitUsage(ready());
    const footer = screen.getByRole("contentinfo", { name: "Status" });
    await userEvent.click(
      await within(footer).findByRole("button", { name: /Resource usage: 12\.5%/ }),
    );
    expect(screen.getByRole("dialog", { name: "Resource usage" })).toBeInTheDocument();

    zenKey();
    await screen.findByRole("region", { name: "Running terminals" });
    expect(screen.queryByRole("contentinfo", { name: "Status" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Resource usage/ })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Resource usage" })).toBeNull();

    zenKey();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Running terminals" })).toBeNull());
    expect(await screen.findByRole("button", { name: /Resource usage: 12\.5%/ })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Resource usage" })).toBeNull();
  });
});
