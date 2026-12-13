import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ExplorerActionsMenu } from "./ExplorerActionsMenu";

const props = () => ({
  interactive: true,
  busy: false,
  canGoUp: true,
  showHidden: false,
  hasTargetFolder: true,
  hasSelection: true,
  onUp: vi.fn(),
  onToggleHidden: vi.fn(),
  onCreateFile: vi.fn(),
  onCreateFolder: vi.fn(),
  onRename: vi.fn(),
  onMove: vi.fn(),
  onDelete: vi.fn(),
});

const trigger = () => screen.getByRole("button", { name: "File actions" });

describe("ExplorerActionsMenu", () => {
  it("R6: is hidden until opened and lists all seven actions in order", async () => {
    render(<ExplorerActionsMenu {...props()} />);
    expect(screen.queryByRole("menu")).toBeNull();

    await userEvent.click(trigger());
    expect(screen.getByRole("menu", { name: "File actions" })).toBeInTheDocument();
    const names = screen.getAllByRole("menuitem").map((item) => item.textContent?.trim());
    expect(names).toEqual(["New file", "New folder", "Rename", "Move", "Delete", "Up", "Show hidden"]);
  });

  it("R6: each action runs once and closes the menu", async () => {
    const p = props();
    render(<ExplorerActionsMenu {...p} />);
    const actions: [string, ReturnType<typeof vi.fn>][] = [
      ["New file", p.onCreateFile],
      ["New folder", p.onCreateFolder],
      ["Rename", p.onRename],
      ["Move", p.onMove],
      ["Delete", p.onDelete],
      ["Up", p.onUp],
      ["Show hidden", p.onToggleHidden],
    ];
    for (const [name, call] of actions) {
      await userEvent.click(trigger());
      await userEvent.click(screen.getByRole("menuitem", { name }));
      expect(call).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("menu")).toBeNull();
    }
  });

  it("R6: Up is absent, not disabled, at a top-level folder", async () => {
    render(<ExplorerActionsMenu {...props()} canGoUp={false} />);
    await userEvent.click(trigger());
    expect(screen.queryByRole("menuitem", { name: "Up" })).toBeNull();
  });

  it("R6: Show hidden marks its on state with a trailing check mark", async () => {
    render(<ExplorerActionsMenu {...props()} showHidden />);
    await userEvent.click(trigger());
    const item = screen.getByRole("menuitem", { name: "Show hidden" });
    expect(item).toHaveTextContent("✓");
    expect(item).not.toHaveAttribute("aria-pressed");
  });

  it("R6: busy, no target folder and no selection disable the matching items instead of hiding them", async () => {
    const { rerender } = render(
      <ExplorerActionsMenu {...props()} busy hasTargetFolder={false} hasSelection={false} />,
    );
    await userEvent.click(trigger());
    for (const name of ["New file", "New folder", "Rename", "Move", "Delete"]) {
      expect(screen.getByRole("menuitem", { name })).toBeDisabled();
    }

    rerender(
      <ExplorerActionsMenu {...props()} busy={false} hasTargetFolder={false} hasSelection={false} />,
    );
    expect(screen.getByRole("menuitem", { name: "New file" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "New folder" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeDisabled();
  });

  it("R6: closes on Escape and on a click outside, so it never stays open over the tree", async () => {
    const p = props();
    render(
      <div>
        <ExplorerActionsMenu {...p} />
        <button>outside</button>
      </div>,
    );
    await userEvent.click(trigger());
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();

    await userEvent.click(trigger());
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "outside" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(p.onUp).not.toHaveBeenCalled();
  });
});
