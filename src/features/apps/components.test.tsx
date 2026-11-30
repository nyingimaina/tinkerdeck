// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { themeVars } from "../../themes/apply";
import { BUILTIN_THEMES } from "../../themes/builtin";
import { contrast } from "../../themes/colors";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { Banner } from "./Banner";
import { Dialog } from "./Dialog";
import { EditPane } from "./EditPane";
import { EmptyState } from "./EmptyState";
import { Sidebar } from "./Sidebar";
import { StatusDot } from "../terminals/StatusDot";
import { TabStrip } from "../terminals/TabStrip";
import type { AppDef, TermState } from "../../state/model";

vi.mock("../../api/tauri", () => ({
  pickFolder: vi.fn(async () => "E:\\picked"),
  api: {
    detectWorkspace: vi.fn(async () => []),
    suggestCommands: vi.fn(async () => []),
    listSubfolders: vi.fn(async () => []),
    dockerContainers: vi.fn(async () => []),
  },
}));

const T = (id: string, name: string) => ({ id, name, cwd: ".", command: "", env: {} });
const app: AppDef = { id: "a1", name: "Qonsol", root: "E:\\q", terminals: [T("t1", "db"), T("t2", "api"), T("t3", "web")] };
const st = (kind: TermState["kind"], extra: object = {}) => ({ kind, ...extra }) as TermState;

describe("StatusDot", () => {
  it("is not colour-only: exposes a label, a tick for success and a hollow ring for detached", () => {
    const { rerender } = render(<StatusDot state={st("exited", { code: 0 })} />);
    expect(screen.getByRole("img", { name: "Exited with code 0" })).toHaveTextContent("✓");
    rerender(<StatusDot state={st("detached")} />);
    expect(screen.getByRole("img").getAttribute("data-kind")).toBe("greenHollow");
    rerender(<StatusDot state={st("exited", { code: 3 })} />);
    expect(screen.getByRole("img", { name: "Exited with code 3" }).getAttribute("data-kind")).toBe("red");
  });

  it("R7: a workspace roll-up is labelled as a Workspace, never an App", () => {
    render(<StatusDot rollup="green" />);
    const dot = screen.getByRole("img");
    expect(dot).toHaveAttribute("aria-label", "Workspace status: green");
    expect(dot.getAttribute("aria-label")).not.toMatch(/App status|Project status/);
  });
});

describe("WorkspaceHeader", () => {
  const base = { workspace: app, onStartAll: vi.fn(), onStopAll: vi.fn(), onEdit: vi.fn() };

  it("shows Start all when nothing is up and calls the handler", async () => {
    const onStartAll = vi.fn();
    render(<WorkspaceHeader {...base} onStartAll={onStartAll} states={[st("stopped"), st("exited", { code: 0 })]} />);
    await userEvent.click(screen.getByRole("button", { name: /Start all/ }));
    expect(onStartAll).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: /Stop all/ })).toBeNull();
  });

  it("shows Stop all when at least one terminal is up (including detached)", async () => {
    const onStopAll = vi.fn();
    render(<WorkspaceHeader {...base} onStopAll={onStopAll} states={[st("detached"), st("stopped")]} />);
    await userEvent.click(screen.getByRole("button", { name: /Stop all/ }));
    expect(onStopAll).toHaveBeenCalledOnce();
  });

  it("disables Start all when the workspace has no terminals", () => {
    render(<WorkspaceHeader {...base} workspace={{ ...app, terminals: [] }} states={[]} />);
    expect(screen.getByRole("button", { name: /Start all/ })).toBeDisabled();
  });

  it("R7: the header shows the workspace name unchanged and edits it as a workspace", () => {
    render(<WorkspaceHeader {...base} workspace={{ ...app, name: "Shop App Project" }} states={[st("stopped")]} />);
    expect(screen.getByRole("heading", { name: "Shop App Project", level: 2 })).toBeInTheDocument();
    const edit = screen.getByRole("button", { name: "Edit Shop App Project" });
    expect(edit).toHaveAttribute("title", "Edit this workspace");
  });
});

