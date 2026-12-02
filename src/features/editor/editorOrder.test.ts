import { describe, expect, it } from "vitest";
import { TAB_LIMIT, touchedTab, trimRestoredTabs } from "./editorOrder";

describe("the ten-tab window (R13)", () => {
  it("R13: the limit is ten, the newest tab is leftmost and fewer than ten close nothing", () => {
    expect(TAB_LIMIT).toBe(10);
    expect(touchedTab([], "a")).toEqual({ order: ["a"], evicted: [] });
    expect(touchedTab(["a", "b"], "c")).toEqual({ order: ["c", "a", "b"], evicted: [] });
  });

  it("R13: opening an eleventh tab closes the least recently used tab", () => {
    let order: string[] = [];
    for (let i = 0; i < 10; i++) order = touchedTab(order, `t${i}`).order;

    const change = touchedTab(order, "t10");

    expect(change.order).toHaveLength(10);
    expect(change.evicted).toEqual(["t0"]);
    expect(change.order[0]).toBe("t10");
    expect(change.order).not.toContain("t0");
  });

  it("R13: clicking an open tab moves it leftmost and closes nothing", () => {
    let order: string[] = [];
    for (let i = 0; i < 10; i++) order = touchedTab(order, `t${i}`).order;

    const change = touchedTab(order, "t4");

    expect(change.evicted).toEqual([]);
    expect(change.order).toHaveLength(10);
    expect(change.order[0]).toBe("t4");
  });

  it("R13: restored tabs keep the ten most recently used by stored last-used time", () => {
    const restored = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, lastUsed: i }));

    const { kept, evicted } = trimRestoredTabs(restored);

    expect(kept).toHaveLength(10);
    expect(kept.map((tab) => tab.id)).toEqual(["t11", "t10", "t9", "t8", "t7", "t6", "t5", "t4", "t3", "t2"]);
    expect(evicted.map((tab) => tab.id)).toEqual(["t1", "t0"]);
  });

  it("R13: startup with ten or fewer tabs keeps them all", () => {
    const restored = [
      { id: "old", lastUsed: 1 },
      { id: "new", lastUsed: 9 },
    ];

    const { kept, evicted } = trimRestoredTabs(restored);

    expect(kept.map((tab) => tab.id)).toEqual(["new", "old"]);
    expect(evicted).toEqual([]);
  });
});
