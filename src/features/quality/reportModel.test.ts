import { describe, expect, it } from "vitest";
import type { CheckResult, Finding } from "../../api/quality";
import { areaRating, selected, SHOWN_FINDINGS, verdictWord } from "./reportModel";

const finding = (line: number, file = "a.rs"): Finding => ({
  ruleId: "x",
  ruleName: null,
  ruleCheck: null,
  file,
  line,
  severity: "low",
  reason: "Reason.",
  fix: null,
  area: null,
});

const result = (findings: Finding[]): CheckResult => ({
  status: "done",
  message: null,
  verdict: "needsAttention",
  counts: { high: 0, medium: 0, low: 40 },
  findings,
  fileCounts: [
    { file: "a.rs", high: 0, medium: 0, low: 30 },
    { file: "c.rs", high: 0, medium: 0, low: 10 },
  ],
  files: ["a.rs", "c.rs"],
  skippedBinary: [],
  secretFiles: [],
  truncated: false,
  baseline: false,
  notes: [],
  partlyChecked: [],
  byArea: {
    security: { high: 0, medium: 0, low: 0 },
    health: { high: 0, medium: 0, low: 0 },
    efficiency: { high: 0, medium: 0, low: 0 },
    unsorted: { high: 0, medium: 0, low: 40 },
  },
  rulesByArea: { security: 0, health: 0, efficiency: 0, unsorted: 1 },
  included: "",
});

describe("report model", () => {
  it("R8: a file's detail lists at most 20 of its findings and counts all the rest", () => {
    const findings = [finding(1, "b.rs"), ...Array.from({ length: 25 }, (_, i) => finding(i + 1))];
    const { title, shown, more } = selected(result(findings), { file: "a.rs" });
    expect(title).toBe("a.rs");
    expect(shown).toHaveLength(SHOWN_FINDINGS);
    expect(shown.every((f) => f.file === "a.rs")).toBe(true);
    expect(more).toBe(10);
  });

  it("R7: findings the core did not send are still counted", () => {
    expect(selected(result([]), { file: "c.rs" })).toMatchObject({ shown: [], more: 10 });
    expect(selected(result([]), { file: "gone.rs" })).toMatchObject({ shown: [], more: 0 });
  });

  it("R6: only a partly checked Good is worded differently", () => {
    expect(verdictWord("good", true)).toBe("Good in the part checked");
    expect(verdictWord("good", false)).toBe("Good");
    expect(verdictWord("blocking", true)).toBe("Blocking");
  });

  it("R6: an area is rated by its worst finding, and never Good without rules", () => {
    const word = (high: number, medium: number, low: number, rules = 1) =>
      areaRating({ high, medium, low }, rules, false).word;
    expect(word(1, 0, 40)).toBe("Blocking");
    expect(word(0, 1, 0)).toBe("Needs attention");
    expect(word(0, 0, 1)).toBe("Needs attention");
    expect(word(0, 0, 0)).toBe("Good");
    expect(word(0, 0, 0, 0)).toBe("Not measured");
    expect(areaRating(null, 3, false)).toEqual({ verdict: null, word: "Not measured" });
  });

  it("R5: an area's selection lists only that area's findings of that severity", () => {
    const findings = [finding(1), { ...finding(2), area: "security" as const }, { ...finding(3), area: "health" as const }];
    const { title, shown, more } = selected(result(findings), { severity: "low", area: "security", total: 4 });
    expect(title).toBe("Security: Low findings");
    expect(shown.map((f) => f.line)).toEqual([2]);
    expect(more).toBe(3);
  });
});
