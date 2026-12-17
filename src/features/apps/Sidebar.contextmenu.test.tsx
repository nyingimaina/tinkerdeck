import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDef, TermState } from "../../state/model";
import { HomeScreen } from "../home/HomeScreen";
import { Sidebar } from "./Sidebar";

const clip = vi.hoisted(() => ({ copyText: vi.fn(async (_text: string) => true) }));
const explorer = vi.hoisted(() => ({ reveal: vi.fn(async () => {}) }));
vi.mock("../explorer/clipboard", () => ({ copyText: clip.copyText }));
vi.mock("../../api/explorer", () => ({ explorerApi: explorer }));

const apps: AppDef[] = [
  { id: "a1", name: "Qonsol", root: "E:\\qonsol", terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }] },
  { id: "a2", name: "pdfer", root: "E:\\pdfer", terminals: [{ id: "t2", name: "web", cwd: ".", command: "", env: {} }] },
];

const handlers = () => ({
  onSelectApp: vi.fn(),
  onSelectTerminal: vi.fn(),
  onHome: vi.fn(),
  onEdit: vi.fn(),
  onStartAll: vi.fn(),
  onStopAll: vi.fn(),
  onToggleFavourite: vi.fn(),
  onReveal: vi.fn(),
  onDelete: vi.fn(),
});

const setup = (collapsed = false, h = handlers()) => {
  const stateOf = (id: string): TermState => (id === "t1" ? { kind: "running" } : { kind: "stopped" });
  const view = render(
    <Sidebar
      apps={apps}
      selectedAppId="a1"
      selectedTerminalId="t1"
      stateOf={stateOf}
      homeActive={false}
      paneCollapsed={collapsed}
      {...h}
    />,
  );
  return { ...h, view, stateOf };
};

const openOn = async (el: Element) => {
  fireEvent.contextMenu(el, { clientX: 12, clientY: 12 });
  return screen.findByRole("menu", { name: "Workspace actions" });
};

beforeEach(() => {
  localStorage.clear();
  clip.copyText.mockClear();
  explorer.reveal.mockReset();
  explorer.reveal.mockResolvedValue(undefined);
});

