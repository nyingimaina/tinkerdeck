import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_DISMISS_MS } from "../useAutoDismiss";
import { TASK_SHOW_DELAY_MS, taskRegistry } from "./taskRegistry";
import { trackTask } from "./trackTask";

const snapshot = () => taskRegistry.getSnapshot();
const show = () => vi.advanceTimersByTime(TASK_SHOW_DELAY_MS);
const never = () => new Promise<void>(() => {});

/** Work that ends when the test says so. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  taskRegistry.reset();
  vi.useRealTimers();
});

describe("trackTask", () => {
  it("R5: starts the work at once, gives back its value, and offers Stop only when given one", async () => {
    const answer = deferred<number>();
    const work = vi.fn(() => answer.promise);
    const result = trackTask({ label: "Listing" }, work);
    expect(work).toHaveBeenCalledTimes(1);
    show();
    expect(snapshot()).toMatchObject([{ label: "Listing", cancel: null, stripOnly: false }]);
    answer.resolve(7);
    await expect(result).resolves.toBe(7);
    expect(snapshot()).toMatchObject([{ state: "done" }]);
  });

  it("R5: a task the work marks stopped stays stopped when the answer arrives", async () => {
    const answer = deferred<void>();
    const cancel = vi.fn();
    const result = trackTask({ label: "Search", cancel }, async (task) => {
      await answer.promise;
      task?.cancelled();
    });
    show();
    expect(snapshot()[0].cancel).toBe(cancel);
    answer.resolve();
    await result;
    expect(snapshot()).toMatchObject([{ state: "cancelled", cancel: null }]);
  });

  it.each([
    ["a string", "No remote."],
    ["an Error", new Error("No remote.")],
  ])("R5: %s thrown fails the task and reaches the caller unchanged", async (_name, thrown) => {
    const answer = deferred<void>();
    const result = trackTask({ label: "Push" }, () => answer.promise);
    show();
    answer.reject(thrown);
    await expect(result).rejects.toBe(thrown);
    expect(snapshot()).toMatchObject([{ state: "failed", text: "No remote." }]);
  });

  it("R5: work that throws before returning throws the same way", () => {
    const thrown = new Error("Bad.");
    const work = (): Promise<void> => {
      throw thrown;
    };
    expect(() => trackTask({ label: "Push" }, work)).toThrow(thrown);
    expect(snapshot()).toEqual([]);
  });

  it("R5: an answer can still count as a failure", async () => {
    const answer = deferred<{ ok: boolean }>();
    const result = trackTask(
      { label: "Models" },
      () => answer.promise,
      (r) => (r.ok ? null : "Not listed."),
    );
    show();
    answer.resolve({ ok: false });
    await expect(result).resolves.toEqual({ ok: false });
    expect(snapshot()).toMatchObject([{ state: "failed", text: "Not listed." }]);
  });

  it("R5: calls without a key never refuse each other; with one, the latest takes its place", async () => {
    const first = deferred<void>();
    void trackTask({ label: "a" }, never);
    void trackTask({ label: "a" }, never);
    const old = trackTask({ label: "b", key: "k" }, () => first.promise);
    void trackTask({ label: "c", key: "k" }, never);
    expect(snapshot().map((t) => t.label)).toEqual(["a", "a", "c"]);
    show();
    first.resolve();
    await old;
    expect(snapshot().map((t) => t.state)).toEqual(["running", "running", "running"]);
  });
});

describe("task registry: strip-only tasks and drop", () => {
  it("R8: a strip-only task leaves hidden tasks hidden, and a failed one leaves with the strip", () => {
    taskRegistry.start({ key: "a", label: "Check" });
    show();
    taskRegistry.tuck();
    const quiet = taskRegistry.start({ key: "s", label: "Analyse", stripOnly: true });
    show();
    expect(snapshot()).toMatchObject([{ tucked: true }, { visible: true, stripOnly: true }]);
    quiet?.failed("No.");
    vi.advanceTimersByTime(AUTO_DISMISS_MS);
    expect(snapshot().map((t) => t.key)).toEqual(["a"]);
  });

  it("R8: drop takes away only the running task of that key and leaves no timer", () => {
    const task = taskRegistry.start({ key: "a", label: "Check" });
    taskRegistry.drop("other");
    expect(snapshot()).toHaveLength(1);
    taskRegistry.drop("a");
    task?.done();
    expect(snapshot()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
