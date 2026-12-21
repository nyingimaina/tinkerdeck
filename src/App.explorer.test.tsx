import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";
import type { ExplorerEntry, ExplorerListing } from "./api/explorer";
import { homePanelId } from "./features/apps/SidebarWorkspaces";

const h = vi.hoisted(() => ({
  view: null as unknown,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  ex: {
    list: vi.fn(),
    drives: vi.fn(),
    home: vi.fn(),
    create: vi.fn(),
    rename: vi.fn(),
    move: vi.fn(),
    remove: vi.fn(),
    watch: vi.fn(),
    onFsChanged: vi.fn(),
  },
}));

vi.mock("./api/tauri", () => {
  for (const n of [
    "saveWorkspaces", "setTheme", "setShell", "setLastRunning", "ackConfig", "startTerminal", "stopTerminal", "restartTerminal",
    "startAll", "stopAll", "writeInput", "resize", "openConfigFolder", "quitApp", "touchWorkspace", "setFavourite", "setUpdateSettings",
  ]) h.api[n] = vi.fn(async () => undefined);
  for (const n of ["detectWorkspace", "suggestCommands", "listSubfolders", "dockerContainers", "listShells"]) h.api[n] = vi.fn(async () => []);
  h.api.getConfig = vi.fn(async () => h.view);
  h.api.terminalStates = vi.fn(async () => []);
  h.api.pathsExist = vi.fn(async (p: string[]) => p.map(() => true));
  h.api.gitInfo = vi.fn(async () => null);
  h.api.checkUpdate = vi.fn(async () => null);
  return {
    api: h.api,
    onStdinPrompt: vi.fn(async () => () => {}),
    attachTerminal: vi.fn(async () => undefined),
    onTerminalState: vi.fn(async () => () => {}),
    onCloseRequested: vi.fn(async () => () => {}),
    onUpdateProgress: vi.fn(async () => () => {}),
    pickFolder: vi.fn(async () => null),
    errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  };
});

vi.mock("./api/editor", () => {
  for (const n of ["list", "open", "newDoc", "load", "snapshot", "save", "close", "restore", "discard", "takePending", "touch", "readBytes", "pickOpenPaths", "pickSavePath"])
    h.ed[n] = vi.fn();
  h.ed.onOpen = vi.fn(async () => () => {});
  return { editorApi: h.ed };
});

vi.mock("./api/explorer", () => ({ explorerApi: h.ex }));

vi.mock("./state/fileKinds", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./state/fileKinds")>();
  return { ...actual, detectKind: vi.fn(actual.detectKind) };
});

vi.mock("./features/terminals/TerminalHost", () => ({ TerminalHost: () => <div /> }));
vi.mock("./features/editor/CodeSurface", () => ({
  default: ({
    docId,
    value,
    onChange,
  }: {
    docId: string;
    value: string;
    onChange: (id: string, text: string) => void;
  }) => <textarea data-testid="surface" value={value} onChange={(e) => onChange(docId, e.target.value)} />,
}));

import { App } from "./App";
import { detectKind } from "./state/fileKinds";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });

