// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TermState } from "../../state/model";
import { BackgroundStatusIcon } from "./BackgroundStatusIcon";

const shapeOf = (element: HTMLElement) => element.querySelector("svg")?.innerHTML ?? "";

describe("BackgroundStatusIcon (R9, A1)", () => {
  it("R9: shows a distinct shape and accessible text label for every status, never colour alone", () => {
    const cases: Array<[TermState | undefined, string, string, boolean?]> = [
      [{ kind: "failedToStart", reason: "bad" }, "error", "Error"],
      [{ kind: "exited", code: 3 }, "error", "Error"],
      [{ kind: "starting" }, "working", "Working"],
      [{ kind: "running" }, "working", "Working"],
      [{ kind: "detached" }, "working", "Working"],
      [{ kind: "stopping" }, "working", "Working"],
      [{ kind: "exited", code: 0 }, "finished", "Finished"],
      [{ kind: "stopped" }, "stopped", "Stopped"],
      [undefined, "stopped", "Stopped"],
      [{ kind: "running" }, "input", "Requires user input", true],
    ];
    const shapes = new Map<string, string>();
    for (const [state, status, label, pending] of cases) {
      const { unmount } = render(
        <BackgroundStatusIcon state={state} pendingInput={pending ?? false} />,
      );
      const icon = screen.getByRole("img", { name: label });
      expect(icon).toHaveAttribute("data-status", status);
      expect(icon).toHaveAttribute("title", label);
      expect(icon.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
      const shape = shapeOf(icon);
      expect(shape.length).toBeGreaterThan(0);
      if (shapes.has(status)) expect(shapes.get(status)).toBe(shape);
      else shapes.set(status, shape);
      unmount();
    }
    // The five statuses render five different shapes, so status is not carried by colour alone.
    expect(new Set(shapes.values()).size).toBe(5);
    expect(shapes.get("error")).not.toBe(shapes.get("stopped"));
    expect(shapes.get("working")).not.toBe(shapes.get("finished"));
  });

  it("R9/A1: Requires user input shows only with a pending prompt on a running terminal", () => {
    const { rerender } = render(
      <BackgroundStatusIcon state={{ kind: "running" }} pendingInput={false} />,
    );
    expect(screen.getByRole("img", { name: "Working" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Requires user input" })).toBeNull();

    rerender(<BackgroundStatusIcon state={{ kind: "running" }} pendingInput />);
    expect(screen.getByRole("img", { name: "Requires user input" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Requires user input" })).toHaveAttribute(
      "data-status",
      "input",
    );

    rerender(<BackgroundStatusIcon state={{ kind: "running" }} pendingInput={false} />);
    expect(screen.queryByRole("img", { name: "Requires user input" })).toBeNull();
    expect(screen.getByRole("img", { name: "Working" })).toBeInTheDocument();
  });

  it("R9/A1: a pending prompt on a terminal that stopped or exited shows its process status instead", () => {
    const { rerender } = render(
      <BackgroundStatusIcon state={{ kind: "running" }} pendingInput />,
    );
    expect(screen.getByRole("img", { name: "Requires user input" })).toBeInTheDocument();

    rerender(<BackgroundStatusIcon state={{ kind: "stopped" }} pendingInput />);
    expect(screen.queryByRole("img", { name: "Requires user input" })).toBeNull();
    expect(screen.getByRole("img", { name: "Stopped" })).toBeInTheDocument();

    rerender(<BackgroundStatusIcon state={{ kind: "exited", code: 0 }} pendingInput />);
    expect(screen.getByRole("img", { name: "Finished" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Requires user input" })).toBeNull();
  });

  it("R9: updates the icon and label when the state changes without taking focus or touching the terminal", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    expect(input).toHaveFocus();

    const { rerender } = render(<BackgroundStatusIcon state={{ kind: "running" }} />);
    expect(screen.getByRole("img", { name: "Working" })).toBeInTheDocument();
    expect(input).toHaveFocus();

    rerender(<BackgroundStatusIcon state={{ kind: "failedToStart", reason: "no shell" }} />);
    expect(screen.getByRole("img", { name: "Error" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Working" })).toBeNull();
    expect(input).toHaveFocus();

    rerender(<BackgroundStatusIcon state={{ kind: "exited", code: 0 }} />);
    expect(screen.getByRole("img", { name: "Finished" })).toBeInTheDocument();
    expect(input).toHaveFocus();
    input.remove();
  });

  it("R9: still shares the shape and accessible label when animations are replaced under reduced motion", () => {
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const css = readFileSync(
      `${cwd}/src/features/terminals/BackgroundStatusIcon.module.css`,
      "utf8",
    );
    expect(css).toMatch(/\.working\s+\.spin[\s\S]*animation:\s*statusSpin/);
    expect(css).toMatch(/\.input\s+\.pulse[\s\S]*animation:\s*statusPulse/);
    const reduced = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*)\}/.exec(css)?.[1] ?? "";
    expect(reduced).toMatch(/\.working\s+\.spin/);
    expect(reduced).toMatch(/\.input\s+\.pulse/);
    expect(reduced).toMatch(/animation:\s*none/);

    render(<BackgroundStatusIcon state={{ kind: "running" }} />);
    const icon = screen.getByRole("img", { name: "Working" });
    expect(shapeOf(icon)).toContain("M8 2.5a5.5 5.5 0 0 1 5.5 5.5");
    expect(icon).toHaveAttribute("title", "Working");
  });
});

describe("BackgroundStatusIcon: scale, memoization and privacy (R16, R17)", () => {
  it("R17: re-rendering with the same terminal state and pending flag skips status work until that status changes", () => {
    let reads = 0;
    const state = {
      get kind() {
        reads += 1;
        return "running" as const;
      },
    } as TermState;
    const { rerender } = render(<BackgroundStatusIcon state={state} pendingInput={false} />);
    expect(reads).toBe(1);
    expect(screen.getByRole("img", { name: "Working" })).toBeInTheDocument();

    // Same state object and pending flag: memoized, so the status is not recomputed.
    rerender(<BackgroundStatusIcon state={state} pendingInput={false} />);
    expect(reads).toBe(1);

    // A pending prompt or a new state object updates only that icon's status.
    rerender(<BackgroundStatusIcon state={state} pendingInput />);
    expect(reads).toBe(2);
    expect(screen.getByRole("img", { name: "Requires user input" })).toBeInTheDocument();

    let nextReads = 0;
    const next = {
      get kind() {
        nextReads += 1;
        return "failedToStart" as const;
      },
    } as unknown as TermState;
    rerender(<BackgroundStatusIcon state={next} pendingInput />);
    expect(nextReads).toBe(1);
    expect(screen.getByRole("img", { name: "Error" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Requires user input" })).toBeNull();
  });

  it("R16: status labels stay in the window, never written to storage, logs or the network", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const logs = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    try {
      const { rerender } = render(<BackgroundStatusIcon state={{ kind: "running" }} />);
      expect(screen.getByRole("img", { name: "Working" })).toBeInTheDocument();
      rerender(
        <BackgroundStatusIcon
          state={{ kind: "failedToStart", reason: "secret-backend-detail" }}
        />,
      );
      const icon = screen.getByRole("img", { name: "Error" });
      expect(icon).toBeInTheDocument();
      expect(document.body.textContent).not.toContain("secret-backend-detail");
      expect(icon).not.toHaveAttribute("title", expect.stringContaining("secret-backend-detail"));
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
