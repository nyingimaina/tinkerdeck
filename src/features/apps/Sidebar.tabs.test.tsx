// Vitest runs these files in Node, but the app's browser build has no Node types.
// @ts-expect-error node:fs is available test-time only
import { existsSync, readFileSync } from "node:fs";
// @ts-expect-error node:path is available test-time only
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import { SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN } from "./useSidebarWidth";
import type { AppDef, TermState } from "../../state/model";

declare const process: { cwd(): string };

const apps: AppDef[] = [
  { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }] },
  { id: "a2", name: "pdfer", root: "E:\\p", terminals: [{ id: "t2", name: "web", cwd: ".", command: "", env: {} }] },
];
const stateOf = (_id: string): TermState => ({ kind: "stopped" });

const renderSidebar = (paneCollapsed = false) => {
  const h = { onSelectApp: vi.fn(), onSelectTerminal: vi.fn(), onHome: vi.fn(), onTogglePane: vi.fn() };
  render(
    <Sidebar
      apps={apps}
      selectedAppId="a1"
      selectedTerminalId="t1"
      stateOf={stateOf}
      homeActive={false}
      paneCollapsed={paneCollapsed}
      {...h}
      renderExplorer={(id) => <section aria-label={`Explorer ${id}`}>tree {id}</section>}
    />,
  );
  return h;
};

function Pane() {
  const [collapsed, setCollapsed] = useState(true);
  return (
    <Sidebar
      apps={apps}
      selectedAppId="a1"
      selectedTerminalId="t1"
      stateOf={stateOf}
      homeActive={false}
      paneCollapsed={collapsed}
      onTogglePane={() => setCollapsed((c) => !c)}
      onSelectApp={vi.fn()}
      onSelectTerminal={vi.fn()}
      onHome={vi.fn()}
      renderExplorer={(id) => <section aria-label={`Explorer ${id}`}>tree {id}</section>}
    />
  );
}

const filesRow = (name: string) => screen.getByRole("button", { name: `Files for ${name}` });
const cssModule = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

beforeEach(() => localStorage.clear());
const sidebarCss = cssModule("src/features/apps/Sidebar.module.css");
const block = (css: string, selector: string): string =>
  new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
const declaration = (source: string, property: string): string =>
  new RegExp(`(?:^|;|\\s)${property}\\s*:\\s*([^;]+);`).exec(source)?.[1]?.trim() ?? "";

describe("the single sidebar pane (R1)", () => {
  it("R1: the expanded sidebar has no Workspaces | Files tab strip or tab panel", async () => {
    renderSidebar();
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Files" })).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.getByRole("button", { name: /Home/ })).toBeInTheDocument();
    expect(screen.getByText("Qonsol")).toBeInTheDocument();
    expect(screen.getByText("api")).toBeInTheDocument();
  });

  it("R1: the collapsed rail expands into the same single pane", async () => {
    render(<Pane />);
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Workspaces" }));
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByText("Qonsol")).toBeInTheDocument();
  });

  it("R1: no tab selection is stored for a later session", () => {
    localStorage.clear();
    renderSidebar();
    expect(Object.keys(localStorage)).not.toContain("td.sidebarTab");
  });
});

describe("the Collapse all control (R4)", () => {
  it("R4: there is exactly one Collapse all control with an accessible name and a pressed state", () => {
    renderSidebar();
    const all = screen.getByRole("button", { name: "Collapse all" });
    expect(screen.getAllByRole("button", { name: "Collapse all" })).toHaveLength(1);
    expect(all).toHaveAttribute("aria-pressed", "true");
  });

  it("R4: it folds every workspace and Files row in one activation, then expands them again", async () => {
    renderSidebar();
    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    await userEvent.click(filesRow("Qonsol"));
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.queryByText("api")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Files for / })).toBeNull();
    expect(screen.getByRole("button", { name: "Collapse all" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.getByText("api")).toBeInTheDocument();
    expect(screen.getByText("web")).toBeInTheDocument();
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "true");
  });
});

