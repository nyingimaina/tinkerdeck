import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { AppDef, TermState } from "../../state/model";
import { Sidebar } from "./Sidebar";
import { filesPanelId, homePanelId } from "./SidebarWorkspaces";
import { HOME_OPEN_KEY, WORKSPACE_FOLDS_KEY } from "./sidebarFolds";

const stateOf = (_id: string): TermState => ({ kind: "stopped" });

const apps: AppDef[] = [
  {
    id: "a1",
    name: "Qonsol",
    root: "E:\\q",
    terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }],
  },
  {
    id: "a2",
    name: "pdfer",
    root: "E:\\p",
    terminals: [{ id: "t2", name: "web", cwd: ".", command: "", env: {} }],
  },
];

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

const element = (list: AppDef[] = apps, props: Props = {}, mounts: Record<string, number> = {}) => (
  <Sidebar
    apps={list}
    selectedAppId="a1"
    selectedTerminalId="t1"
    stateOf={stateOf}
    homeActive={false}
    onSelectApp={vi.fn()}
    onSelectTerminal={vi.fn()}
    onHome={vi.fn()}
    renderExplorer={(id, active) => <Probe id={id} active={active} mounts={mounts} />}
    renderHomeExplorer={(active) => <Probe id="home" active={active} mounts={mounts} />}
    {...props}
  />
);

const renderSidebar = (props: Props = {}, list = apps) => {
  const mounts: Record<string, number> = {};
  const view = render(element(list, props, mounts));
  const rerender = (nextList: AppDef[], nextProps: Props = {}) => view.rerender(element(nextList, nextProps, mounts));
  return { mounts, ...view, rerender };
};

const expand = (name: string) => screen.getByRole("button", { name: `Expand ${name}` });
const collapse = (name: string) => screen.getByRole("button", { name: `Collapse ${name}` });
const filesRow = (name: string) => screen.getByRole("button", { name: `Files for ${name}` });
const homeToggle = () => screen.getByRole("button", { name: /home files/ });
const collapseAll = () => screen.getByRole("button", { name: "Collapse all" });
const storedFolds = () => JSON.parse(localStorage.getItem(WORKSPACE_FOLDS_KEY) ?? "{}") as Record<string, boolean>;

beforeEach(() => localStorage.clear());