const view = (over: Partial<ConfigView["config"]> = {}): ConfigView => ({
  config: {
    version: 1,
    theme: "dark",
    shell: "powershell.exe",
    lastRunning: [],
    apps: [
      { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
      { id: "a2", name: "pdfer", root: "E:\\p", terminals: [] },
    ],
    ...over,
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

const doc = (path: string, content = "text") => ({
  id: path,
  path,
  title: path.split(/[\\/]/).pop() ?? path,
  content,
  dirty: false,
  eol: "lf",
  encoding: "utf-8",
});
const entry = (path: string) => ({ id: path, path, title: path.split(/[\\/]/).pop() ?? path, dirty: false, eol: "lf", encoding: "utf-8" });

const file = (path: string): ExplorerEntry => ({ name: path.split(/[\\/]/).pop() ?? path, path, isDir: false, locked: false });
const folder = (path: string): ExplorerEntry => ({ name: path.split(/[\\/]/).pop() ?? path, path, isDir: true, locked: false });
const listing = (path: string, entries: ExplorerEntry[] = []): ExplorerListing => ({
  path,
  entries,
  total: entries.length,
  truncated: false,
  locked: false,
});

async function openApp(name = "Qonsol") {
  const buttons = await screen.findAllByRole("button", { name: `Open ${name}` });
  await userEvent.click(buttons[0]);
  await screen.findByRole("button", { name: `Edit ${name}` });
}

async function openEditor() {
  await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Editor" }));
  await screen.findByRole("button", { name: "Open…" });
}

// Each workspace's Files row mounts its own explorer on first expand (R2, R3). Scoping the region
// through the row's aria-controls keeps two open rows from making the query ambiguous.
async function showFiles(workspace = "Qonsol") {
  const expand = screen.queryByRole("button", { name: `Expand ${workspace}` });
  if (expand) await userEvent.click(expand);
  const row = await screen.findByRole("button", { name: `Files for ${workspace}` });
  if (row.getAttribute("aria-expanded") !== "true") await userEvent.click(row);
  const panel = document.getElementById(row.getAttribute("aria-controls") ?? "");
  const region = panel?.querySelector<HTMLElement>('section[aria-label="Files"]');
  if (!region) throw new Error(`No Files explorer for ${workspace}`);
  return region;
}

// The Home row's explorer exists only while that row is open (R6, A2).
async function showHome() {
  const row = await screen.findByRole("button", { name: "Show home files" });
  await userEvent.click(row);
  const panel = document.getElementById(homePanelId);
  const region = panel?.querySelector<HTMLElement>('section[aria-label="Files"]');
  if (!region) throw new Error("No Home explorer");
  return region;
}

async function openPalette() {
  fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
  return await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
}

beforeEach(() => {
  h.view = view();
  for (const fn of Object.values(h.api)) fn.mockClear();
  for (const fn of Object.values(h.ed)) fn.mockReset();
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.load.mockImplementation(async (id: string) => doc(id, "loaded"));
  h.ed.pickOpenPaths.mockResolvedValue([]);
  for (const fn of Object.values(h.ex)) fn.mockReset();
  h.ex.list.mockImplementation(async (path: string) => listing(path));
  h.ex.drives.mockResolvedValue([{ name: "C:", path: "C:\\", isDir: true, locked: false }]);
  h.ex.home.mockResolvedValue(null);
  h.ex.watch.mockResolvedValue(undefined);
  h.ex.onFsChanged.mockImplementation(async () => () => {});
  localStorage.clear();
});

describe("Open file… in the command palette", () => {
  it("R1: the home view offers it and choosing it opens the picked file in the editor view", async () => {
    h.ed.pickOpenPaths.mockResolvedValue(["E:/loose/notes.md"]);
    h.ed.open.mockResolvedValue(doc("E:/loose/notes.md", "# hi"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    const dialog = await openPalette();
    await userEvent.click(within(dialog).getByRole("button", { name: /Open file/ }));

    await waitFor(() => expect(h.ed.pickOpenPaths).toHaveBeenCalled());
    expect(await screen.findByRole("button", { name: "Open…" })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: /notes\.md/ })).toBeInTheDocument();
    expect(h.ed.open).toHaveBeenCalledWith("E:/loose/notes.md");
  });

  it("R1: the entry is present in the app view too, and cancelling leaves the view and tabs unchanged", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();

    const dialog = await openPalette();
    await userEvent.click(within(dialog).getByRole("button", { name: /Open file/ }));

    await waitFor(() => expect(h.ed.pickOpenPaths).toHaveBeenCalled());
    expect(h.ed.open).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Open editors" })).toBeNull();
  });

  it("R1: picking several files opens each one", async () => {
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/a.ts", "E:/q/b.ts"]);
    h.ed.open.mockImplementation(async (p: string) => doc(p));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const dialog = await openPalette();
    await userEvent.click(within(dialog).getByRole("button", { name: /Open file/ }));

    expect(await screen.findByRole("tab", { name: /a\.ts/ })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: /b\.ts/ })).toBeInTheDocument();
    expect(h.ed.open).toHaveBeenCalledTimes(2);
  });

  it("R1: opening a file while another tab has unsaved text keeps that text", async () => {
    h.ed.takePending.mockResolvedValue(["E:/q/a.ts"]);
    h.ed.open.mockImplementation(async (p: string) => doc(p, "alpha"));
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/b.ts"]);
    render(<App />);
    const surface = () => screen.getByTestId("surface") as HTMLTextAreaElement;
    await waitFor(() => expect(surface().value).toBe("alpha"));

    await userEvent.type(surface(), " typed");
    expect(surface().value).toBe("alpha typed");

    const dialog = await openPalette();
    await userEvent.click(within(dialog).getByRole("button", { name: /Open file/ }));
    expect(await screen.findByRole("tab", { name: /b\.ts/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: /a\.ts/ }));
    expect(await screen.findByTestId("surface")).toHaveValue("alpha typed");
  });

  it("R1: the editor's Open. button, Ctrl+O and the empty-state button still run the same picker", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openEditor();

    await userEvent.click(screen.getByRole("button", { name: "Open a file…" }));
    await waitFor(() => expect(h.ed.pickOpenPaths).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole("button", { name: "Open…" }));
    await waitFor(() => expect(h.ed.pickOpenPaths).toHaveBeenCalledTimes(2));

    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    await waitFor(() => expect(h.ed.pickOpenPaths).toHaveBeenCalledTimes(3));
  });
});

describe("opening files from the Files explorer", () => {
  it("R1/R3: clicking a workspace-owned file opens it in the workspace strip and stays on the workspace", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [folder("E:\\q\\src"), file("E:\\q\\README.md")]) : listing(path),
    );
    h.ed.open.mockResolvedValue(doc("E:\\q\\README.md", "# readme"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    const files = await showFiles();

    await userEvent.click(within(files).getByTitle("E:\\q\\README.md"));

    const tab = await screen.findByRole("tab", { name: /README\.md/ });
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open…" })).toBeNull();
    expect(h.ed.open).toHaveBeenCalledWith("E:\\q\\README.md");
  });

  it("R3: clicking an image opens it in the editor's existing preview form, not a text editor", async () => {
    (URL as unknown as Record<string, unknown>).createObjectURL = () => "blob:test";
    (URL as unknown as Record<string, unknown>).revokeObjectURL = () => {};
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [file("E:\\q\\photo.png")]) : listing(path),
    );
    h.ed.readBytes.mockResolvedValue(new Uint8Array([137, 80, 78, 71]));
    h.ed.open.mockResolvedValue(doc("E:\\q\\photo.png"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    const files = await showFiles();

    await userEvent.click(within(files).getByTitle("E:\\q\\photo.png"));

    expect(await screen.findByAltText("Preview of photo.png", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: /photo\.png/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("surface")).toBeNull();
    expect(h.ed.open).toHaveBeenCalledWith("E:\\q\\photo.png");
    expect(h.ed.readBytes).toHaveBeenCalledWith("E:\\q\\photo.png");
  }, 20000);

  it("R4: clicking a file that is already open focuses its tab instead of opening a second", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("E:\\q\\README.md")], bin: [] });
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [file("E:\\q\\README.md")]) : listing(path),
    );
    h.ed.open.mockResolvedValue(doc("E:\\q\\README.md"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    const files = await showFiles();

    await userEvent.click(within(files).getByTitle("E:\\q\\README.md"));

    const tabs = await screen.findAllByRole("tab", { name: /README\.md/ });
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(h.ed.open).toHaveBeenCalledTimes(1);
    expect(h.ed.open).toHaveBeenCalledWith("E:\\q\\README.md");
  });

  it("R3: a file that fails to open shows the editor's existing error instead of crashing", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("E:\\q\\keep.txt")], bin: [] });
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [file("E:\\q\\gone.txt")]) : listing(path),
    );
    h.ed.open.mockRejectedValue(new Error("The file was not found: E:\\q\\gone.txt"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openEditor();
    const files = await showFiles();

    await userEvent.click(within(files).getByTitle("E:\\q\\gone.txt"));

    expect(await screen.findByRole("alert")).toHaveTextContent("not found");
    expect(screen.getByRole("region", { name: "Files" })).toBeInTheDocument();
    // The only open editor belongs to a workspace, so the global view stays empty and lists it never.
    expect(screen.getByText(/Nothing is open/)).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /keep\.txt/ })).toBeNull();
  });

  it("R3: clicking a folder expands it and never opens it as a file", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [folder("E:\\q\\src")]) : listing(path, [file(`${path}\\a.ts`)]),
    );
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    const files = await showFiles();

    await userEvent.click(within(files).getByTitle("E:\\q\\src"));

    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\q\\src", false));
    expect(h.ed.open).not.toHaveBeenCalled();
    expect(screen.queryByRole("tablist", { name: "Open editors" })).toBeNull();
  });

  it("R2: a file row stays memoised, so an unrelated App update does not re-render every file", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [file("E:\\q\\README.md")]) : listing(path),
    );
    const kind = vi.mocked(detectKind);
    const reads = () => kind.mock.calls.filter(([name]) => name === "README.md").length;
    kind.mockClear();
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    await showFiles();
    await screen.findByTitle("E:\\q\\README.md");
    const before = reads();
    expect(before).toBeGreaterThan(0);

    // Opening the palette is an App state change that leaves the explorer untouched.
    await openPalette();

    expect(reads()).toBe(before);
  });
});

