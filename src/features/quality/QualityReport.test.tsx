import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckResult, Finding } from "../../api/quality";
import { MAX_CHART_FILES } from "./FileChart";
import { QualityReport } from "./QualityReport";
import { shortPath } from "./reportModel";

// The props each chart hands its bars, to hold the animation limit.
const barProps = vi.hoisted((): { dataKey?: unknown; animationDuration?: unknown }[] => []);

// jsdom measures everything as zero wide, so the charts get a fixed width instead.
vi.mock("recharts", async (importOriginal) => {
  const { cloneElement, createElement } = await import("react");
  const actual = await importOriginal<typeof import("recharts")>();
  return {
    ...actual,
    Bar: (props: import("recharts").BarProps) => {
      barProps.push(props);
      return createElement(actual.Bar, props);
    },
    ResponsiveContainer: ({ children, height }: { children: import("react").ReactElement; height: number }) =>
      cloneElement(children, { width: 320, height }),
  };
});

const finding = (line: number, over: Partial<Finding> = {}): Finding => ({
  ruleId: "no-injection",
  ruleName: "No injection.",
  ruleCheck: "Input joins a query.",
  file: "src/a.rs",
  line,
  severity: "high",
  reason: "Query joins input.",
  fix: null,
  area: "security",
  ...over,
});

const result = (over: Partial<CheckResult> = {}): CheckResult => ({
  status: "done",
  message: null,
  verdict: "blocking",
  counts: { high: 1, medium: 0, low: 0 },
  findings: [finding(3)],
  fileCounts: [{ file: "src/a.rs", high: 1, medium: 0, low: 0 }],
  files: ["src/a.rs"],
  skippedBinary: [],
  secretFiles: [],
  truncated: false,
  baseline: false,
  notes: [],
  partlyChecked: [],
  byArea: {
    security: { high: 1, medium: 0, low: 0 },
    health: { high: 0, medium: 0, low: 0 },
    efficiency: { high: 0, medium: 0, low: 0 },
    unsorted: { high: 0, medium: 0, low: 0 },
  },
  rulesByArea: { security: 1, health: 1, efficiency: 1, unsorted: 0 },
  included: "",
  ...over,
});

const none = { high: 0, medium: 0, low: 0 };
const clean = {
  verdict: "good" as const,
  counts: none,
  findings: [],
  fileCounts: [],
  byArea: { security: none, health: none, efficiency: none, unsorted: none },
};

/** The whole check's bar, which comes after the areas' own. */
const overallChart = () => screen.getAllByTestId("severity-chart").slice(-1)[0];

function show(over: Partial<CheckResult> = {}) {
  const onSelect = vi.fn();
  const view = render(<QualityReport result={result(over)} workspaceName="Shop" onSelect={onSelect} />);
  return { onSelect, ...view };
}

afterEach(() => vi.unstubAllGlobals());

