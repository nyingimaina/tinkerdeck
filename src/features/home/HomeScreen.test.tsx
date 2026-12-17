import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HomeScreen } from "./HomeScreen";
import type { AppDef, TermState } from "../../state/model";

const app = (id: string, over: Partial<AppDef> = {}): AppDef => ({
  id,
  name: `App ${id}`,
  root: `C:\\code\\${id}`,
  terminals: [{ id: `${id}-t`, name: "t", cwd: ".", command: "", env: {} }],
  ...over,
});
const running: TermState = { kind: "running" };
const stopped: TermState = { kind: "stopped" };

const setup = (apps: AppDef[], opts: { up?: string[]; exists?: Record<string, boolean> } = {}) => {
  const h = {
    onOpen: vi.fn(),
    onStartAll: vi.fn(),
    onStopAll: vi.fn(),
    onToggleFavourite: vi.fn(),
    onEdit: vi.fn(),
    onReveal: vi.fn(),
    onDelete: vi.fn(),
    onAdd: vi.fn(),
    onOpenFolder: vi.fn(),
  };
  render(
    <HomeScreen
      workspaces={apps}
      stateOf={(id) => (opts.up?.includes(id) ? running : stopped)}
      folderExists={opts.exists ?? {}}
      {...h}
    />,
  );
  return h;
};

const section = (name: string) => screen.getByRole("region", { name });

