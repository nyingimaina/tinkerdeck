// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView, StatePayload, TerminalDef } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as StatePayload[],
  stateCb: null as null | ((p: StatePayload) => void),
  stdinCb: null as null | ((event: unknown) => void),
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {} as Record<string, ReturnType<typeof vi.fn>>,
  hostProps: [] as Array<Record<string, unknown>>,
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
  TerminalHost: (props: { terminalId: string; visible: boolean; state: unknown }) => {
    h.hostProps.push(props as unknown as Record<string, unknown>);
    return <div data-testid={`host-${props.terminalId}`} data-visible={String(props.visible)} />;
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

const T = (id: string, name: string, placement?: "tab" | "fab"): TerminalDef => ({
  id,
  name,
  cwd: ".",
  command: "",
  env: {},
  ...(placement ? { placement } : {}),
});

const baseView = (): ConfigView => ({
  config: {
    version: 1,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps: [
      {
        id: "a1",
        name: "Qonsol",
        root: "E:\\q",
        terminals: [T("t1", "api"), T("t2", "worker"), T("t3", "cache", "fab")],
      },
    ],
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

async function openWorkspace() {
  const buttons = await screen.findAllByRole("button", { name: "Open Qonsol" });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: "Edit Qonsol" });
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
const savedCalls = () => h.api.saveWorkspaces.mock.calls.map((c) => c[0]);

beforeEach(() => {
  h.view = baseView();
  h.states = [
    { terminalId: "t1", workspaceId: "a1", state: { kind: "running" } },
    { terminalId: "t2", workspaceId: "a1", state: { kind: "running" } },
    { terminalId: "t3", workspaceId: "a1", state: { kind: "running" } },
  ];
  h.stateCb = null;
  h.stdinCb = null;
  h.hostProps = [];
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
});

describe("Revision 3 stdin prompt form in the window (R10, R11, R12, R13)", () => {
  it("R10/R11: a received prompt opens a non-blocking side-pane form naming the terminal, shows its control, and sends the answer plus one Enter (CR) once", async () => {
    render(<App />);
    await openWorkspace();

    await emitPrompt({ prompt: "Your name?", inputType: "text" });
    expect(await screen.findByText("Your name?")).toBeInTheDocument();
    expect(screen.getByText(/Requested by/)).toHaveTextContent("Requested by api in Qonsol");
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_detailOverlayVisible"]')).toBeNull();
    expect(h.api.writeInput).not.toHaveBeenCalled();

    // The workspace behind stays usable while the non-blocking form is open.
    await userEvent.click(screen.getByRole("tab", { name: /worker/ }));
    await waitFor(() =>
      expect(document.querySelector('[role="tab"][data-value="t2"]')).toHaveAttribute("aria-selected", "true"),
    );
    expect(screen.getByText("Your name?")).toBeInTheDocument();

    const answer = `Ada "Countess" Lovelace; 1815`;
    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: answer } });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));

    await waitFor(() => expect(h.api.writeInput).toHaveBeenCalledTimes(1));
    expect(h.api.writeInput).toHaveBeenCalledWith("t1", expect.any(Array));
    expect(bytesText(h.api.writeInput.mock.calls[0][1])).toBe(`${answer}\r`);
    await waitFor(() => expect(screen.queryByText("Your name?")).toBeNull());
  });

  it("R11/A3: two prompts show in arrival order one at a time; Cancel sends nothing and shows the next; Submit sends to that different terminal", async () => {
    render(<App />);
    await openWorkspace();
    await emitPrompt({ terminalId: "t1", prompt: "First question?" });
    await emitPrompt({ terminalId: "t2", prompt: "Second question?" });

    expect(screen.getByText("First question?")).toBeInTheDocument();
    expect(screen.queryByText("Second question?")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("First question?")).toBeNull());
    expect(screen.getByText("Second question?")).toBeInTheDocument();
    expect(screen.getByText(/Requested by/)).toHaveTextContent("Requested by worker in Qonsol");
    expect(h.api.writeInput).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Answer"), { target: { value: "second answer" } });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(h.api.writeInput).toHaveBeenCalledTimes(1));
    expect(h.api.writeInput).toHaveBeenCalledWith("t2", expect.any(Array));
    expect(bytesText(h.api.writeInput.mock.calls[0][1])).toBe("second answer\r");
    expect(screen.queryByText("Second question?")).toBeNull();
  });

  it("R12/R13: select, number and date declarations choose their controls, and an empty text answer sends one blank line", async () => {
    render(<App />);
    await openWorkspace();

    await emitPrompt({
      prompt: "Deploy where?",
      inputType: "select",
      options: ["staging", "production"],
    });
    const select = await screen.findByRole("combobox", { name: "Answer" });
    expect([...select.querySelectorAll("option")].map((o) => o.getAttribute("value"))).toEqual([
      "",
      "staging",
      "production",
    ]);
    fireEvent.change(select, { target: { value: "staging" } });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(h.api.writeInput).toHaveBeenCalledTimes(1));
    expect(bytesText(h.api.writeInput.mock.calls[0][1])).toBe("staging\r");
    await waitFor(() => expect(screen.queryByText("Deploy where?")).toBeNull());

    await emitPrompt({ terminalId: "t2", prompt: "How many?", inputType: "number" });
    const numberInput = await screen.findByLabelText("Answer");
    expect(numberInput.className).toMatch(/ZestTextbox-module_textbox/);
    expect(numberInput).toHaveAttribute("inputmode", "decimal");
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/number/i);
    expect(h.api.writeInput).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await emitPrompt({ terminalId: "t2", prompt: "Date?", inputType: "date" });
    expect(await screen.findByLabelText("Answer")).toHaveAttribute("type", "date");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await emitPrompt({ terminalId: "t1", prompt: "Empty ok?", inputType: "text" });
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(h.api.writeInput).toHaveBeenCalledTimes(2));
    expect(bytesText(h.api.writeInput.mock.calls[1][1])).toBe("\r");
  });

  it("R11: the form closes without sending when its program stops, exits or fails to start", async () => {
    render(<App />);
    await openWorkspace();
    await emitPrompt({ prompt: "Still there?" });
    expect(screen.getByText("Still there?")).toBeInTheDocument();

    act(() => h.stateCb?.({ terminalId: "t1", workspaceId: "a1", state: { kind: "stopped" } }));
    await waitFor(() => expect(screen.queryByText("Still there?")).toBeNull());
    expect(h.api.writeInput).not.toHaveBeenCalled();
  });

  it("R11/A7: the form and pending mark close without sending when the program exits and becomes detached", async () => {
    render(<App />);
    await openWorkspace();
    await emitPrompt({ terminalId: "t3", prompt: "Background question?" });
    expect(screen.getByText("Background question?")).toBeInTheDocument();

    act(() => h.stateCb?.({ terminalId: "t3", workspaceId: "a1", state: { kind: "detached" } }));
    await waitFor(() => expect(screen.queryByText("Background question?")).toBeNull());
    expect(h.api.writeInput).not.toHaveBeenCalled();
    const fab = await screen.findByRole("button", { name: "Background terminals (1)" });
    await userEvent.click(fab);
    const menu = await screen.findByRole("menu", { name: "Background terminals" });
    expect(within(menu).queryByRole("img", { name: "Requires user input" })).toBeNull();
  });
});

