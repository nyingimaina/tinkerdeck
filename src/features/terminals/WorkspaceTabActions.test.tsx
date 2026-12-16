// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TermState } from "../../state/model";
import { WorkspaceTabActions } from "./WorkspaceTabActions";

const state = (kind: TermState["kind"], extra: object = {}) => ({ kind, ...extra }) as TermState;

describe("WorkspaceTabActions", () => {
  it("R2: a terminal tab shows Start, Stop and Restart with the existing enabled states and handlers", async () => {
    const onStart = vi.fn();
    const onStop = vi.fn();
    const onRestart = vi.fn();
    const { rerender } = render(
      <WorkspaceTabActions
        kind="terminal"
        terminalState={state("stopped")}
        onStart={onStart}
        onStop={onStop}
        onRestart={onRestart}
      />,
    );

    expect(screen.getByRole("button", { name: /Start/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Stop/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Restart/ })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: /Start/ }));
    await userEvent.click(screen.getByRole("button", { name: /Restart/ }));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onRestart).toHaveBeenCalledTimes(1);
    expect(onStop).not.toHaveBeenCalled();

    rerender(
      <WorkspaceTabActions
        kind="terminal"
        terminalState={state("running")}
        onStart={onStart}
        onStop={onStop}
        onRestart={onRestart}
      />,
    );
    expect(screen.getByRole("button", { name: /Start/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Stop/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Restart/ })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: /Stop/ }));
    expect(onStop).toHaveBeenCalledTimes(1);

    rerender(
      <WorkspaceTabActions
        kind="terminal"
        terminalState={state("stopping")}
        onStart={onStart}
        onStop={onStop}
        onRestart={onRestart}
      />,
    );
    for (const name of [/Start/, /Stop/, /Restart/]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });

  it("R2: a terminal tab with no state yet keeps all three controls visible and disabled", () => {
    const onStart = vi.fn();
    render(<WorkspaceTabActions kind="terminal" terminalState={null} onStart={onStart} />);
    for (const name of [/Start/, /Stop/, /Restart/]) {
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
  });

  it("R2: an editor tab shows the editor actions toolbar with pressed state and no terminal actions", () => {
    const { rerender } = render(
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
      />,
    );

    const toolbar = screen.getByRole("toolbar", { name: "Editor actions" });
    expect(toolbar).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Save as…" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Raw" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Preview" })).toHaveAttribute("aria-pressed", "true");
    for (const name of [/Start/, /Stop/, /Restart/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }

    // A binary editor tab's Save and Save as controls keep their disabled state.
    rerender(
      <WorkspaceTabActions
        kind="editor"
        editorActions={
          <>
            <button disabled>Save</button>
            <button disabled>Save as…</button>
          </>
        }
      />,
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save as…" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Raw" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();

    // An editor tab with no editor actions supplied shows nothing rather than terminal actions.
    rerender(<WorkspaceTabActions kind="editor" />);
    expect(screen.queryByRole("toolbar")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it.each(["console", "browser", "git", null] as const)(
    "R2: selecting %s shows no terminal or editor action buttons",
    (kind) => {
      const { container } = render(
        <WorkspaceTabActions
          kind={kind}
          terminalState={state("running")}
          editorActions={<button>Save</button>}
        />,
      );
      expect(container).toBeEmptyDOMElement();
      expect(screen.queryAllByRole("button")).toHaveLength(0);
      expect(screen.queryByRole("toolbar")).toBeNull();
    },
  );

  it("R2: the editor toolbar keeps the shared pressed-state styling", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(`${cwd}/src/features/terminals/WorkspaceTabActions.module.css`, "utf8");
    const rule = /\.editorActions button\[aria-pressed="true"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("background: var(--accent)");
    expect(rule).toContain("color: var(--on-accent)");
    expect(css).toMatch(/\.editorActions\s*\{[^}]*display:\s*flex/);
  });
});
