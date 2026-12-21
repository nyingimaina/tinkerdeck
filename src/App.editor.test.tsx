import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigView } from "./state/model";

const h = vi.hoisted(() => ({
  view: null as unknown,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  ed: {} as Record<string, ReturnType<typeof vi.fn>>,
  surface: { loaded: 0 },
  hosts: { mounts: 0, unmounts: 0 },
  editorBridge: { analyze: vi.fn() },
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
  for (const n of ["list", "open", "newDoc", "load", "snapshot", "save", "close", "restore", "discard", "takePending", "touch", "pickOpenPaths", "pickSavePath", "readBytes"])
    h.ed[n] = vi.fn();
  h.ed.onOpen = vi.fn(async () => () => {});
  return { editorApi: h.ed };
});

// A counted host: a test can tell a hidden-but-alive terminal from one that was remounted (A1).
vi.mock("./features/terminals/TerminalHost", async () => {
  const { useEffect } = await import("react");
  return {
    TerminalHost: ({ terminalId }: { terminalId: string }) => {
      useEffect(() => {
        h.hosts.mounts += 1;
        return () => {
          h.hosts.unmounts += 1;
        };
      }, []);
      return <div data-testid={`host-${terminalId}`} />;
    },
  };
});
vi.mock("./features/editor/CodeSurface", () => {
  h.surface.loaded += 1;
  return {
    default: (p: { value: string; commandsRef?: { current: unknown } }) => {
      if (p.commandsRef) {
        p.commandsRef.current = {
          cut: vi.fn(async () => {}),
          copy: vi.fn(async () => {}),
          paste: vi.fn(async () => {}),
          selectAll: vi.fn(),
          focus: vi.fn(),
          hasSelection: vi.fn(() => false),
          analyze: h.editorBridge.analyze,
          toggleLintPanel: vi.fn(),
        };
      }
      return <div data-testid="surface">{p.value}</div>;
    },
  };
});

// The Files explorer reads one level per root; a quiet empty listing keeps these suites as they were (A3).
vi.mock("./api/explorer", () => ({
  explorerApi: {
    list: vi.fn(async (path: string) => ({ path, entries: [], total: 0, truncated: false, locked: false })),
    drives: vi.fn(async () => []),
    home: vi.fn(async () => null),
  },
}));

import { App } from "./App";

/** The Editor command now lives in the Utilities menu. */
async function toggleEditor() {
  await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Editor" }));
}

const view = (): ConfigView => ({
  config: {
    version: 1, theme: "dark", shell: "powershell.exe", lastRunning: [],
    apps: [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }] }],
  },
  status: { locked: false, permanent: false, message: null, path: "C:\\cfg.json" },
  jobWarning: null,
});

const entry = (id: string, path: string, title = id) => ({
  id,
  path,
  title,
  dirty: false,
  eol: "lf",
  encoding: "utf-8",
});
const doc = (id: string, path: string, content = "text", title = id) => ({
  id,
  path,
  title,
  content,
  dirty: false,
  eol: "lf",
  encoding: "utf-8",
});

/** The command palette's Open file… runs the editor's one picker path from any view (R1). */
async function openFromPalette() {
  fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
  const dialog = await screen.findByRole("dialog", { name: "Command palette" }, { timeout: 5000 });
  await userEvent.click(within(dialog).getByRole("button", { name: /Open file/ }));
  await waitFor(() => expect(h.ed.pickOpenPaths).toHaveBeenCalled());
}

beforeEach(() => {
  localStorage.clear();
  h.view = view();
  h.surface.loaded = 0;
  h.hosts.mounts = 0;
  h.hosts.unmounts = 0;
  h.editorBridge.analyze.mockClear();
  (URL as unknown as Record<string, unknown>).createObjectURL = () => "blob:test";
  (URL as unknown as Record<string, unknown>).revokeObjectURL = () => {};
  for (const f of Object.values(h.ed)) f.mockReset();
  h.ed.list.mockResolvedValue({ open: [], bin: [] });
  h.ed.takePending.mockResolvedValue([]);
  h.ed.onOpen.mockImplementation(async () => () => {});
  h.ed.touch.mockResolvedValue(undefined);
  h.ed.load.mockImplementation(async (id: string) => doc(id, `C:/x/${id}.txt`));
  h.ed.readBytes.mockImplementation(async () => new Uint8Array());
  h.api.getConfig.mockImplementation(async () => h.view);
});

