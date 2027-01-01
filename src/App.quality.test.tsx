import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView, TerminalDef } from "./state/model";

// The Quality tab as a workspace tab (R1, R3, R5).
const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  quality: { availability: vi.fn(), rules: vi.fn(), starterRules: vi.fn(), runCheck: vi.fn(), sortRules: vi.fn(), historyOverview: vi.fn() },
}));
const nothing = {
  status: "nothing",
  findings: [],
  counts: { high: 0, medium: 0, low: 0 },
  verdict: null,
  fileCounts: [],
  files: [],
  skippedBinary: [],
  secretFiles: [],
  truncated: false,
  baseline: false,
  notes: [],
  partlyChecked: [],
  included: "",
};

vi.mock("./api/tauri", () => {
  const api = {
    getConfig: vi.fn(async () => h.view),
    terminalStates: vi.fn(async () => []),
    pathsExist: vi.fn(async (paths: string[]) => paths.map(() => true)),
    gitInfo: vi.fn(async () => null),
    listShells: vi.fn(async () => []),
    touchWorkspace: vi.fn(async () => undefined),
    saveWorkspaces: vi.fn(async () => undefined),
  };
  return {
    api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    pickFolder: vi.fn(async () => null),
    errorText: (e: unknown) => String(e),
  };
});
vi.mock("./api/quality", () => ({ qualityApi: h.quality }));
vi.mock("./api/tasks", () => ({ withTaskProgress: (_id: string, _on: unknown, run: () => unknown) => run() }));
vi.mock("./features/terminals/TerminalHost", () => ({ TerminalHost: () => <div /> }));
vi.mock("./api/editor", () => ({
  editorApi: {
    list: vi.fn(async () => ({ open: [], bin: [] })),
    takePending: vi.fn(async () => []),
    onOpen: vi.fn(async () => () => {}),
    touch: vi.fn(async () => undefined),
  },
}));
vi.mock("./api/explorer", () => ({
  explorerApi: {
    list: vi.fn(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false })),
    drives: vi.fn(async () => []),
    home: vi.fn(async () => null),
  },
}));

import { App } from "./App";

const T = (id: string, name: string): TerminalDef => ({ id, name, cwd: ".", command: "", env: {} });

async function openWorkspace() {
  const buttons = await screen.findAllByRole("button", { name: "Open Qonsol" });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: "Edit Qonsol" });
}
const workspaceTabs = () =>
  [...document.querySelectorAll<HTMLElement>('[role="tab"][data-value]')].map((t) => t.dataset.value ?? "");
const selected = () =>
  [...document.querySelectorAll('[class*="_strip_"] [role="tab"][aria-selected="true"]')][0]?.getAttribute("data-value");
const words = () => screen.getByText("This workspace holds no code.");

async function chooseFromNewTab(groupName: string, name: string) {
  const strip = document.querySelector<HTMLElement>('[class*="_strip_"]');
  if (!strip) throw new Error("tab strip not found");
  fireEvent.dblClick(strip);
  const group = await screen.findByRole("group", { name: groupName });
  await userEvent.click(within(group).getByRole("button", { name }));
}

async function chooseQuality() {
  await chooseFromNewTab("Code checks", "Quality");
  await waitFor(() => expect(selected()).toBe("quality:a1"));
  expect(await screen.findByRole("region", { name: "Code quality" })).toBeVisible();
}

beforeEach(() => {
  h.view = {
    config: {
      version: 1,
      theme: "dark",
      shell: "powershell.exe",
      lastRunning: [],
      apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api"), T("t2", "worker")] }],
    },
    status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
    jobWarning: null,
  };
  localStorage.clear();
  h.quality.availability.mockReset().mockResolvedValue({ reason: "This workspace holds no code.", included: "" });
  h.quality.rules
    .mockReset()
    .mockResolvedValue({ notice: null, defaults: [], global: [], workspace: [], starterDone: true });
  h.quality.starterRules.mockReset();
  h.quality.historyOverview.mockReset().mockResolvedValue({ latest: null, previous: null, newerNotCounted: false, rulesDiffer: {} });
  h.quality.sortRules.mockReset().mockResolvedValue({ status: "notNeeded", message: null, sorted: 0 });
});

