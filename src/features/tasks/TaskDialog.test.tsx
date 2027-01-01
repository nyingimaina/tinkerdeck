// @ts-expect-error -- Node's fs is available to the test runner; the window build ships no Node types.
import { readFileSync } from "node:fs";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TASK_SHOW_DELAY_MS, taskRegistry, type TaskHandle } from "../../shared/tasks/taskRegistry";
import { AUTO_DISMISS_MS } from "../../shared/useAutoDismiss";
import { TaskDialog } from "./TaskDialog";
import { TaskStrip } from "./TaskStrip";

const workspaces = [{ id: "w", name: "Shop" }];
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const dialog = () => screen.queryByRole("dialog", { name: "Work in progress" });
const rows = () => within(screen.getByRole("dialog")).getAllByRole("listitem");
const strip = () => screen.getByRole("status", { name: "Background tasks" });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

function views(docked = false) {
  return render(
    <>
      <input aria-label="typing" />
      <TaskDialog workspaces={workspaces} docked={docked} />
      <TaskStrip workspaces={workspaces} />
    </>,
  );
}

function start(key: string, label: string, workspaceId?: string, cancel?: () => void): TaskHandle {
  let task = null as TaskHandle | null;
  act(() => void (task = taskRegistry.start({ key, label, workspaceId, cancel })));
  if (!task) throw new Error("refused");
  return task;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => taskRegistry.reset());
  vi.useRealTimers();
});

