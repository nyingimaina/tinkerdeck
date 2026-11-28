import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AppDef, TermState } from "../../state/model";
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