describe("every group and Home start collapsed (R2)", () => {
  it("R2: on first open every workspace and Home are collapsed and Collapse all reports active", () => {
    const h = renderSidebar();
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("api")).toBeNull();
    expect(screen.queryByText("web")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Files for / })).toBeNull();
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(homePanelId)).toBeNull();
    expect(collapseAll()).toHaveAttribute("aria-pressed", "true");
    expect(h.mounts).toEqual({});
  });

  it("R2: an explicitly saved collapsed workspace reads the same as one with no saved entry", () => {
    localStorage.setItem(WORKSPACE_FOLDS_KEY, JSON.stringify({ a1: true }));
    renderSidebar();
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(collapseAll()).toHaveAttribute("aria-pressed", "true");
  });

  it("R2: activating Collapse all while default-collapsed expands every group and leaves Home alone", async () => {
    renderSidebar();
    await userEvent.click(collapseAll());
    expect(collapse("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(collapse("pdfer")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("api")).toBeInTheDocument();
    expect(collapseAll()).toHaveAttribute("aria-pressed", "false");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("R2: a workspace added later without saved state starts collapsed and leaves existing groups alone", async () => {
    const view = renderSidebar();
    await userEvent.click(expand("Qonsol"));
    expect(collapse("Qonsol")).toHaveAttribute("aria-expanded", "true");

    const later: AppDef[] = [
      ...apps,
      { id: "a3", name: "Later", root: "E:\\l", terminals: [{ id: "t3", name: "shell", cwd: ".", command: "", env: {} }] },
    ];
    view.rerender(later);
    expect(collapse("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(expand("Later")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("shell")).toBeNull();
  });

  it("R2/R3: chevrons, Home and Collapse all are operable by keyboard with matching state", async () => {
    renderSidebar();
    const qonsol = expand("Qonsol");
    qonsol.focus();
    await userEvent.keyboard("{Enter}");
    expect(collapse("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(collapse("Qonsol")).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(expand("Qonsol")).toHaveFocus();

    const home = homeToggle();
    home.focus();
    await userEvent.keyboard("{Enter}");
    expect(homeToggle()).toHaveAccessibleName("Hide home files");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");

    const all = collapseAll();
    all.focus();
    await userEvent.keyboard("{Enter}");
    expect(collapseAll()).toHaveAttribute("aria-pressed", "false");
    expect(collapse("Qonsol")).toHaveAttribute("aria-expanded", "true");
  });
});

describe("fold state is saved and restored across restarts (R3)", () => {
  it("R3: an expanded workspace survives restart with its Files row closed and no explorer loaded", async () => {
    const first = renderSidebar();
    await userEvent.click(expand("Qonsol"));
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(first.mounts).toEqual({});
    expect(storedFolds().a1).toBe(false);
    expect(WORKSPACE_FOLDS_KEY.startsWith("td.")).toBe(true);
    first.unmount();

    const second = renderSidebar();
    expect(collapse("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("api")).toBeInTheDocument();
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(second.mounts).toEqual({});
    expect(document.getElementById(filesPanelId("a1"))).toHaveAttribute("hidden");
    expect(second.mounts).toEqual({});
  });

  it("R3: a collapsed workspace survives restart, and only toggled groups are restored", async () => {
    const first = renderSidebar();
    await userEvent.click(expand("Qonsol"));
    await userEvent.click(collapse("Qonsol"));
    expect(storedFolds().a1).toBe(true);
    first.unmount();

    renderSidebar();
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("api")).toBeNull();
  });

  it("R3: Collapse all and Expand all changes are saved and restored like individual toggles", async () => {
    const first = renderSidebar();
    await userEvent.click(collapseAll());
    expect(storedFolds()).toMatchObject({ a1: false, a2: false });
    first.unmount();

    const second = renderSidebar();
    expect(collapse("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(collapse("pdfer")).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(collapseAll());
    expect(storedFolds()).toMatchObject({ a1: true, a2: true });
    second.unmount();

    renderSidebar();
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(collapseAll()).toHaveAttribute("aria-pressed", "true");
  });

  it("R3: Home's saved expanded state renders its panel open after restart, independent of workspaces", async () => {
    const first = renderSidebar();
    await userEvent.click(homeToggle());
    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem(HOME_OPEN_KEY)).toBe("1");
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
    first.unmount();

    const second = renderSidebar();
    expect(homeToggle()).toHaveAccessibleName("Hide home files");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(homePanelId);
    expect(panel).not.toBeNull();
    expect(panel).not.toHaveAttribute("hidden");
    expect(within(panel as HTMLElement).getByText("tree home")).toBeInTheDocument();
    expect(second.mounts.home).toBe(1);
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(homeToggle());
    expect(localStorage.getItem(HOME_OPEN_KEY)).toBe("0");
    second.unmount();

    renderSidebar();
    expect(homeToggle()).toHaveAccessibleName("Show home files");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(homePanelId)).toBeNull();
  });

  it("R3: workspace folds and Home's fold stay independent across restart", async () => {
    const first = renderSidebar();
    await userEvent.click(expand("Qonsol"));
    await userEvent.click(homeToggle());
    expect(storedFolds().a1).toBe(false);
    expect(localStorage.getItem(HOME_OPEN_KEY)).toBe("1");
    await userEvent.click(collapseAll());
    expect(storedFolds().a1).toBe(true);
    expect(localStorage.getItem(HOME_OPEN_KEY)).toBe("1");
    first.unmount();

    renderSidebar();
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
  });

  it("R3: closing Home by opening a Files row is saved, while the Files row itself is session-only", async () => {
    const first = renderSidebar();
    await userEvent.click(homeToggle());
    await userEvent.click(expand("Qonsol"));
    await userEvent.click(filesRow("Qonsol"));
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(localStorage.getItem(HOME_OPEN_KEY)).toBe("0");
    expect(first.mounts.a1).toBe(1);
    first.unmount();

    const second = renderSidebar();
    expect(collapse("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(filesRow("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(filesPanelId("a1"))).toHaveAttribute("hidden");
    expect(second.mounts).toEqual({});
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("R3: malformed or wrong-type stored values fall back to collapsed without crashing", () => {
    localStorage.setItem(WORKSPACE_FOLDS_KEY, "{broken");
    localStorage.setItem(HOME_OPEN_KEY, "maybe");
    const first = renderSidebar();
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(collapseAll()).toHaveAttribute("aria-pressed", "true");
    expect(first.mounts).toEqual({});
    first.unmount();

    localStorage.setItem(WORKSPACE_FOLDS_KEY, JSON.stringify({ a1: "false", a2: 0 }));
    localStorage.setItem(HOME_OPEN_KEY, "true");
    renderSidebar();
    expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
    expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("navigation", { name: "Workspaces" })).toBeInTheDocument();
  });

  it("R3: unreadable storage falls back to collapsed and still renders the side pane", () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage denied");
    });
    try {
      renderSidebar();
      expect(expand("Qonsol")).toHaveAttribute("aria-expanded", "false");
      expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
      expect(homeToggle()).toHaveAttribute("aria-expanded", "false");
      expect(collapseAll()).toHaveAttribute("aria-pressed", "true");
    } finally {
      get.mockRestore();
    }
  });

  it("R3: a saved fold for a workspace no longer in the configuration is ignored", () => {
    localStorage.setItem(WORKSPACE_FOLDS_KEY, JSON.stringify({ ghost: false, a1: false, a2: true }));
    localStorage.setItem(HOME_OPEN_KEY, "1");
    renderSidebar();
    expect(collapse("Qonsol")).toHaveAttribute("aria-expanded", "true");
    expect(expand("pdfer")).toHaveAttribute("aria-expanded", "false");
    expect(homeToggle()).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("ghost")).toBeNull();
  });

  it("R3: td.sidebarCollapsed keeps its own value and is not repurposed for fold state", async () => {
    localStorage.setItem("td.sidebarCollapsed", "1");
    renderSidebar();
    await userEvent.click(expand("Qonsol"));
    await userEvent.click(homeToggle());
    expect(localStorage.getItem("td.sidebarCollapsed")).toBe("1");
    expect(localStorage.getItem(WORKSPACE_FOLDS_KEY)).not.toBeNull();
    expect(localStorage.getItem(HOME_OPEN_KEY)).not.toBeNull();
  });
});
