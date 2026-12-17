import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDef, TermState } from "../../state/model";

const clip = vi.hoisted(() => ({ copyText: vi.fn(async () => true) }));
const explorer = vi.hoisted(() => ({ reveal: vi.fn(async () => {}) }));
vi.mock("../explorer/clipboard", () => ({ copyText: clip.copyText }));
vi.mock("../../api/explorer", () => ({ explorerApi: explorer }));

import { WorkspaceContextMenu, workspaceIsRunning } from "./WorkspaceContextMenu";

const workspace = (id: string, over: Partial<AppDef> = {}): AppDef => ({
  id,
  name: `Workspace ${id}`,
  root: `C:\\code\\${id}`,
  terminals: [{ id: `${id}-t`, name: "t", cwd: ".", command: "", env: {} }],
  ...over,
});

function setup(
  over: {
    workspaces?: AppDef[];
    up?: string[];
    folderExists?: Record<string, boolean>;
    canDelete?: (w: AppDef) => boolean;
    withReveal?: boolean;
  } = {},
) {
  const workspaces = over.workspaces ?? [workspace("a"), workspace("b")];
  const h = {
    onOpen: vi.fn(),
    onEdit: vi.fn(),
    onStartAll: vi.fn(),
    onStopAll: vi.fn(),
    onToggleFavourite: vi.fn(),
    onDelete: vi.fn(),
    onReveal: vi.fn(),
  };
  const running = new Set(over.up ?? []);
  const view = render(
    <WorkspaceContextMenu
      workspaces={workspaces}
      stateOf={(id) => (running.has(id) ? ({ kind: "running" } as TermState) : ({ kind: "stopped" } as TermState))}
      folderExists={over.folderExists}
      canDelete={over.canDelete}
      onOpen={h.onOpen}
      onEdit={h.onEdit}
      onStartAll={h.onStartAll}
      onStopAll={h.onStopAll}
      onToggleFavourite={h.onToggleFavourite}
      onDelete={h.onDelete}
      onReveal={over.withReveal === false ? undefined : h.onReveal}
    >
      <div>
        <div data-workspace="a">
          <button>Open A</button>
        </div>
        <div data-workspace-id="b">
          <button>Open B</button>
        </div>
        <button data-testid="other">other content</button>
      </div>
    </WorkspaceContextMenu>,
  );
  return { ...h, view, workspaces };
}

const card = (view: ReturnType<typeof render>, id: string) =>
  view.container.querySelector<HTMLElement>(`[data-workspace="${id}"], [data-workspace-id="${id}"]`) as HTMLElement;

const openMenu = async (target: Element) => {
  fireEvent.contextMenu(target, { clientX: 12, clientY: 12 });
  return screen.findByRole("menu", { name: "Workspace actions" });
};

const pick = async (name: string) => {
  const menu = await screen.findByRole("menu", { name: "Workspace actions" });
  await userEvent.click(within(menu).getByRole("menuitem", { name }));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
};

beforeEach(() => {
  clip.copyText.mockClear();
  explorer.reveal.mockReset();
  explorer.reveal.mockResolvedValue(undefined);
});

