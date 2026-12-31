import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TASK_SHOW_DELAY_MS, taskRegistry } from "../../shared/tasks/taskRegistry";
import { TaskStrip } from "./TaskStrip";

const workspaces = [{ id: "w", name: "Shop" }];
const show = () => act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
const strip = () => screen.getByRole("status", { name: "Background tasks" });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => taskRegistry.reset());
  vi.useRealTimers();
});

describe("task strip", () => {
  it("R14/R12: shows each task with its workspace, batch, progress and Stop, and counts them", () => {
    const cancel = vi.fn();
    const { container } = render(<TaskStrip workspaces={workspaces} />);
    let check: ReturnType<typeof taskRegistry.start> = null;
    act(() => {
      check = taskRegistry.start({ key: "a", label: "Quality check", workspaceId: "w", cancel });
      taskRegistry.start({ key: "b", label: "Git push" });
      taskRegistry.start({ key: "c", label: "Commit message", workspaceId: "gone" });
    });
    expect(container).toBeEmptyDOMElement();
    show();
    act(() => check?.step(1, 4));

    expect(strip()).toHaveTextContent("3 tasks");
    const rows = within(strip()).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("ShopQuality checkbatch 2 of 4");
    const bar = within(rows[0]).getByRole("progressbar");
    expect(bar).toHaveAttribute("value", "1");
    expect(bar).toHaveAttribute("max", "4");
    expect(rows[1]).toHaveTextContent("AppGit push");
    expect(within(rows[1]).queryByRole("button")).not.toBeInTheDocument();
    expect(rows[2]).toHaveTextContent("Removed workspace");
    fireEvent.click(within(strip()).getByRole("button", { name: "Stop Quality check, Shop" }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("R14: says how a task ended, with no Stop, then clears itself", () => {
    const { container } = render(<TaskStrip workspaces={workspaces} />);
    let tasks: ReturnType<typeof taskRegistry.start>[] = [];
    act(() => {
      tasks = ["a", "b", "c"].map((key) => taskRegistry.start({ key, label: key, cancel: () => {} }));
    });
    show();
    act(() => {
      tasks[0]?.failed("Hakiri was not found.");
      tasks[1]?.cancelled();
      tasks[2]?.done();
    });
    expect(strip()).toHaveTextContent("Failed: Hakiri was not found.");
    expect(strip()).toHaveTextContent("Stopped");
    expect(strip()).toHaveTextContent("Finished");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    act(() => void vi.runAllTimers());
    expect(container).toBeEmptyDOMElement();
  });
});
