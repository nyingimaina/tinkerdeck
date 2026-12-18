import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorerEntry, ExplorerFsChanged, ExplorerListing, ExplorerOp } from "../../api/explorer";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  drives: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  watch: vi.fn(),
  onFsChanged: vi.fn(),
}));
vi.mock("../../api/explorer", () => ({ explorerApi: api }));

const tauri = vi.hoisted(() => ({
  pickFolder: vi.fn(),
  errorText: (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e)),
}));
vi.mock("../../api/tauri", () => tauri);

const ed = vi.hoisted(() => ({
  list: vi.fn(),
  open: vi.fn(),
  newDoc: vi.fn(),
  load: vi.fn(),
  snapshot: vi.fn(),
  save: vi.fn(),
  close: vi.fn(),
  restore: vi.fn(),
  discard: vi.fn(),
  takePending: vi.fn(),
  touch: vi.fn(),
  pickOpenPaths: vi.fn(),
  pickSavePath: vi.fn(),
  onOpen: vi.fn(),
}));
vi.mock("../../api/editor", () => ({ editorApi: ed }));

import { EntryList, ExplorerPanel } from "./ExplorerPanel";
import { useEditor } from "../../state/useEditor";
import type { ExplorerLevelState } from "./useExplorer";
import type { ExplorerEditorBridge } from "./useExplorerOps";

const ROOT = "C:\\proj";
const file = (name: string, dir = ROOT): ExplorerEntry => ({ name, path: `${dir}\\${name}`, isDir: false, locked: false });
const folder = (name: string, dir = ROOT, locked = false): ExplorerEntry => ({
  name,
  path: `${dir}\\${name}`,
  isDir: true,
  locked,
});
const listing = (path: string, entries: ExplorerEntry[] = [], extra: Partial<ExplorerListing> = {}): ExplorerListing => ({
  path,
  entries,
  total: extra.total ?? entries.length,
  truncated: extra.truncated ?? false,
  locked: extra.locked ?? false,
});

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