describe("the collapsed rail (R5)", () => {
  it("R5: the rail keeps Expand, Workspaces and Home but has no Files button", () => {
    renderSidebar(true);
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Files" })).toBeNull();
  });

  it("R5: every workspace initial stays on the rail with its status dot", () => {
    renderSidebar(true);
    expect(screen.getByRole("button", { name: "Open Qonsol" })).toHaveTextContent("Q");
    expect(screen.getByRole("button", { name: "Open pdfer" })).toHaveTextContent("P");
    expect(screen.getAllByRole("img", { name: "Workspace status: grey" })).toHaveLength(2);
  });
});

describe("the retired SidebarTabs module (A1)", () => {
  it("A1: its component and stylesheet are gone", () => {
    const root = process.cwd();
    expect(existsSync(join(root, "src/features/apps/SidebarTabs.tsx"))).toBe(false);
    expect(existsSync(join(root, "src/features/apps/SidebarTabs.module.css"))).toBe(false);
  });
});

describe("the aggregate workspace roll-up in the expanded pane (R1, REV-1)", () => {
  const states = (map: Record<string, TermState>) => (id: string): TermState => map[id] ?? { kind: "stopped" };
  const mount = (stateOf: (id: string) => TermState) =>
    render(
      <Sidebar
        apps={apps}
        selectedAppId="a1"
        selectedTerminalId="t1"
        stateOf={stateOf}
        homeActive={false}
        onSelectApp={vi.fn()}
        onSelectTerminal={vi.fn()}
        onHome={vi.fn()}
        onTogglePane={vi.fn()}
        renderExplorer={(id) => <section aria-label={`Explorer ${id}`}>tree {id}</section>}
      />,
    );

  it("R1: the expanded top row keeps the aggregate roll-up the Workspaces tab used to show", () => {
    let view = mount(states({ t1: { kind: "failedToStart", reason: "boom" }, t2: { kind: "running" } }));
    const all = screen.getByRole("button", { name: "Collapse all" });
    const topRow = all.parentElement as HTMLElement;
    // Exactly one aggregate dot, coloured by the same rollup() rules as before.
    expect(topRow.querySelectorAll("[data-kind]")).toHaveLength(1);
    expect(topRow.querySelector("[data-kind]")).toHaveAttribute("data-kind", "red");
    // The dot stays decorative and the roll-up is announced through the control's description.
    expect(within(topRow).queryByRole("img")).toBeNull();
    expect(all).toHaveAccessibleDescription("Workspace status: red");
    view.unmount();

    view = mount(states({}));
    expect(screen.getByRole("button", { name: "Collapse all" })).toHaveAccessibleDescription("Workspace status: grey");
    view.unmount();
  });
});

describe("the single pane's layout (R1)", () => {
  it("R1: the top row stays fixed and only the workspace list scrolls", () => {
    const sidebar = block(sidebarCss, ".sidebar");
    const topRow = block(sidebarCss, ".topRow");
    const panel = block(sidebarCss, ".panel");
    expect(sidebar).toContain("display: flex");
    expect(sidebar).toContain("flex-direction: column");
    expect(declaration(topRow, "flex")).toBe("none");
    expect(declaration(panel, "overflow-y")).toBe("auto");
    expect(declaration(panel, "min-height")).toBe("0");
    expect(declaration(block(sidebarCss, ".filesBody[hidden]"), "display")).toBe("none");
  });

  it("R1: the open Files tree keeps a readable floor and grows instead of being capped at 280px", () => {
    const section = block(sidebarCss, ".filesBody > section");
    expect(declaration(section, "height")).toBe("");
    expect(declaration(section, "flex")).toBe("1 0 auto");
    expect(declaration(section, "min-height")).toBe("160px");
    expect(parseFloat(declaration(section, "min-height"))).toBeGreaterThanOrEqual(120);
    expect(declaration(block(sidebarCss, ".panel"), "display")).toBe("flex");
    expect(declaration(block(sidebarCss, ".panel"), "flex-direction")).toBe("column");
    expect(declaration(block(sidebarCss, ".groupOpen"), "flex")).toBe("1 0 auto");
  });

  it("R2: the readable floor sits on the open tree, not the group, so the workspace list scrolls", () => {
    // The old 200px group floor is gone: a closed group adds no height at all.
    expect(declaration(block(sidebarCss, ".groupOpen"), "min-height")).toBe("");
    expect(declaration(block(sidebarCss, ".groupOpen > .filesBody"), "flex")).toBe("1 0 auto");
    expect(declaration(block(sidebarCss, ".filesBody[hidden]"), "display")).toBe("none");
    expect(declaration(block(sidebarCss, ".panel"), "overflow-y")).toBe("auto");
    expect(declaration(block(sidebarCss, ".panel"), "min-height")).toBe("0");
  });

  it("A1: the left-over frozen pane rules still hold beside the new height floor", () => {
    expect(declaration(block(sidebarCss, ".topRow"), "flex")).toBe("none");
    expect(declaration(block(sidebarCss, ".filesBody[hidden]"), "display")).toBe("none");
    expect(declaration(block(sidebarCss, ".panel"), "overflow-y")).toBe("auto");
  });
});

