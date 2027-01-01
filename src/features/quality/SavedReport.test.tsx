import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckResult, HistoryEntry, SavedReport as Saved } from "../../api/quality";

const { quality } = vi.hoisted(() => ({
  quality: { historyPage: vi.fn(), historyReport: vi.fn(), runCheck: vi.fn() },
}));
vi.mock("../../api/quality", () => ({ qualityApi: quality }));
vi.mock("../../api/tauri", () => ({ api: { gitLog: vi.fn(), hakiriCancelGenerate: vi.fn() }, errorText: String }));
vi.mock("../../api/tasks", () => ({ withTaskProgress: (_id: string, _on: unknown, run: () => unknown) => run() }));

import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { resetCheckRuns } from "./checkRuns";
import { LatestSaved } from "./LatestSaved";
import { QualityControls } from "./QualityControls";
import { checkType, SavedReport } from "./SavedReport";
// The report is lazy and brings recharts; load it up front so no test's time limit pays for that.
import "./QualityReport";

const none = { high: 0, medium: 0, low: 0 };

const entry = (over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: "e1",
  finishedAt: new Date(2027, 0, 1, 9, 30).getTime(),
  mode: "baseline",
  commit: null,
  verdict: "good",
  counts: none,
  byArea: { security: none, health: none, efficiency: none, unsorted: none },
  rulesByArea: { security: 1, health: 1, efficiency: 1, unsorted: 0 },
  partly: false,
  stopped: false,
  failed: false,
  missed: "",
  ...over,
});

const result: CheckResult = {
  status: "done",
  message: null,
  findings: [],
  counts: none,
  verdict: "good",
  fileCounts: [],
  files: ["a.rs"],
  skippedBinary: [],
  secretFiles: [],
  truncated: false,
  baseline: true,
  notes: [],
  partlyChecked: [],
  byArea: { security: none, health: none, efficiency: none, unsorted: none },
  rulesByArea: { security: 1, health: 1, efficiency: 1, unsorted: 0 },
  included: "",
};

const full: Saved = { state: "full", entry: entry(), result };
const page = (entries: HistoryEntry[]) => ({ entries, page: 1, pages: 1, total: entries.length });

beforeEach(() => {
  resetCheckRuns();
  taskRegistry.reset();
  Object.values(quality).forEach((f) => f.mockReset());
  quality.historyPage.mockResolvedValue(page([entry()]));
  quality.historyReport.mockResolvedValue(full);
});

const controls = (active = true) => (
  <QualityControls workspaceId="w" workspaceName="Shop" included="" waiting={false} active={active} />
);

describe("saved results", () => {
  it("R1: a tab with nothing in memory shows the newest saved report with its type and time", async () => {
    render(controls());

    expect(await screen.findByRole("region", { name: "Saved result" })).toHaveTextContent(
      /Saved result: Whole project \(baseline\), .*2027/,
    );
    expect(await screen.findByRole("region", { name: "Report" })).toHaveTextContent("Shop");
    expect(quality.historyPage).toHaveBeenCalledWith("w", 1);
    expect(quality.historyReport).toHaveBeenCalledWith("w", "e1");
    expect(quality.runCheck).not.toHaveBeenCalled();
  });

  it("R1: a stopped check with failed parts is labelled so", () => {
    const saved: Saved = { ...full, entry: entry({ stopped: true, failed: true, partly: true }) };
    render(<SavedReport saved={saved} workspaceName="Shop" onDetail={vi.fn()} />);

    expect(screen.getByText(/Saved result:/)).toHaveTextContent("Stopped · Some parts failed · Partly checked");
  });

  it("R2: a check whose full report was dropped still shows its summary", () => {
    const saved: Saved = {
      state: "summaryOnly",
      entry: entry({ counts: { high: 0, medium: 2, low: 1 }, verdict: "needsAttention", missed: "big.rs" }),
      result: null,
    };
    render(<SavedReport saved={saved} workspaceName="Shop" onDetail={vi.fn()} />);

    expect(screen.getByText("Needs attention")).toBeInTheDocument();
    expect(screen.getByText("High 0 · Medium 2 · Low 1")).toBeInTheDocument();
    expect(screen.getByText("Not checked: big.rs")).toBeInTheDocument();
    expect(screen.getByText("The findings and files of this check are no longer stored.")).toBeInTheDocument();
  });

  it("R5/R6: a summary-only report shows the saved numbers per area and charts, and no lists", async () => {
    const saved: Saved = {
      state: "summaryOnly",
      entry: entry({
        counts: { high: 1, medium: 0, low: 0 },
        verdict: "blocking",
        byArea: { security: { high: 1, medium: 0, low: 0 }, health: none, efficiency: none, unsorted: none },
        rulesByArea: { security: 2, health: 1, efficiency: 0, unsorted: 0 },
      }),
      result: null,
    };
    render(<SavedReport saved={saved} workspaceName="Shop" onDetail={vi.fn()} />);

    expect(await screen.findByRole("listitem", { name: "Security" })).toHaveTextContent("Blocking");
    expect(screen.getByRole("listitem", { name: "Health" })).toHaveTextContent("GoodHigh 0");
    expect(screen.getByRole("listitem", { name: "Efficiency" }).textContent).toBe("EfficiencyNot measured");
    expect(await screen.findAllByTestId("severity-chart")).toHaveLength(2);
    expect(screen.queryByRole("list", { name: "Findings" })).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/Files checked/)).toBeNull();
  });

  it("R5: a full saved report shows the numbers per area saved with it", async () => {
    const byArea = { security: none, health: { high: 0, medium: 0, low: 4 }, efficiency: none, unsorted: none };
    render(<SavedReport saved={{ ...full, entry: entry({ byArea }) }} workspaceName="Shop" onDetail={vi.fn()} />);

    expect(await screen.findByRole("listitem", { name: "Health" })).toHaveTextContent("Needs attention");
  });

  it("R2: a check that is gone says it is no longer kept", () => {
    render(<SavedReport saved={{ state: "gone", entry: null, result: null }} workspaceName="Shop" onDetail={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent("This check is no longer kept.");
  });

  it("R2: a check since a commit names it, a full hash shortened", () => {
    const hash = "0123456789abcdef0123456789abcdef01234567";
    expect(checkType(entry({ mode: "since", commit: hash }))).toBe("Changed since a commit I pick (0123456789)");
    expect(checkType(entry({ mode: "since", commit: "release-branch" }))).toContain("(release-branch)");
  });

  it("R1: with nothing saved the view stays empty", async () => {
    quality.historyPage.mockResolvedValue(page([]));
    render(controls());

    await waitFor(() => expect(quality.historyPage).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Saved result" })).toBeNull();
    expect(quality.historyReport).not.toHaveBeenCalled();
  });

  it("R1: a history that cannot be read is said, never shown as no checks", async () => {
    quality.historyPage.mockRejectedValue("damaged");
    render(controls());

    expect(await screen.findByRole("alert")).toHaveTextContent("could not be shown: damaged");
  });

  it("R1: a hidden view reads nothing", () => {
    render(<LatestSaved workspaceId="w" workspaceName="Shop" active={false} onDetail={vi.fn()} />);

    expect(quality.historyPage).not.toHaveBeenCalled();
  });
});