describe("the editor inside the app", () => {
  it("R6: is one click from the header, and the heavy part is not loaded until a file is open", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    expect(h.surface.loaded).toBe(0);
    await toggleEditor();
    expect(await screen.findByRole("button", { name: "Open…" })).toBeTruthy();
    expect(h.surface.loaded).toBe(0); // an empty editor still has not loaded CodeMirror
    await toggleEditor(); // second click goes back
    expect(await screen.findByRole("heading", { name: "Home", level: 2 })).toBeTruthy();
  });

  it("a file sent from Explorer opens straight into the editor", async () => {
    h.ed.takePending.mockResolvedValue(["C:/x/notes.md"]);
    h.ed.open.mockResolvedValue({ id: "n", path: "C:/x/notes.md", title: "notes.md", content: "# hello", dirty: false, eol: "lf", encoding: "utf-8" });
    render(<App />);
    expect(await screen.findByRole("tab", { name: /notes\.md/ })).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("surface").textContent).toBe("# hello"));
    expect(h.surface.loaded).toBe(1);
  });

  it("works with no apps saved at all", async () => {
    h.view = { ...view(), config: { ...view().config, apps: [] } };
    render(<App />);
    await screen.findByText(/No workspaces yet/);
    await toggleEditor();
    expect(await screen.findByRole("button", { name: "Open…" })).toBeTruthy();
  });
});