describe("each workspace's Files row (R2, R3)", () => {
  it("R2: each workspace's row is rooted at its own folder and shows the workspace name as its context", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [file("E:\\q\\README.md")]) : listing(path, [file("E:\\p\\web.txt")]),
    );
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const q = await showFiles("Qonsol");
    const p = await showFiles("pdfer");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\q", false));
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\p", false));
    expect(within(q).getByText("Qonsol")).toBeInTheDocument();
    expect(within(q).getByText("q")).toBeInTheDocument();
    expect(within(p).getByText("pdfer")).toBeInTheDocument();
    expect(within(p).getByText("p")).toBeInTheDocument();
  });

  it("R2: expanding one workspace's row never changes which folder another row shows", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showFiles("Qonsol");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\q", false));
    const qReads = h.ex.list.mock.calls.filter((c) => c[0] === "E:\\q").length;

    await showFiles("pdfer");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\p", false));

    expect(h.ex.list.mock.calls.filter((c) => c[0] === "E:\\q").length).toBe(qReads);
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Files for pdfer" })).toHaveAttribute("aria-expanded", "true");
  });

  it("R2: a workspace whose folder is missing still shows its row and reports the failure inside that explorer", async () => {
    h.ex.list.mockImplementation(async (path: string) => {
      if (path === "E:\\q") throw new Error("The system cannot find the path specified.");
      return listing(path);
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Expand pdfer" }));

    const files = await showFiles("Qonsol");
    await waitFor(() => expect(within(files).getByText(/can.t be read/)).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Files for pdfer" })).toHaveAttribute("aria-expanded", "false");
  });

  it("R3: no workspace folder is read until its Files row is opened", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(h.ex.list).not.toHaveBeenCalled();

    await showFiles("Qonsol");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\q", false));
    expect(h.ex.list.mock.calls.map((c) => c[0])).not.toContain("E:\\p");
  });

  it("R3/A3: collapsing an open row keeps its explorer and root, and reopening re-reads the shown levels", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [folder("E:\\q\\src")]) : listing(path, [file(`${path}\\a.ts`)]),
    );
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const files = await showFiles("Qonsol");
    await userEvent.click(within(files).getByTitle("E:\\q\\src"));
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\q\\src", false));
    const calls = h.ex.list.mock.calls.length;

    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));

    const back = await showFiles("Qonsol");
    expect(within(back).getByTitle("E:\\q\\src")).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(h.ex.list.mock.calls.length).toBe(calls + 2));
  });

  it("R2: opening a Files row does not change the selected workspace or the main view", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showFiles("pdfer");
    expect(screen.getByRole("heading", { name: "Home", level: 2 })).toBeInTheDocument();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
  });
});

describe("editor tabs stay partitioned in the single pane (A2)", () => {
  it("A2: a workspace-owned tab is never shown in the global editor view; the unowned tab is selected", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("E:\\q\\src\\a.ts"), entry("C:\\loose\\notes.txt")], bin: [] });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openEditor();

    expect(screen.queryByRole("tab", { name: /a\.ts/ })).toBeNull();
    expect(screen.getByRole("tab", { name: /notes\.txt/ })).toHaveAttribute("aria-selected", "true");
  });

  it("A2: going Home and back to the editor keeps every open editor tab", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("C:\\loose\\notes.txt")], bin: [] });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openEditor();
    expect(await screen.findByRole("tab", { name: /notes\.txt/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Home/ }));
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(h.ed.close).not.toHaveBeenCalled();

    await openEditor();
    expect(await screen.findByRole("tab", { name: /notes\.txt/ })).toBeInTheDocument();
  });
});

