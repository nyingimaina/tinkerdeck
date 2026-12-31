// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AppDef, TermState, TerminalDef } from "../../state/model";
import { BROWSER_TAB_LABEL, browserTabId } from "../browser/browserTab";
import { GIT_TAB_LABEL, gitTabId } from "../git/gitTab";
import { TabStrip } from "./TabStrip";

const T = (id: string, name: string, extra: Partial<TerminalDef> = {}): TerminalDef => ({
  id,
  name,
  cwd: ".",
  command: "",
  env: {},
  ...extra,
});
const workspace: AppDef = { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] };
const stopped = { kind: "stopped" } as TermState;

const base = (over: Partial<React.ComponentProps<typeof TabStrip>> = {}) => (
  <TabStrip
    workspace={workspace}
    selectedTerminalId="t1"
    stateOf={() => stopped}
    onSelect={vi.fn()}
    {...over}
  />
);

describe("TabStrip: tab items today (A6)", () => {
  it("A6: a workspace's tabs stay terminals, then Console, then editors, in that order", () => {
    render(
      base({
        consoleTabId: "console:a1",
        editors: [{ id: "e1", title: "a.ts", dirty: false }],
        activeTabId: "t1",
      }),
    );

    const names = screen.getAllByRole("tab").map((tab) => tab.textContent ?? "");
    expect(names).toHaveLength(3);
    expect(names[0]).toContain("api");
    expect(names[1]).toContain("Console");
    expect(names[2]).toContain("a.ts");
  });
});

