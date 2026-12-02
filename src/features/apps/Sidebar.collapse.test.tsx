import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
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

describe("collapsible left pane", () => {
  it("expanded: shows names and a collapse button", async () => {
    const h = setup(false);
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByText("Qonsol")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(h.onTogglePane).toHaveBeenCalled();
  });

  it("A2: expanded keeps the Home row and app rows in the single pane, with no tab strip", () => {
    setup(false);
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
    await userEvent.click(screen.getByRole("button", { name: "Collapse Qonsol" }));
    expect(screen.queryByText("api")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(screen.getByText("Qonsol")).toBeInTheDocument();
    expect(screen.queryByText("api")).toBeNull(); // still folded, not re-expanded
    expect(screen.getByRole("button", { name: "Expand Qonsol" })).toBeInTheDocument();
  });

  it("USR-004: an open Files row survives a pane collapse and expand", async () => {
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
    await userEvent.click(screen.getByRole("button", { name: "Files for Qonsol" }));
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByRole("button", { name: "Files for Qonsol" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "Explorer a1" })).toBeInTheDocument();
  });
});
