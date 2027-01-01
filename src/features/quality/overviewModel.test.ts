import { describe, expect, it } from "vitest";
import type { HistoryEntry, HistoryOverview } from "../../api/quality";
import { areaChange, checkedText } from "./overviewModel";

const none = { high: 0, medium: 0, low: 0 };
const entry = (security: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: "e",
  finishedAt: 0,
  mode: "baseline",
  commit: null,
  verdict: "good",
  counts: none,
  byArea: { security: { high: security, medium: 1, low: 1 }, health: none, efficiency: none, unsorted: none },
  rulesByArea: { security: 2, health: 1, efficiency: 0, unsorted: 0 },
  partly: false,
  stopped: false,
  failed: false,
  missed: "",
  ...over,
});

const overview = (latest: HistoryEntry, previous: HistoryEntry | null, differ = false): HistoryOverview => ({
  latest,
  previous,
  newerNotCounted: false,
  rulesDiffer: { security: differ, health: false, efficiency: false },
});

describe("overview sentences", () => {
  it("R9: the change is in the total of all severities since the check before", () => {
    const text = (now: number, before: number) => areaChange(overview(entry(now), entry(before)), "security")?.text;
    expect(text(1, 4)).toBe("3 fewer since the check before");
    expect(text(4, 2)).toBe("2 more since the check before");
    expect(text(2, 2)).toBe("No change since the check before");
  });

  it("R9: with no earlier measure there is nothing to compare, and an area not measured says no change", () => {
    const first = { text: "No earlier check to compare with", cautions: [] };
    expect(areaChange(overview(entry(1), null), "security")).toEqual(first);
    const unmeasured = entry(1, { rulesByArea: { security: 0, health: 1, efficiency: 0, unsorted: 0 } });
    expect(areaChange(overview(entry(1), unmeasured, true), "security")).toEqual(first);
    expect(areaChange(overview(entry(1), entry(1)), "efficiency")).toBeNull();
  });

  it("R9: differing rules or a partly checked check of either side are said beside the change", () => {
    const cautions = (latest: boolean, previous: boolean, differ: boolean) =>
      areaChange(overview(entry(1, { partly: latest }), entry(1, { partly: previous }), differ), "security")?.cautions;
    expect(cautions(false, false, false)).toEqual([]);
    expect(cautions(false, false, true)).toEqual(["The rules differ between these two checks."]);
    const partly = ["One of these two checks was only partly checked."];
    expect(cautions(true, false, false)).toEqual(partly);
    expect(cautions(false, true, false)).toEqual(partly);
  });

  it("R9: the age is in the largest unit it fills, with the number of rules", () => {
    const at = (age: number) => checkedText(entry(1), "security", age);
    expect(at(-5_000)).toBe("Checked just now against 2 rules");
    expect(at(59_000)).toBe("Checked just now against 2 rules");
    expect(at(60_000)).toBe("Checked 1 minute ago against 2 rules");
    expect(at(3 * 86_400_000)).toBe("Checked 3 days ago against 2 rules");
    expect(at(40 * 86_400_000)).toBe("Checked 1 month ago against 2 rules");
    expect(at(800 * 86_400_000)).toBe("Checked 2 years ago against 2 rules");
    expect(checkedText(entry(1), "health", 7_200_000)).toBe("Checked 2 hours ago against 1 rule");
  });
});