// Both the workspace explorer and the Home explorer mount inside .filesBody (SidebarWorkspaces.tsx),
// so asserting the wrapper's raw styles proves the guide line is gone for both (R5).
describe("the Files tree's left guide line (R5, A3)", () => {
  it("R5: the tree body draws no left border and keeps its 18px indent", () => {
    const body = block(sidebarCss, ".filesBody");
    expect(body).not.toMatch(/border-left\s*:/);
    expect(declaration(body, "margin-left")).toBe("18px");
    // Deep nesting stays readable through the child indent, not a guide line.
    expect(declaration(block(cssModule("src/features/explorer/ExplorerPanel.module.css"), ".children"), "padding-left")).toBe(
      "14px",
    );
  });

  it("A3: the test fails if the removed line returns or the indent changes", () => {
    const body = block(sidebarCss, ".filesBody");
    expect(declaration(body, "border-left")).toBe("");
    expect(declaration(body, "margin-left")).toBe("18px");
    expect(declaration(body, "border-left-width")).toBe("");
  });
});

describe("the wider sidebar gives names more room (R2)", () => {
  const explorerCss = cssModule("src/features/explorer/ExplorerPanel.module.css");

  it("R2: the sidebar is no longer fixed at 240px and is positioned for its edge handle", () => {
    const sidebar = block(sidebarCss, ".sidebar");
    expect(declaration(sidebar, "width")).toBe("");
    expect(declaration(sidebar, "position")).toBe("relative");
  });

  it("R2: a long file name still truncates with an ellipsis instead of scrolling sideways", () => {
    const name = block(explorerCss, ".name");
    expect(declaration(name, "overflow")).toBe("hidden");
    expect(declaration(name, "text-overflow")).toBe("ellipsis");
    expect(declaration(name, "white-space")).toBe("nowrap");
    expect(declaration(block(explorerCss, ".body"), "overflow-x")).toBe("hidden");
  });

  it("R2: deeply nested folders keep their indentation at the 180px minimum width", () => {
    expect(SIDEBAR_WIDTH_MIN).toBe(180);
    expect(declaration(block(explorerCss, ".children"), "padding-left")).toBe("14px");
  });

  it("R2: the editor keeps the flexible remainder up to the 600px maximum width", () => {
    const appCss = cssModule("src/App.module.css");
    expect(SIDEBAR_WIDTH_MAX).toBe(600);
    expect(declaration(block(appCss, ".main"), "flex")).toBe("1");
    expect(declaration(block(appCss, ".main"), "min-width")).toBe("0");
  });
});

describe("the sidebar resize handle (R3)", () => {
  const handleCss = cssModule("src/features/apps/SidebarResizer.module.css");

  it("R3: the handle sits below the top row so it cannot cover the sidebar's controls", () => {
    const resizer = block(handleCss, ".resizer");
    expect(declaration(resizer, "top")).toBe("44px");
    expect(declaration(resizer, "right")).toBe("0");
    expect(declaration(resizer, "cursor")).toBe("col-resize");
  });
});
