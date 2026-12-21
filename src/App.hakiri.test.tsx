import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown,
  states: [] as unknown[],
  repo: null as unknown,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("./api/tauri", () => {
  const names = [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings", "gitSwitch", "gitFetch", "gitPull", "gitPush", "gitSync",
    "hakiriGenerateCommitMessage", "hakiriCancelGenerate", "setHakiriCommitMessageModel", "setHakiriCommitMessageSelection", "setHakiriExecutable",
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
    errorText: (e: unknown) => String(e),
  };
});

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({ terminalId, visible }: { terminalId: string; visible: boolean }) => (
    <div data-testid={`host-${terminalId}`} data-visible={String(visible)} />
  ),
}));

vi.mock("./api/explorer", () => ({
  explorerApi: {
    list: vi.fn(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false })),
    drives: vi.fn(async () => []),
    home: vi.fn(async () => null),
  },
}));

import { App } from "./App";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const view = (): ConfigView => ({
  config: { version: 1, theme: "dark", shell: "powershell.exe", lastRunning: [], apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] }] },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});
const repo = () => ({
  toplevel: "E:\\q", branch: "main", detached: false, head: "abc1234", dirty: true, hasUpstream: true, ahead: 0, behind: 0,
});

async function openAppAndChanges() {
  const buttons = await screen.findAllByRole("button", { name: "Open Qonsol" });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: "Edit Qonsol" });
  await userEvent.click(await screen.findByRole("button", { name: "Git" }));
  await screen.findByRole("region", { name: "Git" }, { timeout: 5000 });
  return screen.findByLabelText("Commit message");
}

async function openFromUtilities() {
  await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Hakiri settings" }));
  const settings = await screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
  expect(within(settings).getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
  return settings;
}

beforeEach(() => {
  Object.values(h.api).forEach((f) => f.mockClear());
  h.view = view();
  h.states = [];
  h.repo = repo();
  h.api.gitChanges = vi.fn(async () => [{ path: "a.txt", status: "M", staged: false, conflict: false }]);
  h.api.hakiriStatus = vi.fn(async () => ({ available: true, commitMessageModel: null, executablePath: null }));
  localStorage.clear();
});

describe("Hakiri settings entry points (R3)", () => {
  it("R3 opens the Hakiri settings screen from the Utilities menu and from the command palette beside Help", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    const fromMenu = await openFromUtilities();
    expect(await within(fromMenu).findByText(/No model chosen/)).toBeInTheDocument();
    await userEvent.click(within(fromMenu).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull());

    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    const palette = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
    const actions = within(palette).getAllByRole("button").map((b) => b.textContent ?? "");
    expect(actions.some((label) => /Hakiri settings/.test(label))).toBe(true);
    expect(actions.some((label) => /Help/.test(label))).toBe(true);

    await userEvent.click(within(palette).getByRole("button", { name: /Hakiri settings/ }));
    const fromPalette = await screen.findByRole("dialog", { name: "Settings" }, { timeout: 5000 });
    expect(within(fromPalette).getByRole("tab", { name: "Git" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("dialog", { name: "Hakiri settings" })).toBeNull();
  });

  it("R3/A2 saving the model from the settings screen keeps an in-progress commit message in the Git tab", async () => {
    render(<App />);
    const box = await openAppAndChanges();
    await userEvent.type(box, "wip: keep me");
    expect(box).toHaveValue("wip: keep me");

    const settings = await openFromUtilities();
    // R5/R6 replaced the typed field with the tool-grouped dropdown, so pick the model from it.
    await within(settings).findByRole("option", { name: "opus" });
    const field = within(settings).getByRole("combobox", { name: "Commit-message model" });
    await userEvent.selectOptions(field, "opus");

    await waitFor(() => expect(h.api.setHakiriCommitMessageSelection).toHaveBeenCalledWith(expect.anything(), "opus"));
    expect(await within(settings).findByText(/Saved\. Commit messages will use/)).toBeInTheDocument();

    await userEvent.click(within(settings).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    expect(screen.getByLabelText("Commit message")).toHaveValue("wip: keep me");
  });
});
