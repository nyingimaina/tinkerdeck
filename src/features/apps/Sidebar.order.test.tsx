import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppDef, TermState } from "../../state/model";
import { Sidebar } from "./Sidebar";

const stateOf = (_id: string): TermState => ({ kind: "stopped" });

const ws = (id: string, name: string, lastOpened?: number): AppDef => ({
  id,
  name,
  root: `E:\\${id}`,
  terminals: [],
  ...(lastOpened === undefined ? {} : { lastOpened }),
});

const noop = {
  selectedAppId: "a",
  selectedTerminalId: null,
  stateOf,
  onSelectApp: vi.fn(),
  onSelectTerminal: vi.fn(),
  onHome: vi.fn(),
};

const displayedOrder = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-workspace-id]")).map((row) => row.dataset.workspaceId);

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

describe("the expanded workspace list order (R1)", () => {
  it("R1: shows the three most recent workspaces first, then the alphabetical remainder, updating on recency change", () => {
    const list = [
      ws("a", "Alpha", 100),
      ws("b", "Bravo", 500),
      ws("c", "Charlie", 200),
      ws("d", "Delta", 400),
      ws("e", "Echo", 300),
      ws("f", "Foxtrot"),
    ];
    const view = render(<Sidebar {...noop} apps={list} />);
    expect(displayedOrder()).toEqual(["b", "d", "e", "a", "c", "f"]);

    const updated = list.map((workspace) => (workspace.id === "f" ? { ...workspace, lastOpened: 900 } : workspace));
    view.rerender(<Sidebar {...noop} apps={updated} />);
    expect(displayedOrder()).toEqual(["f", "b", "d", "a", "c", "e"]);
    expect(new Set(displayedOrder()).size).toBe(6);
    // The configuration's stored workspace array keeps its original order.
    expect(list.map((workspace) => workspace.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("R1: 500 workspaces render in recency-then-alphabetical order and reorder after a recency change", () => {
    const list = Array.from({ length: 500 }, (_, i) =>
      ws(`w${i}`, `Workspace ${String(499 - i).padStart(3, "0")}`, i < 120 ? i + 1 : undefined),
    );
    const view = render(<Sidebar {...noop} apps={list} />);
    const order = displayedOrder();
    expect(order).toHaveLength(500);
    expect(order.slice(0, 3)).toEqual(["w119", "w118", "w117"]);

    const updated = list.map((workspace) => (workspace.id === "w0" ? { ...workspace, lastOpened: 1000 } : workspace));
    view.rerender(<Sidebar {...noop} apps={updated} />);
    const nextOrder = displayedOrder();
    expect(nextOrder[0]).toBe("w0");
    expect(nextOrder).toHaveLength(500);
    expect(new Set(nextOrder).size).toBe(500);
  });

  it("R1: re-rendering for an unrelated change does not sort the unchanged workspaces again", () => {
    let lastOpenedReads = 0;
    const make = (id: string, name: string, lastOpened?: number): AppDef => {
      const workspace: AppDef = { id, name, root: `E:\\${id}`, terminals: [] };
      Object.defineProperty(workspace, "lastOpened", {
        get() {
          lastOpenedReads += 1;
          return lastOpened;
        },
      });
      return workspace;
    };
    const list = [make("a", "Alpha", 100), make("b", "Bravo", 200), make("c", "Charlie", 300), make("d", "Delta")];
    const view = render(<Sidebar {...noop} apps={list} selectedAppId="a" />);
    expect(displayedOrder()).toEqual(["c", "b", "a", "d"]);
    expect(lastOpenedReads).toBeGreaterThan(0);

    lastOpenedReads = 0;
    view.rerender(<Sidebar {...noop} apps={list} selectedAppId="b" />);
    expect(displayedOrder()).toEqual(["c", "b", "a", "d"]);
    expect(lastOpenedReads).toBe(0);
    expect(screen.getByText("Bravo")).toBeInTheDocument();
  });
});

describe("Home stays first above the ordered workspaces (R4)", () => {
  it("R4: Home appears above the three most recently used workspaces", () => {
    render(
      <Sidebar
        {...noop}
        apps={[ws("a", "Alpha", 100), ws("b", "Bravo", 400), ws("c", "Charlie", 300), ws("d", "Delta", 200), ws("e", "Echo")]}
      />,
    );
    const home = screen.getByRole("button", { name: "Home" });
    const first = document.querySelector<HTMLElement>('[data-workspace-id="b"]') as HTMLElement;
    expect(home.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(displayedOrder().slice(0, 3)).toEqual(["b", "c", "d"]);
  });
});

describe("the collapsed rail workspace order (R4, R5)", () => {
  const railOrder = () => {
    const rail = screen.getByRole("navigation", { name: "Workspaces (collapsed)" });
    return Array.from(rail.querySelectorAll<HTMLElement>("[data-workspace-id]")).map((el) => el.dataset.workspaceId);
  };

  it("R4/R5: the rail icons match the expanded recency-then-alphabetical order with Home above them", () => {
    const list = [
      ws("a", "Alpha", 100),
      ws("b", "Bravo", 500),
      ws("c", "Charlie", 200),
      ws("d", "Delta", 400),
      ws("e", "Echo", 300),
      ws("f", "Foxtrot"),
    ];
    const expanded = render(<Sidebar {...noop} apps={list} />);
    const expandedOrder = displayedOrder();
    expanded.unmount();

    render(<Sidebar {...noop} apps={list} paneCollapsed />);
    expect(railOrder()).toEqual(expandedOrder);
    expect(railOrder()).toEqual(["b", "d", "e", "a", "c", "f"]);
    const rail = screen.getByRole("navigation", { name: "Workspaces (collapsed)" });
    const home = within(rail).getByRole("button", { name: "Home" });
    const firstWorkspace = within(rail).getByRole("button", { name: "Open Bravo" });
    expect(home.compareDocumentPosition(firstWorkspace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("R5: with fewer than three used workspaces the rail shows those first and the rest alphabetically", () => {
    render(
      <Sidebar
        {...noop}
        paneCollapsed
        apps={[ws("a", "Alpha"), ws("b", "Bravo", 50), ws("c", "Charlie"), ws("d", "Delta", 20)]}
      />,
    );
    expect(railOrder()).toEqual(["b", "d", "a", "c"]);
  });

  it("R5: equal or missing lastOpened values use the same alphabetical tie handling as the expanded list", () => {
    const list = [ws("a", "Zulu", 100), ws("b", "Bravo", 100), ws("c", "Alpha"), ws("d", "Yankee")];
    const expanded = render(<Sidebar {...noop} apps={list} />);
    const expandedOrder = displayedOrder();
    expanded.unmount();

    render(<Sidebar {...noop} apps={list} paneCollapsed />);
    expect(railOrder()).toEqual(expandedOrder);
    expect(railOrder()).toEqual(["b", "a", "c", "d"]);
  });

  it("R5: the rail reorders when recency changes", () => {
    const list = [ws("a", "Alpha", 100), ws("b", "Bravo", 200), ws("c", "Charlie")];
    const view = render(<Sidebar {...noop} apps={list} paneCollapsed />);
    expect(railOrder()).toEqual(["b", "a", "c"]);

    const updated = list.map((workspace) => (workspace.id === "c" ? { ...workspace, lastOpened: 900 } : workspace));
    view.rerender(<Sidebar {...noop} apps={updated} paneCollapsed />);
    expect(railOrder()).toEqual(["c", "b", "a"]);
  });
});
