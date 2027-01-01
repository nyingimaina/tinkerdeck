import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_DISMISS_MS } from "../useAutoDismiss";
import { stepText, TASK_SHOW_DELAY_MS, taskRegistry } from "./taskRegistry";

const check = { key: "quality:w", label: "Quality check", workspaceId: "w" };
const snapshot = () => taskRegistry.getSnapshot();

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  taskRegistry.reset();
  vi.useRealTimers();
});

describe("task registry (R14)", () => {
  it("R14: a task shows only after about a second, and a quick one is never shown or kept", () => {
    const quick = taskRegistry.start(check);
    expect(snapshot()).toMatchObject([{ state: "running", visible: false }]);
    vi.advanceTimersByTime(TASK_SHOW_DELAY_MS - 1);
    quick?.done();
    expect(snapshot()).toEqual([]);

    taskRegistry.start(check);
    vi.advanceTimersByTime(TASK_SHOW_DELAY_MS);
    expect(snapshot()).toMatchObject([{ visible: true }]);
  });

  it("R14: a running key is refused; an ended one makes way for the next", () => {
    const first = taskRegistry.start(check);
    expect(taskRegistry.start(check)).toBeNull();
    expect(taskRegistry.start({ key: "quality:v", label: "Quality check" })).not.toBeNull();
    vi.advanceTimersByTime(TASK_SHOW_DELAY_MS);
    first?.done();
    expect(taskRegistry.start(check)).not.toBeNull();
    expect(snapshot().filter((t) => t.key === check.key)).toMatchObject([{ state: "running" }]);
  });

  it("R14: a shown task that ended stays briefly, without Stop, and ignores late reports", () => {
    const task = taskRegistry.start({ ...check, cancel: () => {} });
    vi.advanceTimersByTime(TASK_SHOW_DELAY_MS);
    task?.failed("Hakiri stopped.");
    task?.step(1, 2);
    task?.done();
    expect(snapshot()).toMatchObject([{ state: "failed", text: "Hakiri stopped.", cancel: null, step: null }]);
    vi.advanceTimersByTime(AUTO_DISMISS_MS);
    // Its time in the strip is over; the progress dialog keeps it until dismissed (R3).
    expect(snapshot()).toMatchObject([{ state: "failed", expired: true }]);
    taskRegistry.tuck(snapshot()[0].id);
    expect(snapshot()).toEqual([]);
  });

  it("R3: keeps when a task started and ended, and holds no more than one kept failure per key", () => {
    vi.setSystemTime(1_000);
    const task = taskRegistry.start(check);
    vi.advanceTimersByTime(5_000);
    task?.failed("boom");
    expect(snapshot()).toMatchObject([{ startedAt: 1_000, endedAt: 6_000 }]);
    vi.advanceTimersByTime(AUTO_DISMISS_MS);
    taskRegistry.start(check);
    expect(snapshot()).toMatchObject([{ state: "running", expired: false }]);
  });

  it("R4: tucking hides without stopping; a newly shown task brings running ones back", () => {
    const cancel = vi.fn();
    const task = taskRegistry.start({ ...check, cancel });
    vi.advanceTimersByTime(TASK_SHOW_DELAY_MS);
    taskRegistry.tuck();
    task?.step(1, 3);
    expect(snapshot()).toMatchObject([{ state: "running", tucked: true }]);
    taskRegistry.untuck();
    expect(snapshot()).toMatchObject([{ tucked: false }]);
    taskRegistry.tuck();
    taskRegistry.start({ key: "other", label: "Git push" });
    vi.advanceTimersByTime(TASK_SHOW_DELAY_MS);
    expect(snapshot().map((t) => t.tucked)).toEqual([false, false]);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("R14: work that ends without a final state, or throws, has failed", async () => {
    const silent = taskRegistry.run(check, async () => {
      vi.advanceTimersByTime(TASK_SHOW_DELAY_MS);
      return 1;
    });
    await expect(silent).resolves.toBe(1);
    expect(snapshot()).toMatchObject([{ state: "failed", text: "It ended without a result." }]);

    const broken = taskRegistry.run({ ...check, key: "quality:v" }, async () => {
      vi.advanceTimersByTime(TASK_SHOW_DELAY_MS);
      throw new Error("boom");
    });
    await expect(broken).rejects.toThrow("boom");
    expect(snapshot()[1]).toMatchObject({ state: "failed", text: "boom" });
  });

  it("R14: run refuses a key that is already running and does not do the work", () => {
    taskRegistry.start(check);
    const work = vi.fn(async () => {});
    expect(taskRegistry.run(check, work)).toBeNull();
    expect(work).not.toHaveBeenCalled();
  });

  it("R14: says which batch is being worked on only when there is more than one", () => {
    expect(stepText(null)).toBeNull();
    expect(stepText({ done: 0, total: 1 })).toBeNull();
    expect(stepText({ done: 0, total: 3 })).toBe("batch 1 of 3");
    expect(stepText({ done: 3, total: 3 })).toBe("batch 3 of 3");
  });
});
