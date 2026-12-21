// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AppDef, TermState } from "../../state/model";
import { BackgroundTerminalMenu, FAB_CLEARANCE_PX } from "./BackgroundTerminalMenu";

const T = (id: string, name: string, placement?: "tab" | "fab") => ({
  id,
  name,
  cwd: ".",
  command: "",
  env: {},
  ...(placement ? { placement } : {}),
});

const apps = (): AppDef[] => [
  {
    id: "a1",
    name: "Shop",
    root: "E:\\shop",
    terminals: [T("t1", "api", "fab"), T("t2", "web", "tab")],
  },
  {
    id: "a2",
    name: "Docs",
    root: "E:\\docs",
    terminals: [T("t3", "mkdocs", "fab"), T("t4", "site")],
  },
];

const states: Record<string, TermState> = {
  t1: { kind: "running" },
  t2: { kind: "stopped" },
  t3: { kind: "stopped" },
  t4: { kind: "stopped" },
};
const stateOf = (id: string): TermState => states[id] ?? { kind: "stopped" };

const renderFab = (over: Partial<React.ComponentProps<typeof BackgroundTerminalMenu>> = {}) => {
  const onRestore = vi.fn();
  const result = render(
    <BackgroundTerminalMenu
      apps={apps()}
      stateOf={stateOf}
      onRestore={onRestore}
      variant="fab"
      {...over}
    />,
  );
  return { ...result, onRestore };
};

const openMenu = async (button: HTMLElement) => {
  await userEvent.click(button);
  return screen.findByRole("menu", { name: "Background terminals" });
};