type FsHandler = (changed: ExplorerFsChanged) => void;
let fsHandlers: FsHandler[] = [];
const emitFs = async (changes: ExplorerFsChanged["changes"]) => {
  await act(async () => {
    for (const handler of [...fsHandlers]) handler({ changes });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

const renderPanel = (props: Partial<Parameters<typeof ExplorerPanel>[0]> = {}) => {
  const onOpenFile = vi.fn();
  const view = render(<ExplorerPanel root={ROOT} source="workspace" onOpenFile={onOpenFile} {...props} />);
  return { onOpenFile, ...view };
};

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  fsHandlers = [];
  api.watch.mockResolvedValue(undefined);
  api.onFsChanged.mockImplementation(async (cb: FsHandler) => {
    fsHandlers.push(cb);
    return () => {};
  });
  tauri.pickFolder.mockReset();
  tauri.pickFolder.mockResolvedValue(null);
  api.list.mockImplementation(async (path: string) => listing(path));
  api.drives.mockResolvedValue([
    { name: "C:", path: "C:\\", isDir: true, locked: false },
    { name: "D:", path: "D:\\", isDir: true, locked: false },
  ]);
  for (const fn of Object.values(ed)) fn.mockReset();
  ed.list.mockResolvedValue({ open: [], bin: [] });
  ed.takePending.mockResolvedValue([]);
  ed.onOpen.mockResolvedValue(() => {});
});

describe("ExplorerPanel", () => {
  it("R2 lists one level and distinguishes folders from files", async () => {
    api.list.mockResolvedValue(listing(ROOT, [folder("src"), file("README.md")]));
    renderPanel();
    await flush();

    const dir = screen.getByTitle("C:\\proj\\src");
    expect(dir).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTitle("C:\\proj\\README.md")).not.toHaveAttribute("aria-expanded");
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it("R2 clicking a folder expands it, fetching its children only then, and clicking again collapses it", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("src")]) : listing(path, [file("a.ts", path)]),
    );
    renderPanel();
    await flush();
    expect(api.list.mock.calls.filter((c) => c[0] === "C:\\proj\\src")).toHaveLength(0);

    await userEvent.click(screen.getByTitle("C:\\proj\\src"));
    await flush();
    expect(api.list).toHaveBeenCalledWith("C:\\proj\\src", false);
    expect(screen.getByText("a.ts")).toBeInTheDocument();
    expect(screen.getByTitle("C:\\proj\\src")).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByTitle("C:\\proj\\src"));
    expect(screen.queryByText("a.ts")).toBeNull();
    expect(screen.getByTitle("C:\\proj\\src")).toHaveAttribute("aria-expanded", "false");
  });

  it("R2 an empty folder expands without error and shows no children", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("empty")]) : listing(path, []),
    );
    renderPanel();
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\empty"));
    await flush();
    expect(screen.getByText("Empty folder")).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: /No such/ })).toBeNull();
  });

  it("R2 a large folder shows a loading indication while it reads", async () => {
    let release: (value: ExplorerListing) => void = () => {};
    const pending = new Promise<ExplorerListing>((resolve) => {
      release = resolve;
    });
    api.list.mockImplementation(async (path: string) => (path === ROOT ? listing(ROOT, [folder("many")]) : pending));
    renderPanel();
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\many"));
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");

    await act(async () => {
      release(listing("C:\\proj\\many", [file("one.txt", "C:\\proj\\many")]));
      await pending;
    });
    expect(screen.getByText("one.txt")).toBeInTheDocument();
  });

  it("R2 a folder that cannot be read shows as locked instead of throwing", async () => {
    api.list.mockImplementation(async (path: string) => {
      if (path === "C:\\proj\\secret") throw new Error("Access denied");
      return listing(ROOT, [folder("secret", ROOT, true)]);
    });
    renderPanel();
    await flush();
    expect(screen.getByLabelText("Locked folder")).toBeInTheDocument();

    await userEvent.click(screen.getByTitle("C:\\proj\\secret"));
    await flush();
    expect(screen.getByText(/This folder can't be read\./)).toBeInTheDocument();
  });

  it("R2 other dot-named files and folders are listed normally", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file(".env"), file(".gitignore"), folder(".vscode")]));
    renderPanel();
    await flush();
    expect(screen.getByText(".env")).toBeInTheDocument();
    expect(screen.getByText(".gitignore")).toBeInTheDocument();
    expect(screen.getByText(".vscode")).toBeInTheDocument();
  });

  it("R6 Show hidden still toggles from the menu and marks its state with a check mark", async () => {
    api.list.mockResolvedValue(listing(ROOT, []));
    renderPanel();
    await flush();

    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    const off = screen.getByRole("menuitem", { name: "Show hidden" });
    expect(off).not.toHaveTextContent("✓");
    await userEvent.click(off);
    await flush();
    expect(api.list).toHaveBeenCalledWith(ROOT, true);

    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    const on = screen.getByRole("menuitem", { name: "Show hidden" });
    expect(on).toHaveTextContent("✓");
    await userEvent.click(on);
    await flush();
    expect(api.list).toHaveBeenLastCalledWith(ROOT, false);
  });

  it("R3 clicking a file hands it to the editor's existing open path and never reads it as a folder", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("src"), file("README.md")]) : listing(path, []),
    );
    const { onOpenFile } = renderPanel();
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\README.md"));
    expect(onOpenFile).toHaveBeenCalledWith("C:\\proj\\README.md");
    expect(api.list.mock.calls.some((c) => c[0] === "C:\\proj\\README.md")).toBe(false);
  });

  it("R3 a file that is already open still goes through the same single open path", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("README.md")]));
    const { onOpenFile } = renderPanel();
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\README.md"));
    await userEvent.click(screen.getByTitle("C:\\proj\\README.md"));
    expect(onOpenFile).toHaveBeenCalledTimes(2);
    expect(onOpenFile).toHaveBeenNthCalledWith(1, "C:\\proj\\README.md");
    expect(onOpenFile).toHaveBeenNthCalledWith(2, "C:\\proj\\README.md");
  });

  it("R3 clicking a folder only expands it and never opens it as a file", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("src")]) : listing(path, [file("a.ts", path)]),
    );
    const { onOpenFile } = renderPanel();
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\src"));
    await flush();
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it("R3 a click reaches the editor controller's openPath, the same editor_open_any the picker uses", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("README.md")]));
    ed.open.mockImplementation(async (path: string) => ({
      id: "d1",
      path,
      title: "README.md",
      content: "text",
      dirty: false,
      eol: "lf",
      encoding: "utf-8",
    }));

    function Harness() {
      const editor = useEditor();
      return <ExplorerPanel root={ROOT} source="workspace" onOpenFile={(path) => void editor.openPath(path)} />;
    }
    render(<Harness />);
    await flush();
    await userEvent.click(screen.getByTitle("C:\\proj\\README.md"));
    await waitFor(() => expect(ed.open).toHaveBeenCalledWith("C:\\proj\\README.md"));
    expect(ed.open).toHaveBeenCalledTimes(1);
    expect(ed.pickOpenPaths).not.toHaveBeenCalled(); // the explorer does not open a second picker
  });

  it("R5 a Misc root offers Up in the menu that climbs to the drive list", async () => {
    api.list.mockImplementation(async (path: string) => listing(path, path === "C:\\Users" ? [folder("me")] : []));
    renderPanel({ root: "C:\\Users", source: "misc" });
    await flush();

    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Up" }));
    await flush();
    expect(api.list).toHaveBeenLastCalledWith("C:\\", false);

    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Up" }));
    await flush();
    expect(screen.getByText("C:")).toBeInTheDocument();
    expect(screen.getByText("D:")).toBeInTheDocument();

    await userEvent.click(screen.getByText("C:"));
    await flush();
    expect(api.list).toHaveBeenLastCalledWith("C:\\", false);
  });

  it("R4 an app root offers no Up in the menu, so the top folder stays the app root", async () => {
    renderPanel({ root: ROOT, source: "workspace" });
    await flush();
    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    expect(screen.queryByRole("menuitem", { name: "Up" })).toBeNull();
  });

  it("R4 switching the selected app or tab changes the root without touching any tab", async () => {
    api.list.mockImplementation(async (path: string) => listing(path, []));
    const { rerender } = render(<ExplorerPanel root={"C:\\a"} source="workspace" resetKey="app:a" onOpenFile={vi.fn()} />);
    await flush();
    expect(api.list).toHaveBeenLastCalledWith("C:\\a", false);

    rerender(<ExplorerPanel root={"D:\\b"} source="workspace" resetKey="app:b" onOpenFile={vi.fn()} />);
    await flush();
    expect(api.list).toHaveBeenLastCalledWith("D:\\b", false);
  });

  it("R4 if an app's root no longer exists it shows as locked instead of raising an error", async () => {
    api.list.mockRejectedValue(new Error("The folder does not exist"));
    renderPanel({ root: "C:\\gone", source: "workspace" });
    await flush();
    expect(screen.getByText(/This folder can't be read\./)).toBeInTheDocument();
  });

  it("R13 a home root shows the home folder and Up climbs one level at a time until the drive list", async () => {
    api.list.mockImplementation(async (path: string) => listing(path, []));
    renderPanel({ root: "C:\\Users\\me", source: "home" });
    await flush();

    expect(api.list).toHaveBeenCalledWith("C:\\Users\\me", false);
    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    expect(screen.getByRole("menuitem", { name: "Up" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("menuitem", { name: "Up" }));
    await flush();
    expect(api.list).toHaveBeenLastCalledWith("C:\\Users", false);

    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Up" }));
    await flush();
    expect(api.list).toHaveBeenLastCalledWith("C:\\", false);

    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Up" }));
    await flush();
    expect(api.drives).toHaveBeenCalled();
    expect(screen.getByText("C:")).toBeInTheDocument();
  });

  it("R13 an unreadable home folder shows the locked state and the panel stays usable", async () => {
    api.list.mockRejectedValue(new Error("Access denied"));
    renderPanel({ root: "C:\\Users\\me", source: "home" });
    await flush();

    expect(screen.getByText(/This folder can't be read\./)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    expect(screen.getByRole("menuitem", { name: "Show hidden" })).toBeInTheDocument();
  });

  it("A1 with no root it shows a hint and asks the core for nothing", async () => {
    const { rerender } = render(<ExplorerPanel root={null} onOpenFile={vi.fn()} />);
    await flush();
    expect(screen.getByText("Open a workspace or a file to browse its folder.")).toBeInTheDocument();
    expect(api.list).not.toHaveBeenCalled();
    expect(api.drives).not.toHaveBeenCalled();

    api.list.mockResolvedValue(listing(ROOT, [file("README.md")]));
    rerender(<ExplorerPanel root={ROOT} source="workspace" onOpenFile={vi.fn()} />);
    await flush();
    expect(screen.queryByText("Open a workspace or a file to browse its folder.")).toBeNull();
    expect(screen.getByText("README.md")).toBeInTheDocument();
  });

  it("A1 says when a level is truncated: Showing first 1000 of 1200", async () => {
    const entries = Array.from({ length: 1000 }, (_, i) => file(`f${i}.txt`));
    api.list.mockResolvedValue(listing(ROOT, entries, { total: 1200, truncated: true }));
    renderPanel();
    await flush();
    expect(screen.getByText("Showing first 1000 of 1200")).toBeInTheDocument();
  });
});

describe("the Files header names the context (R6)", () => {
  const filesRegion = () => screen.getByRole("region", { name: "Files" });

  it("R6: shows the owning app's name together with today's folder name", async () => {
    renderPanel({ context: "Qonsol" });
    await flush();
    expect(within(filesRegion()).getByText("Qonsol")).toBeInTheDocument();
    expect(within(filesRegion()).getByText("proj")).toBeInTheDocument();
  });

  it("R6: shows Misc for a loose file's folder and Home for the home folder", async () => {
    let view = renderPanel({ root: "C:\\loose", source: "misc", context: "Misc" });
    await flush();
    expect(within(filesRegion()).getByText("Misc")).toBeInTheDocument();
    expect(within(filesRegion()).getByText("loose")).toBeInTheDocument();
    view.unmount();

    renderPanel({ root: "C:\\Users\\me", source: "home", context: "Home" });
    await flush();
    expect(within(filesRegion()).getByText("Home")).toBeInTheDocument();
    expect(within(filesRegion()).getByText("me")).toBeInTheDocument();
  });

  it("R6: a very long context and folder are truncated, keep Up and Show hidden in the menu, and show full text on hover", async () => {
    const app = "A".repeat(120);
    const folder = "B".repeat(120);
    renderPanel({ root: `C:\\${folder}`, source: "misc", context: app });
    await flush();

    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    expect(screen.getByRole("menuitem", { name: "Up" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Show hidden" })).toBeInTheDocument();
    expect(screen.getByTitle(`${app} / C:\\${folder}`)).toBeInTheDocument();
    expect(within(filesRegion()).getByText(app)).toBeInTheDocument();
    expect(within(filesRegion()).getByText(folder)).toBeInTheDocument();
  });

  it("R6: at a drive root and the drive list it names the context and keeps today's wording", async () => {
    renderPanel({ root: "D:\\", source: "misc", context: "Misc" });
    await flush();
    expect(within(filesRegion()).getByText("Misc")).toBeInTheDocument();
    expect(within(filesRegion()).getByText("D:")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "File actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Up" }));
    await flush();
    expect(within(filesRegion()).getByText("Misc")).toBeInTheDocument();
    expect(within(filesRegion()).getByText("Drives")).toBeInTheDocument();
  });

  it("R7: the header keeps the folder title and muted context in one row beside the ellipsis trigger, for a workspace and Home", async () => {
    let view = renderPanel({ context: "Qonsol" });
    await flush();
    let header = within(filesRegion()).getByText("Qonsol").closest("header")!;
    expect(within(header).getByText("proj")).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "File actions" })).toBeInTheDocument();
    view.unmount();

    api.list.mockResolvedValue(listing("C:\\Users\\me", []));
    view = renderPanel({ root: "C:\\Users\\me", source: "home", context: "Home" });
    await flush();
    header = within(filesRegion()).getByText("Home").closest("header")!;
    expect(within(header).getByText("me")).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "File actions" })).toBeInTheDocument();
  });

  it("R6: with no root or no context it keeps today's Files wording and invents no context", async () => {
    const view = render(<ExplorerPanel root={null} onOpenFile={vi.fn()} />);
    await flush();
    expect(screen.getByText("Files")).toBeInTheDocument();
    expect(screen.queryByText("Misc")).toBeNull();
    expect(screen.queryByText("Home")).toBeNull();
    view.unmount();

    let release: (value: ExplorerListing) => void = () => {};
    const pending = new Promise<ExplorerListing>((resolve) => {
      release = resolve;
    });
    api.list.mockImplementation(async () => pending);
    renderPanel({ context: null });
    await flush();
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(within(filesRegion()).getByText("proj")).toBeInTheDocument();
    expect(screen.queryByText("Misc")).toBeNull();
    await act(async () => {
      release(listing(ROOT, []));
      await pending;
    });
  });
});