describe("WorkspaceContextMenu (R1, R3, A5)", () => {
  it("R1: right-clicking a workspace opens the full app menu for either card or row markup", async () => {
    const h = setup();
    const first = card(h.view, "a");
    const event = createEvent.contextMenu(first, { clientX: 12, clientY: 12 });
    expect(event.defaultPrevented).toBe(false);
    fireEvent(first, event);
    expect(event.defaultPrevented).toBe(true);
    const menu = await screen.findByRole("menu", { name: "Workspace actions" });
    expect(within(menu).getAllByRole("menuitem").map((i) => i.textContent)).toEqual([
      "Open",
      "Edit workspace",
      "Start all",
      "Add to favourites",
      "Copy path",
      "Reveal in File Explorer",
      "Delete",
    ]);
    expect(h.onOpen).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.contextMenu(card(h.view, "b"), { clientX: 12, clientY: 12 });
    expect(await screen.findByRole("menu", { name: "Workspace actions" })).toBeInTheDocument();
  });

  it("R1: right-clicking outside a workspace suppresses the native menu and opens no empty menu", async () => {
    const h = setup();
    const other = screen.getByTestId("other");
    const event = createEvent.contextMenu(other, { clientX: 12, clientY: 12 });
    fireEvent(other, event);
    expect(event.defaultPrevented).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(h.onOpen).not.toHaveBeenCalled();

    await openMenu(card(h.view, "a"));
    fireEvent.contextMenu(other, { clientX: 12, clientY: 12 });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("R1/R3: with several workspaces the menu acts on the one that was right-clicked", async () => {
    const h = setup();
    await openMenu(card(h.view, "a"));
    await openMenu(card(h.view, "b"));
    expect(screen.getAllByRole("menu", { name: "Workspace actions" })).toHaveLength(1);
    await pick("Open");
    expect(h.onOpen).toHaveBeenCalledTimes(1);
    expect(h.onOpen).toHaveBeenCalledWith("b");
  });

  it("R3: every workspace action calls the existing handler with that workspace", async () => {
    const h = setup();
    const a = card(h.view, "a");

    await openMenu(a);
    await pick("Open");
    expect(h.onOpen).toHaveBeenCalledWith("a");

    await openMenu(a);
    await pick("Edit workspace");
    expect(h.onEdit).toHaveBeenCalledWith("a");

    await openMenu(a);
    await pick("Start all");
    expect(h.onStartAll).toHaveBeenCalledWith("a");

    await openMenu(a);
    await pick("Add to favourites");
    expect(h.onToggleFavourite).toHaveBeenCalledWith("a");

    await openMenu(a);
    await pick("Copy path");
    expect(clip.copyText).toHaveBeenCalledWith("C:\\code\\a");

    await openMenu(a);
    await pick("Reveal in File Explorer");
    expect(h.onReveal).toHaveBeenCalledWith("a");

    await openMenu(a);
    await pick("Delete");
    expect(h.onDelete).toHaveBeenCalledWith("a");
  });

  it("R3: favourite label and Start all / Stop all reflect the workspace state", async () => {
    const h = setup({
      workspaces: [workspace("a", { favourite: true }), workspace("b")],
      up: ["a-t"],
    });

    const menuA = await openMenu(card(h.view, "a"));
    expect(within(menuA).getByRole("menuitem", { name: "Remove from favourites" })).toBeInTheDocument();
    expect(within(menuA).getByRole("menuitem", { name: "Stop all" })).toBeInTheDocument();
    expect(within(menuA).queryByRole("menuitem", { name: "Start all" })).toBeNull();
    await pick("Stop all");
    expect(h.onStopAll).toHaveBeenCalledWith("a");
    expect(h.onStartAll).not.toHaveBeenCalled();

    const menuB = await openMenu(card(h.view, "b"));
    expect(within(menuB).getByRole("menuitem", { name: "Add to favourites" })).toBeInTheDocument();
    expect(within(menuB).getByRole("menuitem", { name: "Start all" })).toBeInTheDocument();
    expect(within(menuB).queryByRole("menuitem", { name: "Stop all" })).toBeNull();
    await pick("Start all");
    expect(h.onStartAll).toHaveBeenCalledWith("b");
  });

  it("R3: a restricted workspace shows Delete disabled and choosing it changes nothing", async () => {
    const h = setup({ canDelete: (w) => w.id !== "a" });
    const menu = await openMenu(card(h.view, "a"));
    const del = within(menu).getByRole("menuitem", { name: "Delete" });
    expect(del).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(del);
    expect(h.onDelete).not.toHaveBeenCalled();
  });

  it("R3: a workspace whose folder is gone still opens its menu and start is disabled while reveal reports the existing error behaviour", async () => {
    const h = setup({
      workspaces: [workspace("b")],
      folderExists: { "C:\\code\\b": false },
      withReveal: false,
    });
    explorer.reveal.mockRejectedValueOnce(new Error("That folder is gone."));
    const menu = await openMenu(card(h.view, "b"));
    expect(within(menu).getByRole("menuitem", { name: "Start all" })).toHaveAttribute("aria-disabled", "true");
    await pick("Reveal in File Explorer");
    expect(explorer.reveal).toHaveBeenCalledWith("C:\\code\\b");
    await waitFor(() => expect(explorer.reveal).toHaveBeenCalledTimes(1));
    expect(h.onOpen).not.toHaveBeenCalled();
  });

  it("R3: a very long workspace name or path keeps the menu usable and copies the exact full path", async () => {
    const longName = "Long workspace ".repeat(40);
    const longPath = `C:\\${"deep-folder\\".repeat(80)}project`;
    const h = setup({ workspaces: [workspace("a", { name: longName, root: longPath })] });
    const menu = await openMenu(card(h.view, "a"));
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(7);
    await pick("Copy path");
    expect(clip.copyText).toHaveBeenCalledWith(longPath);
    expect(h.onOpen).not.toHaveBeenCalled();
  });

  it("A5: the Menu key and Shift+F10 open the menu on the focused row control and closing restores focus", async () => {
    const h = setup();
    const button = within(card(h.view, "a")).getByRole("button", { name: "Open A" });
    button.focus();
    fireEvent.keyDown(button, { key: "ContextMenu" });
    expect(await screen.findByRole("menu", { name: "Workspace actions" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(button).toHaveFocus();

    button.focus();
    fireEvent.keyDown(button, { key: "F10", shiftKey: true });
    await screen.findByRole("menu", { name: "Workspace actions" });
    await pick("Edit workspace");
    expect(h.onEdit).toHaveBeenCalledWith("a");
    expect(button).toHaveFocus();
  });

  it("A5: a mouse-opened menu returns focus to the first control in that workspace card when it closes", async () => {
    const h = setup();
    await openMenu(card(h.view, "b"));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const openB = within(card(h.view, "b")).getByRole("button", { name: "Open B" });
    expect(openB).toHaveFocus();

    await openMenu(card(h.view, "b"));
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(openB).toHaveFocus();
  });

  it("R3: workspaceIsRunning follows executable terminal and console state", () => {
    const w = workspace("a", {
      terminals: [
        { id: "a-t", name: "t", cwd: ".", command: "", env: {}, executable: true },
        { id: "a-no", name: "no", cwd: ".", command: "", env: {}, executable: false },
      ],
    });
    expect(workspaceIsRunning(w, () => ({ kind: "stopped" }))).toBe(false);
    expect(workspaceIsRunning(w, () => ({ kind: "running" }))).toBe(true);
    expect(workspaceIsRunning(w, (id) => (id === "a-no" ? { kind: "running" } : { kind: "stopped" }))).toBe(false);
    expect(
      workspaceIsRunning(w, (id) => (id === "console-a" ? { kind: "running" } : { kind: "stopped" })),
    ).toBe(true);
    expect(
      workspaceIsRunning(
        w,
        (id) => (id === "extra" ? { kind: "running" } : { kind: "stopped" }),
        (id) => (id === "a" ? ["extra"] : []),
      ),
    ).toBe(true);
  });
});