describe("Revision 3 pending-input marks and bridge cleanup (A7, R11)", () => {
  it("A7: the FAB icon shows Requires user input while a prompt waits for a running background terminal and clears on dismiss", async () => {
    render(<App />);
    await openWorkspace();

    const fab = await screen.findByRole("button", { name: "Background terminals (1)" });
    await userEvent.click(fab);
    let menu = await screen.findByRole("menu", { name: "Background terminals" });
    expect(within(menu).getByRole("img", { name: "Working" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await emitPrompt({ terminalId: "t3", prompt: "Cache size?" });
    await userEvent.click(screen.getByRole("button", { name: "Background terminals (1)" }));
    menu = await screen.findByRole("menu", { name: "Background terminals" });
    expect(within(menu).getByRole("img", { name: "Requires user input" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: /cache.*Requires user input/ })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Cache size?")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Background terminals (1)" }));
    menu = await screen.findByRole("menu", { name: "Background terminals" });
    expect(within(menu).queryByRole("img", { name: "Requires user input" })).not.toBeInTheDocument();
    expect(within(menu).getByRole("img", { name: "Working" })).toBeInTheDocument();
    expect(h.api.writeInput).not.toHaveBeenCalled();
    expect(savedCalls()).toHaveLength(0);
  });

  it("A7: TerminalHost no longer receives the obsolete pending-input bridge and App no longer keeps the separate marker", async () => {
    render(<App />);
    await openWorkspace();
    await waitFor(() => {
      expect(h.hostProps.length).toBeGreaterThan(0);
      for (const props of h.hostProps) expect("onPendingInputChange" in props).toBe(false);

      const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
      const app = readFileSync(`${cwd}/src/App.tsx`, "utf8");
      const host = readFileSync(`${cwd}/src/features/terminals/TerminalHost.tsx`, "utf8");
      expect(app).not.toContain("notePendingInput");
      expect(app).not.toContain("onPendingInputChange");
      expect(host).not.toContain("onPendingInputChange");
    });
  });
});