describe("the Files tab keeps its place (R10)", () => {
  it("R10/A3: hiding and showing keeps expanded levels and scroll while re-reading them", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("src")]) : listing(path, [file("a.ts", path)]),
    );
    const props = { root: ROOT, source: "workspace" as const, context: "Qonsol", onOpenFile: vi.fn() };
    const { rerender } = render(<ExplorerPanel {...props} active />);
    await flush();
    await userEvent.click(screen.getByTitle("C:\\proj\\src"));
    await flush();
    const body = screen.getByText("a.ts").closest<HTMLElement>('[class*="body"]')!;
    body.scrollTop = 120;
    fireEvent.scroll(body);
    const calls = api.list.mock.calls.length;

    rerender(<ExplorerPanel {...props} active={false} />);
    rerender(<ExplorerPanel {...props} active />);
    await flush();

    expect(screen.getByText("a.ts")).toBeInTheDocument();
    expect(screen.getByTitle("C:\\proj\\src")).toHaveAttribute("aria-expanded", "true");
    expect(api.list.mock.calls.length).toBe(calls + 2);
    expect(screen.getByText("a.ts").closest<HTMLElement>('[class*="body"]')!.scrollTop).toBe(120);
  });

  it("R10: switching away while a folder is loading leaves that loading state intact", async () => {
    let release: (value: ExplorerListing) => void = () => {};
    const pending = new Promise<ExplorerListing>((resolve) => {
      release = resolve;
    });
    api.list.mockImplementation(async (path: string) => (path === ROOT ? listing(ROOT, [folder("many")]) : pending));
    const props = { root: ROOT, source: "workspace" as const, onOpenFile: vi.fn() };
    const { rerender } = render(<ExplorerPanel {...props} active />);
    await flush();
    await userEvent.click(screen.getByTitle("C:\\proj\\many"));
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");

    rerender(<ExplorerPanel {...props} active={false} />);
    rerender(<ExplorerPanel {...props} active />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");

    await act(async () => {
      release(listing("C:\\proj\\many", [file("one.txt", "C:\\proj\\many")]));
      await pending;
    });
    expect(screen.getByText("one.txt")).toBeInTheDocument();
  });

  it("R10: a genuine re-root still resets the tree", async () => {
    api.list.mockImplementation(async (path: string) => {
      if (path === "C:/a") return listing(path, [{ name: "src", path: "C:/a/src", isDir: true, locked: false }]);
      if (path === "C:/a/src") return listing(path, [{ name: "a.ts", path: "C:/a/src/a.ts", isDir: false, locked: false }]);
      return listing(path, []);
    });
    const { rerender } = render(<ExplorerPanel root="C:/a" source="workspace" resetKey="app:a" active onOpenFile={vi.fn()} />);
    await flush();
    await userEvent.click(screen.getByTitle("C:/a/src"));
    await flush();
    expect(screen.getByText("a.ts")).toBeInTheDocument();

    rerender(<ExplorerPanel root="D:/b" source="workspace" resetKey="app:b" active onOpenFile={vi.fn()} />);
    await flush();
    expect(api.list).toHaveBeenLastCalledWith("D:/b", false);
    expect(screen.queryByText("a.ts")).toBeNull();
  });
});

