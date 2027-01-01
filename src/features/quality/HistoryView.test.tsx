import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckResult, HistoryEntry, HistoryPage } from "../../api/quality";

const { quality } = vi.hoisted(() => ({
  quality: {
    historyPage: vi.fn(),
    historyReport: vi.fn(),
    runCheck: vi.fn(),
    availability: vi.fn(),
    starterRules: vi.fn(),
    sortRules: vi.fn(),
    rules: vi.fn(),
    historyTrends: vi.fn(),
    historyOverview: vi.fn(),
  },
}));
vi.mock("../../api/quality", () => ({ qualityApi: quality }));
vi.mock("../../api/tauri", () => ({ api: { hakiriCancelGenerate: vi.fn() }, errorText: String }));
vi.mock("../../api/tasks", () => ({ withTaskProgress: (_id: string, _on: unknown, run: () => unknown) => run() }));

import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { holdCheckRun, resetCheckRuns, startCheck } from "./checkRuns";
import { HistoryView } from "./HistoryView";
import { QualityTab } from "./QualityTab.tsx";
// Lazy; loaded up front so no test's time limit pays for them.
import "./QualityReport";
import "./TrendsView";

const none = { high: 0, medium: 0, low: 0 };

const entry = (id: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: `e${id}`,
  finishedAt: new Date(2027, 0, 1, 9, 30).getTime() - id * 60_000,
  mode: "uncommitted",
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

/** What the core answers for `total` saved checks. */
const pageOf = (total: number, page: number): HistoryPage => ({
  entries: Array.from({ length: Math.min(20, total - (page - 1) * 20) }, (_, i) => entry((page - 1) * 20 + i)),
  page,
  pages: Math.max(1, Math.ceil(total / 20)),
  total,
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
  baseline: false,
  notes: [],
  partlyChecked: [],
  byArea: { security: none, health: none, efficiency: none, unsorted: none },
  rulesByArea: { security: 1, health: 1, efficiency: 1, unsorted: 0 },
  included: "",
};

const serve = (total: number) => quality.historyPage.mockImplementation(async (_w: string, page: number) => pageOf(total, page));
const view = <HistoryView workspaceId="w" workspaceName="Shop" active />;
/** The table's rows, without its heading. */
const rows = () => screen.getAllByRole("row").slice(1);
const ready = () => waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument());

beforeEach(() => {
  resetCheckRuns();
  taskRegistry.reset();
  Object.values(quality).forEach((f) => f.mockReset());
  serve(45);
  quality.historyReport.mockResolvedValue({ state: "full", entry: entry(21), result });
  quality.runCheck.mockResolvedValue(result);
  quality.availability.mockResolvedValue({ reason: null, included: "" });
  quality.sortRules.mockResolvedValue({ status: "notNeeded", message: null, sorted: 0 });
  quality.starterRules.mockResolvedValue({ status: "notNeeded", message: null, rules: [], saved: false });
  quality.rules.mockResolvedValue({ notice: null, defaults: [], global: [], workspace: [], starterDone: true });
  quality.historyTrends.mockResolvedValue([]);
  quality.historyOverview.mockResolvedValue({
    latest: null,
    previous: null,
    newerNotCounted: false,
    rulesDiffer: { security: false, health: false, efficiency: false },
  });
});

describe("history", () => {
  it("R4: 45 checks make pages of 20, 20 and 5", async () => {
    render(view);
    await ready();
    expect(rows()).toHaveLength(20);
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Newer" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    await screen.findByText("Page 2 of 3");
    expect(rows()).toHaveLength(20);
    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    await screen.findByText("Page 3 of 3");
    expect(rows()).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Older" })).toBeDisabled();
    expect(quality.historyReport).not.toHaveBeenCalled();
  });

  it("R4: a row shows the time, type, rating, counts and what went wrong", async () => {
    quality.historyPage.mockResolvedValue({
      entries: [entry(1, { mode: "baseline", verdict: "blocking", counts: { high: 2, medium: 1, low: 0 }, stopped: true, partly: true })],
      page: 1,
      pages: 1,
      total: 1,
    });
    render(view);
    await ready();

    const row = rows()[0];
    for (const text of [/2027/, "Whole project (baseline)", "Blocking", "High 2 · Medium 1 · Low 0", "Stopped, Partly checked"]) {
      expect(row).toHaveTextContent(text);
    }
  });

  it("R4: exactly 20 checks make one page and no page buttons", async () => {
    serve(20);
    render(view);
    await ready();

    expect(rows()).toHaveLength(20);
    expect(screen.queryByRole("navigation", { name: "History pages" })).toBeNull();
  });

  it("R5: a finding and an area segment of a saved full report open their detail", async () => {
    const finding = (ruleId: string, area: "security" | "health", file: string) => ({
      ruleId,
      ruleName: `Rule ${ruleId}`,
      ruleCheck: null,
      file,
      line: 3,
      severity: "high" as const,
      reason: "Broken.",
      fix: `Fix ${ruleId}.`,
      area,
    });
    const one = { high: 1, medium: 0, low: 0 };
    const byArea = { security: one, health: one, efficiency: none, unsorted: none };
    const counts = { high: 2, medium: 0, low: 0 };
    const findings = [finding("tidy", "health", "b.rs"), finding("keys", "security", "a.rs")];
    quality.historyReport.mockResolvedValue({
      state: "full",
      entry: entry(0, { verdict: "blocking", counts, byArea }),
      result: { ...result, verdict: "blocking", counts, findings },
    });
    render(view);
    await ready();
    fireEvent.click(rows()[0]);
    const list = await screen.findByRole("list", { name: "Findings" });

    fireEvent.click(within(list).getAllByRole("button")[0]);
    let detail = await screen.findByRole("list", { name: "Detail" });
    for (const text of ["Rule: Rule tidy", "b.rs:3", "Suggested fix: Fix tidy."]) expect(detail).toHaveTextContent(text);

    fireEvent.click(screen.getByRole("button", { name: "Security High 1" }));
    detail = screen.getByRole("list", { name: "Detail" });
    for (const text of ["Rule: Rule keys", "a.rs:3", "Suggested fix: Fix keys."]) expect(detail).toHaveTextContent(text);
    expect(detail).not.toHaveTextContent("b.rs");
  });

  it("R4: opening a row by keyboard shows its report, and back returns to the same page", async () => {
    const user = userEvent.setup();
    render(view);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    await screen.findByText("Page 2 of 3");

    rows()[1].focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("region", { name: "Saved result" })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Report" })).toHaveTextContent("Shop");
    expect(quality.historyReport).toHaveBeenCalledWith("w", "e21");

    await user.click(screen.getByRole("button", { name: "Back to history" }));
    expect(await screen.findByText("Page 2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Past checks" })).toHaveFocus();
  });

  it("R4: a check finishing meanwhile appears in the list but leaves the opened report", async () => {
    const release = holdCheckRun("w");
    render(view);
    await ready();

    await act(async () => startCheck("w", { mode: "uncommitted", commit: null }, false, ""));
    await waitFor(() => expect(quality.historyPage).toHaveBeenCalledTimes(2));

    serve(46);
    fireEvent.click(rows()[0]);
    await screen.findByRole("region", { name: "Report" });
    const reads = quality.historyPage.mock.calls.length;
    await act(async () => startCheck("w", { mode: "uncommitted", commit: null }, false, ""));

    expect(screen.getByRole("region", { name: "Report" })).toBeInTheDocument();
    expect(quality.historyReport).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(quality.historyPage.mock.calls.length).toBeGreaterThan(reads));
    release();
  });

  it("R4: an entry trimmed meanwhile says it is no longer kept", async () => {
    quality.historyReport.mockResolvedValue({ state: "gone", entry: null, result: null });
    render(view);
    await ready();

    fireEvent.click(rows()[0]);

    expect(await screen.findByText("This check is no longer kept.")).toBeInTheDocument();
  });

  it("R4: a report that cannot be opened is said and can be tried again", async () => {
    quality.historyReport.mockRejectedValueOnce("damaged");
    render(view);
    await ready();
    fireEvent.click(rows()[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be opened: damaged");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("region", { name: "Saved result" })).toBeInTheDocument();
  });

  it("R4: says it is loading, then that nothing has been saved", async () => {
    serve(0);
    render(view);
    expect(screen.getByRole("status")).toHaveTextContent("Loading history…");

    expect(await screen.findByText("No check has been saved yet.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("R4: a history that cannot be read is an error, not an empty list", async () => {
    quality.historyPage.mockRejectedValue("damaged");
    render(view);

    expect(await screen.findByRole("alert")).toHaveTextContent("History could not be read: damaged");
    expect(screen.queryByText("No check has been saved yet.")).toBeNull();
  });

  it("A4: on a narrow window the list is still readable and opens by touch", async () => {
    const width = window.innerWidth;
    window.innerWidth = 360;
    try {
      render(view);
      // The list is drawn as cards, not as a table.
      await waitFor(() => {
        expect(screen.getAllByText("Uncommitted changes")).toHaveLength(20);
        expect(screen.queryByRole("table")).toBeNull();
      });
      fireEvent.click(screen.getAllByText("Uncommitted changes")[0]);
      expect(await screen.findByRole("button", { name: "Back to history" })).toBeInTheDocument();
    } finally {
      window.innerWidth = width;
    }
  });

  it("R3/R4: the tab offers Trends and History, each read only once visited", async () => {
    render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Run check" })).toBeEnabled());
    await waitFor(() => expect(quality.historyPage).toHaveBeenCalledTimes(1));
    expect(quality.historyTrends).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "History" }));
    const history = await screen.findByRole("tabpanel", { name: "History" });
    expect(await within(history).findByText("Page 1 of 3")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Trends" }));
    const trends = await screen.findByRole("tabpanel", { name: "Trends" });
    expect(await within(trends).findByText("Run a whole-project check to see trends here.")).toBeInTheDocument();
  });
});
