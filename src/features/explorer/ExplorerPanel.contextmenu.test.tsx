import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExplorerEntry, ExplorerListing } from "../../api/explorer";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  drives: vi.fn(),
  reveal: vi.fn(),
  create: vi.fn(),
  rename: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("../../api/explorer", () => ({ explorerApi: api }));

const tauri = vi.hoisted(() => ({
  pickFolder: vi.fn(),
  errorText: (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e)),
}));
vi.mock("../../api/tauri", () => tauri);

const clip = vi.hoisted(() => ({ copyText: vi.fn(async () => true) }));
vi.mock("./clipboard", () => ({ copyText: clip.copyText }));

import { ExplorerPanel } from "./ExplorerPanel";
import type { ExplorerEditorBridge } from "./useExplorerOps";

const ROOT = "C:\\proj";
const file = (name: string, dir = ROOT): ExplorerEntry => ({ name, path: `${dir}\\${name}`, isDir: false, locked: false });
const folder = (name: string, dir = ROOT): ExplorerEntry => ({ name, path: `${dir}\\${name}`, isDir: true, locked: false });
const listing = (path: string, entries: ExplorerEntry[]): ExplorerListing => ({
  path,
  entries,
  total: entries.length,
  truncated: false,
  locked: false,
});

const bridge: ExplorerEditorBridge = {
  flushPending: vi.fn(async () => {}),
  applyRepaths: vi.fn(),
  applyClosed: vi.fn(),
  dirtyTitlesUnder: () => [],
};

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

const renderPanel = (props: Partial<Parameters<typeof ExplorerPanel>[0]> = {}) => {
  const onOpenFile = vi.fn();
  const onOpenTerminalHere = vi.fn();
  const view = render(
    <ExplorerPanel
      root={ROOT}
      source="workspace"
      onOpenFile={onOpenFile}
      onOpenTerminalHere={onOpenTerminalHere}
      editor={bridge}
      {...props}
    />,
  );
  return { onOpenFile, onOpenTerminalHere, ...view };
};

const body = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>('[class*="body"]')!;
const openOn = async (el: Element) => {
  fireEvent.contextMenu(el, { clientX: 12, clientY: 12 });
  return screen.findByRole("menu");
};
const item = (name: string | RegExp) => within(screen.getByRole("menu")).getByRole("menuitem", { name });

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  clip.copyText.mockClear();
  tauri.pickFolder.mockReset();
  tauri.pickFolder.mockResolvedValue(null);
  api.list.mockImplementation(async (path: string) =>
    path === ROOT
      ? listing(path, [folder("src"), file("README.md"), file("notes.txt")])
      : listing(path, [file("inner.txt", path)]),
  );
});