describe("live external updates (R1, R2, R5, R8, A2)", () => {
  it("R1/A2 an automatic change updates the level in place without collapsing folders, resetting scroll or moving focus", async () => {
    const src = "C:\\proj\\src";
    const docs = "C:\\proj\\docs";
    let srcEntries = [file("a.ts", src)];
    api.list.mockImplementation(async (path: string) => {
      if (path === ROOT) return listing(ROOT, [folder("src"), folder("docs")]);
      if (path === src) return listing(src, srcEntries);
      return listing(path, [file("d.ts", path)]);
    });
    renderPanel();
    await flush();
    await userEvent.click(screen.getByTitle(src));
    await flush();
    await userEvent.click(screen.getByTitle(docs));
    await flush();

    const body = screen.getByText("a.ts").closest<HTMLElement>('[class*="body"]')!;
    body.scrollTop = 90;
    fireEvent.scroll(body);
    const row = screen.getByTitle(`${src}\\a.ts`);
    row.focus();
    expect(row).toHaveFocus();

    srcEntries = [file("a.ts", src), file("new.ts", src)];
    await emitFs([{ path: src, gone: false }]);

    expect(screen.getByText("new.ts")).toBeInTheDocument();
    expect(screen.getByTitle(src)).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTitle(docs)).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTitle(`${src}\\a.ts`)).toHaveFocus();
    expect(screen.getByText("new.ts").closest<HTMLElement>('[class*="body"]')!.scrollTop).toBe(90);
  });

  it("R8 an automatic re-read shows the empty and locked states without stale rows or disturbing siblings", async () => {
    const a = "C:\\proj\\a";
    const b = "C:\\proj\\b";
    let readA: () => Promise<ExplorerListing> = async () => listing(a, [file("old.ts", a)]);
    api.list.mockImplementation(async (path: string) => {
      if (path === ROOT) return listing(ROOT, [folder("a"), folder("b")]);
      if (path === a) return readA();
      if (path === b) return listing(b, [file("keep.ts", b)]);
      return listing(path);
    });
    renderPanel();
    await flush();
    await userEvent.click(screen.getByTitle(a));
    await flush();
    await userEvent.click(screen.getByTitle(b));
    await flush();
    expect(screen.getByText("old.ts")).toBeInTheDocument();
    expect(screen.getByText("keep.ts")).toBeInTheDocument();

    readA = async () => listing(a, []);
    await emitFs([{ path: a, gone: false }]);
    expect(screen.queryByText("old.ts")).toBeNull();
    expect(screen.getByText("Empty folder")).toBeInTheDocument();
    expect(screen.getByText("keep.ts")).toBeInTheDocument();

    readA = async () => {
      throw new Error("Access denied");
    };
    await emitFs([{ path: a, gone: false }]);
    expect(screen.queryByText("Empty folder")).toBeNull();
    expect(screen.getByText(/This folder can't be read\./)).toBeInTheDocument();
    expect(screen.getByText("keep.ts")).toBeInTheDocument();
  });

  it("R2/R5 an external delete drops an expanded folder and its nested rows and stops watching it", async () => {
    const lib = "C:\\proj\\lib";
    const sub = `${lib}\\sub`;
    let rootEntries = [folder("lib"), folder("keep")];
    api.list.mockImplementation(async (path: string) => {
      if (path === ROOT) return listing(ROOT, rootEntries);
      if (path === lib) return listing(lib, [folder("sub", lib)]);
      if (path === sub) return listing(sub, [file("x.ts", sub)]);
      return listing(path, [file("k.ts", path)]);
    });
    renderPanel();
    await flush();
    await userEvent.click(screen.getByTitle(lib));
    await flush();
    await userEvent.click(screen.getByTitle(sub));
    await flush();
    await userEvent.click(screen.getByTitle("C:\\proj\\keep"));
    await flush();
    expect(screen.getByText("x.ts")).toBeInTheDocument();

    rootEntries = [folder("keep")];
    await emitFs([
      { path: ROOT, gone: false },
      { path: lib, gone: true },
      { path: sub, gone: true },
    ]);
    expect(screen.queryByTitle(lib)).toBeNull();
    expect(screen.queryByText("x.ts")).toBeNull();
    expect(screen.getByTitle("C:\\proj\\keep")).toHaveAttribute("aria-expanded", "true");
    expect(lastWatchList()).toEqual([ROOT, "C:\\proj\\keep"]);
  });

  it("R5 an external rename removes the old expanded row and shows the new name as a fresh collapsed row", async () => {
    const lib = "C:\\proj\\lib";
    const renamed = "C:\\proj\\renamed";
    let rootEntries = [folder("lib")];
    api.list.mockImplementation(async (path: string) => {
      if (path === ROOT) return listing(ROOT, rootEntries);
      if (path === lib) return listing(lib, [file("old.ts", lib)]);
      if (path === renamed) return listing(renamed, [file("fresh.ts", renamed)]);
      return listing(path);
    });
    renderPanel();
    await flush();
    await userEvent.click(screen.getByTitle(lib));
    await flush();
    expect(screen.getByText("old.ts")).toBeInTheDocument();

    rootEntries = [folder("renamed")];
    await emitFs([{ path: ROOT, gone: false }]);
    expect(screen.queryByTitle(lib)).toBeNull();
    expect(screen.queryByText("old.ts")).toBeNull();
    expect(screen.getByTitle(renamed)).toHaveAttribute("aria-expanded", "false");
    expect(lastWatchList()).toEqual([ROOT]);

    await userEvent.click(screen.getByTitle(renamed));
    await flush();
    expect(screen.getByText("fresh.ts")).toBeInTheDocument();
  });

  it("R8 an automatic re-read keeps the rows already shown until the replacement listing arrives", async () => {
    const src = "C:\\proj\\src";
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("src")]) : listing(src, [file("old.ts", src)]),
    );
    renderPanel();
    await flush();
    await userEvent.click(screen.getByTitle(src));
    await flush();

    let release: (value: ExplorerListing) => void = () => {};
    const pending = new Promise<ExplorerListing>((resolve) => {
      release = resolve;
    });
    api.list.mockImplementation((path: string) => (path === src ? pending : Promise.resolve(listing(path))));
    await emitFs([{ path: src, gone: false }]);

    expect(screen.getByText("old.ts")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByTitle(src)).toHaveAttribute("aria-expanded", "true");

    await act(async () => {
      release(listing(src, [file("new.ts", src)]));
      await pending;
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText("old.ts")).toBeNull();
    expect(screen.getByText("new.ts")).toBeInTheDocument();
  });

  it("R5 a gone root keeps its configured path and shows the locked state", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [file("a.txt")]) : listing(path),
    );
    const { onOpenFile } = renderPanel();
    await flush();
    expect(screen.getByText("a.txt")).toBeInTheDocument();

    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [], { locked: true }) : listing(path),
    );
    await emitFs([{ path: ROOT, gone: true }]);
    expect(api.list).toHaveBeenLastCalledWith(ROOT, false);
    expect(screen.getByText(/This folder can't be read\./)).toBeInTheDocument();
    expect(onOpenFile).not.toHaveBeenCalled();
  });
});

