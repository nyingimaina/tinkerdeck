import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView, TerminalDef } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown as ConfigView,
  states: [] as Array<{ terminalId: string; state: unknown }>,
  closeCb: null as null | ((p: { running: number; unsaved: number }) => void),
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("./api/tauri", () => {
  const names = [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings",
  ];
  for (const n of names) h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers"]) h.api[n] = vi.fn(async () => []);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (paths: string[]) => paths.map(() => true));
  h.api.gitInfo = vi.fn(async () => null);
  h.api.listShells = vi.fn(async () => []);
  return {
    api: h.api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onUpdateProgress: vi.fn(async () => () => {}),
    onTerminalState: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async (cb: (p: { running: number; unsaved: number }) => void) => {
      h.closeCb = cb;
      return () => {};
    }),
    pickFolder: vi.fn(async () => null),
    errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  };
});

vi.mock("./features/terminals/TerminalHost", () => ({
  TerminalHost: ({ terminalId, visible }: { terminalId: string; visible: boolean }) => {
    const instance = useRef(1);
    return <div data-testid={`host-${terminalId}`} data-visible={String(visible)} data-instance={instance.current} />;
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

vi.mock("./api/browser", () => {
  const browser = {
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
  };
  return { browserApi: browser };
});

vi.mock("./features/explorer/clipboard", () => ({ copyText: vi.fn(async () => true) }));
vi.mock("./features/editor/CodeSurface", () => ({
  default: ({
    docId,
    value,
    onChange,
  }: {
    docId: string;
    value: string;
    onChange: (id: string, text: string) => void;
  }) => (
    <div>
      <div data-testid="surface">{value}</div>
      <textarea aria-label="surface editor" value={value} onChange={(e) => onChange(docId, e.target.value)} />
    </div>
  ),
}));

import { App } from "./App";

const T = (id: string, name: string): TerminalDef => ({ id, name, cwd: ".", command: "", env: {} });
const baseView = (): ConfigView => ({
  config: {
    version: 1,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] }],
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

interface Entry {
  id: string;
  path: string | null;
  title: string;
  dirty: boolean;
  eol: string;
  encoding: string;
  homeWorkspaceId?: string | null;
}

const entry = (id: string, over: Partial<Entry> = {}): Entry => ({
  id,
  path: `E:\\q\\${id}.txt`,
  title: `${id}.txt`,
  dirty: true,
  eol: "lf",
  encoding: "utf-8",
  ...over,
});

const docOf = (e: Entry, content = `${e.title} typed text`, dirty = e.dirty) => ({
  id: e.id,
  path: e.path,
  title: e.title,
  content,
  dirty,
  eol: e.eol,
  encoding: e.encoding,
  ...(e.homeWorkspaceId !== undefined ? { homeWorkspaceId: e.homeWorkspaceId } : {}),
});

function setOpenEditors(entries: Entry[]) {
  h.ed.list.mockResolvedValue({ open: entries, bin: [] });
  h.ed.load.mockImplementation(async (id: string) => {
    const e = entries.find((x) => x.id === id);
    if (!e) throw new Error(`missing ${id}`);
    return docOf(e);
  });
}

async function openWorkspace() {
  const buttons = await screen.findAllByRole("button", { name: "Open Qonsol" });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: "Edit Qonsol" });
}

async function closeRequested(running: number, unsaved: number) {
  await waitFor(() => expect(h.closeCb).not.toBeNull());
  act(() => h.closeCb?.({ running, unsaved }));
}

beforeEach(() => {
  h.view = baseView();
  h.states = [];
  h.closeCb = null;
  for (const fn of Object.values(h.api)) fn.mockReset();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  for (const fn of Object.values(h.ex)) fn.mockReset();
  for (const n of [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "checkUpdate",
    "downloadUpdate", "applyUpdate", "setUpdateSettings",
  ]) h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers"]) h.api[n] = vi.fn(async () => []);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => h.states);
  h.api.pathsExist = vi.fn(async (paths: string[]) => paths.map(() => true));
  h.api.gitInfo = vi.fn(async () => null);
  h.api.listShells = vi.fn(async () => []);
  h.ex.list.mockImplementation(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false }));
  h.ex.drives.mockResolvedValue([]);
  h.ex.home.mockResolvedValue(null);
  h.ex.reveal.mockResolvedValue(undefined);
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.snapshot.mockResolvedValue(undefined);
  h.ed.pickOpenPaths.mockResolvedValue([]);
  h.ed.pickSavePath.mockResolvedValue(null);
  h.ed.save.mockResolvedValue(undefined);
  localStorage.clear();
});