describe("workspace-owned files open in their workspace strip (R1, R2, R4, R5, A1)", () => {
  it("R1/R5: a workspace-owned file opened from the global view moves to the workspace strip, with no side pane", async () => {
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/a.ts"]);
    h.ed.open.mockResolvedValue(doc("a", "E:/q/a.ts", "alpha", "a.ts"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await toggleEditor();
    await openFromPalette();

    const tab = await screen.findByRole("tab", { name: /a\.ts/ });
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    // The workspace strip is the only tab list; the old grouped "Open editors" pane is gone (R5).
    expect(screen.queryByRole("tablist", { name: "Open editors" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open…" })).toBeNull();
    // Its terminal tabs stay beside it in the same strip (R1).
    expect(screen.getByRole("tab", { name: /api/ })).toBeInTheDocument();
  });

  it("R6/A1: switching editor tab → terminal tab → editor tab keeps the one editor surface mounted, loading it once", async () => {
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/a.ts"]);
    h.ed.open.mockResolvedValue(doc("a", "E:/q/a.ts", "alpha", "a.ts"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await toggleEditor();
    await openFromPalette();

    const surface = await screen.findByTestId("surface");
    expect(surface.textContent).toBe("alpha");

    await userEvent.click(screen.getByRole("tab", { name: /api/ }));
    expect(screen.getByTestId("surface")).toBe(surface); // hidden, never re-created

    await userEvent.click(screen.getByRole("tab", { name: /a\.ts/ }));
    expect(screen.getByTestId("surface")).toBe(surface);
  });

  it("R6: the workspace and the global view show the same one editor surface", async () => {
    // One unowned tab is already open, and a workspace-owned file is opened next.
    h.ed.list.mockResolvedValue({ open: [entry("u", "C:/tmp/u.txt", "u.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("u", "C:/tmp/u.txt", "loose", "u.txt"));
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/a.ts"]);
    h.ed.open.mockResolvedValue(doc("a", "E:/q/a.ts", "alpha", "a.ts"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });

    await openFromPalette();
    const surface = await screen.findByTestId("surface");
    expect(surface.textContent).toBe("alpha");

    // The global view swaps the strip to the unowned file but reuses the same editor instance.
    await toggleEditor();
    expect(await screen.findByRole("tab", { name: /u\.txt/ })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(screen.getByTestId("surface").textContent).toBe("loose"));
    expect(screen.getByTestId("surface")).toBe(surface);
    expect(screen.getAllByTestId("surface"), "the global view does not mount a second editor").toHaveLength(1);

    // Back to the workspace, its own editor tab shows the same instance again.
    await toggleEditor();
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await userEvent.click(await screen.findByRole("tab", { name: /a\.ts/ }));
    await waitFor(() => expect(screen.getByTestId("surface").textContent).toBe("alpha"));
    expect(screen.getByTestId("surface")).toBe(surface);
  });

  it("A1: showing a file tab keeps the same terminal host mounted and never stops or restarts it", async () => {
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/a.ts"]);
    h.ed.open.mockResolvedValue(doc("a", "E:/q/a.ts", "alpha", "a.ts"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await toggleEditor();
    await openFromPalette();
    await screen.findByRole("tab", { name: /a\.ts/ });

    // The workspace's terminal host exists once its workspace is on screen.
    const host = await screen.findByTestId("host-t1");
    await waitFor(() => expect(h.hosts.mounts).toBe(1));
    h.api.startTerminal.mockClear();
    h.api.stopTerminal.mockClear();
    h.api.restartTerminal.mockClear();

    // Editor tab -> terminal tab -> editor tab: the same DOM node survives, no remount (A1).
    await userEvent.click(screen.getByRole("tab", { name: /a\.ts/ }));
    expect(screen.getByTestId("host-t1")).toBe(host);
    await userEvent.click(screen.getByRole("tab", { name: /api/ }));
    expect(screen.getByTestId("host-t1")).toBe(host);
    await userEvent.click(screen.getByRole("tab", { name: /a\.ts/ }));
    expect(screen.getByTestId("host-t1")).toBe(host);

    expect(h.hosts.mounts).toBe(1);
    expect(h.hosts.unmounts).toBe(0);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();
  });

  it("REV-2/R1: a workspace-owned file that cannot be read shows its existing message in the workspace and opens no tab", async () => {
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/huge.log"]);
    h.ed.open.mockRejectedValue(new Error("This file is too large to edit here (limit 5 MB)."));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });

    await openFromPalette();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This file is too large to edit here (limit 5 MB).");
    // The workspace view stays on screen and no editor tab was created for the unreadable file (R1).
    expect(screen.getByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /huge\.log/ })).toBeNull();

    await userEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("REV-3/R1: an unrelated editor failure is not shown as a workspace file alert", async () => {
    // The editor's startup list() failing is not a failed open of a workspace-owned file, so the
    // workspace must not surface it as its own "file cannot be read" alert (REV-3, QA-10).
    h.ed.list.mockRejectedValue(new Error("TypeError: Cannot read properties of undefined (reading 'invoke')"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });

    await waitFor(() => expect(h.ed.list).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("REV-3/R1: a failed open is only shown in the workspace that owns the file, never in another", async () => {
    const cfg = view();
    h.view = {
      ...cfg,
      config: {
        ...cfg.config,
        apps: [
          ...cfg.config.apps,
          { id: "b1", name: "Bees", root: "E:\\b", terminals: [{ id: "t2", name: "web", cwd: ".", command: "", env: {} }] },
        ],
      },
    };
    h.ed.pickOpenPaths.mockResolvedValue(["E:/b/x.ts"]);
    h.ed.open.mockRejectedValue(new Error("This file is too large to edit here (limit 5 MB)."));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });

    // The unreadable file belongs to Bees, so Qonsol must not claim its error (REV-3).
    await openFromPalette();
    await waitFor(() => expect(h.ed.open).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();

    // Visiting the owning workspace shows it there instead.
    await userEvent.click(await screen.findByRole("button", { name: /^Bees/ }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This file is too large to edit here (limit 5 MB).");
  });

  it("R11: a failed open owned by another workspace is not shown as this workspace's alert while a file tab is in front", async () => {
    const cfg = view();
    h.view = {
      ...cfg,
      config: {
        ...cfg.config,
        apps: [
          ...cfg.config.apps,
          { id: "b1", name: "Bees", root: "E:\\b", terminals: [{ id: "t2", name: "web", cwd: ".", command: "", env: {} }] },
        ],
      },
    };
    // Qonsol has one of its own editor tabs in front, so its strip is the editor view (R11).
    h.ed.list.mockResolvedValue({ open: [entry("a", "E:/q/a.ts", "a.ts")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("a", "E:/q/a.ts", "alpha", "a.ts"));
    // A file owned by Bees fails to open while Qonsol is on screen.
    h.ed.pickOpenPaths.mockResolvedValue(["E:/b/x.ts"]);
    h.ed.open.mockRejectedValue(new Error("This file is too large to edit here (limit 5 MB)."));

    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await userEvent.click(await screen.findByRole("tab", { name: /a\.ts/ }));
    expect(await screen.findByRole("toolbar", { name: "Editor actions" })).toBeInTheDocument();

    await openFromPalette();
    await waitFor(() => expect(h.ed.open).toHaveBeenCalled());

    // The failure belongs to a Bees file, so it is not Qonsol's save alert (REV-1).
    expect(screen.queryByRole("alert")).toBeNull();

    // Visiting the owning workspace shows the failed open there instead.
    await userEvent.click(await screen.findByRole("button", { name: /^Bees/ }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This file is too large to edit here (limit 5 MB).");
  });

  it("R2: an unowned file opened while a workspace is on screen opens the global view, not the workspace strip", async () => {
    h.ed.pickOpenPaths.mockResolvedValue(["C:/loose/notes.txt"]);
    h.ed.open.mockResolvedValue(doc("n", "C:/loose/notes.txt", "loose", "notes.txt"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });

    await openFromPalette();

    expect(await screen.findByRole("button", { name: "Open…" })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: /notes\.txt/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull(); // the workspace strip is gone
  });

  it("SEC-1: entering the global view with a remembered workspace editor tab does not loop between the two selection effects", async () => {
    // An unowned tab is already open when the workspace file becomes the remembered selection.
    h.ed.list.mockResolvedValue({ open: [entry("u", "C:/tmp/u.txt", "u.txt")], bin: [] });
    h.ed.load.mockImplementation(async () => doc("u", "C:/tmp/u.txt", "loose", "u.txt"));
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/a.ts"]);
    h.ed.open.mockResolvedValue(doc("a", "E:/q/a.ts", "alpha", "a.ts"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });

    // Opening a workspace-owned file remembers its tab for that workspace (R1, R4).
    await openFromPalette();
    expect(await screen.findByRole("tab", { name: /a\.ts/ })).toHaveAttribute("aria-selected", "true");

    // Pressing the header Editor button shows the global view while that workspace tab stays
    // remembered. The two selection effects used to write different ids on every commit and loop
    // forever (SEC-1); it must settle on the unowned tab instead.
    await toggleEditor();
    const u = await screen.findByRole("tab", { name: /u\.txt/ });
    expect(u).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /a\.ts/ })).toBeNull();
    expect(screen.getByTestId("surface").textContent).toBe("loose");
  });

  it("A2: the global view selects an unowned tab even when a workspace file is the active document", async () => {
    h.ed.list.mockResolvedValue({ open: [entry("a", "E:/q/a.ts", "a.ts"), entry("u", "C:/tmp/u.txt", "u.txt")], bin: [] });
    h.ed.load.mockImplementation(async (id: string) => doc(id, id === "a" ? "E:/q/a.ts" : "C:/tmp/u.txt", id, `${id}.txt`));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await toggleEditor();

    const u = await screen.findByRole("tab", { name: /u\.txt/ });
    expect(u).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: /a\.ts/ })).toBeNull();
  });
});

describe("a file opened before the saved workspaces load (A3)", () => {
  it("A3: a pending workspace-owned file is filed under its workspace once they load", async () => {
    let resolveConfig: (v: unknown) => void = () => {};
    h.api.getConfig.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveConfig = resolve;
        }),
    );
    h.ed.takePending.mockResolvedValue(["E:/q/a.ts"]);
    h.ed.open.mockResolvedValue(doc("a", "E:/q/a.ts", "alpha", "a.ts"));

    render(<App />);
    await waitFor(() => expect(h.ed.open).toHaveBeenCalledWith("E:/q/a.ts"));

    await act(async () => {
      resolveConfig(view());
    });

    const tab = await screen.findByRole("tab", { name: /a\.ts/ });
    expect(tab).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open…" })).toBeNull();
  });

  it("A3: a pending file outside every workspace root opens the global view and is selected there", async () => {
    let resolveConfig: (v: unknown) => void = () => {};
    h.api.getConfig.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveConfig = resolve;
        }),
    );
    h.ed.takePending.mockResolvedValue(["C:/loose/notes.txt"]);
    h.ed.open.mockResolvedValue(doc("n", "C:/loose/notes.txt", "loose", "notes.txt"));

    render(<App />);
    await waitFor(() => expect(h.ed.open).toHaveBeenCalledWith("C:/loose/notes.txt"));

    await act(async () => {
      resolveConfig(view());
    });

    expect(await screen.findByRole("button", { name: "Open…" })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: /notes\.txt/ })).toHaveAttribute("aria-selected", "true");
  });
});

describe("the workspace strip's actions follow the tab in front (R11)", () => {
  const openWorkspaceFile = async (path: string, opened: ReturnType<typeof doc>) => {
    h.ed.pickOpenPaths.mockResolvedValue([path]);
    h.ed.open.mockResolvedValue(opened);
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await toggleEditor();
    await openFromPalette();
    await screen.findByRole("button", { name: "Edit Qonsol" });
  };

  it("R11: a previewable file tab shows Save/Save as/Raw/Preview and the status bar instead of Start/Stop/Restart", async () => {
    h.ed.save.mockResolvedValue({ ...doc("m", "E:/q/README.md", "# Hi", "README.md"), dirty: false });
    await openWorkspaceFile("E:/q/README.md", doc("m", "E:/q/README.md", "# Hi", "README.md"));

    const strip = screen.getByRole("toolbar", { name: "Editor actions" });
    expect(within(strip).getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: "Save as…" })).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: "Raw" })).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: "Preview" })).toBeInTheDocument();

    // The terminal actions are gone while a file tab is in front (R11).
    expect(screen.queryByRole("button", { name: /^▶ Start$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^■ Stop$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^↻ Restart$/ })).toBeNull();

    // Only one editor action toolbar exists: the surface draws no second Save bar in a workspace.
    expect(screen.getAllByRole("toolbar", { name: "Editor actions" })).toHaveLength(1);

    // The language/EOL/encoding status bar stays with the editor tab.
    expect(screen.getByText("Markdown", { selector: "[data-role=language]" })).toBeInTheDocument();
    expect(screen.getByText("Unix (LF)")).toBeInTheDocument();
    expect(screen.getByText("UTF-8")).toBeInTheDocument();

    // Saving a file with no changes completes without an error.
    await userEvent.click(within(strip).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("m", "# Hi", null));
    expect(screen.queryByRole("alert")).toBeNull();

    // Save as asks for a path through the core's existing picker.
    h.ed.pickSavePath.mockResolvedValue("E:/q/README-copy.md");
    await userEvent.click(within(strip).getByRole("button", { name: "Save as…" }));
    expect(h.ed.pickSavePath).toHaveBeenCalledWith("README.md");
    await waitFor(() => expect(h.ed.save).toHaveBeenLastCalledWith("m", "# Hi", "E:/q/README-copy.md"));

    // The strip's Raw/Preview choice is what the one editor surface shows.
    await userEvent.click(within(strip).getByRole("button", { name: "Preview" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Hi" })).toBeInTheDocument();
    await userEvent.click(within(strip).getByRole("button", { name: "Raw" }));
    await waitFor(() => expect(screen.queryByRole("heading", { level: 1, name: "Hi" })).toBeNull());
  });

  it("R11: a plain file tab has Save/Save as but no Raw/Preview; a terminal tab restores Start/Stop/Restart and hides the status bar", async () => {
    await openWorkspaceFile("E:/q/a.ts", doc("a", "E:/q/a.ts", "alpha", "a.ts"));

    const strip = screen.getByRole("toolbar", { name: "Editor actions" });
    expect(within(strip).getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(within(strip).queryByRole("button", { name: "Raw" })).toBeNull();
    expect(within(strip).queryByRole("button", { name: "Preview" })).toBeNull();
    expect(screen.getByText("TypeScript", { selector: "[data-role=language]" })).toBeVisible();

    await userEvent.click(screen.getByRole("tab", { name: /api/ }));

    expect(screen.getByRole("button", { name: /^▶ Start$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^■ Stop$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^↻ Restart$/ })).toBeInTheDocument();
    // Re-showing the terminal tab did not leave its controls disabled (R11).
    expect(screen.getByRole("button", { name: /^▶ Start$/ })).toBeEnabled();
    expect(screen.queryByRole("toolbar", { name: "Editor actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByText("TypeScript", { selector: "[data-role=language]" })).not.toBeVisible();

    // Switching back restores the editor actions and the status bar.
    await userEvent.click(screen.getByRole("tab", { name: /a\.ts/ }));
    expect(screen.getByRole("toolbar", { name: "Editor actions" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^▶ Start$/ })).toBeNull();
    expect(screen.getByText("TypeScript", { selector: "[data-role=language]" })).toBeVisible();
  });

  it("R11: a binary preview-only file disables Save and Save as and offers no Raw/Preview", async () => {
    await openWorkspaceFile(
      "E:/q/logo.png",
      { ...doc("i", "E:/q/logo.png", "", "logo.png"), encoding: "binary" },
    );

    const strip = screen.getByRole("toolbar", { name: "Editor actions" });
    expect((within(strip).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(strip).getByRole("button", { name: "Save as…" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(strip).queryByRole("button", { name: "Raw" })).toBeNull();
    expect(within(strip).queryByRole("button", { name: "Preview" })).toBeNull();
  });

  it("R11: a failed save shows the error and leaves the tab marked as having unsaved changes", async () => {
    const dirty = { ...entry("a", "E:/q/a.ts", "a.ts"), dirty: true };
    h.ed.list.mockResolvedValue({ open: [dirty], bin: [] });
    h.ed.load.mockImplementation(async () => ({ ...doc("a", "E:/q/a.ts", "alpha", "a.ts"), dirty: true }));
    h.ed.save.mockRejectedValue(new Error("The file is locked."));

    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await userEvent.click(await screen.findByRole("tab", { name: /a\.ts/ }));

    const strip = screen.getByRole("toolbar", { name: "Editor actions" });
    expect(screen.getByLabelText("unsaved changes kept")).toBeInTheDocument();

    await userEvent.click(within(strip).getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The file is locked.");
    // The failed save did not clear the unsaved mark.
    expect(screen.getByLabelText("unsaved changes kept")).toBeInTheDocument();
  });
});

describe("saving a workspace file checks it (R3)", () => {
  const openWorkspaceFile = async (path: string, opened: ReturnType<typeof doc>) => {
    h.ed.pickOpenPaths.mockResolvedValue([path]);
    h.ed.open.mockResolvedValue(opened);
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await toggleEditor();
    await openFromPalette();
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await screen.findByTestId("surface");
  };

  it("R3: the workspace strip's Save and Save as buttons each check the saved file once", async () => {
    h.ed.save.mockResolvedValue({ ...doc("a", "E:/q/a.ts", "alpha", "a.ts"), dirty: false });
    await openWorkspaceFile("E:/q/a.ts", doc("a", "E:/q/a.ts", "alpha", "a.ts"));
    const strip = screen.getByRole("toolbar", { name: "Editor actions" });

    await userEvent.click(within(strip).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("a", "alpha", null));
    await waitFor(() => expect(h.editorBridge.analyze).toHaveBeenCalledWith("a"));
    expect(h.editorBridge.analyze).toHaveBeenCalledTimes(1);

    h.editorBridge.analyze.mockClear();
    h.ed.pickSavePath.mockResolvedValue("E:/q/a.ts");
    await userEvent.click(within(strip).getByRole("button", { name: "Save as…" }));
    await waitFor(() => expect(h.ed.save).toHaveBeenLastCalledWith("a", "alpha", "E:/q/a.ts"));
    await waitFor(() => expect(h.editorBridge.analyze).toHaveBeenCalledWith("a"));
    expect(h.editorBridge.analyze).toHaveBeenCalledTimes(1);
  });

  it("R3: the workspace tab menu's Save and Save as check the saved file once", async () => {
    h.ed.save.mockResolvedValue({ ...doc("a", "E:/q/a.ts", "alpha", "a.ts"), dirty: false });
    await openWorkspaceFile("E:/q/a.ts", { ...doc("a", "E:/q/a.ts", "alpha", "a.ts"), dirty: true });

    fireEvent.contextMenu(screen.getByRole("tab", { name: /a\.ts/ }), { clientX: 10, clientY: 10 });
    const saveMenu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(saveMenu).getByRole("menuitem", { name: "Save" }));
    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("a", "alpha", null));
    await waitFor(() => expect(h.editorBridge.analyze).toHaveBeenCalledWith("a"));
    expect(h.editorBridge.analyze).toHaveBeenCalledTimes(1);

    h.editorBridge.analyze.mockClear();
    h.ed.pickSavePath.mockResolvedValue("E:/q/a.ts");
    fireEvent.contextMenu(screen.getByRole("tab", { name: /a\.ts/ }), { clientX: 10, clientY: 10 });
    const saveAsMenu = await screen.findByRole("menu", { name: "Tab actions" });
    await userEvent.click(within(saveAsMenu).getByRole("menuitem", { name: "Save as..." }));
    await waitFor(() => expect(h.ed.save).toHaveBeenLastCalledWith("a", "alpha", "E:/q/a.ts"));
    await waitFor(() => expect(h.editorBridge.analyze).toHaveBeenCalledWith("a"));
    expect(h.editorBridge.analyze).toHaveBeenCalledTimes(1);
  });

  it("R3: Ctrl+S while focus is outside the editor in a workspace checks the saved file", async () => {
    h.ed.save.mockResolvedValue({ ...doc("a", "E:/q/a.ts", "alpha", "a.ts"), dirty: false });
    await openWorkspaceFile("E:/q/a.ts", doc("a", "E:/q/a.ts", "alpha", "a.ts"));

    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("a", "alpha", null));
    await waitFor(() => expect(h.editorBridge.analyze).toHaveBeenCalledWith("a"));
    expect(h.editorBridge.analyze).toHaveBeenCalledTimes(1);
  });
});

describe("a new document's home and a tab that changes owner (R13, R14)", () => {
  const openWorkspaceFile = async (path: string, opened: ReturnType<typeof doc>) => {
    h.ed.pickOpenPaths.mockResolvedValue([path]);
    h.ed.open.mockResolvedValue(opened);
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await toggleEditor();
    await openFromPalette();
    await screen.findByRole("button", { name: "Edit Qonsol" });
  };

  it("R13: Ctrl+N with a workspace editor tab visible creates the document in that workspace and selects it", async () => {
    h.ed.newDoc.mockResolvedValue({
      id: "n",
      path: null,
      title: "new 1",
      content: "",
      dirty: false,
      eol: "crlf",
      encoding: "utf-8",
      homeWorkspaceId: "a1",
    });
    await openWorkspaceFile("E:/q/a.ts", doc("a", "E:/q/a.ts", "alpha", "a.ts"));
    await screen.findByRole("tab", { name: /a\.ts/ });

    fireEvent.keyDown(window, { key: "n", ctrlKey: true });

    await waitFor(() => expect(h.ed.newDoc).toHaveBeenCalledWith("a1"));
    const created = await screen.findByRole("tab", { name: /new 1/ });
    await waitFor(() => expect(created).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
  });

  it("R13: Ctrl+N with a terminal tab selected creates no editor document and reaches the terminal", async () => {
    await openWorkspaceFile("E:/q/a.ts", doc("a", "E:/q/a.ts", "alpha", "a.ts"));
    await userEvent.click(screen.getByRole("tab", { name: /api/ }));

    const notPrevented = fireEvent.keyDown(window, { key: "n", ctrlKey: true });

    expect(notPrevented, "the terminal keeps the key").toBe(true);
    expect(h.ed.newDoc).not.toHaveBeenCalled();
  });

  it("R14: Save as into another workspace moves the tab to that strip, selected, with its text and no copy left behind", async () => {
    const base = view();
    h.view = {
      ...base,
      config: { ...base.config, apps: [...base.config.apps, { id: "a2", name: "Shop", root: "F:\\shop", terminals: [] }] },
    };
    h.ed.pickSavePath.mockResolvedValue("F:/shop/a.ts");
    h.ed.save.mockResolvedValue({ ...doc("a", "F:/shop/a.ts", "alpha", "a.ts"), dirty: false });
    await openWorkspaceFile("E:/q/a.ts", doc("a", "E:/q/a.ts", "alpha", "a.ts"));

    const opened = await screen.findByRole("tab", { name: /a\.ts/ });
    expect(opened).toHaveAttribute("aria-selected", "true");
    const surface = await screen.findByTestId("surface");
    const host = await screen.findByTestId("host-t1");
    await waitFor(() => expect(h.hosts.mounts).toBe(1));
    h.api.startTerminal.mockClear();
    h.api.stopTerminal.mockClear();
    h.api.restartTerminal.mockClear();

    const strip = screen.getByRole("toolbar", { name: "Editor actions" });
    await userEvent.click(within(strip).getByRole("button", { name: /Save as/ }));

    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("a", "alpha", "F:/shop/a.ts"));
    // The tab leaves the old workspace instead of being copied there (R14).
    await waitFor(() => expect(screen.queryByRole("tab", { name: /a\.ts/ })).toBeNull());
    // The terminal in the old workspace is neither restarted nor remounted by the move.
    expect(screen.getByTestId("host-t1")).toBe(host);
    expect(h.hosts.unmounts).toBe(0);
    expect(h.api.stopTerminal).not.toHaveBeenCalled();
    expect(h.api.restartTerminal).not.toHaveBeenCalled();
    expect(h.api.startTerminal).not.toHaveBeenCalled();

    // The new owner's strip has the same tab, selected, showing the same text.
    await userEvent.click(screen.getByRole("button", { name: /^Shop/ }));
    await screen.findByRole("button", { name: "Edit Shop" });
    const moved = await screen.findByRole("tab", { name: /a\.ts/ });
    await waitFor(() => expect(moved).toHaveAttribute("aria-selected", "true"));
    await waitFor(() => expect(screen.getByTestId("surface").textContent).toBe("alpha"));
    // The one editor surface is never remounted, so its undo history survives the move (R14).
    expect(screen.getByTestId("surface")).toBe(surface);
  });

  it("R14: a saved document whose new path is outside every workspace moves to the global strip", async () => {
    const base = view();
    h.view = {
      ...base,
      config: { ...base.config, apps: [...base.config.apps, { id: "a2", name: "Shop", root: "F:\\shop", terminals: [] }] },
    };
    h.ed.pickSavePath.mockResolvedValue("C:/loose/a.ts");
    h.ed.save.mockResolvedValue({ ...doc("a", "C:/loose/a.ts", "a draft", "a.ts"), dirty: false });
    await openWorkspaceFile("E:/q/a.ts", { ...doc("a", "E:/q/a.ts", "a draft", "a.ts"), dirty: true });

    const strip = screen.getByRole("toolbar", { name: "Editor actions" });
    await userEvent.click(within(strip).getByRole("button", { name: /Save as/ }));

    await waitFor(() => expect(h.ed.save).toHaveBeenCalledWith("a", "a draft", "C:/loose/a.ts"));
    // No copy is left in the workspace strip.
    await waitFor(() => expect(screen.queryByRole("tab", { name: /a\.ts/ })).toBeNull());
    expect(screen.queryByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();

    // The global strip now holds that one tab, selected, with its content.
    await toggleEditor();
    const loose = await screen.findByRole("tab", { name: /a\.ts/ });
    await waitFor(() => expect(loose).toHaveAttribute("aria-selected", "true"));
    await waitFor(() => expect(screen.getByTestId("surface").textContent).toBe("a draft"));
  });

  it("R14: when several tabs change owner at once, only the tab that was in front takes the new strip's selection", async () => {
    const files: Record<string, string> = { u1: "one", u2: "two", u3: "three" };
    h.ed.pickOpenPaths.mockResolvedValue(["C:/loose/u1.ts", "C:/loose/u2.ts", "C:/loose/u3.ts"]);
    h.ed.open.mockImplementation(async (path: string) => {
      const id = path.match(/u\d/)?.[0] ?? "u1";
      return doc(id, path, files[id], `${id}.ts`);
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await toggleEditor();
    await openFromPalette();
    await screen.findByRole("tab", { name: /u1\.ts/ });
    await screen.findByRole("tab", { name: /u3\.ts/ });
    // u2 is the tab in front of the global strip, so it is the one that must keep the selection.
    await userEvent.click(screen.getByRole("tab", { name: /u2\.ts/ }));
    await waitFor(() => expect(screen.getByRole("tab", { name: /u2\.ts/ })).toHaveAttribute("aria-selected", "true"));

    // Show the workspace, then widen its root so all three tabs change owner in one update.
    await userEvent.click(screen.getByRole("button", { name: /Home/ }));
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await userEvent.click(screen.getByRole("button", { name: "Edit Qonsol" }));
    const pane = await screen.findByRole("complementary", { name: "Edit workspace" });
    fireEvent.change(within(pane).getByLabelText("Root folder"), { target: { value: "C:/loose" } });
    await userEvent.click(within(pane).getByRole("button", { name: "Save" }));

    // All three moved to Qonsol, but the one that was in front is the selected tab there, so the
    // editor stays on u2 instead of jumping to the last moved tab (REV-2, R14).
    const inFront = await screen.findByRole("tab", { name: /u2\.ts/ });
    await waitFor(() => expect(inFront).toHaveAttribute("aria-selected", "true"));
    await waitFor(() => expect(screen.getByTestId("surface").textContent).toBe("two"));
    expect(screen.getByRole("tab", { name: /u1\.ts/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /u3\.ts/ })).toBeInTheDocument();
  });
});

describe("the ten-tab window and tab order in the window (R13)", () => {
  const tabIndex = (re: RegExp) => screen.getAllByRole("tab").findIndex((tab) => re.test(tab.textContent ?? ""));
  const fileTabCount = () =>
    screen.getAllByRole("tab").filter((tab) => /\.(ts|txt|md)/.test(tab.textContent ?? "")).length;

  it("R13: clicking an open file tab moves it leftmost in its strip without closing anything", async () => {
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/a.ts", "E:/q/b.ts", "E:/q/c.ts"]);
    h.ed.open.mockImplementation(async (path: string) => doc(path, path, "text", path.split("/").pop() ?? path));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await toggleEditor();
    await openFromPalette();
    await screen.findByRole("tab", { name: /c\.ts/ });
    await screen.findByRole("tab", { name: /a\.ts/ });

    // The newest tab is leftmost, the oldest rightmost.
    expect(tabIndex(/c\.ts/)).toBeLessThan(tabIndex(/b\.ts/));
    expect(tabIndex(/b\.ts/)).toBeLessThan(tabIndex(/a\.ts/));

    await userEvent.click(screen.getByRole("tab", { name: /a\.ts/ }));

    await waitFor(() => expect(tabIndex(/a\.ts/)).toBeLessThan(tabIndex(/c\.ts/)));
    expect(tabIndex(/c\.ts/)).toBeLessThan(tabIndex(/b\.ts/));
    expect(screen.getByRole("tab", { name: /a\.ts/ })).toHaveAttribute("aria-selected", "true");
    expect(fileTabCount()).toBe(3);
    expect(h.ed.close).not.toHaveBeenCalled();
  });

  it("R13: a workspace file and a loose file share the ten and an eleventh open evicts the least recently used", async () => {
    // Ten restored tabs, ranked by last used: the loose file is newest, the workspace's f0 is oldest.
    const stored = (id: string, path: string, lastUsed: number) => ({
      ...entry(id, path),
      title: path.split("/").pop() ?? id,
      lastUsed,
    });
    h.ed.list.mockResolvedValue({
      open: [
        ...Array.from({ length: 9 }, (_, i) => stored(`f${i}`, `E:/q/f${i}.ts`, i + 1)),
        stored("u", "C:/loose/u.txt", 100),
      ],
      bin: [],
    });
    h.ed.load.mockImplementation(async (id: string) =>
      id === "u" ? doc("u", "C:/loose/u.txt", "text", "u.txt") : doc(id, `C:/x/${id}.txt`),
    );
    h.ed.pickOpenPaths.mockResolvedValue(["E:/q/f9.ts"]);
    h.ed.open.mockResolvedValue(doc("f9", "E:/q/f9.ts", "nine", "f9.ts"));
    render(<App />);
    await screen.findByRole("heading", { name: "Home", level: 2 });
    await userEvent.click((await screen.findAllByRole("button", { name: "Open Qonsol" }))[0]);
    await screen.findByRole("button", { name: "Edit Qonsol" });
    await openFromPalette();

    await waitFor(() => expect(h.ed.close).toHaveBeenCalledTimes(1));
    // The least recently used workspace file is closed; the newer loose file was kept.
    expect(h.ed.close.mock.calls[0][0]).toBe("f0");
    expect(await screen.findByRole("tab", { name: /f9\.ts/ })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /f0\.ts/ })).toBeNull();

    // Nine workspace files plus the loose tab in the global strip are still exactly ten open.
    expect(fileTabCount()).toBe(9);
    await toggleEditor();
    expect(await screen.findByRole("tab", { name: /u\.txt/ })).toBeInTheDocument();
    expect(fileTabCount()).toBe(1);
  });
});