const lastWatchList = () => {
  const calls = api.watch.mock.calls;
  return calls.length ? (calls[calls.length - 1][0] as string[]) : null;
};

const op = (path: string, extra: Partial<ExplorerOp> = {}): ExplorerOp => ({
  path,
  repaths: [],
  closed: [],
  ...extra,
});

const makeEditor = (): ExplorerEditorBridge => ({
  flushPending: vi.fn().mockResolvedValue(undefined),
  applyRepaths: vi.fn(),
  applyClosed: vi.fn(),
  dirtyTitlesUnder: vi.fn().mockReturnValue([]),
});

function renderOps(editor: ExplorerEditorBridge, onOpenFile = vi.fn()) {
  const view = render(<ExplorerPanel root={ROOT} source="workspace" onOpenFile={onOpenFile} editor={editor} />);
  return { onOpenFile, ...view };
}

const dialog = () => screen.getByRole("dialog");
const dragData = () => ({ setData: vi.fn(), getData: vi.fn(), effectAllowed: "", dropEffect: "" });

async function openMenu() {
  await userEvent.click(screen.getByRole("button", { name: "File actions" }));
}

async function openRename(name = "a.txt") {
  await userEvent.click(screen.getByTitle(`C:\\proj\\${name}`));
  await openMenu();
  await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
}

