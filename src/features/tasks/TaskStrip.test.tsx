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

describe("task strip: signs of life", () => {
  const rows = () => within(strip()).getAllByRole("listitem");
  const sign = (row: HTMLElement) => row.querySelector('[class*="moving"]');
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it("R8: a single-batch task shows a moving sign and a counting time, a batched one its batch too", () => {
    render(<TaskStrip workspaces={workspaces} />);
    let batched: ReturnType<typeof taskRegistry.start> = null;
    act(() => {
      taskRegistry.start({ key: "a", label: "Git push" });
      batched = taskRegistry.start({ key: "b", label: "Quality check" });
    });
    wait(3_000);
    act(() => batched?.step(1, 4));
    expect(sign(rows()[0])).not.toBeNull();
    expect(rows()[0]).toHaveTextContent("AppGit push3s");
    expect(rows()[1]).toHaveTextContent("batch 2 of 43s");
    expect(sign(rows()[1])).not.toBeNull();
    // The determinate bar is the row's only progress bar.
    expect(within(rows()[1]).getAllByRole("progressbar")).toHaveLength(1);
    wait(2_000);
    expect(rows()[0]).toHaveTextContent("5s");
  });

  it("R8: the counting time and the sign are kept from screen readers", () => {
    render(<TaskStrip workspaces={workspaces} />);
    act(() => void taskRegistry.start({ key: "a", label: "Git push" }));
    wait(2_000);
    expect(within(strip()).getByText("2s")).toHaveAttribute("aria-hidden", "true");
    expect(sign(rows()[0])).toHaveAttribute("aria-hidden", "true");
  });

  it("R8: a finished, failed or stopped task stops moving and stops counting", () => {
    render(<TaskStrip workspaces={workspaces} />);
    let tasks: ReturnType<typeof taskRegistry.start>[] = [];
    act(() => {
      tasks = ["a", "b", "c"].map((key) => taskRegistry.start({ key, label: key }));
    });
    wait(2_000);
    act(() => {
      tasks[0]?.done();
      tasks[1]?.failed("No.");
      tasks[2]?.cancelled();
    });
    wait(1_000);
    for (const row of rows()) {
      expect(sign(row)).toBeNull();
      expect(within(row).getByText("2s")).toBeInTheDocument();
    }
  });

  it("R8: a strip-only task is listed without Show progress, and does not stand in its way", () => {
    render(<TaskStrip workspaces={workspaces} />);
    act(() => void taskRegistry.start({ key: "s", label: "Checking code", stripOnly: true }));
    show();
    expect(rows()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Show progress" })).toBeNull();
    act(() => void taskRegistry.start({ key: "a", label: "Git push" }));
    show();
    act(() => taskRegistry.tuck(taskRegistry.getSnapshot()[1].id));
    expect(screen.getByRole("button", { name: "Show progress" })).toBeInTheDocument();
  });
});