describe("Sidebar", () => {
  const stateOf = (id: string) => (id === "t1" ? st("detached") : id === "t2" ? st("running") : st("running"));

  it("lists apps and terminals with a roll-up dot and selects on click", async () => {
    const onSelectTerminal = vi.fn();
    render(
      <Sidebar
        apps={[app]}
        selectedAppId="a1"
        selectedTerminalId="t1"
        stateOf={stateOf}
        onSelectApp={vi.fn()}
        onSelectTerminal={onSelectTerminal}
      />,
    );
    expect(screen.getByRole("img", { name: "Workspace status: green" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /api/ }));
    expect(onSelectTerminal).toHaveBeenCalledWith("a1", "t2");
  });

  it("collapses an app", async () => {
    render(
      <Sidebar apps={[app]} selectedAppId="a1" selectedTerminalId="t1" stateOf={() => st("stopped")} onSelectApp={vi.fn()} onSelectTerminal={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Collapse Qonsol" }));
    expect(screen.queryByRole("button", { name: /api/ })).toBeNull();
  });

  it("R11: the app status dot counts only executable terminals", () => {
    const mixed: AppDef = { ...app, terminals: [{ ...T("t1", "db"), executable: false }, T("t2", "api")] };
    render(
      <Sidebar
        apps={[mixed]}
        selectedAppId="a1"
        selectedTerminalId="t2"
        stateOf={(id) => (id === "t1" ? st("running") : st("stopped"))}
        onSelectApp={vi.fn()}
        onSelectTerminal={vi.fn()}
      />,
    );
    // Only the non-executable "db" is running, so bulk start/stop sees a stopped app.
    expect(screen.getByRole("img", { name: "Workspace status: grey" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Workspace status: green" })).toBeNull();
  });
});

describe("TabStrip", () => {
  const props = (state: TermState) => ({
    workspace: app,
    selectedTerminalId: "t1",
    stateOf: () => state,
    onSelect: vi.fn(),
    onStart: vi.fn(),
    onStop: vi.fn(),
    onRestart: vi.fn(),
  });

  it("only shows the app's terminals as tabs and marks the selected one", () => {
    render(<TabStrip {...props(st("stopped"))} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["db", "api", "web"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  });

  it.each([
    ["stopped", { start: true, stop: false, restart: true }],
    ["running", { start: false, stop: true, restart: true }],
    ["detached", { start: false, stop: true, restart: true }],
    ["stopping", { start: false, stop: false, restart: false }],
    ["exited", { start: true, stop: false, restart: true }],
  ])("enables only allowed actions in %s and never hides a button", (kind, want) => {
    render(<TabStrip {...props(st(kind as TermState["kind"], kind === "exited" ? { code: 0 } : {}))} />);
    expect(screen.getByRole("button", { name: /Start/ }).hasAttribute("disabled")).toBe(!want.start);
    expect(screen.getByRole("button", { name: /Stop/ }).hasAttribute("disabled")).toBe(!want.stop);
    expect(screen.getByRole("button", { name: /Restart/ }).hasAttribute("disabled")).toBe(!want.restart);
  });

  it("R11: a terminal marked non-executable keeps its own start, stop and restart controls", () => {
    const mixed: AppDef = { ...app, terminals: [{ ...T("t1", "db"), executable: false }, T("t2", "api")] };
    render(<TabStrip {...props(st("stopped"))} workspace={mixed} />);
    expect(screen.getByRole("tab", { name: /db/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /Start/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Stop/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Restart/ })).toBeEnabled();
  });
});

describe("TabStrip: editor tabs live in the one workspace strip (R1, R4, R5)", () => {
  const editors = [
    { id: "e1", title: "a.ts", dirty: false },
    { id: "e2", title: "b.ts", dirty: true },
  ];
  const setup = (over: Partial<React.ComponentProps<typeof TabStrip>> = {}) => {
    const onSelect = vi.fn();
    const onCloseEditor = vi.fn();
    render(
      <TabStrip
        workspace={app}
        selectedTerminalId="t1"
        stateOf={() => st("stopped")}
        onSelect={onSelect}
        onStart={vi.fn()}
        onStop={vi.fn()}
        onRestart={vi.fn()}
        onCloseEditor={onCloseEditor}
        {...over}
      />,
    );
    return { onSelect, onCloseEditor };
  };

  it("R1/R4: shows editor tabs beside the terminals with exactly one selected, a dirty mark and a close control", async () => {
    const { onSelect, onCloseEditor } = setup({ editors, activeTabId: "e2" });
    expect(screen.getByRole("tab", { name: /db/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /api/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /web/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /a\.ts/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /b\.ts/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByLabelText("unsaved changes kept")).toHaveLength(1);

    await userEvent.click(screen.getByRole("tab", { name: /a\.ts/ }));
    expect(onSelect).toHaveBeenCalledWith("e1");

    await userEvent.click(screen.getByLabelText("Close b.ts"));
    expect(onCloseEditor).toHaveBeenCalledWith("e2");
    expect(onSelect).toHaveBeenCalledTimes(1); // closing a tab did not also select it
  });

  it("R1: the terminal actions are disabled while an editor tab is selected", () => {
    setup({ editors, activeTabId: "e1" });
    expect(screen.getByRole("button", { name: /Start/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Stop/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Restart/ })).toBeDisabled();
  });

  it("R5: the strip has no vertical owner pane and no group headings", () => {
    setup({ editors, activeTabId: "e1" });
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.queryByRole("tablist", { name: "Open editors" })).toBeNull();
    expect(screen.getAllByRole("tablist")).toHaveLength(1);
  });
});

describe("EmptyState / Banner / Dialog", () => {
  it("empty state offers its action", async () => {
    const onClick = vi.fn();
    render(<EmptyState title="No apps yet." buttonLabel="Add your first app" onClick={onClick} />);
    await userEvent.click(screen.getByRole("button", { name: "Add your first app" }));
    expect(onClick).toHaveBeenCalled();
  });

  it("banner renders actions", async () => {
    const onClick = vi.fn();
    render(<Banner kind="error" actions={[{ label: "Open folder", onClick }]}>Could not read</Banner>);
    await userEvent.click(screen.getByRole("button", { name: "Open folder" }));
    expect(onClick).toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not read");
  });

  it("A4: dialog focuses the first (default) action, exposes one named dialog and runs each action", async () => {
    const stop = vi.fn();
    const keep = vi.fn();
    render(
      <Dialog title="Quit?" actions={[{ label: "Stop and quit", onClick: stop }, { label: "Keep running", onClick: keep }]}>
        2 terminals are running.
      </Dialog>,
    );
    expect(screen.getByRole("button", { name: "Stop and quit" })).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Quit?" })).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Keep running" }));
    expect(keep).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
  });

  it("R8/A3: dialog is a side pane whose named close control runs the last (cancel) action", async () => {
    const stop = vi.fn();
    const cancel = vi.fn();
    render(
      <Dialog title="Quit?" actions={[{ label: "Stop and quit", onClick: stop }, { label: "Cancel", onClick: cancel }]}>
        2 terminals are running.
      </Dialog>,
    );
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_sidePane"]')).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close Quit?" }));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
  });

  it("R8/A3: Escape dismisses the side pane through the cancel action", async () => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    render(
      <Dialog title="Delete Qonsol?" actions={[{ label: "Delete", onClick: confirm }, { label: "Cancel", onClick: cancel }]}>
        This removes the app.
      </Dialog>,
    );
    await userEvent.keyboard("{Escape}");
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("R8/A3: a dialog with no actions keeps its content and offers no close path at all", async () => {
    render(
      <Dialog title="Update to 1.3.0" actions={[]}>
        Downloading. 50%
      </Dialog>,
    );
    expect(screen.getByText("Downloading. 50%")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Update to 1.3.0" })).toBeInTheDocument();
  });

  it("R8: a confirmation dialog keeps its title, body and action words in the pane", () => {
    render(
      <Dialog title="Delete Qonsol?" actions={[{ label: "Delete", kind: "danger", onClick: vi.fn() }, { label: "Cancel", onClick: vi.fn() }]}>
        This removes the app and its terminals.
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog", { name: "Delete Qonsol?" });
    expect(dialog).toHaveTextContent("This removes the app and its terminals.");
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
});

// The window's test renderer paints no CSS (vite.config.ts sets test.css false), so the visual
// rules are checked by reading the stylesheets raw, the same way CommandPalette.styles.test.ts does.
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const readCss = (path: string) => readFileSync(`${cwd}/${path}`, "utf8");
const dialogCss = readCss("src/features/apps/Dialog.module.css");
const globalCss = readCss("src/styles/global.css");
const escapeSelector = (selector: string) => selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cssRule = (source: string, selector: string): string =>
  new RegExp(`${escapeSelector(selector)}\\s*\\{([^}]*)\\}`).exec(source)?.[1] ?? "";
// Anchor to a declaration start (block start, after a ";" or after a comment) so "color" does not
// match inside "border-color" and a commented declaration is still found.
const declarationStart = "(?:^|;|\\*/)\\s*";
const declaration = (block: string, property: string): string =>
  new RegExp(`${declarationStart}${property}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";
const customProperty = (block: string, name: string): string =>
  new RegExp(`${declarationStart}${name}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim() ?? "";

describe("Dialog action styling (R1, R2, A1)", () => {
  it("R1/R2: the first of several actions is a full-width, 44px block stacked above the rest", () => {
    const actions = cssRule(dialogCss, ".actions");
    expect(declaration(actions, "flex-direction")).toBe("column");
    expect(declaration(actions, "align-items")).toBe("flex-end");
    const confirm = cssRule(dialogCss, ".actions > .btn:first-child:not(:last-child)");
    expect(declaration(confirm, "width")).toBe("100%");
    expect(declaration(confirm, "min-height")).toBe("44px");
  });

  it("R1: only the first of two-or-more actions is enlarged, so a lone Close and a middle action stay normal", () => {
    // :first-child:not(:last-child) needs both conditions, so it never matches a single action and
    // never matches the switch-branch dialog's genuine middle action.
    expect(dialogCss).toContain(".actions > .btn:first-child:not(:last-child)");
    expect(dialogCss).not.toMatch(/\.actions\s*>\s*\.btn:first-child\s*\{/);
  });

  it("R1: the dismiss action is plain text with no border and no background", () => {
    const plain = cssRule(dialogCss, ".plain");
    expect(declaration(plain, "border")).toBe("0");
    expect(declaration(plain, "background")).toBe("transparent");
    expect(declaration(plain, "color")).toBe("var(--muted)");
  });

  it("R2: the primary confirm is a solid accent fill with a readable label, not a faint wash", () => {
    const primary = cssRule(dialogCss, ".primary");
    expect(declaration(primary, "background")).toBe("var(--accent)");
    expect(declaration(primary, "color")).toBe("var(--on-accent)");
    expect(declaration(primary, "font-weight")).toBe("600");
  });

  it("R1/R2: a destructive confirm gets the solid danger fill and the dark readable label", () => {
    const danger = cssRule(dialogCss, ".danger");
    expect(declaration(danger, "background")).toBe("var(--red)");
    expect(declaration(danger, "border-color")).toBe("var(--red)");
    expect(declaration(danger, "color")).toBe("var(--on-danger)");
    expect(danger).not.toContain("color-mix");
  });

  it("R2: the danger label token meets 4.5:1 on every built-in theme's applied red", () => {
    // The theme red is written inline by applyTheme (from builtin.ts), so read it through
    // themeVars rather than global.css's fallback, which is not what is on screen.
    const root = cssRule(globalCss, ":root");
    const fallbackLabel = customProperty(root, "--on-danger");
    for (const theme of BUILTIN_THEMES) {
      const red = themeVars(theme)["--red"];
      const block = cssRule(globalCss, `:root[data-theme="${theme.kind}"]`);
      const label = customProperty(block, "--on-danger") || fallbackLabel;
      expect(contrast(label, red), `${theme.id}: ${label} on ${red}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("EditPane", () => {
  const setup = (over: Partial<React.ComponentProps<typeof EditPane>> = {}) => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
      <EditPane initial={{ id: "n", name: "", root: "", terminals: [] }} isNew runningTerminalIds={[]} onSave={onSave} onCancel={onCancel} helpers={{ pick: async () => "E:\\picked" }} {...over} />,
    );
    return { onSave, onCancel };
  };

  it("keeps Save disabled until names and a root are filled in", async () => {
    const { onSave } = setup();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText("Qonsol"), "My app");
    expect(save).toBeDisabled(); // root still empty
    await userEvent.type(screen.getByLabelText("Root folder"), "E:/code/my app");
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: "My app", root: "E:\\code\\my app" }));
  });

  it("uses the folder picker for Browse", async () => {
    setup();
    const rootField = screen.getByLabelText("Root folder");
    await userEvent.click(within(rootField.parentElement as HTMLElement).getByRole("button", { name: "Browse…" }));
    await waitFor(() => expect(rootField).toHaveValue("E:\\picked"));
    expect(rootField).toHaveValue("E:\\picked");
  });

  it("adds, edits, reorders and removes terminals; terminal needs a name", async () => {
    const { onSave } = setup();
    await userEvent.type(screen.getByPlaceholderText("Qonsol"), "A");
    await userEvent.type(screen.getByLabelText("Root folder"), "C:\\x");
    await userEvent.click(screen.getByRole("button", { name: "+ Add a terminal" }));
    await userEvent.click(screen.getByRole("button", { name: "+ Add a terminal" }));
    expect(screen.getByLabelText("Terminal 2 name")).toHaveValue("terminal 2"); // friendly default names
    await userEvent.clear(screen.getByLabelText("Terminal 2 name"));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled(); // a terminal needs a name
    await userEvent.type(screen.getByLabelText("Terminal 2 name"), "second");
    await userEvent.type(screen.getByLabelText("Terminal 2 stop command"), "docker stop db");
    await userEvent.type(screen.getByLabelText("Terminal 2 command"), "npm run dev");
    await userEvent.click(screen.getByRole("button", { name: "Move terminal 2 up" }));
    expect(screen.getByLabelText("Terminal 1 name")).toHaveValue("second");
    await userEvent.click(screen.getByRole("button", { name: "Remove terminal 2" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const saved = onSave.mock.calls[0][0] as AppDef;
    expect(saved.terminals).toHaveLength(1);
    expect(saved.terminals[0]).toMatchObject({ name: "second", command: "npm run dev", stopCommand: "docker stop db", cwd: "." });
  });

  it("warns about duplicate names without blocking save", async () => {
    setup({ initial: { id: "a", name: "A", root: "C:\\", terminals: [T("1", "api"), T("2", "api")] }, isNew: false });
    expect(screen.getByText(/Two terminals are called "api"/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("parses environment lines", async () => {
    const { onSave } = setup({ initial: { id: "a", name: "A", root: "C:\\", terminals: [T("1", "api")] }, isNew: false });
    await userEvent.type(screen.getByLabelText("Terminal 1 environment"), "ASPNETCORE_ENVIRONMENT=Development");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((onSave.mock.calls[0][0] as AppDef).terminals[0].env).toEqual({ ASPNETCORE_ENVIRONMENT: "Development" });
  });

  it("says a running terminal's changes take effect next start", () => {
    setup({ initial: app, isNew: false, runningTerminalIds: ["t2"] });
    expect(screen.getAllByText("Takes effect the next time you start it.")).toHaveLength(1);
  });

  it("offers Delete only for existing apps", async () => {
    const onDelete = vi.fn();
    setup({ initial: app, isNew: false, onDelete });
    await userEvent.click(screen.getByRole("button", { name: "Delete workspace" }));
    expect(onDelete).toHaveBeenCalled();
  });

  it("Cancel closes without saving", async () => {
    const { onSave, onCancel } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("A6: the shared pane's named Close control and Escape both cancel the edit", async () => {
    const { onCancel } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("A5: the Add/Edit pane opens non-blocking, leaving the app behind undimmed and usable", () => {
    setup();
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_sidePane"]')).not.toBeNull();
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_detailOverlayVisible"]')).toBeNull();
    expect(document.querySelector('[class*="ZestResponsiveLayout-module_detailPane"]')).not.toHaveAttribute("inert");
  });
});