async function openDelete(name = "a.txt") {
  await userEvent.click(screen.getByTitle(`C:\\proj\\${name}`));
  await openMenu();
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
}

describe("ExplorerPanel file operations", () => {
  it("A2: the actions are reached only through the ellipsis menu, never a toolbar", async () => {
    api.list.mockResolvedValue(listing(ROOT, []));
    renderOps(makeEditor());
    await flush();

    expect(screen.queryByRole("toolbar", { name: "File actions" })).toBeNull();
    await openMenu();
    for (const name of ["New file", "New folder", "Rename", "Move", "Delete", "Show hidden"]) {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("menuitem", { name: "Up" })).toBeNull();
  });

  it("R9 creates a new file in the current folder and leaves it unopened in the editor", async () => {
    api.list.mockResolvedValue(listing(ROOT, []));
    api.create.mockResolvedValue("C:\\proj\\new.txt");
    const editor = makeEditor();
    const { onOpenFile } = renderOps(editor);
    await flush();

    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "New file" }));
    await userEvent.type(within(dialog()).getByLabelText("Name"), "new.txt");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(api.create).toHaveBeenCalledWith(ROOT, "new.txt", "file"));
    // The affected level is read again, and nothing was opened as a tab (R9).
    await waitFor(() => expect(api.list.mock.calls.filter((c) => c[0] === ROOT)).toHaveLength(2));
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it("R9 creates a new folder in the current folder", async () => {
    api.list.mockResolvedValue(listing(ROOT, []));
    api.create.mockResolvedValue("C:\\proj\\src");
    renderOps(makeEditor());
    await flush();

    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
    await userEvent.type(within(dialog()).getByLabelText("Name"), "src");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(api.create).toHaveBeenCalledWith(ROOT, "src", "folder"));
  });

  it("R9 renames a file and re-points its open tab to the new path", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("a.txt")]));
    const repaths = [{ id: "d1", path: "C:\\proj\\b.txt", title: "b.txt" }];
    api.rename.mockResolvedValue(op("C:\\proj\\b.txt", { repaths }));
    const editor = makeEditor();
    renderOps(editor);
    await flush();

    await openRename();
    const input = within(dialog()).getByLabelText("Name");
    await userEvent.clear(input);
    await userEvent.type(input, "b.txt");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(api.rename).toHaveBeenCalledWith("C:\\proj\\a.txt", "b.txt"));
    expect(editor.applyRepaths).toHaveBeenCalledWith(repaths);
  });

  it("R9 clears the selection after a rename so the toolbar cannot move a different file now at the old path", async () => {
    let onDisk = [file("a.txt")];
    api.list.mockImplementation(async (path: string) => listing(path, onDisk));
    api.rename.mockImplementation(async () => {
      // After the rename a fresh a.txt sits at the old path (the stale-selection trap).
      onDisk = [file("a.txt"), file("b.txt")];
      return op("C:\\proj\\b.txt");
    });
    tauri.pickFolder.mockResolvedValue("C:\\proj\\lib");
    renderOps(makeEditor());
    await flush();

    await openRename();
    const input = within(dialog()).getByLabelText("Name");
    await userEvent.clear(input);
    await userEvent.type(input, "b.txt");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(api.rename).toHaveBeenCalledWith("C:\\proj\\a.txt", "b.txt"));

    await openMenu();
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Move" })).toBeDisabled());
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeDisabled();
    expect(tauri.pickFolder).not.toHaveBeenCalled();
    expect(api.move).not.toHaveBeenCalled();
  });

  it("R9 clears the selection after a delete so the toolbar cannot act on the vanished path", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("a.txt")]));
    api.remove.mockResolvedValue(op("C:\\proj\\a.txt"));
    renderOps(makeEditor());
    await flush();

    await openDelete();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("C:\\proj\\a.txt"));

    await openMenu();
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Rename" })).toBeDisabled());
    expect(screen.getByRole("menuitem", { name: "Move" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeDisabled();
  });

  it("R9 renames a folder through the same one operation path", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("lib")]) : listing(path, []),
    );
    api.rename.mockResolvedValue(op("C:\\proj\\lib2"));
    renderOps(makeEditor());
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\lib"));
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = within(dialog()).getByLabelText("Name");
    await userEvent.clear(input);
    await userEvent.type(input, "lib2");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));

    await waitFor(() => expect(api.rename).toHaveBeenCalledWith("C:\\proj\\lib", "lib2"));
  });

  it("R9 deletes only after confirmation, names the item and sends it to the Recycle Bin", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("a.txt")]));
    api.remove.mockResolvedValue(op("C:\\proj\\a.txt", { closed: ["d1"] }));
    const editor = makeEditor();
    renderOps(editor);
    await flush();

    await openDelete();
    expect(within(dialog()).getByRole("heading", { name: "Delete a.txt?" })).toBeInTheDocument();
    expect(within(dialog()).getByText(/Recycle Bin/)).toBeInTheDocument();
    expect(api.remove).not.toHaveBeenCalled();

    await userEvent.click(within(dialog()).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("C:\\proj\\a.txt"));
    expect(editor.flushPending).toHaveBeenCalled();
    expect(editor.applyClosed).toHaveBeenCalledWith(["d1"]);
  });

  it("R9 a folder delete says everything inside goes with it", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("lib")]) : listing(path, []),
    );
    api.remove.mockResolvedValue(op("C:\\proj\\lib"));
    renderOps(makeEditor());
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\lib"));
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(within(dialog()).getByText("Everything inside this folder goes with it.")).toBeInTheDocument();
  });

  it("R9 folds an unsaved-changes warning into the one delete prompt", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("a.txt")]));
    const editor = makeEditor();
    (editor.dirtyTitlesUnder as ReturnType<typeof vi.fn>).mockReturnValue(["a.txt", "notes.md"]);
    renderOps(editor);
    await flush();

    await openDelete();
    expect(within(dialog()).getByText(/unsaved changes/)).toHaveTextContent("a.txt, notes.md");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("R9 cancelling the delete confirmation changes nothing", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("a.txt")]));
    renderOps(makeEditor());
    await flush();

    await openDelete();
    await userEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("R9 moves a file to another folder with the explicit Move action and the folder picker", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("a.txt")]));
    api.move.mockResolvedValue(op("C:\\proj\\lib\\a.txt"));
    tauri.pickFolder.mockResolvedValue("C:\\proj\\lib");
    renderOps(makeEditor());
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\a.txt"));
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Move" }));
    await waitFor(() => expect(api.move).toHaveBeenCalledWith("C:\\proj\\a.txt", "C:\\proj\\lib"));
  });

  it("R4 a rename and a watcher notice settle to one current row and re-point the tab exactly once", async () => {
    let entries = [file("a.txt")];
    api.list.mockImplementation(async (path: string) => listing(path, entries));
    const repaths = [{ id: "d1", path: "C:\\proj\\b.txt", title: "b.txt" }];
    api.rename.mockImplementation(async () => {
      entries = [file("b.txt")];
      return op("C:\\proj\\b.txt", { repaths });
    });
    const editor = makeEditor();
    renderOps(editor);
    await flush();

    await openRename();
    const input = within(dialog()).getByLabelText("Name");
    await userEvent.clear(input);
    await userEvent.type(input, "b.txt");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(editor.applyRepaths).toHaveBeenCalledWith(repaths));

    await emitFs([{ path: ROOT, gone: false }]);
    await waitFor(() => expect(api.list.mock.calls.filter((c) => c[0] === ROOT).length).toBeGreaterThanOrEqual(3));
    expect(screen.getAllByText("b.txt")).toHaveLength(1);
    expect(screen.queryByText("a.txt")).toBeNull();
    expect(editor.applyRepaths).toHaveBeenCalledTimes(1);
    expect(editor.applyClosed).not.toHaveBeenCalled();
  });

  it("R4 moving between two watched folders and a watcher notice update both levels with no duplicate", async () => {
    const src = "C:\\proj\\src";
    const dest = "C:\\proj\\dest";
    let srcEntries = [file("a.txt", src)];
    let destEntries: ExplorerEntry[] = [];
    api.list.mockImplementation(async (path: string) => {
      if (path === ROOT) return listing(ROOT, [folder("src"), folder("dest")]);
      if (path === src) return listing(src, srcEntries);
      if (path === dest) return listing(dest, destEntries);
      return listing(path);
    });
    api.move.mockImplementation(async () => {
      srcEntries = [];
      destEntries = [file("a.txt", dest)];
      return op(`${dest}\\a.txt`);
    });
    tauri.pickFolder.mockResolvedValue(dest);
    renderOps(makeEditor());
    await flush();
    await userEvent.click(screen.getByTitle(src));
    await flush();
    await userEvent.click(screen.getByTitle(dest));
    await flush();

    await userEvent.click(screen.getByTitle(`${src}\\a.txt`));
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Move" }));
    await waitFor(() => expect(api.move).toHaveBeenCalledWith(`${src}\\a.txt`, dest));
    await waitFor(() => expect(screen.getByTitle(`${dest}\\a.txt`)).toBeInTheDocument());

    await emitFs([
      { path: src, gone: false },
      { path: dest, gone: false },
    ]);
    await waitFor(() => expect(screen.getAllByText("a.txt")).toHaveLength(1));
    expect(screen.queryByTitle(`${src}\\a.txt`)).toBeNull();
    expect(screen.getByTitle(`${dest}\\a.txt`)).toBeInTheDocument();
  });

  it("R9 drags a file and drops it onto a folder to move it there", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [file("a.txt"), folder("lib")]) : listing(path, []),
    );
    api.move.mockResolvedValue(op("C:\\proj\\lib\\a.txt"));
    renderOps(makeEditor());
    await flush();

    const dataTransfer = dragData();
    fireEvent.dragStart(screen.getByTitle("C:\\proj\\a.txt"), { dataTransfer });
    fireEvent.dragOver(screen.getByTitle("C:\\proj\\lib"), { dataTransfer });
    fireEvent.drop(screen.getByTitle("C:\\proj\\lib"), { dataTransfer });

    await waitFor(() => expect(api.move).toHaveBeenCalledWith("C:\\proj\\a.txt", "C:\\proj\\lib"));
  });

  it("R9 dropping an item onto the folder it is already in changes nothing", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("lib")]) : listing(path, [file("a.txt", path)]),
    );
    renderOps(makeEditor());
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\lib"));
    await flush();
    const dataTransfer = dragData();
    fireEvent.dragStart(screen.getByTitle("C:\\proj\\lib\\a.txt"), { dataTransfer });
    fireEvent.drop(screen.getByTitle("C:\\proj\\lib"), { dataTransfer });

    expect(api.move).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("R9 refuses to drop a folder into one of its own folders before any file-system call", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("lib")]) : listing(path, [folder("sub", path)]),
    );
    renderOps(makeEditor());
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\lib"));
    await flush();
    const dataTransfer = dragData();
    fireEvent.dragStart(screen.getByTitle("C:\\proj\\lib"), { dataTransfer });
    fireEvent.drop(screen.getByTitle("C:\\proj\\lib\\sub"), { dataTransfer });

    expect(api.move).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/moved into itself/);
  });

  it("R9 a name clash reported by the core is shown and the folder is reloaded", async () => {
    api.list.mockResolvedValue(listing(ROOT, []));
    api.create.mockRejectedValue('"new.txt" already exists in this folder.');
    renderOps(makeEditor());
    await flush();

    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "New file" }));
    await userEvent.type(within(dialog()).getByLabelText("Name"), "new.txt");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("already exists"));
    await waitFor(() => expect(api.list.mock.calls.filter((c) => c[0] === ROOT)).toHaveLength(2));
  });

  it("A1 shows a busy state and keeps a second operation from firing while one runs", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("a.txt")]));
    let release: (path: string) => void = () => {};
    api.create.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
    );
    renderOps(makeEditor());
    await flush();

    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "New file" }));
    await userEvent.type(within(dialog()).getByLabelText("Name"), "new.txt");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));

    expect(screen.getByRole("status")).toHaveTextContent("Working…");
    await openMenu();
    expect(screen.getByRole("menuitem", { name: "New file" })).toBeDisabled();

    await act(async () => {
      release("C:\\proj\\new.txt");
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
  });

  it("A1 a refused create shows the message and reads the true state again", async () => {
    api.list.mockResolvedValue(listing(ROOT, []));
    api.create.mockRejectedValue("The item could not be created: access denied");
    renderOps(makeEditor());
    await flush();

    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "New file" }));
    await userEvent.type(within(dialog()).getByLabelText("Name"), "new.txt");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("access denied"));
    await waitFor(() => expect(api.list.mock.calls.filter((c) => c[0] === ROOT)).toHaveLength(2));
  });

  it("A2 refuses an empty or whitespace-only name before touching any file", async () => {
    api.list.mockResolvedValue(listing(ROOT, []));
    renderOps(makeEditor());
    await flush();

    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "New file" }));
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));
    expect(screen.getByRole("alert")).toHaveTextContent("A name is required.");

    await userEvent.type(within(dialog()).getByLabelText("Name"), "   ");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Create" }));
    expect(screen.getByRole("alert")).toHaveTextContent("A name is required.");
    expect(api.create).not.toHaveBeenCalled();
  });

  it("A2 refuses a Windows-invalid rename name before touching any file", async () => {
    api.list.mockResolvedValue(listing(ROOT, [file("a.txt")]));
    renderOps(makeEditor());
    await flush();

    await openRename();
    const input = within(dialog()).getByLabelText("Name");
    await userEvent.clear(input);
    await userEvent.type(input, "bad:name");
    await userEvent.click(within(dialog()).getByRole("button", { name: "Rename" }));

    expect(screen.getByRole("alert")).toHaveTextContent('A name cannot contain any of < > : " / \\ | ? *.');
    expect(api.rename).not.toHaveBeenCalled();
  });

  it("A2 refuses moving a folder into itself from the Move action without a file-system call", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(ROOT, [folder("lib")]) : listing(path, []),
    );
    tauri.pickFolder.mockResolvedValue("C:\\proj\\lib\\sub");
    renderOps(makeEditor());
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\lib"));
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Move" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/moved into itself/));
    expect(api.move).not.toHaveBeenCalled();
  });
});