describe("quality report", () => {
  it("R7: shows the verdict first with the counts and no score", () => {
    show();
    const report = screen.getByRole("region", { name: "Report" });
    const banner = report.firstElementChild as HTMLElement;
    expect(banner).toHaveTextContent("Blocking");
    expect(banner).toHaveTextContent("Shop · High 1 · Medium 0 · Low 0 · 1 file checked");
    expect(report.textContent).not.toMatch(/%|score/i);
  });

  it("R5: the area numbers and charts come above the findings, and the file chart below them", () => {
    show();
    const follows = (first: Element, second: Element) =>
      Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    const areas = screen.getByRole("list", { name: "Areas" });
    const findings = screen.getByRole("list", { name: "Findings" });
    expect(follows(areas, findings)).toBe(true);
    expect(follows(screen.getByRole("button", { name: "High 1" }), findings)).toBe(true);
    expect(follows(findings, screen.getByRole("group", { name: "Findings per file" }))).toBe(true);
  });

  it("R5: choosing part of an area's chart asks for that area's findings", () => {
    const { onSelect } = show();
    fireEvent.click(screen.getByRole("button", { name: "Security High 1" }));
    expect(onSelect).toHaveBeenLastCalledWith({ severity: "high", area: "security", total: 1 });
  });

  it("R5/R6: a report with no findings shows each area's zeros and rating", () => {
    show(clean);
    expect(screen.getByRole("listitem", { name: "Security" })).toHaveTextContent("GoodHigh 0 · Medium 0 · Low 0");
  });

  it("R6/R7: a partly checked run never shows a plain Good", () => {
    show({ ...clean, truncated: true });
    expect(screen.getAllByText("Good in the part checked")).toHaveLength(4);
    expect(screen.getByText("Only part of the change was checked.")).toBeInTheDocument();
    expect(screen.queryByText("Good")).not.toBeInTheDocument();
  });

  it("R11: a baseline is labelled as whole files and unchecked files make it partly checked", () => {
    show({ ...clean, baseline: true, truncated: true, partlyChecked: ["big.rs"] });
    expect(screen.getByText("baseline: whole files")).toBeInTheDocument();
    expect(screen.getByText("Partly checked: only part of the project was checked.")).toBeInTheDocument();
    expect(screen.queryByText("Good")).not.toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Not checked" })).toHaveTextContent(
      "Partly checked (too big to send whole): big.rs",
    );
    expect(screen.getByText("No broken rules found in the files checked.")).toBeInTheDocument();
  });

  it("R12: a failed batch names the part that failed beside the findings of the others", () => {
    const note = "Batch 2 of 3 failed: bad answer. Not checked: b.rs.";
    show({ truncated: true, notes: [note] });
    expect(screen.getByRole("list", { name: "Not checked" })).toHaveTextContent(note);
    expect(screen.getByRole("list", { name: "Findings" })).toBeInTheDocument();
    expect(screen.queryByText("baseline: whole files")).not.toBeInTheDocument();
  });

  it("R6/R7: no findings is said in words, worded as no broken rule, with no charts", () => {
    show(clean);
    expect(screen.getAllByText("Good")).toHaveLength(4);
    expect(screen.getByText("Hakiri found no broken rule.")).toBeInTheDocument();
    expect(screen.getByText("No broken rules found in the changed lines.")).toBeInTheDocument();
    expect(screen.queryByTestId("severity-chart")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Findings per file" })).not.toBeInTheDocument();
  });

  it("R6/R7: a failed or cancelled check draws no verdict and no chart", () => {
    for (const status of ["failed", "cancelled"] as const) {
      const { container, unmount } = show({ status, verdict: null });
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it("R8: lists 20 findings in the core's order, counts the rest and keeps the totals", () => {
    const findings = Array.from({ length: 25 }, (_, i) => finding(i + 1));
    show({ findings, counts: { high: 30, medium: 0, low: 0 } });
    const rows = within(screen.getByRole("list", { name: "Findings" })).getAllByRole("button");
    expect(rows).toHaveLength(20);
    expect(rows[0]).toHaveTextContent("Highno-injectionsrc/a.rs:1Query joins input.");
    expect(screen.getByText("and 10 more")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "High 30" })).toBeEnabled();
  });

  it("R8: lists all of 20 findings, with no 'and N more'", () => {
    const findings = Array.from({ length: 20 }, (_, i) => finding(i + 1));
    show({ findings, counts: { high: 20, medium: 0, low: 0 } });
    expect(within(screen.getByRole("list", { name: "Findings" })).getAllByRole("button")).toHaveLength(20);
    expect(screen.queryByText(/and \d+ more/)).not.toBeInTheDocument();
  });

  it("R8: leaves the rule id out for an unknown rule", () => {
    show({ findings: [finding(3, { ruleName: null })] });
    expect(screen.queryByText("no-injection")).not.toBeInTheDocument();
  });

  it("R6: a zero severity has no segment and a disabled button", () => {
    show();
    expect(screen.getByRole("button", { name: "Medium 0" })).toBeDisabled();
    expect(overallChart().querySelectorAll(".recharts-bar")).toHaveLength(1);
  });

  it("R6: a severity button, a file row by keyboard and a finding each ask for their detail", () => {
    const { onSelect } = show();
    fireEvent.click(screen.getByRole("button", { name: "High 1" }));
    expect(onSelect).toHaveBeenLastCalledWith({ severity: "high" });
    const row = screen.getByRole("button", { name: "src/a.rs: 1 finding" });
    fireEvent.keyDown(row, { key: "Enter" });
    fireEvent.keyDown(row, { key: " " });
    fireEvent.keyDown(row, { key: "x" });
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledTimes(4);
    expect(onSelect).toHaveBeenLastCalledWith({ file: "src/a.rs" });
    fireEvent.click(within(screen.getByRole("list", { name: "Findings" })).getByRole("button"));
    expect(onSelect).toHaveBeenLastCalledWith({ finding: finding(3) });
  });

  it("R6: clicking a segment or a file bar asks for its detail", () => {
    // Without motion the bars are drawn at once.
    const media = { matches: true, addEventListener() {}, removeEventListener() {} };
    vi.stubGlobal("matchMedia", () => media);
    const { onSelect, container } = show();
    expect(container.querySelector(".recharts-label-list")).toHaveTextContent("1");
    const segment = overallChart().querySelector(".recharts-bar-rectangle path")!;
    const bar = [...container.querySelectorAll(".recharts-bar-rectangle path")].slice(-1)[0];
    fireEvent.click(segment);
    expect(onSelect).toHaveBeenLastCalledWith({ severity: "high" });
    fireEvent.click(bar);
    expect(onSelect).toHaveBeenLastCalledWith({ file: "src/a.rs" });
  });

  it("R6: the bars of both charts animate for at most 600 ms", () => {
    barProps.length = 0;
    show();
    expect(new Set(barProps.map((p) => p.dataKey))).toEqual(new Set(["high", "total"]));
    for (const props of barProps) {
      expect(props.animationDuration).toEqual(expect.any(Number));
      expect(props.animationDuration as number).toBeLessThanOrEqual(600);
    }
  });

  it("R6: a long path is shortened, with the full one on focus and hover", () => {
    const file = "src/features/quality/very/deep/Component.tsx";
    expect(shortPath(file)).toMatch(/^….*Component\.tsx$/);
    show({ fileCounts: [{ file, high: 1, medium: 0, low: 0 }] });
    const row = screen.getByRole("button", { name: `${file}: 1 finding` });
    expect(row.querySelector("title")).toHaveTextContent(file);
    fireEvent.focus(row);
    expect(screen.getByText(file, { selector: "p" })).toBeInTheDocument();
    fireEvent.blur(row);
    expect(screen.queryByText(file, { selector: "p" })).not.toBeInTheDocument();
  });

  it("R6: draws at most 20 files and counts the others", () => {
    const fileCounts = Array.from({ length: MAX_CHART_FILES + 2 }, (_, i) => ({ file: `f${i}.rs`, high: 1, medium: 0, low: 0 }));
    show({ fileCounts });
    expect(screen.getAllByRole("button", { name: /\.rs: 1 finding/ })).toHaveLength(MAX_CHART_FILES);
    expect(screen.getByText("and 2 more files")).toBeInTheDocument();
  });
});