describe("TabStrip: session-close controls and hidden tabs (R1, R2, R5, A1)", () => {
  it("R2: terminal, Console and editor tabs share the same drawn close control without selecting the tab", async () => {
    const onSelect = vi.fn();
    const onCloseTerminal = vi.fn();
    const onCloseConsole = vi.fn();
    const onCloseEditor = vi.fn();
    render(
      base({
        consoleTabId: "console:a1",
        editors: [{ id: "e1", title: "a.ts", dirty: false }],
        activeTabId: "t1",
        onSelect,
        onCloseTerminal,
        onCloseConsole,
        onCloseEditor,
      }),
    );

    for (const name of ["Close api", "Close Console", "Close a.ts"]) {
      const button = screen.getByRole("button", { name });
      expect(button.querySelector("svg path")).not.toBeNull();
      expect(button).not.toHaveTextContent("×");
      expect(button).toHaveClass(/close/);
    }

    await userEvent.click(screen.getByRole("button", { name: "Close api" }));
    await userEvent.click(screen.getByRole("button", { name: "Close Console" }));
    await userEvent.click(screen.getByRole("button", { name: "Close a.ts" }));
    expect(onCloseTerminal).toHaveBeenCalledWith("t1");
    expect(onCloseConsole).toHaveBeenCalledTimes(1);
    expect(onCloseEditor).toHaveBeenCalledWith("e1");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("R1/A1: a FAB-placed terminal is filtered from the strip and an omitted Console id removes the Console tab", () => {
    render(
      base({
        workspace: { ...workspace, terminals: [T("t1", "api", { placement: "fab" })] },
        consoleTabId: undefined,
      }),
    );
    expect(screen.queryByRole("tab", { name: /api/ })).toBeNull();
    expect(screen.queryByRole("tab", { name: /Console/ })).toBeNull();
  });
});

describe("TabStrip: the workspace Browser tab (R1, R5)", () => {
  it("R1: a workspace with no terminals still shows its Browser tab", () => {
    const empty: AppDef = { id: "a2", name: "Empty", root: "E:\\e", terminals: [] };
    render(
      <TabStrip
        workspace={empty}
        selectedTerminalId={null}
        stateOf={() => stopped}
        onSelect={vi.fn()}
        browserTabId={browserTabId("a2")}
        activeTabId={browserTabId("a2")}
      />,
    );

    expect(screen.getByRole("tab", { name: BROWSER_TAB_LABEL })).toBeInTheDocument();
  });

  it("R1: the Browser tab sits beside the terminals, Console and editor tabs", () => {
    render(
      base({
        consoleTabId: "console:a1",
        editors: [{ id: "e1", title: "a.ts", dirty: false }],
        browserTabId: browserTabId("a1"),
        activeTabId: "t1",
      }),
    );

    const names = screen.getAllByRole("tab").map((tab) => tab.textContent ?? "");
    expect(names).toHaveLength(4);
    expect(names[0]).toContain("api");
    expect(names[1]).toContain("Console");
    expect(names[2]).toContain("a.ts");
    expect(names[3]).toContain(BROWSER_TAB_LABEL);
  });

  it("R5: selecting the Browser tab reports its stable id", async () => {
    const onSelect = vi.fn();
    render(base({ browserTabId: browserTabId("a1"), activeTabId: "t1", onSelect }));

    await userEvent.click(screen.getByRole("tab", { name: BROWSER_TAB_LABEL }));
    expect(onSelect).toHaveBeenCalledWith(browserTabId("a1"));
  });

  it("A6: a strip with no Browser tab id keeps exactly the tabs it had before", () => {
    render(base({ activeTabId: "t1" }));
    expect(screen.queryByRole("tab", { name: BROWSER_TAB_LABEL })).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(1);
  });
});

describe("TabStrip: no leftover action row (R2)", () => {
  it("R2: the strip renders only tabs, with no action slot or wrapper row below them", () => {
    const { container } = render(
      base({
        consoleTabId: "console:a1",
        editors: [{ id: "e1", title: "a.ts", dirty: false }],
        activeTabId: "t1",
      }),
    );

    const strip = container.firstElementChild as HTMLElement;
    expect(strip.children).toHaveLength(1);
    expect(strip.firstElementChild?.className).toMatch(/tabs/);
    expect(screen.queryByRole("toolbar", { name: "Editor actions" })).toBeNull();
    for (const name of [/Start/, /Stop/, /Restart/, /Save/, /Raw/, /Preview/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("R2: the strip stylesheet keeps no action row or extra vertical spacing, so its height is only the tabs row", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/terminals/TabStrip.module.css`, "utf8");
    expect(css).not.toMatch(/\.actions\b/);
    expect(css).not.toMatch(/\.editorActions\b/);
    const strip = /\.strip\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(strip).not.toMatch(/flex-wrap/);
    expect(strip).not.toMatch(/padding-bottom/);
    expect(strip).toMatch(/padding:\s*8px 12px 0\s*;/);
    const tabs = /\.tabs\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(tabs).not.toMatch(/padding|margin-top|margin-bottom/);
  });
});

describe("TabStrip: the workspace Git tab (R2, R3)", () => {
  it("R3: shows the workspace's single Git tab when open, selects it by its stable id, and hides it when closed", async () => {
    const id = gitTabId("a1");
    const onSelect = vi.fn();
    const { rerender } = render(base({ gitTabId: id, activeTabId: id, onSelect }));

    const git = screen.getByRole("tab", { name: GIT_TAB_LABEL });
    expect(git).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tab", { name: GIT_TAB_LABEL })).toHaveLength(1);

    await userEvent.click(git);
    expect(onSelect).toHaveBeenCalledWith(id);

    rerender(base({ gitTabId: undefined, activeTabId: "t1" }));
    expect(screen.queryByRole("tab", { name: GIT_TAB_LABEL })).toBeNull();
  });

  it("R3: the Git tab sits beside terminals, Console, editors and Browser when all are open", () => {
    render(
      base({
        consoleTabId: "console:a1",
        editors: [{ id: "e1", title: "a.ts", dirty: false }],
        browserTabId: browserTabId("a1"),
        gitTabId: gitTabId("a1"),
        activeTabId: "t1",
      }),
    );
    const names = screen.getAllByRole("tab").map((tab) => tab.textContent ?? "");
    expect(names).toHaveLength(5);
    expect(names[0]).toContain("api");
    expect(names[1]).toContain("Console");
    expect(names[2]).toContain("a.ts");
    expect(names[3]).toContain(BROWSER_TAB_LABEL);
    expect(names[4]).toContain(GIT_TAB_LABEL);
  });


});

describe("TabStrip: supplied recency order and blank double-click (R6, R8)", () => {
  it("R6: renders every tab kind in the supplied order, ignoring stale ids and keeping unlisted tabs", () => {
    render(
      base({
        consoleTabId: "console:a1",
        editors: [{ id: "e1", title: "a.ts", dirty: false }],
        browserTabId: browserTabId("a1"),
        gitTabId: gitTabId("a1"),
        order: ["git:a1", "gone", "e1", "t1", "git:a1"],
        activeTabId: "t1",
      }),
    );
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent ?? "")).toEqual([
      expect.stringContaining(GIT_TAB_LABEL),
      expect.stringContaining("a.ts"),
      expect.stringContaining("api"),
      expect.stringContaining("Console"),
      expect.stringContaining(BROWSER_TAB_LABEL),
    ]);
  });

  it("R6: FAB-placed terminals are dropped from a supplied recency order without disturbing the remaining tabs", () => {
    const ws: AppDef = {
      id: "a1",
      name: "Qonsol",
      root: "E:\\q",
      terminals: [T("t1", "api"), T("t2", "worker", { placement: "fab" }), T("t3", "db")],
    };
    render(
      <TabStrip
        workspace={ws}
        selectedTerminalId="t3"
        stateOf={() => stopped}
        onSelect={vi.fn()}
        consoleTabId="console:a1"
        browserTabId={browserTabId("a1")}
        order={["t2", "browser:a1", "t3", "console:a1", "t1"]}
        activeTabId="t3"
      />,
    );
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent ?? "")).toEqual([
      expect.stringContaining(BROWSER_TAB_LABEL),
      expect.stringContaining("db"),
      expect.stringContaining("Console"),
      expect.stringContaining("api"),
    ]);
    expect(screen.queryByRole("tab", { name: /worker/ })).toBeNull();
  });

  it("R8: double-clicking blank strip space asks for the new-tab chooser, while tabs and buttons are ignored", async () => {
    const onNewTab = vi.fn();
    const { container } = render(
      base({
        onNewTab,
        editors: [{ id: "e1", title: "a.ts", dirty: false }],
      }),
    );
    const strip = container.firstElementChild as HTMLElement;

    await userEvent.dblClick(screen.getByRole("tab", { name: /api/ }));
    await userEvent.dblClick(screen.getByRole("button", { name: "Close api" }));
    await userEvent.dblClick(screen.getByRole("tab", { name: /a\.ts/ }));
    expect(onNewTab).not.toHaveBeenCalled();

    await userEvent.dblClick(strip);
    expect(onNewTab).toHaveBeenCalledTimes(1);
  });
});

describe("TabStrip: Quality tab (R1)", () => {
  it("R1: shows the one Quality tab only when open, selects it and closes it from the strip", async () => {
    const onSelect = vi.fn();
    const onCloseQuality = vi.fn();
    const { rerender } = render(base({ qualityTabId: "quality:a1", onSelect, onCloseQuality }));
    await userEvent.click(screen.getByRole("tab", { name: /Quality/ }));
    expect(onSelect).toHaveBeenCalledWith("quality:a1");
    await userEvent.click(screen.getByRole("button", { name: "Close Quality" }));
    expect(onCloseQuality).toHaveBeenCalledTimes(1);
    rerender(base());
    expect(screen.queryByRole("tab", { name: /Quality/ })).toBeNull();
  });
});