describe("the tree's explicit states are announced (R3, A2)", () => {
  const nav = {
    isExpanded: () => false,
    levelOf: (): ExplorerLevelState => ({ listing: null, loading: false, locked: false }),
    ensure: () => {},
    toggleFolder: () => {},
  };
  const actions = {
    interactive: false,
    selectedPath: null,
    onSelect: () => {},
    onDragStart: () => {},
    onDrop: () => {},
    onRename: () => {},
    onRemove: () => {},
  };
  const renderList = (level: ExplorerLevelState) =>
    render(<EntryList level={level} nav={nav} actions={actions} onOpenFile={() => {}} />);

  it("R3: a missing listing with no read running shows an explicit message, not a blank area", () => {
    renderList({ listing: null, loading: false, locked: false });
    expect(screen.getByRole("status")).toHaveTextContent("No files to show.");
  });

  it("A2: loading, empty, unreadable and no-listing states are all announced with role=status", () => {
    let view = renderList({ listing: null, loading: true, locked: false });
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    view.unmount();

    view = renderList({ listing: listing(ROOT, []), loading: false, locked: false });
    expect(screen.getByRole("status")).toHaveTextContent("Empty folder");
    view.unmount();

    view = renderList({ listing: null, loading: false, locked: true });
    expect(screen.getByRole("status")).toHaveTextContent("This folder can't be read.");
    view.unmount();

    renderList({ listing: null, loading: false, locked: false });
    expect(screen.getByRole("status")).toHaveTextContent("No files to show.");
  });
});