describe("Quality workspace tab (R1, R3, R5)", () => {
  it("R1: opens one Quality tab, keeps it mounted while another tab shows, and closes it", async () => {
    render(<App />);
    await openWorkspace();
    expect(screen.queryByRole("region", { name: "Code quality" })).toBeNull();
    expect(h.quality.availability).not.toHaveBeenCalled();

    await chooseQuality();
    expect(await screen.findByText("This workspace holds no code.")).toBeVisible();
    expect(h.quality.availability).toHaveBeenCalledWith("a1");

    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    await waitFor(() => expect(selected()).toBe("t2"));
    expect(words()).not.toBeVisible();

    await chooseQuality();
    expect(workspaceTabs().filter((id) => id === "quality:a1")).toHaveLength(1);
    expect(h.quality.availability).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Close Quality" }));
    await waitFor(() => expect(workspaceTabs()).not.toContain("quality:a1"));
    expect(screen.queryByRole("region", { name: "Code quality" })).toBeNull();
    expect(selected()).toBeTruthy();
  });

  it("R3: the Quality tab gives way to the Git tab and is closed from the tab menu", async () => {
    render(<App />);
    await openWorkspace();
    await chooseQuality();
    await chooseFromNewTab("New tab options", "Git");
    await waitFor(() => expect(selected()).toBe("git:a1"));
    expect(words()).not.toBeVisible();

    fireEvent.contextMenu(screen.getByRole("tab", { name: /Quality/ }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Close" }));
    await waitFor(() => expect(workspaceTabs()).not.toContain("quality:a1"));
    expect(selected()).toBe("git:a1");
  });

  it("R5: a remembered Quality tab is opened again after a restart", async () => {
    const first = render(<App />);
    await openWorkspace();
    await chooseQuality();
    first.unmount();
    render(<App />);
    await waitFor(() => expect(selected()).toBe("quality:a1"));
    expect(await screen.findByRole("region", { name: "Code quality" })).toBeVisible();
  });

  const menuItem = async (tab: RegExp, item: string) => {
    fireEvent.contextMenu(screen.getByRole("tab", { name: tab }), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: item }));
  };

  it("R9: close others keeps only the Quality tab, and close all closes it too", async () => {
    render(<App />);
    await openWorkspace();
    await chooseQuality();
    await menuItem(/Quality/, "Close others");
    // The tab's own views are not workspace tabs.
    const views = ["check", "trends", "history", "rules"];
    await waitFor(() => expect(workspaceTabs().filter((id) => !views.includes(id ?? ""))).toEqual(["quality:a1"]));
    await menuItem(/Quality/, "Close all");
    await waitFor(() => expect(workspaceTabs()).not.toContain("quality:a1"));
    expect(screen.queryByRole("region", { name: "Code quality" })).toBeNull();
    // The workspace itself is still open and unchanged.
    expect(screen.getByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(h.view.config.apps).toHaveLength(1);
  });

  it("R9/R10: running again updates the same tab, and only the button starts a run", async () => {
    h.quality.availability.mockResolvedValue({ reason: null, included: "" });
    h.quality.starterRules.mockResolvedValue({ status: "notNeeded", message: null, rules: [] });
    h.quality.runCheck
      .mockReset()
      .mockResolvedValueOnce({ ...nothing, message: "First run." })
      .mockResolvedValueOnce({ ...nothing, message: "Second run." });
    render(<App />);
    await openWorkspace();
    await chooseQuality();
    const run = await screen.findByRole("button", { name: "Run check" });
    await waitFor(() => expect(run).toBeEnabled());
    expect(h.quality.runCheck).not.toHaveBeenCalled();
    await userEvent.click(run);
    expect(await screen.findByText("First run.")).toBeInTheDocument();
    await userEvent.click(run);
    expect(await screen.findByText("Second run.")).toBeInTheDocument();
    expect(screen.queryByText("First run.")).not.toBeInTheDocument();
    expect(workspaceTabs().filter((id) => id === "quality:a1")).toHaveLength(1);
    expect(h.quality.runCheck.mock.calls.map((c) => c[0])).toEqual(["a1", "a1"]);
  });

  it("R14: a long check shows in the app's task strip with its workspace and a Stop", async () => {
    h.quality.availability.mockResolvedValue({ reason: null, included: "" });
    h.quality.starterRules.mockResolvedValue({ status: "notNeeded", message: null, rules: [] });
    h.quality.runCheck.mockReset().mockReturnValue(new Promise(() => {}));
    render(<App />);
    await openWorkspace();
    await chooseQuality();
    const run = await screen.findByRole("button", { name: "Run check" });
    await waitFor(() => expect(run).toBeEnabled());
    expect(screen.queryByRole("status", { name: "Background tasks" })).toBeNull();
    await userEvent.click(run);
    const strip = await screen.findByRole("status", { name: "Background tasks" }, { timeout: 3000 });
    expect(strip).toHaveTextContent("Qonsol");
    expect(within(strip).getByRole("button", { name: "Stop Quality check, Qonsol" })).toBeInTheDocument();
  });

  it("R10: a workspace that is not a git repository says why nothing ran", async () => {
    h.quality.availability.mockResolvedValue({ reason: "This workspace is not a git repository.", included: "" });
    render(<App />);
    await openWorkspace();
    await chooseQuality();
    expect(await screen.findByText("This workspace is not a git repository.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Run check" })).toBeNull();
  });

  it("R1: the command palette opens the Quality tab too", async () => {
    render(<App />);
    await openWorkspace();
    fireEvent.keyDown(window, { key: "p", ctrlKey: true, shiftKey: true });
    await userEvent.click(await screen.findByText("Check code quality"));
    await waitFor(() => expect(selected()).toBe("quality:a1"));
  });
});
