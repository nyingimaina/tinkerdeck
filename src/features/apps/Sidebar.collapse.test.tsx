import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import { homePanelId } from "./SidebarWorkspaces";
import type { AppDef, TermState } from "../../state/model";

const apps: AppDef[] = [
  { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }] },
  { id: "a2", name: "pdfer", root: "E:\\p", terminals: [{ id: "t2", name: "web", cwd: ".", command: "", env: {} }] },
];
const up: TermState = { kind: "running" };
const stateOf = (id: string): TermState => (id === "t1" ? up : { kind: "stopped" });

const setup = (collapsed: boolean) => {
  const h = { onSelectApp: vi.fn(), onSelectTerminal: vi.fn(), onHome: vi.fn(), onTogglePane: vi.fn() };
  render(
    <Sidebar apps={apps} selectedAppId="a1" selectedTerminalId="t1" stateOf={stateOf} homeActive={false} paneCollapsed={collapsed} {...h} />,
  );
  return h;
};

beforeEach(() => localStorage.clear());

describe("collapsible left pane", () => {
  it("expanded: shows names and a collapse button", async () => {
    const h = setup(false);
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByText("Qonsol")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(h.onTogglePane).toHaveBeenCalled();
  });

  it("A2: expanded keeps the Home row and app rows in the single pane, with no tab strip", async () => {
    setup(false);
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByRole("button", { name: /Home/ })).toBeInTheDocument();
    expect(screen.getByText("Qonsol")).toBeInTheDocument();
    expect(screen.getByText("api")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toBeInTheDocument();
  });

  it("R5: the collapsed rail has no Files button and keeps the workspace roll-up", () => {
    setup(true);
    expect(screen.getByRole("button", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Files" })).toBeNull();
    expect(screen.getByRole("img", { name: "Workspace status: green" })).toBeInTheDocument();
  });

  it("collapsed: a narrow rail with expand, Home and one button per app with its status dot", async () => {
    const h = setup(true);
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    expect(screen.queryByText("pdfer")).toBeNull(); // names are hidden
    expect(screen.getByRole("button", { name: "Open Qonsol" })).toHaveTextContent("Q");
    await userEvent.click(screen.getByRole("button", { name: "Open pdfer" }));
    expect(h.onSelectApp).toHaveBeenCalledWith("a2");
    await userEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(h.onHome).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(h.onTogglePane).toHaveBeenCalled();
  });

  it("USR-004: a folded app stays folded after the pane collapses and expands again", async () => {
    function Harness() {
      const [collapsed, setCollapsed] = useState(false);
      return (
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId="t1"
          stateOf={stateOf}
          homeActive={false}
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          paneCollapsed={collapsed}
          onTogglePane={() => setCollapsed((c) => !c)}
        />
      );
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    expect(screen.getByText("api")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Collapse Qonsol" }));
    expect(screen.queryByText("api")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(screen.getByText("Qonsol")).toBeInTheDocument();
    expect(screen.queryByText("api")).toBeNull(); // still folded, not re-expanded
    expect(screen.getByRole("button", { name: "Expand Qonsol" })).toBeInTheDocument();
  });

  it("R4: toggling the pane keeps the workspace ordering and mixed fold states", async () => {
    function Harness() {
      const [collapsed, setCollapsed] = useState(false);
      return (
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId="t1"
          stateOf={stateOf}
          homeActive={false}
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          paneCollapsed={collapsed}
          onTogglePane={() => setCollapsed((c) => !c)}
        />
      );
    }
    const displayedOrder = () =>
      Array.from(document.querySelectorAll<HTMLElement>("[data-workspace-id]")).map((row) => row.dataset.workspaceId);
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    expect(screen.getByText("api")).toBeInTheDocument();
    const before = displayedOrder();
    expect(before).toEqual(["a2", "a1"]);

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(displayedOrder()).toEqual(before);
    expect(screen.getByRole("button", { name: "Collapse Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Expand pdfer" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("api")).toBeInTheDocument();
  });

  it("R4: recency changes while the pane is collapsed reorder the list on expand without altering fold states", async () => {
    const list: AppDef[] = [
      { ...apps[0], lastOpened: 100 },
      { ...apps[1], lastOpened: 200 },
    ];
    const props = {
      selectedAppId: "a1",
      selectedTerminalId: "t1",
      stateOf,
      homeActive: false,
      onSelectApp: vi.fn(),
      onSelectTerminal: vi.fn(),
      onHome: vi.fn(),
      onTogglePane: vi.fn(),
    };
    const displayedOrder = () =>
      Array.from(document.querySelectorAll<HTMLElement>("[data-workspace-id]")).map((row) => row.dataset.workspaceId);
    const view = render(<Sidebar apps={list} {...props} paneCollapsed={false} />);
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    expect(displayedOrder()).toEqual(["a2", "a1"]);

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    view.rerender(<Sidebar apps={list} {...props} paneCollapsed={true} />);
    const updated = list.map((workspace) => (workspace.id === "a1" ? { ...workspace, lastOpened: 500 } : workspace));
    view.rerender(<Sidebar apps={updated} {...props} paneCollapsed={true} />);
    view.rerender(<Sidebar apps={updated} {...props} paneCollapsed={false} />);

    expect(displayedOrder()).toEqual(["a1", "a2"]);
    expect(screen.getByRole("button", { name: "Collapse Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Expand pdfer" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("api")).toBeInTheDocument();
  });

  it("R11/USR-004: an open Files row survives a pane collapse and expand", async () => {
    function Harness() {
      const [collapsed, setCollapsed] = useState(false);
      return (
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId="t1"
          stateOf={stateOf}
          homeActive={false}
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          paneCollapsed={collapsed}
          onTogglePane={() => setCollapsed((c) => !c)}
          renderExplorer={(id) => <section aria-label={`Explorer ${id}`}>tree {id}</section>}
        />
      );
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "Explorer a1" })).toBeInTheDocument();
  });
});

function EmptyPane({ collapsed = false }: { collapsed?: boolean }) {
  const [nowCollapsed, setNowCollapsed] = useState(collapsed);
  return (
    <Sidebar
      apps={[]}
      selectedAppId={null}
      selectedTerminalId={null}
      stateOf={() => ({ kind: "stopped" })}
      homeActive={true}
      onSelectApp={vi.fn()}
      onSelectTerminal={vi.fn()}
      onHome={vi.fn()}
      paneCollapsed={nowCollapsed}
      onTogglePane={() => setNowCollapsed((c) => !c)}
      renderHomeExplorer={(active) => (
        <section aria-label="Home explorer" data-active={String(active)}>
          home folder
        </section>
      )}
    />
  );
}

describe("the sidebar with no workspaces (R10)", () => {
  it("R10: the pane still renders with the Home row and no empty workspace list above it", () => {
    render(<EmptyPane />);

    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Files for / })).toBeNull();
    expect(screen.queryByText("Qonsol")).toBeNull();
    expect(screen.getByRole("button", { name: "Show home files" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
  });

  it("R10: expanding the Home row with no workspaces reveals the home-folder explorer", async () => {
    render(<EmptyPane />);

    await userEvent.click(screen.getByRole("button", { name: "Show home files" }));

    const panel = document.getElementById(homePanelId) as HTMLElement;
    expect(panel).not.toHaveAttribute("hidden");
    expect(within(panel).getByRole("region", { name: "Home explorer" })).toBeInTheDocument();
  });

  it("R10: the collapsed rail with no workspaces still expands into this pane", async () => {
    render(<EmptyPane collapsed />);

    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Workspaces" }));

    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show home files" })).toBeInTheDocument();
  });
});

describe("the rest of the sidebar keeps working (R11)", () => {
  it("R11: the top button collapses the pane to the rail and the rail expands it back", async () => {
    const h = { onTogglePane: vi.fn() };
    const { rerender } = render(
      <Sidebar
        apps={apps}
        selectedAppId="a1"
        selectedTerminalId="t1"
        stateOf={stateOf}
        homeActive={false}
        onSelectApp={vi.fn()}
        onSelectTerminal={vi.fn()}
        onHome={vi.fn()}
        paneCollapsed={false}
        {...h}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(h.onTogglePane).toHaveBeenCalledTimes(1);

    rerender(
      <Sidebar
        apps={apps}
        selectedAppId="a1"
        selectedTerminalId="t1"
        stateOf={stateOf}
        homeActive={false}
        onSelectApp={vi.fn()}
        onSelectTerminal={vi.fn()}
        onHome={vi.fn()}
        paneCollapsed={true}
        {...h}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(h.onTogglePane).toHaveBeenCalledTimes(2);
  });

  it("R11: the rail still selects workspaces and its roll-up reflects the terminals", async () => {
    const h = setup(true);

    expect(screen.getByRole("img", { name: "Workspace status: green" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Workspace status: grey" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open pdfer" }));
    expect(h.onSelectApp).toHaveBeenCalledWith("a2");
  });

  it("R11: collapsing and reopening keeps the workspace list and its selected workspace", async () => {
    function Harness() {
      const [collapsed, setCollapsed] = useState(false);
      return (
        <Sidebar
          apps={apps}
          selectedAppId="a1"
          selectedTerminalId="t1"
          stateOf={stateOf}
          homeActive={false}
          onSelectApp={vi.fn()}
          onSelectTerminal={vi.fn()}
          onHome={vi.fn()}
          paneCollapsed={collapsed}
          onTogglePane={() => setCollapsed((c) => !c)}
        />
      );
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(screen.getByText("Qonsol")).toBeInTheDocument();
    expect(screen.getByText("pdfer")).toBeInTheDocument();
    expect(screen.getByText("Qonsol").closest("div")?.className).toMatch(/selected/);
  });
});
