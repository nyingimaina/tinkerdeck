import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { Sidebar } from "./Sidebar";
import { filesPanelId, homePanelId } from "./SidebarWorkspaces";
import styles from "./Sidebar.module.css";
import type { AppDef, TermState } from "../../state/model";

const apps: AppDef[] = [
  { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }] },
  { id: "a2", name: "pdfer", root: "E:\\p", terminals: [{ id: "t2", name: "web", cwd: ".", command: "", env: {} }] },
];
const stateOf = (_id: string): TermState => ({ kind: "stopped" });

function Probe({ id, active, mounts }: { id: string; active: boolean; mounts: Record<string, number> }) {
  useEffect(() => {
    mounts[id] = (mounts[id] ?? 0) + 1;
  }, [id, mounts]);
  return (
    <section aria-label={`Explorer ${id}`} data-active={String(active)}>
      tree {id}
    </section>
  );
}

type Props = Partial<ComponentProps<typeof Sidebar>>;

const renderSidebar = (props: Props = {}, list = apps) => {
  const mounts: Record<string, number> = {};
  const h = { onSelectApp: vi.fn(), onSelectTerminal: vi.fn(), onHome: vi.fn(), onTogglePane: vi.fn() };
  const view = render(
    <Sidebar
      apps={list}
      selectedAppId="a1"
      selectedTerminalId="t1"
      stateOf={stateOf}
      homeActive={false}
      {...h}
      renderExplorer={(id, active) => <Probe id={id} active={active} mounts={mounts} />}
      renderHomeExplorer={(active) => <Probe id="home" active={active} mounts={mounts} />}
      {...props}
    />,
  );
  return { ...h, mounts, ...view };
};

const filesRow = (name: string) => screen.getByRole("button", { name: `Files for ${name}` });
const panel = (id: string) => document.getElementById(filesPanelId(id)) as HTMLElement;
const expandWorkspace = async (name: string) => {
  const expand = screen.queryByRole("button", { name: `Expand ${name}` });
  if (expand) await userEvent.click(expand);
};
const expandAllWorkspaces = async () => {
  const all = screen.getByRole("button", { name: "Collapse all" });
  if (all.getAttribute("aria-pressed") === "true") await userEvent.click(all);
};

beforeEach(() => localStorage.clear());