describe("explorer context menu (R8, A1)", () => {
  it("R8: right-clicking a file opens the menu on that file, and Escape closes it with focus back on the row", async () => {
    const view = renderPanel();
    await flush();
    const row = screen.getByTitle("C:\\proj\\README.md");
    await openOn(row);

    for (const name of [
      "Open",
      "Reveal in File Explorer",
      "Copy path",
      "Copy relative path",
      "Rename",
      "Move",
      "Delete",
    ]) {
      expect(item(name)).toBeInTheDocument();
    }

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(row).toHaveFocus();
    expect(view.onOpenFile).not.toHaveBeenCalled();
  });

  it("R8: Shift+F10 and the Menu key open the same menu on the focused row", async () => {
    renderPanel();
    await flush();
    const row = screen.getByTitle("C:\\proj\\README.md");

    row.focus();
    fireEvent.keyDown(row, { key: "F10", shiftKey: true });
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(item("Open")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    row.focus();
    fireEvent.keyDown(row, { key: "ContextMenu" });
    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(item("Open")).toBeInTheDocument();
  });

  it("R8: right-clicking empty tree space offers only New file, New folder, Refresh and the hidden-files toggle", async () => {
    const view = renderPanel();
    await flush();
    await openOn(body(view));

    for (const name of ["New file", "New folder", "Refresh", "Show hidden files"]) {
      expect(item(name)).toBeInTheDocument();
    }
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Open" })).toBeNull();
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Rename" })).toBeNull();
  });

  it("R8: right-clicking while the tree is still loading offers the empty-space menu for the visible area", async () => {
    // The root read never settles, so the panel stays on its loading state the whole time.
    api.list.mockImplementation(() => new Promise(() => {}));
    const view = renderPanel();
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");

    await openOn(body(view));
    for (const name of ["New file", "New folder", "Refresh", "Show hidden files"]) {
      expect(item(name)).toBeInTheDocument();
      expect(item(name)).not.toHaveAttribute("aria-disabled", "true");
    }
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Open" })).toBeNull();
  });

  it("R8: right-clicking the empty area of a folder that lists no children offers the empty-space menu", async () => {
    api.list.mockImplementation(async (path: string) =>
      path === ROOT ? listing(path, [folder("empty")]) : listing(path, []),
    );
    renderPanel();
    await flush();

    await userEvent.click(screen.getByTitle("C:\\proj\\empty"));
    await flush();
    const empty = await screen.findByText("Empty folder");

    await openOn(empty);
    for (const name of ["New file", "New folder", "Refresh", "Show hidden files"]) {
      expect(item(name)).toBeInTheDocument();
    }
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Rename" })).toBeNull();
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Open" })).toBeNull();
  });

  it("R8: a folder menu shows New file, New folder, Reveal, Copy path, Rename, Move and Delete", async () => {
    renderPanel();
    await flush();
    await openOn(screen.getByTitle("C:\\proj\\src"));

    for (const name of [
      "New file",
      "New folder",
      "Reveal in File Explorer",
      "Copy path",
      "Rename",
      "Move",
      "Delete",
    ]) {
      expect(item(name)).toBeInTheDocument();
    }
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Open terminal here" })).toBeNull();
  });

  it("R8: the menu belongs to the item under the pointer, not a previously selected row", async () => {
    renderPanel();
    await flush();
    // Select a file first, then right-click a folder: the folder's menu opens.
    await userEvent.click(screen.getByTitle("C:\\proj\\README.md"));
    await flush();
    await openOn(screen.getByTitle("C:\\proj\\src"));
    expect(item("New folder")).toBeInTheDocument();
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Copy relative path" })).toBeNull();
  });

  it("R8: Open, Copy path and Copy relative path reuse the existing open and copy paths", async () => {
    const view = renderPanel();
    await flush();

    await openOn(screen.getByTitle("C:\\proj\\README.md"));
    await userEvent.click(item("Open"));
    expect(view.onOpenFile).toHaveBeenCalledWith("C:\\proj\\README.md");

    await openOn(screen.getByTitle("C:\\proj\\README.md"));
    await userEvent.click(item("Copy path"));
    expect(clip.copyText).toHaveBeenCalledWith("C:\\proj\\README.md");

    await openOn(screen.getByTitle("C:\\proj\\README.md"));
    await userEvent.click(item("Copy relative path"));
    expect(clip.copyText).toHaveBeenLastCalledWith("README.md");
  });

  it("R8: Rename and Delete reuse the toolbar prompts, and Delete keeps its confirmation", async () => {
    renderPanel();
    await flush();

    await openOn(screen.getByTitle("C:\\proj\\README.md"));
    await userEvent.click(item("Rename"));
    expect(await screen.findByRole("dialog", { name: "Rename" })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    await openOn(screen.getByTitle("C:\\proj\\README.md"));
    await userEvent.click(item("Delete"));
    expect(await screen.findByRole("dialog", { name: "Delete README.md?" })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(api.remove).not.toHaveBeenCalled();
  });

  it("R8: F2 starts a rename and Del starts a delete on the focused row", async () => {
    renderPanel();
    await flush();
    const row = screen.getByTitle("C:\\proj\\notes.txt");

    row.focus();
    fireEvent.keyDown(row, { key: "F2" });
    expect(await screen.findByRole("dialog", { name: "Rename" })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));

    row.focus();
    fireEvent.keyDown(row, { key: "Delete" });
    expect(await screen.findByRole("dialog", { name: "Delete notes.txt?" })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  });

  it("R8: Reveal on a path that is gone shows the error and opens nothing", async () => {
    api.reveal.mockRejectedValue(new Error("That item is already gone."));
    renderPanel();
    await flush();

    await openOn(screen.getByTitle("C:\\proj\\README.md"));
    await userEvent.click(item("Reveal in File Explorer"));

    expect(await screen.findByRole("alert")).toHaveTextContent("That item is already gone.");
    expect(api.reveal).toHaveBeenCalledWith("C:\\proj\\README.md");
  });

  it("R8: actions are unavailable while another explorer operation is running", async () => {
    let release: (value: { path: string; repaths: []; closed: [] }) => void = () => {};
    api.rename.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    renderPanel();
    await flush();

    await openOn(screen.getByTitle("C:\\proj\\README.md"));
    await userEvent.click(item("Rename"));
    const input = await screen.findByLabelText("Name");
    await userEvent.clear(input);
    await userEvent.type(input, "renamed.md");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Rename" }));
    expect(await screen.findByText(/^Working/)).toBeInTheDocument();

    await openOn(screen.getByTitle("C:\\proj\\src"));
    expect(item("Copy path")).toHaveAttribute("aria-disabled", "true");
    expect(item("Delete")).toHaveAttribute("aria-disabled", "true");

    await act(async () => {
      release({ path: "C:\\proj\\renamed.md", repaths: [], closed: [] });
      await Promise.resolve();
    });
  });
});

describe("Open terminal here (R10)", () => {
  it("R10: a folder owned by a workspace offers the item and opens its console in the deepest owning workspace", async () => {
    const view = renderPanel({
      workspaces: [
        { id: "outer", name: "Shop", root: "C:\\proj" },
        { id: "inner", name: "API", root: "C:\\proj\\src" },
      ],
    });
    await flush();

    await openOn(screen.getByTitle("C:\\proj\\src"));
    await userEvent.click(item("Open terminal here"));
    expect(view.onOpenTerminalHere).toHaveBeenCalledWith("C:\\proj\\src", "inner");
  });

  it("R10: right-clicking a workspace root folder opens the console at the root", async () => {
    const view = renderPanel({ workspaces: [{ id: "outer", name: "Shop", root: "C:\\proj\\src" }] });
    await flush();

    await openOn(screen.getByTitle("C:\\proj\\src"));
    await userEvent.click(item("Open terminal here"));
    expect(view.onOpenTerminalHere).toHaveBeenCalledWith("C:\\proj\\src", "outer");
  });

  it("R10: a folder that belongs to no workspace hides the item", async () => {
    renderPanel({ workspaces: [{ id: "other", name: "Other", root: "C:\\elsewhere" }] });
    await flush();

    await openOn(screen.getByTitle("C:\\proj\\src"));
    expect(item("New folder")).toBeInTheDocument();
    expect(within(screen.getByRole("menu")).queryByRole("menuitem", { name: "Open terminal here" })).toBeNull();
  });
});