describe("combined exit prompt with unsaved editors (R10, A2)", () => {
  it("R10: lists each unsaved file separately with Save and Don't save, and leaving them unsaved exits without discarding their snapshots", async () => {
    setOpenEditors([
      entry("n1", { path: null, title: "new 1", homeWorkspaceId: "a1" }),
      entry("n2", { path: null, title: "new 2", homeWorkspaceId: "a1" }),
    ]);
    render(<App />);
    await openWorkspace();
    await screen.findByRole("tab", { name: /new 1/ });
    await screen.findByRole("tab", { name: /new 2/ });

    await closeRequested(0, 2);
    const dialog = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    expect(screen.getAllByRole("dialog", { name: "Quit Tinkerdeck?" })).toHaveLength(1);
    const list = within(dialog).getByRole("list", { name: "Unsaved files" });
    expect(within(list).getAllByRole("listitem").map((li) => li.getAttribute("aria-label"))).toEqual(["new 1", "new 2"]);

    const first = within(list).getByRole("listitem", { name: "new 1" });
    expect(within(first).getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(within(first).getByRole("button", { name: "Don't save" })).toBeInTheDocument();

    await userEvent.click(within(first).getByRole("button", { name: "Don't save" }));
    expect(screen.getByRole("dialog", { name: "Quit Tinkerdeck?" })).toBeInTheDocument();
    expect(h.api.quitApp).not.toHaveBeenCalled();

    const second = within(list).getByRole("listitem", { name: "new 2" });
    await userEvent.click(within(second).getByRole("button", { name: "Don't save" }));

    await waitFor(() => expect(h.api.quitApp).toHaveBeenCalledWith(false));
    expect(h.ed.discard).not.toHaveBeenCalled();
    expect(h.ed.close).not.toHaveBeenCalled();
    expect(h.ed.snapshot).not.toHaveBeenCalledWith("n1", expect.anything());
  });

  it("R10: one combined prompt covers several unsaved files and running terminals, and stops the terminals when all files are resolved", async () => {
    h.states = [
      { terminalId: "t1", state: { kind: "running" } },
    ];
    setOpenEditors([entry("a"), entry("b")]);
    render(<App />);
    await openWorkspace();
    await screen.findByRole("tab", { name: /a\.txt/ });

    await closeRequested(2, 2);
    const dialog = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    expect(dialog).toHaveTextContent("2 terminals are running");
    const list = within(dialog).getByRole("list", { name: "Unsaved files" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(h.api.quitApp).not.toHaveBeenCalled();

    await userEvent.click(
      within(within(list).getByRole("listitem", { name: "a.txt" })).getByRole("button", { name: "Don't save" }),
    );
    expect(h.api.quitApp).not.toHaveBeenCalled();
    await userEvent.click(
      within(within(list).getByRole("listitem", { name: "b.txt" })).getByRole("button", { name: "Don't save" }),
    );

    await waitFor(() => expect(h.api.quitApp).toHaveBeenCalledWith(true));
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
  });

  it("R10: Save in the prompt saves the file content; a failed save shows an error, keeps it unsaved and does not exit, and a later save exits", async () => {
    setOpenEditors([entry("a")]);
    h.ed.save.mockRejectedValueOnce("The disk is full.").mockResolvedValue(docOf(entry("a"), "draft", false));
    render(<App />);
    await openWorkspace();
    const tab = await screen.findByRole("tab", { name: /a\.txt/ });
    await userEvent.click(tab);
    await screen.findByTestId("surface");
    expect(screen.getByLabelText("unsaved changes kept")).toBeInTheDocument();

    await closeRequested(0, 1);
    const dialog = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("The disk is full."));
    expect(h.api.quitApp).not.toHaveBeenCalled();
    expect(h.ed.save).toHaveBeenCalledWith("a", "a.txt typed text", null);
    expect(screen.getByLabelText("unsaved changes kept")).toBeInTheDocument();
    expect(screen.getByTestId("surface")).toHaveTextContent("a.txt typed text");

    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Save" })).toBeEnabled());
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.api.quitApp).toHaveBeenCalledWith(false));
    expect(h.ed.save).toHaveBeenCalledTimes(2);
    expect(h.ed.discard).not.toHaveBeenCalled();
  });

  it("R10/A2: the prompt appears with no terminal running when only an unsaved editor exists; Cancel leaves everything open and unchanged", async () => {
    setOpenEditors([entry("a")]);
    render(<App />);
    await openWorkspace();
    await screen.findByRole("tab", { name: /a\.txt/ });

    await closeRequested(0, 1);
    const dialog = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    expect(dialog).not.toHaveTextContent("terminal");
    expect(within(dialog).getByRole("listitem", { name: "a.txt" })).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Quit Tinkerdeck?" })).toBeNull());
    expect(h.api.quitApp).not.toHaveBeenCalled();
    expect(h.ed.save).not.toHaveBeenCalled();
    expect(h.ed.discard).not.toHaveBeenCalled();
    expect(screen.getByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();
    expect(screen.getByLabelText("unsaved changes kept")).toBeInTheDocument();
  });

  it("R10/A2: cancelling the combined prompt with running terminals keeps them running and the unsaved files unchanged", async () => {
    h.states = [{ terminalId: "t1", state: { kind: "running" } }];
    setOpenEditors([entry("a")]);
    render(<App />);
    await openWorkspace();
    const tab = await screen.findByRole("tab", { name: /a\.txt/ });
    await userEvent.click(tab);
    await screen.findByTestId("surface");
    expect(await screen.findByRole("button", { name: /Stop all/ })).toBeInTheDocument();

    await closeRequested(2, 1);
    const dialog = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    expect(dialog).toHaveTextContent("2 terminals are running");
    expect(within(dialog).getByRole("listitem", { name: "a.txt" })).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Quit Tinkerdeck?" })).toBeNull());
    expect(h.api.quitApp).not.toHaveBeenCalled();
    expect(h.api.stopAll).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.ed.save).not.toHaveBeenCalled();
    expect(h.ed.discard).not.toHaveBeenCalled();
    expect(h.ed.close).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Stop all/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();
    expect(screen.getByTestId("surface")).toHaveTextContent("a.txt typed text");
    expect(screen.getByLabelText("unsaved changes kept")).toBeInTheDocument();

    await closeRequested(2, 1);
    const again = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    expect(again).toHaveTextContent("2 terminals are running");
    expect(within(again).getByRole("listitem", { name: "a.txt" })).toBeInTheDocument();
  });

  it("R10/A1: Save on an untitled file in the exit prompt asks for its extension before the save dialog and then exits", async () => {
    setOpenEditors([entry("n1", { path: null, title: "new 1", homeWorkspaceId: "a1" })]);
    h.ed.pickSavePath.mockResolvedValue("E:\\q\\new 1.md");
    h.ed.save.mockResolvedValue({
      id: "n1",
      path: "E:\\q\\new 1.md",
      title: "new 1.md",
      content: "new 1 typed text",
      dirty: false,
      eol: "lf",
      encoding: "utf-8",
    });
    render(<App />);
    await openWorkspace();
    await screen.findByRole("tab", { name: /new 1/ });

    await closeRequested(0, 1);
    const dialog = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    await userEvent.click(
      within(within(dialog).getByRole("listitem", { name: "new 1" })).getByRole("button", { name: "Save" }),
    );

    const prompt = await screen.findByRole("dialog", { name: "File extension" });
    expect(h.ed.pickSavePath).not.toHaveBeenCalled();
    expect(h.ed.save).not.toHaveBeenCalled();
    await userEvent.type(within(prompt).getByRole("textbox", { name: "File extension" }), "md");
    await userEvent.click(within(prompt).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(h.ed.pickSavePath).toHaveBeenCalledWith("new 1.md"));
    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("n1", "new 1 typed text", "E:\\q\\new 1.md"));
    await waitFor(() => expect(h.api.quitApp).toHaveBeenCalledWith(false));
  });

  it("R10/A1: Escape cancels the first-save extension prompt opened from the exit prompt without saving or exiting", async () => {
    setOpenEditors([entry("n1", { path: null, title: "new 1", homeWorkspaceId: "a1" })]);
    render(<App />);
    await openWorkspace();
    await screen.findByRole("tab", { name: /new 1/ });

    await closeRequested(0, 1);
    const dialog = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    await userEvent.click(
      within(within(dialog).getByRole("listitem", { name: "new 1" })).getByRole("button", { name: "Save" }),
    );

    await screen.findByRole("dialog", { name: "File extension" });
    expect(screen.queryByRole("dialog", { name: "Quit Tinkerdeck?" })).toBeNull();
    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "File extension" })).toBeNull());
    expect(await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" })).toBeInTheDocument();
    expect(h.ed.pickSavePath).not.toHaveBeenCalled();
    expect(h.ed.save).not.toHaveBeenCalled();
    expect(h.api.quitApp).not.toHaveBeenCalled();
  });

  it("R10/A2: a close request with no terminals running and no unsaved editors exits through quit_app without showing a prompt", async () => {
    render(<App />);
    await openWorkspace();
    await closeRequested(0, 0);

    await waitFor(() => expect(h.api.quitApp).toHaveBeenCalledWith(false));
    expect(screen.queryByRole("dialog", { name: "Quit Tinkerdeck?" })).toBeNull();
  });

  it("R10/A2: typing just before a close still opens the prompt when the core reports no unsaved editors yet", async () => {
    setOpenEditors([entry("a", { dirty: false })]);
    render(<App />);
    await openWorkspace();
    await userEvent.click(await screen.findByRole("tab", { name: /a\.txt/ }));
    await screen.findByTestId("surface");
    fireEvent.change(screen.getByRole("textbox", { name: "surface editor" }), { target: { value: "typed just now" } });

    await closeRequested(0, 0);
    const dialog = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    expect(within(dialog).getByRole("listitem", { name: "a.txt" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Don't save" }));

    await waitFor(() => expect(h.api.quitApp).toHaveBeenCalledWith(false));
    expect(h.ed.discard).not.toHaveBeenCalled();
  });

  it("R10/A2: exiting waits for pending typing to be snapshotted before quit_app is called", async () => {
    setOpenEditors([entry("a")]);
    let release: () => void = () => {};
    h.ed.snapshot.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    render(<App />);
    await openWorkspace();
    await userEvent.click(await screen.findByRole("tab", { name: /a\.txt/ }));
    await screen.findByTestId("surface");
    fireEvent.change(screen.getByRole("textbox", { name: "surface editor" }), { target: { value: "pending text" } });

    await closeRequested(0, 0);
    const dialog = await screen.findByRole("dialog", { name: "Quit Tinkerdeck?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Don't save" }));

    await waitFor(() => expect(h.ed.snapshot).toHaveBeenCalledWith("a", "pending text"));
    expect(h.api.quitApp).not.toHaveBeenCalled();
    act(() => release());
    await waitFor(() => expect(h.api.quitApp).toHaveBeenCalledWith(false));
  });
});