describe("the single sidebar pane (R1)", () => {
  it("R1: the expanded pane has no Workspaces | Files tab strip and shows the workspace list directly", async () => {
    renderSidebar();
    await expandWorkspace("Qonsol");
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.getByRole("button", { name: /Home/ })).toBeInTheDocument();
    expect(screen.getByText("Qonsol")).toBeInTheDocument();
    expect(screen.getByText("api")).toBeInTheDocument();
  });

  it("R1: a stored Files tab selection from an old session is not restored", () => {
    localStorage.setItem("td.sidebarTab", "files");
    renderSidebar();
    expect(screen.queryByRole("tab", { name: "Files" })).toBeNull();
    expect(screen.getByText("Qonsol")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Files" })).toBeNull();
  });

  it("R1: the collapsed rail expands into the single pane, not into a tab strip", async () => {
    const h = renderSidebar({ paneCollapsed: true });
    expect(screen.getByRole("navigation", { name: "Workspaces (collapsed)" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Workspaces" }));
    expect(h.onTogglePane).toHaveBeenCalled();
  });

  it("R5: the collapsed rail has no Files button", () => {
    renderSidebar({ paneCollapsed: true });
    expect(screen.queryByRole("button", { name: "Files" })).toBeNull();
    expect(screen.getByRole("button", { name: "Workspaces" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
  });
});

describe("one Files row per workspace (R2)", () => {
  it("R2: each workspace shows exactly one Files row below its terminals", async () => {
    renderSidebar();
    await expandAllWorkspaces();
    expect(screen.getAllByRole("button", { name: /^Files for / })).toHaveLength(2);
    expect(filesRow("Qonsol")).toHaveAttribute("aria-controls", filesPanelId("a1"));
    expect(filesRow("pdfer")).toHaveAttribute("aria-controls", filesPanelId("a2"));
  });

  it("R2: a workspace with no terminals still shows its Files row", async () => {
    renderSidebar({}, [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [] }]);
    await expandWorkspace("Qonsol");
    expect(filesRow("Qonsol")).toBeInTheDocument();
  });

  it("R2: expanding one workspace's row reveals only that workspace's explorer", async () => {
    const h = renderSidebar();
    await expandAllWorkspaces();
    await userEvent.click(filesRow("Qonsol"));

    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(filesRow("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(within(panel("a1")).getByText("tree a1")).toBeInTheDocument();
    expect(h.mounts.a1).toBe(1);
    expect(h.mounts.a2).toBeUndefined();
  });

  it("R2: expanding another workspace's row closes the first but keeps its explorer", async () => {
    renderSidebar();
    await expandAllWorkspaces();
    await userEvent.click(filesRow("Qonsol"));
    await userEvent.click(filesRow("pdfer"));
    expect(within(panel("a1")).getByText("tree a1")).toBeInTheDocument();
    expect(within(panel("a2")).getByText("tree a2")).toBeInTheDocument();
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(filesRow("pdfer")).toHaveAttribute("aria-expanded", "true");
  });

  it("R2: expanding Files never selects a workspace, a terminal or Home", async () => {
    const h = renderSidebar();
    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));
    expect(h.onSelectApp).not.toHaveBeenCalled();
    expect(h.onSelectTerminal).not.toHaveBeenCalled();
    expect(h.onHome).not.toHaveBeenCalled();
  });
});

describe("a workspace's Files row starts collapsed (R3)", () => {
  it("R3: every row starts collapsed and no explorer is created", async () => {
    const h = renderSidebar();
    await expandAllWorkspaces();
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(filesRow("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(h.mounts).toEqual({});
    expect(screen.queryByRole("region", { name: /Explorer/ })).toBeNull();
  });

  it("R3: the explorer is created on first expand and kept, hidden, when the row is closed", async () => {
    const h = renderSidebar();
    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));
    expect(h.mounts.a1).toBe(1);
    expect(panel("a1")).not.toHaveAttribute("hidden");

    await userEvent.click(filesRow("Qonsol"));
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(panel("a1")).toHaveAttribute("hidden");
    expect(within(panel("a1")).getByText("tree a1")).toBeInTheDocument();
    expect(h.mounts.a1).toBe(1);

    await userEvent.click(filesRow("Qonsol"));
    expect(panel("a1")).not.toHaveAttribute("hidden");
    expect(h.mounts.a1).toBe(1);
  });

  it("R3: a workspace with no files still shows the collapsed Files row", async () => {
    renderSidebar({}, [{ id: "a1", name: "Qonsol", root: "E:\\q", terminals: [] }]);
    await expandWorkspace("Qonsol");
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
  });

  it("R3: collapsing an open row keeps the explorer rooted at the same workspace", async () => {
    renderSidebar();
    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));
    expect(panel("a1").querySelector("[data-active]")).toHaveAttribute("data-active", "true");
    await userEvent.click(filesRow("Qonsol"));
    expect(panel("a1")).toHaveAttribute("hidden");
    expect(within(panel("a1")).getByText("tree a1")).toBeInTheDocument();
  });
});

function Pane({ startCollapsed = false }: { startCollapsed?: boolean }) {
  const [collapsed, setCollapsed] = useState(startCollapsed);
  const mounts = useRef<Record<string, number>>({}).current;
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
      renderExplorer={(id, active) => <Probe id={id} active={active} mounts={mounts} />}
      renderHomeExplorer={(active) => <Probe id="home" active={active} mounts={mounts} />}
    />
  );
}

describe("the Collapse all toggle (R4)", () => {
  it("R4: it is a single control with an accessible name that reports whether all are collapsed", () => {
    renderSidebar();
    const all = screen.getByRole("button", { name: "Collapse all" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("button", { name: "Collapse all" })).toHaveLength(1);
  });

  it("R4: one activation collapses every workspace and closes every open Files row", async () => {
    renderSidebar();
    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    expect(screen.queryByText("api")).toBeNull();
    expect(screen.queryByText("web")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Files for / })).toBeNull();
    expect(screen.getByRole("button", { name: "Collapse all" })).toHaveAttribute("aria-pressed", "true");
  });

  it("R4: a second activation expands every workspace and reopens only rows that were mounted", async () => {
    const h = renderSidebar();
    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    expect(screen.getByText("api")).toBeInTheDocument();
    expect(screen.getByText("web")).toBeInTheDocument();
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(filesRow("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(h.mounts).toEqual({ a1: 1 });
  });

  it("R4: activating it when everything is already collapsed expands everything again", async () => {
    renderSidebar();
    const all = screen.getByRole("button", { name: "Collapse all" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("api")).toBeNull();
    expect(screen.queryByText("web")).toBeNull();

    await userEvent.click(all);
    expect(all).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("api")).toBeInTheDocument();
    expect(screen.getByText("web")).toBeInTheDocument();
  });

  it("R4: it never selects a workspace, a terminal or Home", async () => {
    const h = renderSidebar();
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(h.onSelectApp).not.toHaveBeenCalled();
    expect(h.onSelectTerminal).not.toHaveBeenCalled();
    expect(h.onHome).not.toHaveBeenCalled();
  });

  it("R4: workspaces outside the visible area are collapsed too", async () => {
    const many: AppDef[] = Array.from({ length: 40 }, (_, i) => ({
      id: `a${i}`,
      name: `App ${i}`,
      root: `E:\\p${i}`,
      terminals: [{ id: `t${i}`, name: `term ${i}`, cwd: ".", command: "", env: {} }],
    }));
    renderSidebar({}, many);

    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.getByText("term 39")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.queryByText("term 39")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Expand App / })).toHaveLength(40);
    expect(screen.getByRole("button", { name: "Collapse all" })).toHaveAttribute("aria-pressed", "true");
  });

  it("R4: expanding a workspace after Collapse all leaves its Files row collapsed", async () => {
    renderSidebar();
    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    await userEvent.click(screen.getByRole("button", { name: "Expand Qonsol" }));
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(panel("a1")).toHaveAttribute("hidden");
  });
});