describe("BackgroundTerminalMenu: one catalog for the FAB and footer menus (R1, R2, R5, A2)", () => {
  it("R1/A2: the FAB trigger uses ZestButton and its menu lists every FAB terminal across workspaces, labelled by workspace", async () => {
    renderFab();
    const trigger = screen.getByRole("button", { name: "Background terminals (2)" });
    expect(trigger.className).toContain("ZestButton-module_button__");

    const menu = await openMenu(trigger);
    expect(within(menu).getByRole("menuitem", { name: "api — Shop" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "mkdocs — Docs" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: /web|site/ })).toBeNull();
    expect(within(menu).getByRole("group", { name: "Shop" })).toBeInTheDocument();
    expect(within(menu).getByRole("group", { name: "Docs" })).toBeInTheDocument();
    expect(within(menu).getByText("Shop")).toBeInTheDocument();
    expect(within(menu).getByText("Docs")).toBeInTheDocument();
  });

  it("R2/A2: the footer menu lists only the current workspace's FAB terminals, without workspace labels, and leaves others out", async () => {
    renderFab({ variant: "footer", workspaceId: "a1" });
    const trigger = screen.getByRole("button", { name: "Background (1) in this workspace" });
    expect(trigger.className).toContain("ZestButton-module_button__");

    const menu = await openMenu(trigger);
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["api"]);
    expect(within(menu).queryByRole("menuitem", { name: /mkdocs/ })).toBeNull();
    expect(within(menu).queryByText("Shop")).toBeNull();
  });

  it("A2/R1: both menus are absent when their scope has no FAB terminals, and a non-FAB workspace has no footer menu", () => {
    const none = [{ ...apps()[0], terminals: [T("t2", "web", "tab")] }];
    const { rerender } = render(
      <BackgroundTerminalMenu apps={none} stateOf={stateOf} onRestore={vi.fn()} variant="fab" />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();

    const onlyDocs = [apps()[1]];
    rerender(
      <BackgroundTerminalMenu
        apps={onlyDocs}
        workspaceId="a1"
        stateOf={stateOf}
        onRestore={vi.fn()}
        variant="footer"
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("R1/R2/A2: choosing a menu entry restores that terminal through the shared handler and adds no duplicates", async () => {
    const { onRestore, rerender } = renderFab();
    let menu = await openMenu(screen.getByRole("button", { name: "Background terminals (2)" }));
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(2);

    await userEvent.click(within(menu).getByRole("menuitem", { name: "api — Shop" }));
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(onRestore).toHaveBeenCalledWith("a1", "t1");

    // After the restore save updates saved placements, that entry leaves both menus and the
    // remaining FAB terminals stay listed once (A2).
    const updated: AppDef[] = [
      {
        ...apps()[0],
        terminals: [T("t1", "api", "tab"), T("t2", "web", "tab")],
      },
      apps()[1],
    ];
    rerender(
      <BackgroundTerminalMenu apps={updated} stateOf={stateOf} onRestore={onRestore} variant="fab" />,
    );
    const fabButton = screen.getByRole("button", { name: "Background terminals (1)" });
    menu = await openMenu(fabButton);
    // With only one workspace left in the catalog, workspace labels are no longer needed (R2).
    expect(
      within(menu).getAllByRole("menuitem").map((item) => item.getAttribute("aria-label")),
    ).toEqual(["mkdocs"]);
    expect(within(menu).queryByRole("menuitem", { name: /api/ })).toBeNull();

    // A workspace that loses its last FAB terminal has no footer menu at all.
    rerender(
      <BackgroundTerminalMenu
        apps={[updated[1]]}
        workspaceId="a1"
        stateOf={stateOf}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("R2/R5: picking a footer entry restores that current-workspace terminal", async () => {
    const { onRestore } = renderFab({ variant: "footer", workspaceId: "a1" });
    const menu = await openMenu(screen.getByRole("button", { name: "Background (1) in this workspace" }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "api" }));
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(onRestore).toHaveBeenCalledWith("a1", "t1");
  });

  it("R1/R2/A2: a still-writing terminal stays listed, and restoring one leaves the others in both menus", async () => {
    const twoFab: AppDef[] = [
      {
        id: "a1",
        name: "Shop",
        root: "E:\\shop",
        terminals: [T("t1", "api", "fab"), T("t5", "cache", "fab"), T("t2", "web", "tab")],
      },
    ];
    const onRestore = vi.fn();
    const runningState = () => ({ kind: "running" }) as TermState;
    const { rerender } = render(
      <BackgroundTerminalMenu
        apps={twoFab}
        workspaceId="a1"
        stateOf={runningState}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    let menu = await openMenu(screen.getByRole("button", { name: "Background (2) in this workspace" }));
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "api",
      "cache",
    ]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // New output/state updates never change the saved-placement listing or add duplicates.
    rerender(
      <BackgroundTerminalMenu
        apps={twoFab}
        workspaceId="a1"
        stateOf={runningState}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    menu = await openMenu(screen.getByRole("button", { name: "Background (2) in this workspace" }));
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "api",
      "cache",
    ]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // Restoring api leaves cache listed in both the workspace footer and the all-workspace FAB.
    const oneFab: AppDef[] = [
      {
        ...twoFab[0],
        terminals: [T("t1", "api", "tab"), T("t5", "cache", "fab"), T("t2", "web", "tab")],
      },
    ];
    rerender(
      <BackgroundTerminalMenu
        apps={oneFab}
        workspaceId="a1"
        stateOf={runningState}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    menu = await openMenu(screen.getByRole("button", { name: "Background (1) in this workspace" }));
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["cache"]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    rerender(
      <BackgroundTerminalMenu
        apps={oneFab}
        stateOf={runningState}
        onRestore={onRestore}
        variant="fab"
      />,
    );
    menu = await openMenu(screen.getByRole("button", { name: "Background terminals (1)" }));
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["cache"]);
  });

  it("R1/R3: entries show a semantic status icon for each terminal, including stopped or never-started ones", async () => {
    const { onRestore } = renderFab();
    const menu = await openMenu(screen.getByRole("button", { name: "Background terminals (2)" }));
    const apiItem = within(menu).getByRole("menuitem", { name: "api — Shop" });
    const docsItem = within(menu).getByRole("menuitem", { name: "mkdocs — Docs" });
    expect(within(apiItem).getByRole("img", { name: "Running" })).toBeInTheDocument();
    expect(within(docsItem).getByRole("img", { name: "Stopped" })).toBeInTheDocument();
    // Listing a stopped FAB terminal never starts or restores it by itself.
    expect(onRestore).not.toHaveBeenCalled();
  });

  it("R3: a long terminal name keeps its full accessible name and title while the row truncates in CSS", async () => {
    const longName = "extremely-long-background-terminal-name-that-must-not-widen-the-menu-beyond-the-window";
    const narrow: AppDef[] = [
      { id: "a1", name: "Shop", root: "E:\\shop", terminals: [T("t1", longName, "fab")] },
    ];
    renderFab({ apps: narrow });
    const menu = await openMenu(screen.getByRole("button", { name: "Background terminals (1)" }));
    const item = within(menu).getByRole("menuitem", { name: longName });
    expect(item).toHaveAttribute("title", expect.stringContaining(longName));
    expect(item.querySelector("span:last-child")).toHaveTextContent(longName);
  });
});

describe("BackgroundTerminalMenu: keyboard, focus and styling (R3)", () => {
  it("R3: Escape and a click outside close the menu and return keyboard focus to the trigger", async () => {
    renderFab();
    const trigger = screen.getByRole("button", { name: "Background terminals (2)" });

    await openMenu(trigger);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(trigger).toHaveFocus();

    await openMenu(trigger);
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it("R3: rendering and updating the FAB never steals focus from a terminal the user is typing in", async () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    expect(input).toHaveFocus();

    const { rerender } = renderFab();
    expect(input).toHaveFocus();
    rerender(
      <BackgroundTerminalMenu apps={apps()} stateOf={stateOf} onRestore={vi.fn()} variant="fab" />,
    );
    expect(input).toHaveFocus();
    input.remove();
  });

  it("R3: the FAB, footer trigger and menu use theme tokens, a bounded scrollable menu and truncated long names", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/terminals/BackgroundTerminalMenu.module.css`, "utf8");
    const block = (selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    };

    const fabAnchor = block(".fabAnchor");
    expect(fabAnchor).toMatch(/position:\s*fixed/);
    expect(fabAnchor).toMatch(/right:/);
    expect(fabAnchor).toMatch(/bottom:/);
    expect(fabAnchor).not.toMatch(/(^|[;\s])top:/);

    const fabButton = block(".fabAnchor .fabButton");
    expect(fabButton).toMatch(/background-color:\s*var\(--panel/);
    expect(fabButton).toMatch(/color:\s*var\(--text\)/);
    expect(fabButton).toMatch(/border:\s*1px solid var\(--border\)/);
    expect(fabButton).toMatch(/border-radius:\s*50%/);
    expect(fabButton).toMatch(/box-shadow:\s*var\(--shadow\)/);
    expect(fabButton).toMatch(/font-family:\s*var\(--font-ui\)/);

    const fabRight = Number(/right:\s*(\d+)px/.exec(fabAnchor)?.[1]);
    const fabWidth = Number(/(?:^|[;\s])width:\s*(\d+)px/.exec(fabButton)?.[1]);
    expect(fabRight + fabWidth).toBeLessThanOrEqual(FAB_CLEARANCE_PX);

    const footerButton = block(".footerAnchor .footerButton");
    expect(footerButton).toMatch(/color:\s*var\(--text/);
    expect(footerButton).toMatch(/background-color:\s*var\(--panel/);

    const menu = block(".menu");
    expect(menu).toMatch(/overflow-y:\s*auto/);
    expect(menu).toMatch(/max-height:\s*min\([^;]*--radix-dropdown-menu-content-available-height/);
    expect(menu).toMatch(/max-width:\s*min\([^;]*100vw/);
    expect(menu).toMatch(/background:\s*var\(--panel\)/);
    expect(menu).toMatch(/color:\s*var\(--text\)/);
    expect(menu).toMatch(/box-shadow:\s*var\(--shadow\)/);

    const itemName = block(".itemName");
    expect(itemName).toMatch(/overflow:\s*hidden/);
    expect(itemName).toMatch(/text-overflow:\s*ellipsis/);
    expect(itemName).toMatch(/white-space:\s*nowrap/);

    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });
});
