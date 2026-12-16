// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AppDef, TermState } from "../../state/model";
import { BUILTIN_THEMES } from "../../themes/builtin";
import { WorkspaceTabActions } from "../terminals/WorkspaceTabActions";
import { TopBar } from "./TopBar";

const props = () => ({
  sidebarCollapsed: false,
  onToggleSidebar: vi.fn(),
  shell: "powershell.exe",
  shells: [
    { id: "powershell.exe", name: "Windows PowerShell", path: "a" },
    { id: "pwsh.exe", name: "PowerShell 7", path: "b" },
  ],
  onShellChange: vi.fn(),
  themeKind: "dark" as const,
  onToggleTheme: vi.fn(),
  themes: BUILTIN_THEMES,
  activeThemeId: BUILTIN_THEMES[0].id,
  onSelectTheme: vi.fn(),
  onRemoveTheme: vi.fn(),
  onImportTheme: vi.fn(async () => null),
  onFindThemes: vi.fn(),
  onAddWorkspace: vi.fn(),
  addDisabled: false,
  editorActive: false,
  onEditor: vi.fn(),
  onCheckUpdates: vi.fn(),
  updatesBusy: false,
  updateAvailable: null,
  onRefresh: vi.fn(),
  onHakiri: vi.fn(),
  onHelp: vi.fn(),
});