describe("the existing pane behaviour is unchanged (A2)", () => {
  it("A2: Home and workspace initials still select, and each workspace keeps its roll-up dot", async () => {
    const h = renderSidebar({ paneCollapsed: true });
    await userEvent.click(screen.getByRole("button", { name: "Open Qonsol" }));
    expect(h.onSelectApp).toHaveBeenCalledWith("a1");
    await userEvent.click(screen.getByRole("button", { name: "Home" }));
    expect(h.onHome).toHaveBeenCalled();
    expect(screen.getAllByRole("img", { name: "Workspace status: grey" })).toHaveLength(2);
  });

  it("A2: a folded workspace and its Files row survive a pane collapse and expand", async () => {
    render(<Pane />);
    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));
    await userEvent.click(screen.getByRole("button", { name: "Collapse Qonsol" }));
    expect(screen.queryByText("api")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(screen.getByRole("button", { name: "Expand Qonsol" })).toBeInTheDocument();
    expect(screen.queryByText("api")).toBeNull();
  });

  it("R1: the top collapse button still collapses the pane from the new single pane", async () => {
    const h = renderSidebar();
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(h.onTogglePane).toHaveBeenCalled();
  });
});

describe("the ten-explorer window (R12)", () => {
  const makeApps = (count: number): AppDef[] =>
    Array.from({ length: count }, (_, i) => ({
      id: `a${i}`,
      name: `App ${i}`,
      root: `E:\\p${i}`,
      terminals: [],
    }));
  const homeToggle = () => screen.getByRole("button", { name: /home files/ });
  const homePanel = () => document.getElementById(homePanelId);
  const isOpen = (workspaceId: string) => panel(workspaceId).getAttribute("hidden") === null;

  it("R12: expanding an eleventh Files explorer unloads the least recently used one and collapses its row", async () => {
    const list = makeApps(11);
    const h = renderSidebar({}, list);
    await expandAllWorkspaces();
    for (let i = 0; i < 10; i++) await userEvent.click(filesRow(`App ${i}`));
    expect(h.mounts.a0).toBe(1);
    expect(list.filter((a) => isOpen(a.id))).toHaveLength(1);
    expect(filesRow("App 9")).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(filesRow("App 10"));

    expect(filesRow("App 10")).toHaveAttribute("aria-expanded", "true");
    expect(h.mounts.a10).toBe(1);
    expect(filesRow("App 0")).toHaveAttribute("aria-expanded", "false");
    expect(panel("a0")).toHaveAttribute("hidden");
    expect(within(panel("a0")).queryByText("tree a0")).toBeNull();
    expect(h.mounts.a0).toBe(1);
    expect(list.filter((a) => isOpen(a.id))).toHaveLength(1);
  });

  it("R12: re-opening a row after it was unloaded counts as the most recent use and evicts the next least recently used", async () => {
    const list = makeApps(11);
    const h = renderSidebar({}, list);
    await expandAllWorkspaces();
    for (let i = 0; i < 11; i++) await userEvent.click(filesRow(`App ${i}`));
    expect(h.mounts.a0).toBe(1);

    await userEvent.click(filesRow("App 0"));

    expect(h.mounts.a0).toBe(2);
    expect(filesRow("App 0")).toHaveAttribute("aria-expanded", "true");
    expect(filesRow("App 1")).toHaveAttribute("aria-expanded", "false");
    expect(panel("a1")).toHaveAttribute("hidden");
    expect(h.mounts.a1).toBe(1);
  });

  it("R12: the Home row counts as one of the ten and can be the row unloaded", async () => {
    const list = makeApps(10);
    const h = renderSidebar({}, list);
    await expandAllWorkspaces();
    await userEvent.click(homeToggle());
    for (let i = 0; i < 9; i++) await userEvent.click(filesRow(`App ${i}`));
    expect(h.mounts.home).toBe(1);

    await userEvent.click(filesRow("App 9"));

    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(homePanel()).toBeNull();
    expect(filesRow("App 9")).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(homeToggle());
    expect(h.mounts.home).toBe(2);
    expect(filesRow("App 0")).toHaveAttribute("aria-expanded", "false");
  });

  it("R12: only an expand counts as use, so re-expanding a loaded row evicts nothing and never re-reads", async () => {
    const list = makeApps(10);
    const h = renderSidebar({}, list);
    await expandAllWorkspaces();
    for (let i = 0; i < 10; i++) await userEvent.click(filesRow(`App ${i}`));

    await userEvent.click(filesRow("App 0"));
    await userEvent.click(filesRow("App 0"));
    await userEvent.click(filesRow("App 0"));

    expect(filesRow("App 0")).toHaveAttribute("aria-expanded", "true");
    expect(h.mounts.a0).toBe(1);
    expect(list.filter((a) => isOpen(a.id))).toHaveLength(1);
  });

  it("R12: a manually collapsed row keeps its place until an eleventh expand evicts the least recently used", async () => {
    const list = makeApps(11);
    const h = renderSidebar({}, list);
    await expandAllWorkspaces();
    for (let i = 0; i < 10; i++) await userEvent.click(filesRow(`App ${i}`));
    await userEvent.click(filesRow("App 9"));
    expect(panel("a9")).toHaveAttribute("hidden");

    await userEvent.click(filesRow("App 10"));

    expect(filesRow("App 9")).toHaveAttribute("aria-expanded", "false");
    expect(panel("a9")).toHaveAttribute("hidden");
    expect(within(panel("a9")).getByText("tree a9")).toBeInTheDocument();
    expect(h.mounts.a9).toBe(1);
    expect(filesRow("App 0")).toHaveAttribute("aria-expanded", "false");
    expect(within(panel("a0")).queryByText("tree a0")).toBeNull();
  });

  it("R12: expanding one workspace's Files row leaves the other row rooted at its own workspace", async () => {
    renderSidebar();
    await expandAllWorkspaces();
    await userEvent.click(filesRow("Qonsol"));
    await userEvent.click(filesRow("pdfer"));
    expect(within(panel("a1")).getByText("tree a1")).toBeInTheDocument();
    expect(within(panel("a2")).getByText("tree a2")).toBeInTheDocument();
  });

  it("R12: a workspace whose folder cannot be read still shows its row and reports the error inside it", async () => {
    renderSidebar({
      renderExplorer: (id) =>
        id === "a1" ? (
          <section aria-label="Explorer a1">
            <div role="alert">The system cannot find the path specified.</div>
          </section>
        ) : (
          <section aria-label={`Explorer ${id}`}>tree {id}</section>
        ),
    });

    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));

    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(within(panel("a1")).getByRole("alert")).toHaveTextContent("cannot find the path");
  });
});