describe("Sidebar workspace context menu (R1, R3)", () => {
  it("R1/R3: a sidebar row opens the same workspace menu as a Home card", async () => {
    const h = handlers();
    const stateOf = (id: string): TermState => (id === "t1" ? { kind: "running" } : { kind: "stopped" });
    const home = render(
      <HomeScreen
        workspaces={apps}
        stateOf={stateOf}
        folderExists={{}}
        onOpen={h.onSelectApp}
        onStartAll={h.onStartAll}
        onStopAll={h.onStopAll}
        onToggleFavourite={h.onToggleFavourite}
        onEdit={h.onEdit}
        onReveal={h.onReveal}
        onDelete={h.onDelete}
        onAdd={vi.fn()}
        onOpenFolder={vi.fn()}
      />,
    );
    const card = home.container.querySelector<HTMLElement>('[data-workspace="a1"]') as HTMLElement;

    const homeMenu = await openOn(card);
    const homeLabels = within(homeMenu).getAllByRole("menuitem").map((i) => i.textContent);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    home.unmount();

    setup(false, h);
    const row = screen.getByRole("button", { name: /^Qonsol/ });
    const sideMenu = await openOn(row);
    const sideLabels = within(sideMenu).getAllByRole("menuitem").map((i) => i.textContent);

    expect(sideLabels).toEqual(homeLabels);
    expect(sideLabels).toEqual([
      "Open",
      "Edit workspace",
      "Stop all",
      "Add to favourites",
      "Copy path",
      "Reveal in File Explorer",
      "Delete",
    ]);
  });

  it("R3: sidebar menu actions call the existing handlers for the right-clicked workspace", async () => {
    const h = setup(false);
    const row = screen.getByRole("button", { name: /^Qonsol/ });

    const menu = await openOn(row);
    expect(within(menu).getByRole("menuitem", { name: "Stop all" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Start all" })).toBeNull();
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Open" }));
    expect(h.onSelectApp).toHaveBeenCalledWith("a1");

    const pdfer = screen.getByRole("button", { name: /^pdfer/ });
    await openOn(pdfer);
    const second = screen.getByRole("menu", { name: "Workspace actions" });
    expect(within(second).getByRole("menuitem", { name: "Start all" })).toBeInTheDocument();
    expect(within(second).queryByRole("menuitem", { name: "Stop all" })).toBeNull();
    await userEvent.click(within(second).getByRole("menuitem", { name: "Edit workspace" }));
    expect(h.onEdit).toHaveBeenCalledWith("a2");

    await openOn(pdfer);
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Start all" }));
    expect(h.onStartAll).toHaveBeenCalledWith("a2");

    await openOn(pdfer);
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Add to favourites" }));
    expect(h.onToggleFavourite).toHaveBeenCalledWith("a2");

    await openOn(pdfer);
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Copy path" }));
    expect(clip.copyText).toHaveBeenCalledWith("E:\\pdfer");

    await openOn(pdfer);
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Reveal in File Explorer" }));
    expect(h.onReveal).toHaveBeenCalledWith("a2");

    await openOn(pdfer);
    await userEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: "Delete" }));
    expect(h.onDelete).toHaveBeenCalledWith("a2");
  });

  it("R1: right-clicking a workspace suppresses the native menu and does not change the selection", async () => {
    const h = setup(false);
    const row = screen.getByRole("button", { name: /^Qonsol/ });
    const event = createEvent.contextMenu(row, { clientX: 12, clientY: 12 });
    expect(event.defaultPrevented).toBe(false);
    fireEvent(row, event);
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByRole("menu", { name: "Workspace actions" })).toBeInTheDocument();
    expect(h.onSelectApp).not.toHaveBeenCalled();
    expect(h.onSelectTerminal).not.toHaveBeenCalled();
  });

  it("A5: the Menu key and Shift+F10 open the menu on a sidebar row and closing restores focus", async () => {
    setup(false);
    const row = screen.getByRole("button", { name: /^Qonsol/ });
    row.focus();
    const event = createEvent.keyDown(row, { key: "ContextMenu" });
    fireEvent(row, event);
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByRole("menu", { name: "Workspace actions" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(row).toHaveFocus();

    row.focus();
    fireEvent.keyDown(row, { key: "F10", shiftKey: true });
    expect(await screen.findByRole("menu", { name: "Workspace actions" })).toBeInTheDocument();
  });

  it("R1/R3: the collapsed rail workspace button opens the same menu too", async () => {
    const h = setup(true);
    const rail = screen.getByRole("button", { name: "Open pdfer" });
    const menu = await openOn(rail);
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Edit workspace" }));
    expect(h.onEdit).toHaveBeenCalledWith("a2");
  });

  it("R1/R3: right-clicking inside a nested Files explorer leaves that surface's menu alone", async () => {
    const h = handlers();
    const nestedMenu = vi.fn();
    render(
      <Sidebar
        apps={apps}
        selectedAppId="a1"
        selectedTerminalId="t1"
        stateOf={() => ({ kind: "stopped" })}
        homeActive={false}
        renderExplorer={(id) => (
          <section aria-label="Files">
            <button type="button" data-explorer-path={`E:\\${id}\\a.txt`} onContextMenu={nestedMenu}>
              a.txt
            </button>
          </section>
        )}
        {...h}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));
    const child = screen.getByRole("button", { name: "a.txt" });
    fireEvent.contextMenu(child, { clientX: 12, clientY: 12 });
    expect(nestedMenu).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu", { name: "Workspace actions" })).toBeNull();
    expect(h.onSelectApp).not.toHaveBeenCalled();
  });
});


