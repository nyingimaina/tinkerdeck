import { describe, expect, it } from "vitest";
import type { CheckResult, Finding } from "../../api/quality";
import { selected, SHOWN_FINDINGS, verdictWord } from "./reportModel";

const finding = (line: number, file = "a.rs"): Finding => ({
  ruleId: "x",
  ruleName: null,
  ruleCheck: null,
  file,
  line,
  severity: "low",
  reason: "Reason.",
  fix: null,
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

  it("R7: only a partly checked Clean is worded differently", () => {
    expect(verdictWord("clean", true)).toBe("Clean in the part checked");
    expect(verdictWord("clean", false)).toBe("Clean");
    expect(verdictWord("blocking", true)).toBe("Blocking");
  });
});