describe("progress dialog", () => {
  it("R2: opens by itself after about a second, without taking focus or locking the app", () => {
    views();
    const input = screen.getByLabelText("typing");
    input.focus();
    const quick = start("q", "Quick");
    wait(TASK_SHOW_DELAY_MS - 1);
    act(() => quick.done());
    wait(1);
    expect(dialog()).toBeNull();
    start("a", "Quality check", "w");
    wait(TASK_SHOW_DELAY_MS);
    expect(dialog()).toHaveAttribute("aria-modal", "false");
    expect(input).toHaveFocus();
  });

  it("R1: shows what a running task says about itself", () => {
    views();
    const task = start("a", "Writing starting rules", "w");
    act(() => task.say("Run check becomes available when this finishes."));
    wait(TASK_SHOW_DELAY_MS);
    expect(rows()[0]).toHaveTextContent("Run check becomes available when this finishes.");
  });

  it("R3: lists each task with its workspace, a moving bar or its batch, and time since it started", () => {
    views();
    const check = start("a", "Quality check", "w");
    start("b", "Git push");
    wait(5_000);
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toHaveTextContent("ShopQuality check5s");
    expect(rows()[1]).toHaveTextContent("AppGit push5s");
    expect(within(rows()[0]).getByRole("progressbar")).not.toHaveAttribute("value");
    act(() => check.step(1, 3));
    wait(1_000);
    expect(rows()[0]).toHaveTextContent("6sbatch 2 of 3");
    expect(within(rows()[0]).getByRole("progressbar")).toHaveAttribute("value", "1");
    // Opened again, the time still counts from the start of the work.
    press("Hide");
    wait(4_000);
    press("Show progress");
    expect(rows()[0]).toHaveTextContent("10s");
  });

  it("R3: a finished or stopped task leaves, a failed one stays until dismissed, and then no timer is left", () => {
    views();
    const tasks = ["a", "b", "c"].map((key) => start(key, key));
    wait(2_000);
    act(() => {
      tasks[0].done();
      tasks[1].cancelled();
      tasks[2].failed("Hakiri was not found.");
    });
    // Nothing runs, so only the three strip timers remain and the times are frozen.
    expect(vi.getTimerCount()).toBe(3);
    expect(screen.queryByRole("progressbar")).toBeNull();
    wait(AUTO_DISMISS_MS);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("Failed: Hakiri was not found.2s");
    expect(screen.queryByRole("status", { name: "Background tasks" })).toBeNull();
    press("Dismiss c, App");
    expect(dialog()).toBeNull();
    expect(taskRegistry.getSnapshot()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("R4: Hide closes it, stops nothing, and progress or failure does not reopen it", () => {
    const cancel = vi.fn();
    views();
    const first = start("a", "Quality check", "w", cancel);
    const second = start("b", "Git push");
    wait(TASK_SHOW_DELAY_MS);
    press("Hide");
    expect(dialog()).toBeNull();
    act(() => {
      first.step(1, 3);
      second.failed("No remote.");
    });
    expect(dialog()).toBeNull();
    expect(strip()).toHaveTextContent("Quality check");
    expect(strip()).toHaveTextContent("No remote.");
    wait(AUTO_DISMISS_MS);
    expect(dialog()).toBeNull();
    expect(taskRegistry.getSnapshot()).toMatchObject([{ key: "a", state: "running" }]);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("R4: the strip brings it back, and a new long task reopens it with all running work", () => {
    views();
    start("a", "Quality check", "w");
    wait(TASK_SHOW_DELAY_MS);
    expect(screen.queryByRole("button", { name: "Show progress" })).toBeNull();
    press("Hide");
    press("Show progress");
    expect(rows()).toHaveLength(1);
    press("Hide");
    start("b", "Git push");
    wait(TASK_SHOW_DELAY_MS);
    expect(rows()).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Show progress" })).toBeNull();
  });

  it("R2: docked, it is the same dialog in the page flow", () => {
    views(true);
    start("a", "Quality check", "w");
    wait(TASK_SHOW_DELAY_MS);
    expect(dialog()?.parentElement?.className).toMatch(/docked/);
  });
});

// jsdom does no layout, so the layout edge cases are pinned in the real stylesheets.
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
/** The value a rule declares; the selector must be the whole selector of its rule. */
function css(path: string, selector: string, property: string): string {
  const file: string = readFileSync(`${cwd}/src/features/${path}`, "utf8");
  const source = file.replace(/\r/g, "").replace(/\/\*[^]*?\*\//g, "");
  const rule = source.split("}").find((part) => part.split("{")[0].trim() === selector);
  const declared = rule?.split("{")[1].split(";").map((line) => line.split(":"));
  return declared?.find(([name]) => name.trim() === property)?.[1].trim() ?? "";
}
const own = (selector: string, property: string) => css("tasks/TaskDialog.module.css", selector, property);

describe("progress dialog layout", () => {
  it("R2: sits above a Git dialog's overlay, in the bottom left corner away from its buttons", () => {
    const overlay = Number(css("apps/SidePane.module.css", ".overlay", "z-index"));
    expect(overlay).toBeGreaterThan(0);
    expect(Number(own(".floating", "z-index"))).toBeGreaterThan(overlay);
    expect(Number(own(".docked", "z-index"))).toBeGreaterThan(overlay);
    expect(own(".floating .panel", "left")).toBe("8px");
    expect(own(".floating .panel", "bottom")).toBe("8px");
  });

  it("R2: drops below the app's menus while one is open, so no item is hidden under it", () => {
    const lowered = Number(
      own(':global(body:has([role="menu"])) .floating,\n:global(body:has([role="menu"])) .docked', "z-index"),
    );
    const menus = [
      ["explorer/ExplorerPanel.module.css", ".menu"],
      ["explorer/ExplorerActionsMenu.module.css", ".popup"],
      ["terminals/TabContextMenu.module.css", ".menu"],
    ];
    expect(lowered).toBeGreaterThan(0);
    for (const [path, selector] of menus) expect(lowered).toBeLessThan(Number(css(path, selector, "z-index")));
  });

  it("R2: fits a narrow window, wraps long names and keeps its buttons whole", () => {
    expect(own(".floating .panel", "width")).toBe("min(360px, calc(100vw - 16px))");
    expect(own(".panel", "box-sizing")).toBe("border-box");
    expect(own(".task", "overflow-wrap")).toBe("anywhere");
    expect(own(".header", "flex")).toBe("none");
    expect(own(".button", "flex")).toBe("none");
  });

  it("R3: scrolls its list instead of growing past the window", () => {
    expect(own(".floating .panel", "max-height")).toBe("min(50vh, 420px)");
    expect(own(".docked .panel", "max-height")).toBe("30vh");
    expect(own(".panel", "display")).toBe("flex");
    expect(own(".panel", "flex-direction")).toBe("column");
    expect(own(".list", "min-height")).toBe("0");
    expect(own(".list", "overflow-y")).toBe("auto");
  });
});