describe("the Home row at the top of the list (R6, R8, R9, A2)", () => {
  const homeRowButton = () => screen.getByRole("button", { name: "Home" });
  const homeToggle = () => screen.getByRole("button", { name: /home files/ });
  const homePanel = () => document.getElementById(homePanelId);

  it("A1: the Home row keeps its selected highlight, independent fold and kept-mounted explorer", async () => {
    const h = renderSidebar({ homeActive: true });
    // Same selected highlight as a workspace row.
    expect(homeRowButton().parentElement?.className).toMatch(/selected/);

    // Its fold state is independent: Collapse all never folds Home.
    await userEvent.click(homeToggle());
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");

    // Its explorer stays mounted (and is never re-read) when the row is closed.
    await userEvent.click(homeToggle());
    expect(homePanel()).toHaveAttribute("hidden");
    expect(within(homePanel() as HTMLElement).getByText("tree home")).toBeInTheDocument();
    expect(h.mounts.home).toBe(1);
  });

  it("R6: the Home row shows its active highlight when Home is the active view, like a workspace row", () => {
    renderSidebar({ homeActive: true });
    expect(homeRowButton().parentElement?.className).toMatch(/selected/);
    expect(screen.getByText("Qonsol").parentElement?.parentElement?.className).toMatch(/selected/);
  });

  it("R6: the Home row has no active highlight when Home is not the active view", () => {
    renderSidebar({ homeActive: false });
    expect(homeRowButton().parentElement?.className).not.toMatch(/selected/);
  });

  it("R6/A1: exactly one Home row is the first row, below Collapse all and above the first workspace", () => {
    renderSidebar();
    expect(screen.getAllByRole("button", { name: "Home" })).toHaveLength(1);
    const home = homeRowButton();
    const collapseAll = screen.getByRole("button", { name: "Collapse all" });
    const firstWorkspace = screen.getByText("Qonsol");
    // Collapse all is in the fixed top row, so Home follows it (Home is directly below).
    expect(collapseAll.compareDocumentPosition(home) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Home precedes the first workspace row, so no copy is left below the workspaces.
    expect(home.compareDocumentPosition(firstWorkspace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("R6: with no workspaces Home is still the first row of the scrolling list", () => {
    renderSidebar({}, []);
    const home = homeRowButton();
    expect(screen.getAllByRole("button", { name: "Home" })).toHaveLength(1);
    const list = home.closest(`.${styles.panel}`);
    expect(list).not.toBeNull();
    expect(list?.contains(screen.getByRole("button", { name: "Collapse all" }))).toBe(false);
  });

  it("R6: with many workspaces Home stays inside the scrolling list, not the fixed top row", async () => {
    const many: AppDef[] = Array.from({ length: 40 }, (_, i) => ({
      id: `a${i}`,
      name: `App ${i}`,
      root: `E:\\p${i}`,
      terminals: [],
    }));
    renderSidebar({}, many);
    await expandAllWorkspaces();
    const home = homeRowButton();
    const list = home.closest(`.${styles.panel}`);
    expect(list).not.toBeNull();
    expect(list?.contains(filesRow("App 39"))).toBe(true);
    expect(screen.getByRole("button", { name: "Collapse all" }).contains(home)).toBe(false);
  });

  it("R6: the collapsed rail still shows Home before the workspaces", () => {
    renderSidebar({ paneCollapsed: true });
    const home = screen.getByRole("button", { name: "Home" });
    const firstWorkspace = screen.getByRole("button", { name: "Open Qonsol" });
    expect(home.compareDocumentPosition(firstWorkspace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("R6: the Home row starts collapsed and expanding it never selects Home", async () => {
    const h = renderSidebar();
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(homePanel()).toBeNull();
    expect(h.mounts.home).toBeUndefined();

    await userEvent.click(homeToggle());

    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect(within(homePanel() as HTMLElement).getByText("tree home")).toBeInTheDocument();
    expect(h.mounts.home).toBe(1);
    expect(h.onHome).not.toHaveBeenCalled();
  });

  it("R12: a collapsed Home row creates no explorer, and once expanded it stays loaded while collapsed", async () => {
    const h = renderSidebar();
    expect(homePanel()).toBeNull();

    await userEvent.click(homeToggle());
    expect(h.mounts.home).toBe(1);

    await userEvent.click(homeToggle());
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(homePanel()).not.toBeNull();
    expect(homePanel()).toHaveAttribute("hidden");
    expect(within(homePanel() as HTMLElement).getByText("tree home")).toBeInTheDocument();
    expect(h.mounts.home).toBe(1);

    await userEvent.click(homeToggle());
    expect(homePanel()).not.toHaveAttribute("hidden");
    expect(h.mounts.home).toBe(1);
  });

  it("R8: Collapse all leaves an expanded Home row expanded", async () => {
    renderSidebar();
    await userEvent.click(homeToggle());
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect(within(homePanel() as HTMLElement).getByText("tree home")).toBeInTheDocument();
  });

  it("R8: Collapse all leaves a collapsed Home row collapsed", async () => {
    renderSidebar();
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(homePanel()).toBeNull();
  });

  it("R8: with the Home row as the only item Collapse all still leaves its state alone", async () => {
    renderSidebar({}, []);
    await userEvent.click(homeToggle());
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect(homePanel()).not.toBeNull();
  });

  it("R3: the Home row's expanded state is saved and rendered open after a restart", async () => {
    const first = renderSidebar();
    await userEvent.click(homeToggle());
    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem("td.sidebarHomeOpen")).toBe("1");
    first.unmount();

    renderSidebar();
    expect(screen.getByRole("button", { name: "Hide home files" })).toHaveAttribute("aria-expanded", "true");
    expect(homePanel()).not.toBeNull();
    expect(homePanel()).not.toHaveAttribute("hidden");
  });

  it("R9: a pane collapse and expand keeps the Home row state for the session", async () => {
    render(<Pane />);
    await userEvent.click(homeToggle());
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    await userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));

    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect(within(homePanel() as HTMLElement).getByText("tree home")).toBeInTheDocument();
  });

  it("R6: the Home row stays visible even when no explorer can be built", () => {
    renderSidebar({ renderHomeExplorer: undefined });
    expect(homeRowButton()).toBeInTheDocument();
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("R6: the Home row's chevron visibly shows whether it is open", async () => {
    renderSidebar();
    expect(homeToggle()).toHaveTextContent("▸");

    await userEvent.click(homeToggle());
    expect(homeToggle()).toHaveTextContent("▾");

    await userEvent.click(homeToggle());
    expect(homeToggle()).toHaveTextContent("▸");
  });

  it("R6: a workspace's chevron visibly shows whether it is collapsed", async () => {
    renderSidebar();
    const toggle = () => screen.getByRole("button", { name: /^(Collapse|Expand) Qonsol$/ });
    expect(toggle()).toHaveTextContent("▸");

    await userEvent.click(toggle());
    expect(toggle()).toHaveTextContent("▾");
  });
});

describe("only one Files tree is open at a time (R4)", () => {
  const homeToggle = () => screen.getByRole("button", { name: /home files/ });
  const homePanel = () => document.getElementById(homePanelId);
  const openGroups = () => document.querySelectorAll(`.${styles.groupOpen}`);

  it("R4: opening another workspace closes the first but leaves it mounted", async () => {
    const h = renderSidebar();
    await expandAllWorkspaces();
    await userEvent.click(filesRow("Qonsol"));
    expect(h.mounts.a1).toBe(1);

    await userEvent.click(filesRow("pdfer"));

    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(panel("a1")).toHaveAttribute("hidden");
    expect(within(panel("a1")).getByText("tree a1")).toBeInTheDocument();
    expect(filesRow("pdfer")).toHaveAttribute("aria-expanded", "true");
    expect(h.mounts.a1).toBe(1);
  });

  it("R4: opening Home closes a workspace tree and opening a workspace closes Home", async () => {
    const h = renderSidebar();
    await expandAllWorkspaces();
    await userEvent.click(filesRow("Qonsol"));
    await userEvent.click(homeToggle());

    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(panel("a1")).toHaveAttribute("hidden");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect(h.mounts.home).toBe(1);

    await userEvent.click(filesRow("pdfer"));

    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(homePanel()).toHaveAttribute("hidden");
    expect(filesRow("pdfer")).toHaveAttribute("aria-expanded", "true");
    expect(h.mounts.home).toBe(1);
  });

  it("R4: reopening an auto-collapsed tree shows its cached rows without re-reading", async () => {
    const h = renderSidebar();
    await expandAllWorkspaces();
    await userEvent.click(filesRow("Qonsol"));
    await userEvent.click(filesRow("pdfer"));
    await userEvent.click(filesRow("Qonsol"));

    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(h.mounts.a1).toBe(1);
    expect(within(panel("a1")).getByText("tree a1")).toBeInTheDocument();
  });

  it("R4: only the visible tree's group grows, with no space split between trees", async () => {
    renderSidebar();
    await expandAllWorkspaces();
    await userEvent.click(filesRow("Qonsol"));
    expect(openGroups()).toHaveLength(1);

    await userEvent.click(filesRow("pdfer"));
    expect(openGroups()).toHaveLength(1);

    await userEvent.click(homeToggle());
    expect(openGroups()).toHaveLength(1);
  });

  it("R1: collapsing and reopening a row keeps the grown group when it is open", async () => {
    renderSidebar();
    const group = () => panel("a1").parentElement as HTMLElement;

    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));
    expect(group().className).toContain(styles.groupOpen);

    await userEvent.click(filesRow("Qonsol"));
    expect(group().className).not.toContain(styles.groupOpen);

    await userEvent.click(filesRow("Qonsol"));
    expect(group().className).toContain(styles.groupOpen);
  });
});

describe("Collapse all keeps one tree open (R4)", () => {
  const homeToggle = () => screen.getByRole("button", { name: /home files/ });
  const openGroups = () => document.querySelectorAll(`.${styles.groupOpen}`);

  it("R4: expanding again reopens only the most recently used mounted tree", async () => {
    const h = renderSidebar();
    await expandAllWorkspaces();
    await userEvent.click(filesRow("Qonsol"));
    await userEvent.click(filesRow("pdfer"));
    const before = { a1: h.mounts.a1, a2: h.mounts.a2 };

    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(openGroups()).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    expect(filesRow("pdfer")).toHaveAttribute("aria-expanded", "true");
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(openGroups()).toHaveLength(1);
    expect(h.mounts.a1).toBe(before.a1);
    expect(h.mounts.a2).toBe(before.a2);
  });

  it("R4: with nothing mounted expanding again opens no tree", async () => {
    renderSidebar();
    expect(screen.getByRole("button", { name: "Collapse all" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    expect(screen.getAllByRole("button", { name: /^Files for / })).toHaveLength(2);
    expect(openGroups()).toHaveLength(0);
  });

  it("R4: a Home tree that stays open is not joined by a workspace tree", async () => {
    renderSidebar();
    await userEvent.click(homeToggle());
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));

    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(openGroups()).toHaveLength(1);
  });
});

describe("the sidebar's existing Files behaviour is frozen (R4)", () => {
  it("R4: rows start collapsed, mount on first expand, stay mounted while hidden, and Home stays first", async () => {
    const h = renderSidebar();
    await expandAllWorkspaces();
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(h.mounts).toEqual({});

    const home = screen.getByRole("button", { name: "Home" });
    const firstWorkspace = screen.getByText("Qonsol");
    expect(home.compareDocumentPosition(firstWorkspace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.click(filesRow("Qonsol"));
    expect(h.mounts.a1).toBe(1);

    await userEvent.click(filesRow("Qonsol"));
    expect(panel("a1")).toHaveAttribute("hidden");
    expect(within(panel("a1")).getByText("tree a1")).toBeInTheDocument();
    expect(h.mounts.a1).toBe(1);

    expect(localStorage.getItem("td.sidebarWidth")).toBeNull();
  });
});

describe("the open Files tree takes real height (R1, R2, A1)", () => {
  const homeToggle = () => screen.getByRole("button", { name: /home files/ });
  const groupOf = (id: string) => panel(id).parentElement as HTMLElement;

  it("R1: expanding a workspace Files row gives its group the open layout and reveals its tree", async () => {
    renderSidebar();
    await expandWorkspace("Qonsol");
    await userEvent.click(filesRow("Qonsol"));
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(groupOf("a1").className).toContain(styles.groupOpen);
    expect(panel("a1")).not.toHaveAttribute("hidden");
  });

  it("R1: the Home Files row uses the same open wrapper and is revealed the same way", async () => {
    renderSidebar();
    await userEvent.click(homeToggle());
    const homePanel = document.getElementById(homePanelId) as HTMLElement;
    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect((homePanel.parentElement as HTMLElement).className).toContain(styles.groupOpen);
    expect(homePanel).not.toHaveAttribute("hidden");
  });

  it("R2: a closed group never carries the readable-height layout", async () => {
    renderSidebar();
    expect(document.querySelectorAll(`.${styles.groupOpen}`)).toHaveLength(0);
    await expandWorkspace("Qonsol");
    expect(document.querySelectorAll(`.${styles.groupOpen}`)).toHaveLength(0);

    await userEvent.click(filesRow("Qonsol"));
    expect(document.querySelectorAll(`.${styles.groupOpen}`)).toHaveLength(1);

    await userEvent.click(filesRow("Qonsol"));
    expect(document.querySelectorAll(`.${styles.groupOpen}`)).toHaveLength(0);
    expect(panel("a1")).toHaveAttribute("hidden");
  });

  it("A1: expansion, mount-on-first-expand, single-open and Home-first still hold with the height rules", async () => {
    const h = renderSidebar();
    await expandAllWorkspaces();
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(h.mounts).toEqual({});

    const home = screen.getByRole("button", { name: "Home" });
    const firstWorkspace = screen.getByText("Qonsol");
    expect(home.compareDocumentPosition(firstWorkspace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.click(filesRow("Qonsol"));
    expect(h.mounts.a1).toBe(1);

    await userEvent.click(filesRow("pdfer"));
    expect(document.querySelectorAll(`.${styles.groupOpen}`)).toHaveLength(1);
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(within(panel("a1")).getByText("tree a1")).toBeInTheDocument();
  });
});