describe("HomeScreen", () => {
  it("shows Favourites, Recent (with relative time) and Running now as separate sections", () => {
    const now = Math.floor(Date.now() / 1000);
    setup(
      [app("a", { favourite: true }), app("b", { lastOpened: now - 3 * 3600 }), app("c")],
      { up: ["c-t"] },
    );
    expect(within(section("Favourites")).getByText("App a")).toBeInTheDocument();
    expect(within(section("Recent")).getByText("App b")).toBeInTheDocument();
    expect(within(section("Recent")).getByText(/3h ago/)).toBeInTheDocument();
    expect(within(section("Running now")).getByText("App c")).toBeInTheDocument();
    expect(within(section("Running now")).getByText("1 running")).toBeInTheDocument();
  });

  it("empty sections are not rendered and a hint explains how to fill them", () => {
    setup([app("a")]);
    expect(screen.queryByRole("region", { name: "Favourites" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Recent" })).toBeNull();
    expect(screen.getByText(/Star a workspace to pin it here/)).toBeInTheDocument();
    expect(within(section("All workspaces")).getByText("App a")).toBeInTheDocument();
  });

  it("opens an app from its card", async () => {
    const h = setup([app("a", { favourite: true })]);
    await userEvent.click(within(section("Favourites")).getByRole("button", { name: "Open App a" }));
    expect(h.onOpen).toHaveBeenCalledWith("a");
  });

  it("star toggles favourite with an accessible state", async () => {
    const h = setup([app("a", { favourite: true }), app("b")]);
    const fav = within(section("Favourites")).getByRole("button", { name: "Remove App a from favourites" });
    expect(fav).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(fav);
    expect(h.onToggleFavourite).toHaveBeenCalledWith("a");
    await userEvent.click(within(section("All workspaces")).getByRole("button", { name: "Add App b to favourites" }));
    expect(h.onToggleFavourite).toHaveBeenCalledWith("b");
  });

  it("each card offers Start all, or Stop all when something is up", async () => {
    const h = setup([app("a", { favourite: true }), app("b", { favourite: true })], { up: ["b-t"] });
    const fav = section("Favourites");
    await userEvent.click(within(fav).getByRole("button", { name: "Start all in App a" }));
    await userEvent.click(within(fav).getByRole("button", { name: "Stop all in App b" }));
    expect(h.onStartAll).toHaveBeenCalledWith("a");
    expect(h.onStopAll).toHaveBeenCalledWith("b");
  });

  it("T29: an app whose folder is gone is greyed with a message and cannot start", () => {
    setup([app("a", { favourite: true })], { exists: { "C:\\code\\a": false } });
    const card = within(section("Favourites"));
    expect(card.getByText("Folder not found")).toBeInTheDocument();
    expect(card.getByRole("button", { name: "Start all in App a" })).toBeDisabled();
    expect(card.getByRole("button", { name: "Open App a" })).toBeEnabled(); // still openable to fix it
  });

  it("offers Open folder… and New workspace", async () => {
    const h = setup([]);
    await userEvent.click(screen.getByRole("button", { name: /Open folder/ }));
    await userEvent.click(screen.getByRole("button", { name: /New workspace/ }));
    expect(h.onOpenFolder).toHaveBeenCalled();
    expect(h.onAdd).toHaveBeenCalled();
  });

  it("an app with no terminals cannot Start all", () => {
    setup([app("a", { favourite: true, terminals: [] })]);
    const buttons = screen.getAllByRole("button", { name: "Start all in App a" }); // favourites + all apps
    expect(buttons.length).toBeGreaterThan(0);
    buttons.forEach((b) => expect(b).toBeDisabled());
  });

  it("a running console alone marks the app as running", () => {
    setup([app("a")], { up: ["console-a"] });
    expect(within(section("Running now")).getByText("App a")).toBeInTheDocument();
  });

  describe("the executable flag (R11)", () => {
    const withTerms = (terms: { id: string; executable: boolean }[]): AppDef => ({
      id: "a",
      name: "App a",
      root: "C:\\code\\a",
      favourite: true,
      terminals: terms.map((t) => ({ id: t.id, name: t.id, cwd: ".", command: "", env: {}, executable: t.executable })),
    });

    it("R11: a running non-executable terminal does not turn the card green or offer Stop all", () => {
      setup([withTerms([{ id: "a-exe", executable: true }, { id: "a-no", executable: false }])], { up: ["a-no"] });
      const card = within(section("Favourites"));
      expect(card.getByRole("button", { name: "Start all in App a" })).toBeEnabled();
      expect(card.queryByRole("button", { name: "Stop all in App a" })).toBeNull();
      expect(card.getByRole("img", { name: "Workspace status: grey" })).toBeInTheDocument();
    });

    it("R11: an executable terminal that is running still turns the card green and offers Stop all", () => {
      setup([withTerms([{ id: "a-exe", executable: true }, { id: "a-no", executable: false }])], { up: ["a-exe"] });
      const card = within(section("Favourites"));
      expect(card.getByRole("button", { name: "Stop all in App a" })).toBeInTheDocument();
      expect(card.getByRole("img", { name: "Workspace status: green" })).toBeInTheDocument();
    });

    it("R11: an app whose terminals are all non-executable keeps its Start all state", () => {
      setup([withTerms([{ id: "a1", executable: false }, { id: "a2", executable: false }])], { up: ["a1", "a2"] });
      const card = within(section("Favourites"));
      expect(card.getByRole("button", { name: "Start all in App a" })).toBeEnabled();
      expect(card.queryByRole("button", { name: "Stop all in App a" })).toBeNull();
      expect(card.getByRole("img", { name: "Workspace status: grey" })).toBeInTheDocument();
    });
  });

  it("R7: the hint and add cards call the registered concept a Workspace", () => {
    setup([]);
    expect(screen.getByText(/Star a workspace to pin it here/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /New workspace/ })).toBeInTheDocument();
    expect(screen.queryByText(/New app/)).toBeNull();
  });

  it("R1/R3: right-clicking a Home card opens the workspace menu and wires its actions to the existing handlers", async () => {
    const h = setup([app("a", { favourite: true }), app("b")]);
    const target = within(section("Favourites")).getByText("App a", { selector: "span" }).closest<HTMLElement>("[data-workspace]");
    expect(target).not.toBeNull();

    fireEvent.contextMenu(target as HTMLElement, { clientX: 12, clientY: 12 });
    let menu = await screen.findByRole("menu", { name: "Workspace actions" });
    expect(within(menu).getByRole("menuitem", { name: "Remove from favourites" })).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Edit workspace" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.onEdit).toHaveBeenCalledWith("a");

    fireEvent.contextMenu(target as HTMLElement, { clientX: 12, clientY: 12 });
    menu = await screen.findByRole("menu", { name: "Workspace actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.onDelete).toHaveBeenCalledWith("a");
    expect(screen.getAllByText("App a").length).toBeGreaterThan(0);

    fireEvent.contextMenu(target as HTMLElement, { clientX: 12, clientY: 12 });
    menu = await screen.findByRole("menu", { name: "Workspace actions" });
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Open" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.onOpen).toHaveBeenCalledWith("a");

    const other = within(section("All workspaces")).getByText("App b", { selector: "span" }).closest<HTMLElement>("[data-workspace]");
    fireEvent.contextMenu(other as HTMLElement, { clientX: 12, clientY: 12 });
    menu = await screen.findByRole("menu", { name: "Workspace actions" });
    expect(within(menu).getByRole("menuitem", { name: "Add to favourites" })).toBeInTheDocument();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Start all" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(h.onStartAll).toHaveBeenCalledWith("b");
  });

  it("A5: the Menu key on a focused Home card button opens the same menu and closing returns focus there", async () => {
    setup([app("a", { favourite: true })]);
    const open = within(section("Favourites")).getByRole("button", { name: "Open App a" });
    open.focus();
    fireEvent.keyDown(open, { key: "ContextMenu" });
    expect(await screen.findByRole("menu", { name: "Workspace actions" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(open).toHaveFocus();

    open.focus();
    fireEvent.keyDown(open, { key: "F10", shiftKey: true });
    expect(await screen.findByRole("menu", { name: "Workspace actions" })).toBeInTheDocument();
  });
});