describe("TopBar groups", () => {
  it("R3: groups related controls into named groups and keeps Shell, Theme and the primary actions directly reachable", () => {
    render(<TopBar {...props()} />);

    const brand = screen.getByRole("group", { name: "Brand" });
    const appearance = screen.getByRole("group", { name: "Appearance" });
    const create = screen.getByRole("group", { name: "Create" });
    expect(screen.getByRole("group", { name: "Utilities" })).toBeInTheDocument();

    expect(within(brand).getByRole("button", { name: "Hide sidebar" })).toBeInTheDocument();
    expect(within(appearance).getByLabelText("Shell")).toBeInTheDocument();
    expect(within(appearance).getByRole("button", { name: "Theme" })).toBeInTheDocument();
    expect(within(appearance).getByRole("button", { name: "Toggle theme" })).toBeInTheDocument();
    expect(within(create).getByRole("button", { name: "+ Workspace" })).toBeInTheDocument();
  });

  it("R3: hides the advanced controls until Utilities is opened, and every hidden control has its way back", async () => {
    const p = props();
    render(<TopBar {...p} />);

    expect(screen.queryByRole("menuitem")).toBeNull();
    expect(screen.queryByRole("button", { name: "Editor" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Utilities" }));
    const menu = screen.getByRole("menu", { name: "Utilities" });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.getAttribute("aria-label"))).toEqual([
      "Editor",
      "Check for updates",
      "Refresh everything",
      "Hakiri settings",
      "Help",
    ]);

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Editor" }));
    expect(p.onEditor).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("R3: an available update stays noticeable while Updates sits inside Utilities", async () => {
    render(<TopBar {...props()} updateAvailable="1.3.0" />);

    const trigger = screen.getByRole("button", { name: "Utilities, update 1.3.0 available" });
    expect(trigger).toHaveTextContent("●"); // the badge is visible without opening anything

    await userEvent.click(trigger);
    expect(screen.getByRole("menuitem", { name: "Check for updates" })).toHaveTextContent("1.3.0");
  });

  it("R3: keeps every group in the header flow so a narrow window wraps instead of clipping them", () => {
    render(<TopBar {...props()} />);
    const header = screen.getByRole("banner");
    const groups = within(header).getAllByRole("group");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Brand", "Appearance", "Create", "Utilities"]);
    groups.forEach((group) => expect(group.parentElement).toBe(header));
  });

  it("R7: the Create group adds a Workspace, never an App", () => {
    render(<TopBar {...props()} />);
    const create = screen.getByRole("group", { name: "Create" });
    expect(within(create).getByRole("button", { name: "+ Workspace" })).toBeInTheDocument();
    expect(within(create).queryByRole("button", { name: /App/ })).toBeNull();
  });
});

const stopped: TermState = { kind: "stopped" };
const detached: TermState = { kind: "detached" };
const workspace = (over: Partial<AppDef> = {}): AppDef => ({
  id: "a1",
  name: "Qonsol",
  root: "E:\\q",
  terminals: [{ id: "t1", name: "api", cwd: ".", command: "", env: {} }],
  ...over,
});

describe("TopBar workspace view (R2, R3)", () => {
  it("R2: shows the workspace name, workspace controls, Git button and selected tab actions in the top bar", async () => {
    const p = {
      ...props(),
      workspace: workspace(),
      workspaceStates: [stopped],
      onStartAll: vi.fn(),
      onStopAll: vi.fn(),
      onEdit: vi.fn(),
      onGit: vi.fn(),
      tabActions: (
        <WorkspaceTabActions kind="terminal" terminalState={stopped} onStart={vi.fn()} onStop={vi.fn()} onRestart={vi.fn()} />
      ),
    };
    render(<TopBar {...p} />);

    const brand = screen.getByRole("group", { name: "Brand" });
    expect(within(brand).getByText("Qonsol")).toBeInTheDocument();
    expect(within(brand).queryByText("Tinkerdeck")).toBeNull();
    expect(within(brand).getByRole("button", { name: "Hide sidebar" })).toBeInTheDocument();
    expect(screen.getByLabelText("Shell")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Theme" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+ Workspace" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Utilities" })).toBeInTheDocument();

    const controls = screen.getByRole("group", { name: "Workspace" });
    await userEvent.click(within(controls).getByRole("button", { name: /Start all/ }));
    await userEvent.click(within(controls).getByRole("button", { name: "Edit Qonsol" }));
    await userEvent.click(within(controls).getByRole("button", { name: "Git" }));
    expect(p.onStartAll).toHaveBeenCalledTimes(1);
    expect(p.onEdit).toHaveBeenCalledTimes(1);
    expect(p.onGit).toHaveBeenCalledTimes(1);
    expect(within(controls).queryByRole("button", { name: /Stop all/ })).toBeNull();

    const actions = screen.getByRole("group", { name: "Tab actions" });
    expect(within(actions).getByRole("button", { name: /Start/ })).toBeEnabled();
    expect(within(actions).getByRole("button", { name: /Stop/ })).toBeDisabled();
    expect(within(actions).getByRole("button", { name: /Restart/ })).toBeEnabled();
  });

  it("R2: a workspace with no terminals disables Start all instead of hiding it, and a running one shows Stop all", async () => {
    const p = {
      ...props(),
      workspace: workspace({ terminals: [] }),
      workspaceStates: [] as TermState[],
      onStartAll: vi.fn(),
      onStopAll: vi.fn(),
      onEdit: vi.fn(),
    };
    const { rerender } = render(<TopBar {...p} />);
    const controls = screen.getByRole("group", { name: "Workspace" });
    expect(within(controls).getByRole("button", { name: /Start all/ })).toBeDisabled();
    expect(within(controls).getByRole("button", { name: "Edit Qonsol" })).toBeInTheDocument();
    expect(within(controls).queryByRole("button", { name: /Stop all/ })).toBeNull();

    rerender(<TopBar {...p} workspaceStates={[detached]} />);
    const running = screen.getByRole("group", { name: "Workspace" });
    expect(within(running).queryByRole("button", { name: /Start all/ })).toBeNull();
    await userEvent.click(within(running).getByRole("button", { name: /Stop all/ }));
    expect(p.onStopAll).toHaveBeenCalledTimes(1);
  });

  it("R2: Home and editor views keep Tinkerdeck and show no workspace controls, Git button or tab actions", () => {
    render(<TopBar {...props()} />);
    const brand = screen.getByRole("group", { name: "Brand" });
    expect(within(brand).getByText("Tinkerdeck")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Start all/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Stop all/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
    expect(screen.queryByRole("button", { name: "Git" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Tab actions" })).toBeNull();
  });

  it("R2: Console and Browser selection shows no terminal or editor action buttons, while an editor shows Save/Save as/Raw/Preview", () => {
    const p = {
      ...props(),
      workspace: workspace(),
      workspaceStates: [stopped],
      onStartAll: vi.fn(),
      onStopAll: vi.fn(),
      onEdit: vi.fn(),
    };
    const { rerender } = render(<TopBar {...p} tabActions={<WorkspaceTabActions kind="console" />} />);
    expect(screen.queryByRole("button", { name: "▶ Start" })).toBeNull();
    expect(screen.queryByRole("button", { name: "■ Stop" })).toBeNull();
    expect(screen.queryByRole("button", { name: "↻ Restart" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Editor actions" })).toBeNull();

    rerender(<TopBar {...p} tabActions={<WorkspaceTabActions kind="browser" />} />);
    expect(screen.queryByRole("button", { name: "▶ Start" })).toBeNull();
    expect(screen.queryByRole("button", { name: "■ Stop" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Editor actions" })).toBeNull();

    rerender(
      <TopBar
        {...p}
        tabActions={
          <WorkspaceTabActions
            kind="editor"
            editorActions={
              <>
                <button>Save</button>
                <button>Save as…</button>
                <button aria-pressed={false}>Raw</button>
                <button aria-pressed={true}>Preview</button>
              </>
            }
          />
        }
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Editor actions" });
    expect(within(toolbar).getByRole("button", { name: "Save" })).toBeEnabled();
    expect(within(toolbar).getByRole("button", { name: "Save as…" })).toBeEnabled();
    expect(within(toolbar).getByRole("button", { name: "Raw" })).toBeInTheDocument();
    expect(within(toolbar).getByRole("button", { name: "Preview" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "▶ Start" })).toBeNull();

    rerender(
      <TopBar
        {...p}
        tabActions={
          <WorkspaceTabActions
            kind="editor"
            editorActions={
              <>
                <button disabled>Save</button>
                <button disabled>Save as…</button>
              </>
            }
          />
        }
      />,
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save as…" })).toBeDisabled();
  });

  it("R3: the Git button is offered in a workspace even when it has no terminals", async () => {
    const onGit = vi.fn();
    render(
      <TopBar
        {...props()}
        workspace={workspace({ terminals: [] })}
        workspaceStates={[]}
        onStartAll={vi.fn()}
        onStopAll={vi.fn()}
        onEdit={vi.fn()}
        onGit={onGit}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Git" }));
    expect(onGit).toHaveBeenCalledTimes(1);
  });

  it("R2: the top bar keeps its flex-wrap flow so its groups wrap only when they do not fit", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/apps/TopBar.module.css`, "utf8");
    const top = /\.top\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(top).toMatch(/display:\s*flex/);
    expect(top).toMatch(/flex-wrap:\s*wrap/);
    expect(top).not.toMatch(/flex-wrap:\s*nowrap/);
    const group = /\.group\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(group).toMatch(/min-width:\s*0/);

    render(
      <TopBar
        {...props()}
        workspace={workspace()}
        workspaceStates={[stopped]}
        onStartAll={vi.fn()}
        onStopAll={vi.fn()}
        onEdit={vi.fn()}
        onGit={vi.fn()}
        tabActions={<WorkspaceTabActions kind="terminal" terminalState={stopped} />}
      />,
    );
    const header = screen.getByRole("banner");
    const groups = [...header.querySelectorAll(':scope > [role="group"]')].map((g) => g.getAttribute("aria-label"));
    expect(groups).toEqual(["Brand", "Workspace", "Tab actions", "Appearance", "Create", "Utilities"]);
  });
});
