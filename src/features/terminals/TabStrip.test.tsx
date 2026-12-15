import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AppDef, TermState } from "../../state/model";
import { BROWSER_TAB_LABEL, browserTabId } from "../browser/browserTab";
import { TabStrip } from "./TabStrip";

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const workspace: AppDef = { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "api")] };
const stopped = { kind: "stopped" } as TermState;

const base = (over: Partial<React.ComponentProps<typeof TabStrip>> = {}) => (
  <TabStrip
    workspace={workspace}
    selectedTerminalId="t1"
    stateOf={() => stopped}
    onSelect={vi.fn()}
    onStart={vi.fn()}
    onStop={vi.fn()}
    onRestart={vi.fn()}
    {...over}
  />
);

const editorActions = (
  <>
    <button>Save</button>
    <button>Save as…</button>
    <button>Raw</button>
    <button>Preview</button>
  </>
);

describe("TabStrip: the action slot follows the tab in front (R11)", () => {
  it("R11: an editor tab shows the editor actions and no Start/Stop/Restart", () => {
    render(base({ editors: [{ id: "e1", title: "a.ts", dirty: false }], activeTabId: "e1", editorActions }));

    const actions = screen.getByRole("toolbar", { name: "Editor actions" });
    expect(actions).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save as…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Raw" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview" })).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: /Start/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Restart/ })).toBeNull();
  });

  it("R11: a terminal tab keeps Start/Stop/Restart and shows no editor actions", () => {
    render(
      base({
        editors: [{ id: "e1", title: "a.ts", dirty: false }],
        activeTabId: "t1",
        selectedTerminalId: "t1",
        editorActions,
      }),
    );

    expect(screen.getByRole("button", { name: /Start/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Stop/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Restart/ })).toBeInTheDocument();
    expect(screen.queryByRole("toolbar", { name: "Editor actions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save as…" })).toBeNull();
  });

  it("R11: switching back to the terminal tab restores its controls", () => {
    const editors = [{ id: "e1", title: "a.ts", dirty: false }];
    const { rerender } = render(base({ editors, activeTabId: "e1", editorActions }));
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();

    rerender(base({ editors, activeTabId: "t1", editorActions }));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.getByRole("button", { name: /Start/ })).toBeInTheDocument();

    rerender(base({ editors, activeTabId: "e1", editorActions }));
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Start/ })).toBeNull();
  });
});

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

  it("R1/A1: hidden terminal ids are filtered from the strip and an omitted Console id removes the Console tab", () => {
    render(base({ hiddenTerminalIds: ["t1"], consoleTabId: undefined }));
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
        onStart={vi.fn()}
        onStop={vi.fn()}
        onRestart={vi.fn()}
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
    expect(screen.getByRole("button", { name: /Start/ })).toBeEnabled();
  });

  it("R1: while the Browser tab is in front the terminal actions are disabled", () => {
    const running = { kind: "running" } as TermState;
    render(
      base({
        stateOf: () => running,
        browserTabId: browserTabId("a1"),
        activeTabId: browserTabId("a1"),
      }),
    );
    expect(screen.getByRole("button", { name: /Stop/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Restart/ })).toBeDisabled();
  });
});