describe("the explorer's file operations keep the editor tabs in step (R9)", () => {
  const files = () => screen.findByRole("region", { name: "Files" });

  it("R9: renaming an open file from the explorer re-points its tab to the new path", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [file("E:\\q\\a.txt"), folder("E:\\q\\lib")]) : listing(path),
    );
    h.ed.open.mockResolvedValue(doc("E:\\q\\a.txt"));
    h.ex.rename.mockResolvedValue({
      path: "E:\\q\\b.txt",
      repaths: [{ id: "E:\\q\\a.txt", path: "E:\\q\\b.txt", title: "b.txt" }],
      closed: [],
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    await showFiles();

    // Opening the file moves to the editor view, where the explorer's toolbar is available.
    await userEvent.click(within(await files()).getByTitle("E:\\q\\a.txt"));
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();

    // Select the row (the file is already open, so this only focuses its tab), then rename it.
    await userEvent.click(within(await files()).getByTitle("E:\\q\\a.txt"));
    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename" });
    const input = within(dialog).getByLabelText("Name");
    await userEvent.clear(input);
    await userEvent.type(input, "b.txt");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(h.ex.rename).toHaveBeenCalledWith("E:\\q\\a.txt", "b.txt"));
    expect(await screen.findByRole("tab", { name: /b\.txt/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /a\.txt/ })).toBeNull();
  });

  it("R9: deleting an open file from the explorer closes its tab after one confirmation", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [file("E:\\q\\a.txt")]) : listing(path),
    );
    h.ed.open.mockResolvedValue(doc("E:\\q\\a.txt"));
    h.ex.remove.mockResolvedValue({ path: "E:\\q\\a.txt", repaths: [], closed: ["E:\\q\\a.txt"] });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    await showFiles();

    await userEvent.click(within(await files()).getByTitle("E:\\q\\a.txt"));
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();

    await userEvent.click(within(await files()).getByTitle("E:\\q\\a.txt"));
    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete a.txt?" });
    expect(within(dialog).getByText(/Recycle Bin/)).toBeInTheDocument();
    expect(h.ex.remove).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(h.ex.remove).toHaveBeenCalledWith("E:\\q\\a.txt"));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /a\.txt/ })).toBeNull());
    // Re-pointing and closing editor tabs never closes the workspace's Files row by itself (R2).
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("a Files row's explorer is loaded on first use (R3, A1)", () => {
  it("A1/A3: starting on the workspace list reads no folder, the row lists once, and reopening re-reads it", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    expect(h.ex.list).not.toHaveBeenCalled();

    await showFiles();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\q", false));
    expect(h.ex.list).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));
    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));
    expect(await showFiles()).toBeInTheDocument();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledTimes(2));
  });
});

describe("the single sidebar pane in the whole window", () => {
  const filesPanel = () => screen.findByRole("region", { name: "Files" });

  it("R1: the expanded sidebar still lists the Home row, every app and terminal with a roll-up dot", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));

    const nav = within(screen.getByRole("navigation", { name: "Workspaces" }));
    expect(nav.getByRole("button", { name: /Home/ })).toBeInTheDocument();
    expect(nav.getByText("Qonsol")).toBeInTheDocument();
    expect(nav.getByText("pdfer")).toBeInTheDocument();
    expect(nav.getByText("api")).toBeInTheDocument();
    expect(nav.getAllByRole("img", { name: "Workspace status: grey" })).toHaveLength(2);
  });

  it("R1: the collapsed rail still keeps Expand, Home and the app initials with their dots", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    const rail = within(screen.getByRole("navigation", { name: "Workspaces (collapsed)" }));
    expect(rail.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    expect(rail.getByRole("button", { name: "Home" })).toBeInTheDocument();
    expect(rail.getByRole("button", { name: "Open Qonsol" })).toHaveTextContent("Q");
    expect(rail.getByRole("button", { name: "Open pdfer" })).toHaveTextContent("P");
    expect(rail.getAllByRole("img", { name: "Workspace status: grey" })).toHaveLength(2);
  });

  it("R1: it opens on the workspace list and a Files row expands beneath its workspace", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    expect(screen.queryByRole("tablist")).toBeNull();
    const nav = within(screen.getByRole("navigation", { name: "Workspaces" }));
    expect(nav.getByRole("button", { name: /Home/ })).toBeInTheDocument();
    expect(nav.getByText("Qonsol")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();

    const files = await showFiles();
    expect(nav.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(nav.getByRole("button", { name: /Home/ })).toBeInTheDocument();
    expect(within(files).getByText("q")).toBeInTheDocument();
  });

  it("R6: with no workspaces the Home row still keeps the side pane visible", async () => {
    h.view = view({ apps: [] });
    render(<App />);
    await screen.findByText(/No workspaces yet/);

    const nav = within(screen.getByRole("navigation", { name: "Workspaces" }));
    expect(nav.getByRole("button", { name: "Home" })).toBeInTheDocument();
    expect(nav.getByRole("button", { name: "Show home files" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(h.ex.list).not.toHaveBeenCalled();
  });

  it("R2: expanding a Files row leaves the selected app and its terminals alone", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    await showFiles();

    expect(await screen.findByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.ed.open).not.toHaveBeenCalled();
  });

  it("R2: collapsing a Files row never changes the active editor file, its tab or its text", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [file("E:\\q\\README.md")]) : listing(path),
    );
    h.ed.open.mockResolvedValue(doc("E:\\q\\README.md", "# readme"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    const files = await showFiles();
    await userEvent.click(within(files).getByTitle("E:\\q\\README.md"));

    const openTab = await screen.findByRole("tab", { name: /README\.md/ });
    expect(openTab).toHaveAttribute("aria-selected", "true");
    expect(h.ed.open).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));
    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));

    expect(screen.getByRole("tab", { name: /README\.md/ })).toHaveAttribute("aria-selected", "true");
    expect(h.ed.open).toHaveBeenCalledTimes(1);
    expect(h.ed.close).not.toHaveBeenCalled();
    expect(await screen.findByTestId("surface")).toHaveValue("# readme");
  });

  it("R1: the rail Workspaces button expands into the single pane", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Workspaces" }));
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByRole("button", { name: /Home/ })).toBeInTheDocument();
  });

  it("R5: the rail has no Files button", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    const rail = within(screen.getByRole("navigation", { name: "Workspaces (collapsed)" }));
    expect(rail.queryByRole("button", { name: "Files" })).toBeNull();
    expect(rail.getByRole("button", { name: "Workspaces" })).toBeInTheDocument();
  });

  it("R3: clicking Home or an app initial in the rail keeps the Files row state", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showFiles();
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    const rail = within(screen.getByRole("navigation", { name: "Workspaces (collapsed)" }));
    await userEvent.click(rail.getByRole("button", { name: "Open Qonsol" }));
    expect(await screen.findByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    await userEvent.click(rail.getByRole("button", { name: "Home" }));
    expect(await screen.findByRole("heading", { name: "Home", level: 2 })).toBeInTheDocument();

    await userEvent.click(rail.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
  });

  it("R4: choosing Home from the palette does not close the workspace's Files row", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    await showFiles();

    const dialog = await openPalette();
    await userEvent.click(within(dialog).getByRole("button", { name: /Go to Home/ }));
    expect(await screen.findByRole("heading", { name: "Home", level: 2 })).toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(await filesPanel()).toBeInTheDocument();
  });

  it("R4: selecting an app from the Home screen leaves the Files row as it was", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showFiles();

    await openApp();
    expect(await screen.findByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(await filesPanel()).toBeInTheDocument();
  });

  it("R2: a delete that closes an editor tab keeps the workspace's Files row open", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [file("E:\\q\\a.txt")]) : listing(path),
    );
    h.ed.open.mockResolvedValue(doc("E:\\q\\a.txt"));
    h.ex.remove.mockResolvedValue({ path: "E:\\q\\a.txt", repaths: [], closed: ["E:\\q\\a.txt"] });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    const files = await showFiles();

    await userEvent.click(within(files).getByTitle("E:\\q\\a.txt"));
    expect(await screen.findByRole("tab", { name: /a\.txt/ })).toBeInTheDocument();

    await userEvent.click(within(await filesPanel()).getByTitle("E:\\q\\a.txt"));
    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete a.txt?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(h.ex.remove).toHaveBeenCalledWith("E:\\q\\a.txt"));
    await waitFor(() => expect(screen.queryByRole("tab", { name: /a\.txt/ })).toBeNull());
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("the Files header uses the workspace as its context (R2)", () => {
  it("R2: each workspace's explorer shows that workspace's name and its folder name", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const q = await showFiles("Qonsol");
    const p = await showFiles("pdfer");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\q", false));
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\p", false));

    expect(within(q).getByText("Qonsol")).toBeInTheDocument();
    expect(within(q).getByText("q")).toBeInTheDocument();
    expect(within(p).getByText("pdfer")).toBeInTheDocument();
    expect(within(p).getByText("p")).toBeInTheDocument();
  });
});

