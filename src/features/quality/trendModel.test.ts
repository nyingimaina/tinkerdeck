import { describe, expect, it } from "vitest";
import type { TrendPoint } from "../../api/quality";
import { areaText, chartRows, missedText, notOnGraphs, windowOf } from "./trendModel";

const none = { high: 0, medium: 0, low: 0 };
const point = (id: number, over: Partial<TrendPoint> = {}): TrendPoint => ({
  id: `p${id}`,
  finishedAt: id,
  partly: false,
  missed: "",
  security: none,
  health: none,
  efficiency: none,
  unsorted: none,
  ...over,
});
const points = (count: number) => Array.from({ length: count }, (_, i) => point(i));

describe("trend model", () => {
  it("R3: an area with no rules is a gap, never a zero", () => {
    const [row] = chartRows([point(1, { health: null, partly: true })], "health");

    expect(row).toMatchObject({ high: null, medium: null, low: null, partly: null });
    expect(areaText(null)).toBe("Not measured");
  });

  it("R3: a partly checked point is marked at its highest value and says what was missed", () => {
    const [row] = chartRows([point(1, { partly: true, missed: "big.rs", security: { high: 1, medium: 4, low: 2 } })], "security");

    expect(row.partly).toBe(4);
    expect(missedText(row.missed)).toBe("Not checked: big.rs");
    expect(missedText("")).toBe("Not checked: part of the project.");
  });

  it("A6: 1,000 points are drawn 50 at a time, newest first, and every one is reachable", () => {
    const all = points(120);
    expect(windowOf(all, 0)).toMatchObject({ start: 70, end: 120, earlier: true, later: false });
    expect(windowOf(all, 1)).toMatchObject({ start: 20, end: 70, earlier: true, later: true });
    expect(windowOf(all, 9)).toMatchObject({ start: 0, end: 20, back: 2, earlier: false });
    expect(windowOf(points(1000), 0).shown).toHaveLength(50);
    expect(windowOf(points(50), 0)).toMatchObject({ earlier: false, later: false });
  });

  it("A3: counts the newest plotted check's findings from rules with no area", () => {
    const newest = point(2, { unsorted: { high: 1, medium: 0, low: 2 } });

    expect(notOnGraphs([point(1, { unsorted: { high: 9, medium: 9, low: 9 } }), newest])).toBe(3);
    expect(notOnGraphs([])).toBe(0);
  });
});
