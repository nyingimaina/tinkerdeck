// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  const onStart = vi.fn();
  const onRestore = vi.fn();
  const result = render(
    <BackgroundTerminalMenu
      apps={apps()}
      stateOf={stateOf}
      onStart={onStart}
      onRestore={onRestore}
      variant="fab"
      {...over}
    />,
  );
  return { ...result, onStart, onRestore };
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
    expect(within(menu).getByRole("menuitem", { name: "api — Shop — Working" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "mkdocs — Docs — Stopped" })).toBeInTheDocument();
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
      <BackgroundTerminalMenu
        apps={none}
        stateOf={stateOf}
        onStart={vi.fn()}
        onRestore={vi.fn()}
        variant="fab"
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();

    const onlyDocs = [apps()[1]];
    rerender(
      <BackgroundTerminalMenu
        apps={onlyDocs}
        workspaceId="a1"
        stateOf={stateOf}
        onStart={vi.fn()}
        onRestore={vi.fn()}
        variant="footer"
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("R1/R2/A2: clicking a row starts it, its submenu Move to tab restores it through the shared handler, and no duplicate remains", async () => {
    const { onStart, onRestore, rerender } = renderFab();
    let menu = await openMenu(screen.getByRole("button", { name: "Background terminals (2)" }));
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(2);

    // Clicking the FAB row starts the terminal and leaves placement untouched; it never restores.
    await userEvent.click(within(menu).getByRole("menuitem", { name: "api — Shop — Working" }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith("a1", "t1");
    expect(onRestore).not.toHaveBeenCalled();

    // The row's submenu holds the separate Move to tab action, which restores through onRestore.
    await userEvent.click(await screen.findByRole("menuitem", { name: "Move to tab" }));
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(onRestore).toHaveBeenCalledWith("a1", "t1");
    expect(onStart).toHaveBeenCalledTimes(1);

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
      <BackgroundTerminalMenu
        apps={updated}
        stateOf={stateOf}
        onStart={onStart}
        onRestore={onRestore}
        variant="fab"
      />,
    );
    const fabButton = screen.getByRole("button", { name: "Background terminals (1)" });
    menu = await openMenu(fabButton);
    // With only one workspace left in the catalog, workspace labels are no longer needed (R2).
    expect(
      within(menu).getAllByRole("menuitem").map((item) => item.getAttribute("aria-label")),
    ).toEqual(["mkdocs — Stopped"]);
    expect(within(menu).queryByRole("menuitem", { name: /api/ })).toBeNull();

    // A workspace that loses its last FAB terminal has no footer menu at all.
    rerender(
      <BackgroundTerminalMenu
        apps={[updated[1]]}
        workspaceId="a1"
        stateOf={stateOf}
        onStart={onStart}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("R2/R3/R5: clicking a footer entry starts it, and its submenu Move to tab restores it", async () => {
    const { onStart, onRestore } = renderFab({ variant: "footer", workspaceId: "a1" });
    const menu = await openMenu(screen.getByRole("button", { name: "Background (1) in this workspace" }));
    await userEvent.click(within(menu).getByRole("menuitem", { name: "api — Working" }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith("a1", "t1");
    expect(onRestore).not.toHaveBeenCalled();

    await userEvent.click(await screen.findByRole("menuitem", { name: "Move to tab" }));
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(onRestore).toHaveBeenCalledWith("a1", "t1");
    expect(onStart).toHaveBeenCalledTimes(1);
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
    const onStart = vi.fn();
    const onRestore = vi.fn();
    const runningState = () => ({ kind: "running" }) as TermState;
    const { rerender } = render(
      <BackgroundTerminalMenu
        apps={twoFab}
        workspaceId="a1"
        stateOf={runningState}
        onStart={onStart}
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
        onStart={onStart}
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
        onStart={onStart}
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
        onStart={onStart}
        onRestore={onRestore}
        variant="fab"
      />,
    );
    menu = await openMenu(screen.getByRole("button", { name: "Background terminals (1)" }));
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["cache"]);
  });

  it("R9/A1: entries show a semantic status icon for each terminal, including stopped or never-started ones", async () => {
    const { onStart, onRestore } = renderFab();
    const menu = await openMenu(screen.getByRole("button", { name: "Background terminals (2)" }));
    const apiItem = within(menu).getByRole("menuitem", { name: "api — Shop — Working" });
    const docsItem = within(menu).getByRole("menuitem", { name: "mkdocs — Docs — Stopped" });
    expect(within(apiItem).getByRole("img", { name: "Working" })).toBeInTheDocument();
    expect(within(docsItem).getByRole("img", { name: "Stopped" })).toBeInTheDocument();
    // Listing a stopped FAB terminal never starts or restores it by itself.
    expect(onStart).not.toHaveBeenCalled();
    expect(onRestore).not.toHaveBeenCalled();
  });

  it("R1/R3: clicking a row whose terminal is already starting or running starts it without restoring or changing placement", async () => {
    const fixture = apps();
    const onStart = vi.fn();
    const onRestore = vi.fn();
    render(
      <BackgroundTerminalMenu
        apps={fixture}
        stateOf={(id) =>
          id === "t1" ? ({ kind: "running" } as TermState) : ({ kind: "starting" } as TermState)
        }
        onStart={onStart}
        onRestore={onRestore}
        variant="footer"
        workspaceId="a1"
      />,
    );
    const menu = await openMenu(
      screen.getByRole("button", { name: "Background (1) in this workspace" }),
    );
    await userEvent.click(within(menu).getByRole("menuitem", { name: "api — Working" }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith("a1", "t1");
    expect(onRestore).not.toHaveBeenCalled();
    expect(fixture[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "tab"],
    ]);
  });

  it("R2: every row in both variants opens a submenu with Move to tab, and moving one app leaves the others listed once", async () => {
    const fixture: AppDef[] = [
      {
        id: "a1",
        name: "Shop",
        root: "E:\\shop",
        terminals: [T("t1", "api", "fab"), T("t5", "cache", "fab")],
      },
    ];
    const stopped = (): TermState => ({ kind: "stopped" });

    for (const variant of ["fab", "footer"] as const) {
      const onStart = vi.fn();
      const onRestore = vi.fn();
      const { unmount } = render(
        <BackgroundTerminalMenu
          apps={fixture}
          {...(variant === "footer" ? { workspaceId: "a1" } : {})}
          stateOf={stopped}
          onStart={onStart}
          onRestore={onRestore}
          variant={variant}
        />,
      );
      const triggerName =
        variant === "fab"
          ? "Background terminals (2)"
          : "Background (2) in this workspace";
      for (const rowName of ["api — Stopped", "cache — Stopped"]) {
        const menu = await openMenu(screen.getByRole("button", { name: triggerName }));
        await userEvent.click(within(menu).getByRole("menuitem", { name: rowName }));
        expect(await screen.findByRole("menuitem", { name: "Move to tab" })).toBeInTheDocument();
        await userEvent.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      }

      const menu = await openMenu(screen.getByRole("button", { name: triggerName }));
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.getAttribute("aria-label")),
      ).toEqual(["api — Stopped", "cache — Stopped"]);
      await userEvent.click(within(menu).getByRole("menuitem", { name: "api — Stopped" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Move to tab" }));
      expect(onRestore).toHaveBeenCalledTimes(1);
      expect(onRestore).toHaveBeenCalledWith("a1", "t1");
      unmount();
    }
  });

  it("R1/R3: pressing Enter or Space on a row starts it in both variants without opening the submenu", async () => {
    for (const variant of ["fab", "footer"] as const) {
      const onStart = vi.fn();
      const onRestore = vi.fn();
      const { unmount } = render(
        <BackgroundTerminalMenu
          apps={apps()}
          {...(variant === "footer" ? { workspaceId: "a1" } : {})}
          stateOf={stateOf}
          onStart={onStart}
          onRestore={onRestore}
          variant={variant}
        />,
      );
      const triggerName =
        variant === "fab"
          ? "Background terminals (2)"
          : "Background (1) in this workspace";
      const menu = await openMenu(screen.getByRole("button", { name: triggerName }));
      const rowName = variant === "fab" ? "api — Shop — Working" : "api — Working";
      const row = within(menu).getByRole("menuitem", { name: rowName });
      await act(async () => {
        row.focus();
      });

      await userEvent.keyboard("{Enter}");
      expect(onStart).toHaveBeenCalledTimes(1);
      expect(onStart).toHaveBeenCalledWith("a1", "t1");
      expect(onRestore).not.toHaveBeenCalled();
      expect(screen.queryByRole("menuitem", { name: "Move to tab" })).toBeNull();

      await userEvent.keyboard(" ");
      expect(onStart).toHaveBeenCalledTimes(2);
      expect(onStart).toHaveBeenLastCalledWith("a1", "t1");
      expect(onRestore).not.toHaveBeenCalled();
      expect(screen.queryByRole("menuitem", { name: "Move to tab" })).toBeNull();
      unmount();
    }
  });

  it("R3: a long terminal name keeps its full accessible name and title while the row truncates in CSS", async () => {
    const longName = "extremely-long-background-terminal-name-that-must-not-widen-the-menu-beyond-the-window";
    const narrow: AppDef[] = [
      { id: "a1", name: "Shop", root: "E:\\shop", terminals: [T("t1", longName, "fab")] },
    ];
    renderFab({ apps: narrow });
    const menu = await openMenu(screen.getByRole("button", { name: "Background terminals (1)" }));
    const item = within(menu).getByRole("menuitem", { name: `${longName} — Working` });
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
      <BackgroundTerminalMenu
        apps={apps()}
        stateOf={stateOf}
        onStart={vi.fn()}
        onRestore={vi.fn()}
        variant="fab"
      />,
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

describe("BackgroundTerminalMenu: footer link status updates and scope (R8)", () => {
  it("R8: a state change while the menu is open updates the entry without closing it, restoring, stopping or altering placement", async () => {
    const onStart = vi.fn();
    const onRestore = vi.fn();
    const fixture = apps();
    const stopped = () => ({ kind: "stopped" }) as TermState;
    const running = (id: string): TermState =>
      id === "t1" ? { kind: "running" } : { kind: "stopped" };
    const { rerender } = render(
      <BackgroundTerminalMenu
        apps={fixture}
        workspaceId="a1"
        stateOf={stopped}
        onStart={onStart}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    const trigger = screen.getByRole("button", { name: "Background (1) in this workspace" });
    await openMenu(trigger);
    expect(within(screen.getByRole("menu", { name: "Background terminals" })).getByRole("img", { name: "Stopped" })).toBeInTheDocument();

    rerender(
      <BackgroundTerminalMenu
        apps={fixture}
        workspaceId="a1"
        stateOf={running}
        onStart={onStart}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    const menu = screen.getByRole("menu", { name: "Background terminals" });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "api",
    ]);
    expect(within(menu).getByRole("img", { name: "Working" })).toBeInTheDocument();
    expect(within(menu).queryByRole("img", { name: "Stopped" })).toBeNull();
    expect(onRestore).not.toHaveBeenCalled();
    expect(fixture[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "tab"],
    ]);
    expect(trigger).toBeInTheDocument();
  });

  it("R8: a workspace with no background terminals has no footer link even when another workspace has some", () => {
    const noFab: AppDef[] = [
      { ...apps()[0], terminals: [T("t2", "web", "tab")] },
      apps()[1],
    ];
    const { container } = render(
      <BackgroundTerminalMenu
        apps={noFab}
        workspaceId="a1"
        stateOf={stateOf}
        onStart={vi.fn()}
        onRestore={vi.fn()}
        variant="footer"
      />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("BackgroundTerminalMenu: semantic status icons in both menus (R9, A1)", () => {
  it("R9: each entry shows Error, Working, Finished or Stopped from its live state and updates while open without restoring or changing placement", async () => {
    const fixture: AppDef[] = [
      {
        id: "a1",
        name: "Shop",
        root: "E:\\shop",
        terminals: [
          T("t1", "api", "fab"),
          T("t2", "web", "fab"),
          T("t3", "db", "fab"),
          T("t4", "cache", "fab"),
        ],
      },
    ];
    const onStart = vi.fn();
    const onRestore = vi.fn();
    const initial = (id: string): TermState => {
      if (id === "t1") return { kind: "failedToStart", reason: "no shell" };
      if (id === "t2") return { kind: "running" };
      if (id === "t3") return { kind: "exited", code: 0 };
      return { kind: "stopped" };
    };
    const { rerender } = render(
      <BackgroundTerminalMenu
        apps={fixture}
        stateOf={initial}
        onStart={onStart}
        onRestore={onRestore}
        variant="fab"
      />,
    );
    const trigger = screen.getByRole("button", { name: "Background terminals (4)" });
    const menu = await openMenu(trigger);
    const item = (name: string) => within(menu).getByRole("menuitem", { name });
    expect(within(item("api — Error")).getByRole("img", { name: "Error" })).toHaveAttribute(
      "data-status",
      "error",
    );
    expect(within(item("web — Working")).getByRole("img", { name: "Working" })).toHaveAttribute(
      "data-status",
      "working",
    );
    expect(within(item("db — Finished")).getByRole("img", { name: "Finished" })).toHaveAttribute(
      "data-status",
      "finished",
    );
    expect(within(item("cache — Stopped")).getByRole("img", { name: "Stopped" })).toHaveAttribute(
      "data-status",
      "stopped",
    );

    // Live state changes refresh the icons in place without closing the menu or touching shells.
    const next = (id: string): TermState => {
      if (id === "t1") return { kind: "stopped" };
      if (id === "t2") return { kind: "detached" };
      if (id === "t3") return { kind: "exited", code: 2 };
      return { kind: "running" };
    };
    rerender(
      <BackgroundTerminalMenu
        apps={fixture}
        stateOf={next}
        onStart={onStart}
        onRestore={onRestore}
        variant="fab"
      />,
    );
    expect(screen.getByRole("menu", { name: "Background terminals" })).toBeInTheDocument();
    expect(within(item("api — Stopped")).getByRole("img", { name: "Stopped" })).toBeInTheDocument();
    expect(within(item("web — Working")).getByRole("img", { name: "Working" })).toBeInTheDocument();
    expect(within(item("db — Error")).getByRole("img", { name: "Error" })).toBeInTheDocument();
    expect(within(item("cache — Working")).getByRole("img", { name: "Working" })).toBeInTheDocument();
    expect(onRestore).not.toHaveBeenCalled();
    expect(fixture[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "fab"],
      ["t3", "fab"],
      ["t4", "fab"],
    ]);
  });

  it("R9/A1: a pending prompt mark shows Requires user input only while that terminal is running and clears back to its process status", async () => {
    const fixture = apps();
    const onStart = vi.fn();
    const onRestore = vi.fn();
    const running = (id: string): TermState =>
      id === "t1" ? { kind: "running" } : { kind: "stopped" };
    const { rerender } = render(
      <BackgroundTerminalMenu
        apps={fixture}
        workspaceId="a1"
        stateOf={running}
        pendingInputIds={new Set(["t1"])}
        onStart={onStart}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    const menu = await openMenu(
      screen.getByRole("button", { name: "Background (1) in this workspace" }),
    );
    expect(within(menu).getByRole("img", { name: "Requires user input" })).toHaveAttribute(
      "data-status",
      "input",
    );
    expect(within(menu).getByRole("menuitem", { name: "api — Requires user input" })).toHaveAttribute(
      "title",
      expect.stringContaining("Requires user input"),
    );

    // Answering or dismissing the prompt clears the mark and returns to the process status.
    rerender(
      <BackgroundTerminalMenu
        apps={fixture}
        workspaceId="a1"
        stateOf={running}
        pendingInputIds={new Set()}
        onStart={onStart}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    expect(within(menu).queryByRole("img", { name: "Requires user input" })).toBeNull();
    expect(within(menu).getByRole("img", { name: "Working" })).toBeInTheDocument();

    // A mark left on a stopped terminal shows the process status, never Requires user input.
    rerender(
      <BackgroundTerminalMenu
        apps={fixture}
        workspaceId="a1"
        stateOf={() => ({ kind: "stopped" })}
        pendingInputIds={new Set(["t1"])}
        onStart={onStart}
        onRestore={onRestore}
        variant="footer"
      />,
    );
    expect(within(menu).queryByRole("img", { name: "Requires user input" })).toBeNull();
    expect(within(menu).getByRole("img", { name: "Stopped" })).toBeInTheDocument();
    expect(onRestore).not.toHaveBeenCalled();
    expect(fixture[0].terminals.map((t) => [t.id, t.placement])).toEqual([
      ["t1", "fab"],
      ["t2", "tab"],
    ]);
  });

  it("R9/A1: the FAB menu also shows Requires user input for a running terminal with a pending prompt", async () => {
    const fixture = apps();
    const onStart = vi.fn();
    const onRestore = vi.fn();
    render(
      <BackgroundTerminalMenu
        apps={fixture}
        stateOf={(id) => (id === "t1" ? { kind: "running" } : { kind: "stopped" })}
        pendingInputIds={new Set(["t1"])}
        onStart={onStart}
        onRestore={onRestore}
        variant="fab"
      />,
    );
    const menu = await openMenu(screen.getByRole("button", { name: "Background terminals (2)" }));
    const apiItem = within(menu).getByRole("menuitem", {
      name: "api — Shop — Requires user input",
    });
    const docsItem = within(menu).getByRole("menuitem", { name: "mkdocs — Docs — Stopped" });
    expect(within(apiItem).getByRole("img", { name: "Requires user input" })).toBeInTheDocument();
    expect(within(docsItem).getByRole("img", { name: "Stopped" })).toBeInTheDocument();
    expect(onRestore).not.toHaveBeenCalled();
  });

  it("R9: a terminal whose process status is unknown shows Stopped and never Working or Requires user input", async () => {
    const fixture = [{ ...apps()[0], terminals: [T("t1", "api", "fab")] }];
    const unknown = () => ({ kind: "not-reported" }) as unknown as TermState;
    render(
      <BackgroundTerminalMenu
        apps={fixture}
        stateOf={unknown}
        onStart={vi.fn()}
        onRestore={vi.fn()}
        variant="fab"
      />,
    );
    const menu = await openMenu(screen.getByRole("button", { name: "Background terminals (1)" }));
    expect(within(menu).getByRole("img", { name: "Stopped" })).toBeInTheDocument();
    expect(within(menu).queryByRole("img", { name: "Working" })).toBeNull();
    expect(within(menu).queryByRole("img", { name: "Requires user input" })).toBeNull();
  });
});

describe("BackgroundTerminalMenu: scale, status updates and privacy (R16, R17)", () => {
  const manyFab = (count: number, nameOf: (i: number) => string = (i) => `bg-${i}`): AppDef[] => [
    {
      id: "a1",
      name: "Shop",
      root: "E:\\shop",
      terminals: Array.from({ length: count }, (_, i) => T(`t${i}`, nameOf(i), "fab")),
    },
  ];
  const stopped = (): TermState => ({ kind: "stopped" });

  it("R17: the FAB and footer menus list 100 background terminals in a bounded scrollable menu", async () => {
    const fixture = manyFab(100);
    const { unmount } = render(
      <BackgroundTerminalMenu
        apps={fixture}
        stateOf={stopped}
        onStart={vi.fn()}
        onRestore={vi.fn()}
        variant="fab"
      />,
    );
    let menu = await openMenu(screen.getByRole("button", { name: "Background terminals (100)" }));
    let items = within(menu).getAllByRole("menuitem");
    expect(items).toHaveLength(100);
    expect(items[0]).toHaveAccessibleName("bg-0 — Stopped");
    expect(items[99]).toHaveAccessibleName("bg-99 — Stopped");
    unmount();

    render(
      <BackgroundTerminalMenu
        apps={fixture}
        workspaceId="a1"
        stateOf={stopped}
        onStart={vi.fn()}
        onRestore={vi.fn()}
        variant="footer"
      />,
    );
    menu = await openMenu(screen.getByRole("button", { name: "Background (100) in this workspace" }));
    items = within(menu).getAllByRole("menuitem");
    expect(items).toHaveLength(100);
    expect(within(menu).getAllByRole("img", { name: "Stopped" })).toHaveLength(100);

    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(
      `${cwd}/src/features/terminals/BackgroundTerminalMenu.module.css`,
      "utf8",
    );
    const menuRule = /\.menu\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(menuRule).toMatch(/overflow-y:\s*auto/);
    expect(menuRule).toMatch(/max-height:\s*min\([^;]*--radix-dropdown-menu-content-available-height/);
  });

  it("R17: a very long terminal name in a 100-entry menu is truncated visually while the full name stays available to assistive technology", async () => {
    const longName = `background-${"x".repeat(120)}-terminal`;
    const fixture = manyFab(100, (i) => (i === 7 ? longName : `bg-${i}`));
    render(
      <BackgroundTerminalMenu
        apps={fixture}
        stateOf={stopped}
        onStart={vi.fn()}
        onRestore={vi.fn()}
        variant="fab"
      />,
    );
    const menu = await openMenu(screen.getByRole("button", { name: "Background terminals (100)" }));
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(100);
    const longItem = within(menu).getByRole("menuitem", { name: `${longName} — Stopped` });
    expect(longItem).toHaveAttribute("title", `${longName} — Stopped`);
    expect(longItem.querySelector("span:last-child")).toHaveTextContent(longName);

    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(
      `${cwd}/src/features/terminals/BackgroundTerminalMenu.module.css`,
      "utf8",
    );
    const itemName = /\.itemName\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(itemName).toMatch(/overflow:\s*hidden/);
    expect(itemName).toMatch(/text-overflow:\s*ellipsis/);
    expect(itemName).toMatch(/white-space:\s*nowrap/);
  });

  it("R17: a status change for one background terminal updates its icon without redoing the other 99 entries or polling", async () => {
    const reads = new Map<string, number>();
    const makeState = (id: string, kind: "stopped" | "running"): TermState =>
      ({
        get kind() {
          reads.set(id, (reads.get(id) ?? 0) + 1);
          return kind;
        },
      }) as TermState;
    const fixture = manyFab(100);
    const terminals = fixture[0].terminals;
    const initial: Record<string, TermState> = Object.fromEntries(
      terminals.map((t) => [t.id, makeState(t.id, "stopped")]),
    );
    const stateOf = vi.fn((id: string) => initial[id]);
    const onStart = vi.fn();
    const onRestore = vi.fn();
    const { rerender } = render(
      <BackgroundTerminalMenu
        apps={fixture}
        stateOf={stateOf}
        onStart={onStart}
        onRestore={onRestore}
        variant="fab"
      />,
    );
    const menu = await openMenu(screen.getByRole("button", { name: "Background terminals (100)" }));
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(100);
    expect(reads.size).toBe(100);
    for (const t of terminals) expect(reads.get(t.id)).toBe(1);
    const callsAfterOpen = stateOf.mock.calls.length;
    const readsSnapshot = new Map(reads);

    // Nothing polls the terminal states while the menu sits open.
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(reads).toEqual(readsSnapshot);
    expect(stateOf).toHaveBeenCalledTimes(callsAfterOpen);

    // One terminal's state object changes: only that entry recomputes its status and icon.
    const next: Record<string, TermState> = { ...initial, t42: makeState("t42", "running") };
    const nextStateOf = vi.fn((id: string) => next[id]);
    rerender(
      <BackgroundTerminalMenu
        apps={fixture}
        stateOf={nextStateOf}
        onStart={onStart}
        onRestore={onRestore}
        variant="fab"
      />,
    );
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(100);
    expect(within(menu).getByRole("menuitem", { name: "bg-42 — Working" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "bg-0 — Stopped" })).toBeInTheDocument();
    expect(reads.get("t42")).toBe(2);
    for (const t of terminals) {
      if (t.id === "t42") continue;
      expect(reads.get(t.id)).toBe(1);
    }
    expect(onRestore).not.toHaveBeenCalled();
    expect(fixture[0].terminals.every((t) => t.placement === "fab")).toBe(true);
  });

  it("R16: FAB terminal names and status stay in the window, never storage, logs or the network", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const logs = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    try {
      render(
        <BackgroundTerminalMenu
          apps={manyFab(100)}
          stateOf={(id) => (id === "t3" ? { kind: "running" } : { kind: "stopped" })}
          onStart={vi.fn()}
          onRestore={vi.fn()}
          variant="fab"
        />,
      );
      const menu = await openMenu(screen.getByRole("button", { name: "Background terminals (100)" }));
      expect(within(menu).getByRole("menuitem", { name: "bg-3 — Working" })).toBeInTheDocument();
      expect(within(menu).getByText("bg-3")).toBeInTheDocument();
      expect(document.body.textContent).toContain("bg-99");
      expect(setItem).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      for (const log of logs) expect(log).not.toHaveBeenCalled();
    } finally {
      setItem.mockRestore();
      vi.unstubAllGlobals();
      for (const log of logs) log.mockRestore();
    }
  });
});