describe("a Files row keeps its place when it is closed and reopened (R3)", () => {
  it("R3/A3: the same folder stays expanded, the root is unchanged and each shown level is re-read once", async () => {
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [folder("E:\\q\\src")]) : listing(path, [file(`${path}\\a.ts`)]),
    );
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    const files = await showFiles();
    await userEvent.click(within(files).getByTitle("E:\\q\\src"));
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\q\\src", false));
    const calls = h.ex.list.mock.calls.length;

    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));
    const back = await showFiles();

    expect(within(back).getByTitle("E:\\q\\src")).toHaveAttribute("aria-expanded", "true");
    expect(within(back).getByText("a.ts")).toBeInTheDocument();
    await waitFor(() => expect(h.ex.list.mock.calls.length).toBe(calls + 2));
    expect(h.ex.list.mock.calls.filter((c) => c[0] === "E:\\q")).toHaveLength(2);
    expect(h.ex.list.mock.calls.filter((c) => c[0] === "E:\\q\\src")).toHaveLength(2);
  });

  it("R3: a Files row stays rooted at its own workspace when another row is opened", async () => {
    h.ex.list.mockImplementation(async (path: string) => listing(path, []));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showFiles("Qonsol");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\q", false));

    await showFiles("pdfer");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\p", false));

    const roots = h.ex.list.mock.calls.map((c) => c[0]);
    expect(roots).toContain("E:\\q");
    expect(roots).toContain("E:\\p");
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Files for pdfer" })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("the fold state is session-only (R1, R3)", () => {
  it("R3: a row keeps its state across a pane collapse and expand, including Ctrl+B", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showFiles();

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");

    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "Files" })).toBeInTheDocument();
  });

  it("R1: a reload starts on the workspace list again and no tab value is saved", async () => {
    const first = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showFiles();
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(Object.keys(localStorage)).not.toContain("td.sidebarTab");
    first.unmount();

    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();
    expect(Object.keys(localStorage)).not.toContain("td.sidebarTab");
  });

  it("R3: with storage throwing, the pane and its Files rows still work", async () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    try {
      render(<App />);
      await screen.findByRole("heading", { name: "Home", level: 2 });
      expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();

      await showFiles();
      expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("region", { name: "Files" })).toBeInTheDocument();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });
});

