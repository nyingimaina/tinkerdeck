import { describe, expect, it } from "vitest";
import { orderTabs, pruneRecencies, pruneRecency, touchRecency } from "./tabRecency";

describe("tabRecency: one most-recently-activated list per workspace (R6)", () => {
  it("R6: activating a tab moves it to the front without duplicating it", () => {
    expect(touchRecency(["t1", "t2", "console-a1"], "t2")).toEqual(["t2", "t1", "console-a1"]);
    expect(touchRecency(["t1", "t2"], "e1")).toEqual(["e1", "t1", "t2"]);
    expect(touchRecency([], "t1")).toEqual(["t1"]);
  });

  it("R6: orders open tabs by recency first, then keeps untouched open tabs in their supplied order", () => {
    expect(orderTabs(["t1", "t2", "console-a1", "e1", "browser:a1"], ["e1", "t2"])).toEqual([
      "e1",
      "t2",
      "t1",
      "console-a1",
      "browser:a1",
    ]);
    expect(orderTabs(["t1", "t2"], [])).toEqual(["t1", "t2"]);
  });

  it("R6: ignores recency ids that are no longer open and never duplicates an open id", () => {
    expect(orderTabs(["t1", "t2"], ["gone", "t2", "gone", "t1"])).toEqual(["t2", "t1"]);
    expect(orderTabs(["t1", "t1", "t2"], ["t1"])).toEqual(["t1", "t2"]);
  });

  it("R6: pruning removes closed tabs, drops empty workspaces and keeps the same object when unchanged", () => {
    expect(pruneRecency(["t3", "t2", "gone", "t1"], ["t1", "t2", "t3"])).toEqual(["t3", "t2", "t1"]);
    expect(pruneRecency(["t1"], ["t2"])).toEqual([]);

    const current = { a: ["t1", "t2"], b: ["x"], c: ["y"] };
    const unchanged = pruneRecencies(current, { a: ["t1", "t2"], b: ["x"], c: ["y"] });
    expect(unchanged).toBe(current);

    const pruned = pruneRecencies(current, { a: ["t2"], b: [], c: ["y", "z"] });
    expect(pruned).toEqual({ a: ["t2"], c: ["y"] });
    expect(pruned).not.toBe(current);
  });
});