describe("live watcher state is not persisted and does not survive restart (R6, R7)", () => {
  type FsHandler = (changed: { changes: Array<{ path: string; gone: boolean }> }) => void;
  const handlers: FsHandler[] = [];
  const subscribe = (cb: FsHandler) => {
    handlers.push(cb);
    return Promise.resolve(() => {});
  };
  const emit = async (changes: Array<{ path: string; gone: boolean }>) => {
    await act(async () => {
      for (const handler of [...handlers]) handler({ changes });
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  beforeEach(() => {
    handlers.length = 0;
    h.ex.onFsChanged.mockImplementation(subscribe);
  });

  it("R7: restarting restores no old watcher, reads current disk contents and watches only shown folders", async () => {
    const root = "E:\\q";
    const src = "E:\\q\\src";
    let disk: Record<string, ExplorerEntry[]> = {
      [root]: [folder(src), file("E:\\q\\first.txt")],
      [src]: [file("E:\\q\\src\\a.ts")],
    };
    h.ex.list.mockImplementation(async (path: string) => listing(path, disk[path] ?? []));

    const first = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const files = await showFiles("Qonsol");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith(root, false));
    await waitFor(() => expect(h.ex.watch).toHaveBeenLastCalledWith([root]));
    await userEvent.click(within(files).getByTitle(src));
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith(src, false));
    await waitFor(() => expect(h.ex.watch).toHaveBeenLastCalledWith([root, src]));

    disk = {
      [root]: [folder(src), file("E:\\q\\first.txt")],
      [src]: [file("E:\\q\\src\\b.ts")],
    };
    await emit([{ path: src, gone: false }]);
    await waitFor(() => expect(within(files).getByText("b.ts")).toBeInTheDocument());

    first.unmount();
    expect(h.ex.watch).toHaveBeenLastCalledWith([]);

    disk = {
      [root]: [folder(src), file("E:\\q\\fresh.txt")],
      [src]: [file("E:\\q\\src\\fresh.ts")],
    };
    h.ex.list.mockClear();
    h.ex.watch.mockClear();
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "false");
    expect(h.ex.list).not.toHaveBeenCalled();
    expect(h.ex.watch).not.toHaveBeenCalled();

    const reopened = await showFiles("Qonsol");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith(root, false));
    expect(within(reopened).getByText("fresh.txt")).toBeInTheDocument();
    expect(h.ex.list).not.toHaveBeenCalledWith(src, false);
    await waitFor(() => expect(h.ex.watch).toHaveBeenLastCalledWith([root]));
    expect(h.ex.watch.mock.calls.every(([paths]) => !(paths as string[]).includes(src))).toBe(true);

    await userEvent.click(within(reopened).getByTitle(src));
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith(src, false));
    expect(within(reopened).getByText("fresh.ts")).toBeInTheDocument();
    await waitFor(() => expect(h.ex.watch).toHaveBeenLastCalledWith([root, src]));
  });

  it("R6/R7: browsing and external changes persist no watch data or config and make no network request", async () => {
    const root = "E:\\q";
    const src = "E:\\q\\src";
    let entries = [file("E:\\q\\src\\a.txt")];
    h.ex.list.mockImplementation(async (path: string) =>
      path === root ? listing(root, [folder(src)]) : listing(src, entries),
    );

    const hadFetch = "fetch" in globalThis;
    const originalFetch = globalThis.fetch;
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(() => {});
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(() => {});
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const removeItem = vi.spyOn(Storage.prototype, "removeItem");
    try {
      render(<App />);
      await screen.findByRole("heading", { name: "Home", level: 2 });
      const files = await showFiles("Qonsol");
      await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith(root, false));
      await userEvent.click(within(files).getByTitle(src));
      await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith(src, false));
      await waitFor(() => expect(within(files).getByText("a.txt")).toBeInTheDocument());

      const snapshot = (storage: Storage) =>
        Object.fromEntries(Object.keys(storage).map((key) => [key, storage.getItem(key)]));
      const localBefore = snapshot(localStorage);
      const sessionBefore = snapshot(sessionStorage);
      const configBefore = h.view;
      setItem.mockClear();
      removeItem.mockClear();

      entries = [file("E:\\q\\src\\b.txt")];
      await emit([{ path: src, gone: false }]);
      await waitFor(() => expect(within(files).getByText("b.txt")).toBeInTheDocument());

      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
      expect(snapshot(localStorage)).toEqual(localBefore);
      expect(snapshot(sessionStorage)).toEqual(sessionBefore);
      const persisted = [...Object.entries(localBefore), ...Object.entries(sessionBefore)];
      expect(
        persisted.some(
          ([key, value]) =>
            /watch|fs.?chang/i.test(key) || /watch|e:[\\/]+q/i.test(value ?? ""),
        ),
      ).toBe(false);
      expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
      expect(h.ex.watch).toHaveBeenCalledWith([root, src]);
      expect(h.view).toBe(configBefore);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(xhrOpen).not.toHaveBeenCalled();
      expect(xhrSend).not.toHaveBeenCalled();
    } finally {
      if (hadFetch) globalThis.fetch = originalFetch;
      else delete (globalThis as { fetch?: unknown }).fetch;
      xhrOpen.mockRestore();
      xhrSend.mockRestore();
      setItem.mockRestore();
      removeItem.mockRestore();
    }
  });
});

describe("Open terminal here in the whole window (R10)", () => {
  it("R10: right-clicking a folder opens a Console in its owning workspace, at that folder, and selects it", async () => {
    h.view = view({
      apps: [
        { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
        { id: "a3", name: "Inner", root: "E:\\q\\inner", terminals: [] },
      ],
    });
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [folder("E:\\q\\src"), folder("E:\\q\\inner")]) : listing(path),
    );
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    const files = await showFiles();

    fireEvent.contextMenu(within(files).getByTitle("E:\\q\\src"), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Open terminal here" }));

    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a1", "console-a1:1::src"));
    expect(screen.getByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Console/ })).toHaveAttribute("aria-selected", "true");
    // The console is temporary: opening it never writes the saved configuration.
    expect(h.api.saveWorkspaces).not.toHaveBeenCalled();
  });

  it("R10: a folder owned by a deeper workspace creates the Console there, switching to it", async () => {
    h.view = view({
      apps: [
        { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] },
        { id: "a3", name: "Inner", root: "E:\\q\\inner", terminals: [] },
      ],
    });
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\q" ? listing(path, [folder("E:\\q\\inner")]) : listing(path),
    );
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    const files = await showFiles();

    fireEvent.contextMenu(within(files).getByTitle("E:\\q\\inner"), { clientX: 10, clientY: 10 });
    const menu = await screen.findByRole("menu");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Open terminal here" }));

    await waitFor(() => expect(h.api.startTerminal).toHaveBeenCalledWith("a3", "console-a3:1"));
    expect(screen.getByRole("button", { name: "Edit Inner" })).toBeInTheDocument();
  });
});

describe("the bottom Home row in the whole window (R6, R7, R8, R9, A1, A2)", () => {
  it("R6/A1: with no loose file, expanding Home lists the core's home folder and asks for it once", async () => {
    h.ex.home.mockResolvedValue("C:\\Users\\me");
    h.ex.list.mockImplementation(async (path: string) =>
      path === "C:\\Users\\me" ? listing(path, [file("C:\\Users\\me\\note.txt")]) : listing(path),
    );
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    const home = await showHome();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("C:\\Users\\me", false));
    expect(within(home).getByText("Home")).toBeInTheDocument();
    expect(within(home).getByText("me")).toBeInTheDocument();
    expect(within(home).getByTitle("C:\\Users\\me\\note.txt")).toBeInTheDocument();
    expect(h.ex.home).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(h.ex.home).toHaveBeenCalledTimes(1);
  });

  it("R6: with a loose file in the active editor, Home roots at that file's folder, not home or a workspace", async () => {
    h.ex.home.mockResolvedValue("C:\\Users\\me");
    h.ed.takePending.mockResolvedValue(["E:/loose/notes.md"]);
    h.ed.open.mockResolvedValue(doc("E:/loose/notes.md", "# hi"));
    h.ex.list.mockImplementation(async (path: string) =>
      path === "E:\\loose" ? listing(path, [file("E:\\loose\\notes.md")]) : listing(path),
    );
    render(<App />);
    expect(await screen.findByRole("tab", { name: /notes\.md/ })).toBeInTheDocument();

    const home = await showHome();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\loose", false));
    expect(within(home).getByText("Home")).toBeInTheDocument();
    const roots = h.ex.list.mock.calls.map((call) => call[0]);
    expect(roots).not.toContain("C:\\Users\\me");
    expect(roots).not.toContain("E:\\q");
  });

  it("R6: switching the front loose tab to another folder re-roots the Home row there", async () => {
    h.ed.takePending.mockResolvedValue(["E:/a/one.txt", "E:/b/two.txt"]);
    h.ed.open.mockImplementation(async (path: string) => doc(path));
    h.ex.list.mockImplementation(async (path: string) => listing(path, []));
    render(<App />);
    await screen.findByRole("tab", { name: /two\.txt/ });
    await showHome();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\b", false));

    await userEvent.click(screen.getByRole("tab", { name: /one\.txt/ }));
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\a", false));
  });

  it("R7: leaving the editor roots the Home row at the home folder and never at the loose file's folder again", async () => {
    h.ex.home.mockResolvedValue("C:\\Users\\me");
    h.ed.takePending.mockResolvedValue(["E:/loose/notes.md"]);
    h.ed.open.mockResolvedValue(doc("E:/loose/notes.md"));
    h.ex.list.mockImplementation(async (path: string) => listing(path, []));
    render(<App />);
    await screen.findByRole("tab", { name: /notes\.md/ });
    await showHome();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\loose", false));
    const looseReads = h.ex.list.mock.calls.filter((call) => call[0] === "E:\\loose").length;

    await userEvent.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("C:\\Users\\me", false));

    await openApp();
    await screen.findByRole("button", { name: "Edit Qonsol" });
    expect(h.ex.list.mock.calls.filter((call) => call[0] === "E:\\loose").length).toBe(looseReads);
    expect(h.ex.list.mock.calls.map((call) => call[0])).not.toContain("E:\\q");
  });

  it("R7: returning to the editor with the same loose tab re-roots the Home row at that file's folder", async () => {
    h.ex.home.mockResolvedValue("C:\\Users\\me");
    h.ed.takePending.mockResolvedValue(["E:/loose/notes.md"]);
    h.ed.open.mockResolvedValue(doc("E:/loose/notes.md"));
    h.ex.list.mockImplementation(async (path: string) => listing(path, []));
    render(<App />);
    await screen.findByRole("tab", { name: /notes\.md/ });
    await showHome();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\loose", false));
    const looseReads = h.ex.list.mock.calls.filter((call) => call[0] === "E:\\loose").length;

    await userEvent.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("C:\\Users\\me", false));

    await openEditor();
    await waitFor(() =>
      expect(h.ex.list.mock.calls.filter((call) => call[0] === "E:\\loose").length).toBeGreaterThan(looseReads),
    );
  });

  it("R7: a loose file left open in the background does not decide the Home row's folder", async () => {
    h.ex.home.mockResolvedValue("C:\\Users\\me");
    h.ed.takePending.mockResolvedValue(["E:/loose/notes.md"]);
    h.ed.open.mockResolvedValue(doc("E:/loose/notes.md"));
    h.ex.list.mockImplementation(async (path: string) => listing(path, []));
    render(<App />);
    await screen.findByRole("tab", { name: /notes\.md/ });

    await userEvent.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showHome();

    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("C:\\Users\\me", false));
    expect(h.ex.list.mock.calls.map((call) => call[0])).not.toContain("E:\\loose");
  });

  it("R6: when the core cannot report a home folder the Home row is still visible", async () => {
    h.ex.home.mockResolvedValue(null);
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    const row = screen.getByRole("button", { name: "Show home files" });
    await userEvent.click(row);
    expect(screen.getByRole("button", { name: "Hide home files" })).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(homePanelId)).not.toBeNull();
    expect(h.ex.list).not.toHaveBeenCalled();
  });

  it("R12/A3: a collapsed Home row lists nothing, and once shown again it re-reads its shown level", async () => {
    h.ex.home.mockResolvedValue("C:\\Users\\me");
    h.ex.list.mockImplementation(async (path: string) => listing(path, []));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(h.ex.list).not.toHaveBeenCalled();

    await showHome();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("C:\\Users\\me", false));
    expect(h.ex.list).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Hide home files" }));
    expect(screen.getByRole("button", { name: "Show home files" })).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(homePanelId)).not.toBeNull();
    expect(document.getElementById(homePanelId)).toHaveAttribute("hidden");
    await showHome();
    expect(document.getElementById(homePanelId)).not.toHaveAttribute("hidden");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledTimes(2));
  });

  it("R8: Collapse all leaves the expanded Home row expanded", async () => {
    h.ex.home.mockResolvedValue("C:\\Users\\me");
    h.ex.list.mockImplementation(async (path: string) => listing(path, []));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showHome();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("C:\\Users\\me", false));

    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.getByRole("button", { name: "Hide home files" })).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(homePanelId)).not.toBeNull();
  });

  it("R6/A1: under StrictMode the Home row still receives the core's home folder", async () => {
    h.ex.home.mockResolvedValue("C:\\Users\\me");
    h.ex.list.mockImplementation(async (path: string) => listing(path, []));
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await screen.findByRole("heading", { name: "Home", level: 2 });

    const home = await showHome();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("C:\\Users\\me", false));
    expect(within(home).getByText("me")).toBeInTheDocument();
    expect(h.ex.home).toHaveBeenCalledTimes(1);
  });

  it("R3: a reload restores the Home row's saved expanded state with its panel open", async () => {
    h.ex.home.mockResolvedValue("C:\\Users\\me");
    h.ex.list.mockImplementation(async (path: string) => listing(path, []));
    const first = render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await showHome();
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("C:\\Users\\me", false));
    expect(localStorage.getItem("td.sidebarHomeOpen")).toBe("1");
    first.unmount();

    h.ex.list.mockClear();
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(screen.getByRole("button", { name: "Hide home files" })).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(homePanelId);
    expect(panel).not.toBeNull();
    expect(panel).not.toHaveAttribute("hidden");
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("C:\\Users\\me", false));
  });
});

describe("the ten Files explorers in the whole window (R12)", () => {
  it("R12: an eleventh expand evicts the least recently used, which re-reads only when re-expanded and never changes a file", async () => {
    const workspaces = Array.from({ length: 11 }, (_, i) => ({
      id: `w${i}`,
      name: `W${i}`,
      root: `E:\\w${i}`,
      terminals: [],
    }));
    h.view = view({ apps: workspaces });
    h.ex.list.mockImplementation(async (path: string) => listing(path));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });

    for (let i = 0; i < 10; i++) await showFiles(`W${i}`);
    await waitFor(() => expect(h.ex.list).toHaveBeenCalledWith("E:\\w0", false));
    expect(h.ex.list.mock.calls.filter((call) => call[0] === "E:\\w0")).toHaveLength(1);

    await showFiles("W10");

    expect(screen.getByRole("button", { name: "Files for W0" })).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById("sidebar-files-w0")).toHaveAttribute("hidden");
    expect(h.ex.list.mock.calls.filter((call) => call[0] === "E:\\w0")).toHaveLength(1);

    await showFiles("W0");

    await waitFor(() => expect(h.ex.list.mock.calls.filter((call) => call[0] === "E:\\w0")).toHaveLength(2));
    expect(h.ex.create).not.toHaveBeenCalled();
    expect(h.ex.rename).not.toHaveBeenCalled();
    expect(h.ex.move).not.toHaveBeenCalled();
    expect(h.ex.remove).not.toHaveBeenCalled();
  }, 20000);
});

describe("an empty workspace list in the whole window (R10)", () => {
  it("R10: with no workspaces the pane shows the Home row and the collapsed rail still expands into it", async () => {
    h.view = view({ apps: [] });
    render(<App />);
    await screen.findByText(/No workspaces yet/);

    const nav = within(screen.getByRole("navigation", { name: "Workspaces" }));
    expect(nav.getByRole("button", { name: "Show home files" })).toHaveAttribute("aria-expanded", "false");
    expect(nav.getByRole("button", { name: "Home" })).toBeInTheDocument();
    expect(nav.queryByRole("button", { name: /^Files for / })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Workspaces" }));

    const reopened = within(screen.getByRole("navigation", { name: "Workspaces" }));
    expect(reopened.getByRole("button", { name: "Show home files" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("R10: expanding the Home row with no workspaces reveals the home-folder explorer", async () => {
    h.view = view({ apps: [] });
    render(<App />);
    await screen.findByText(/No workspaces yet/);

    await userEvent.click(screen.getByRole("button", { name: "Show home files" }));

    const row = screen.getByRole("button", { name: "Hide home files" });
    expect(row).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(homePanelId) as HTMLElement;
    expect(panel).not.toHaveAttribute("hidden");
  });
});

describe("the collapsed rail's workspace order in the whole window (R5, R6)", () => {
  const appsWithRecency = [
    { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")], lastOpened: 100 },
    { id: "a2", name: "pdfer", root: "E:\\p", terminals: [], lastOpened: 500 },
    { id: "a3", name: "Gamma", root: "E:\\g", terminals: [], lastOpened: 300 },
    { id: "a4", name: "Delta", root: "E:\\d", terminals: [], lastOpened: 200 },
    { id: "a5", name: "Echo", root: "E:\\e", terminals: [] },
  ];
  const railEl = () => screen.getByRole("navigation", { name: "Workspaces (collapsed)" });
  const railOrder = () =>
    Array.from(railEl().querySelectorAll<HTMLElement>("[data-workspace-id]")).map((el) => el.dataset.workspaceId);

  it("R5: the collapsed rail icons match the expanded recency-then-alphabetical order with Home above them", async () => {
    h.view = view({ apps: appsWithRecency });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    const expandedOrder = Array.from(document.querySelectorAll<HTMLElement>("[data-workspace-id]")).map(
      (el) => el.dataset.workspaceId,
    );
    expect(expandedOrder).toEqual(["a2", "a3", "a4", "a5", "a1"]);

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(railOrder()).toEqual(expandedOrder);
    const rail = within(railEl());
    const home = rail.getByRole("button", { name: "Home" });
    const firstWorkspace = rail.getByRole("button", { name: "Open pdfer" });
    expect(home.compareDocumentPosition(firstWorkspace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("R5: opening a workspace from the rail updates recency and reorders the rail icons immediately", async () => {
    h.view = view({ apps: appsWithRecency });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(railOrder()).toEqual(["a2", "a3", "a4", "a5", "a1"]);

    await userEvent.click(within(railEl()).getByRole("button", { name: "Open Qonsol" }));

    expect(h.api.touchWorkspace).toHaveBeenCalledWith("a1");
    expect(railOrder()).toEqual(["a1", "a2", "a3", "a4", "a5"]);
  });
});

describe("the rest of the sidebar keeps working in the whole window (R11)", () => {
  it("R11: collapsing while a Files row is expanded and reopening keeps the workspace list and its fold state", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await openApp();
    await showFiles();
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    const rail = within(screen.getByRole("navigation", { name: "Workspaces (collapsed)" }));
    expect(rail.getByRole("button", { name: "Open Qonsol" })).toHaveTextContent("Q");
    expect(rail.getAllByRole("img", { name: "Workspace status: grey" })).toHaveLength(2);
    await userEvent.click(rail.getByRole("button", { name: "Workspaces" }));

    expect(await screen.findByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
  });
});