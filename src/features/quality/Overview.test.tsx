import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryEntry, HistoryOverview } from "../../api/quality";

const { quality } = vi.hoisted(() => ({ quality: { historyOverview: vi.fn(), runCheck: vi.fn() } }));
vi.mock("../../api/quality", () => ({ qualityApi: quality }));
vi.mock("../../api/tauri", () => ({ api: { hakiriCancelGenerate: vi.fn() }, errorText: String }));
vi.mock("../../api/tasks", () => ({ withTaskProgress: (_id: string, _on: unknown, run: () => unknown) => run() }));

import { taskRegistry } from "../../shared/tasks/taskRegistry";
import { holdCheckRun, resetCheckRuns, startCheck } from "./checkRuns";
import { Overview } from "./Overview";
// The cards are lazy and bring recharts; load it up front so no test's time limit pays for that.
import "./AreaCards";

const none = { high: 0, medium: 0, low: 0 };
const entry = (security: number, over: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id: `e${security}`,
  finishedAt: Date.now() - 3 * 86_400_000,
  mode: "baseline",
  commit: null,
  verdict: "blocking",
  counts: { high: security, medium: 0, low: 0 },
  byArea: { security: { high: security, medium: 0, low: 0 }, health: none, efficiency: none, unsorted: none },
  rulesByArea: { security: 2, health: 1, efficiency: 0, unsorted: 0 },
  partly: false,
  stopped: false,
  failed: false,
  missed: "",
  ...over,
});

const overview = (over: Partial<HistoryOverview> = {}): HistoryOverview => ({
  latest: entry(1),
  previous: entry(4),
  newerNotCounted: false,
  rulesDiffer: { security: false, health: false, efficiency: false },
  ...over,
});

const card = (name: string) => screen.findByRole("listitem", { name: `${name} overview` });

beforeEach(() => {
  resetCheckRuns();
  taskRegistry.reset();
  quality.historyOverview.mockReset();
  quality.historyOverview.mockResolvedValue(overview());
});

describe("overview", () => {
  it("R9: each card shows rating, counts, change, rules, age and what the area means", async () => {
    render(<Overview workspaceId="w" active />);
    const security = await card("Security");
    for (const text of [
      "Blocking",
      "High 1 · Medium 0 · Low 0",
      "3 fewer since the check before",
      "Checked 3 days ago against 2 rules",
      "Security is about",
    ]) {
      expect(security).toHaveTextContent(text);
    }
    expect(await card("Health")).toHaveTextContent("Checked 3 days ago against 1 rule");
    const efficiency = await card("Efficiency");
    expect(efficiency).toHaveTextContent("Not measured");
    expect(efficiency).not.toHaveTextContent("since the check before");
    expect(screen.getByText(/The code as it was at the latest whole-project check/)).toBeInTheDocument();
    expect(screen.queryByText(/is not counted here/)).not.toBeInTheDocument();
  });

  it("R9: cautions sit on the card they belong to, and uncounted findings and checks are said", async () => {
    const latest = entry(1);
    latest.byArea = { ...latest.byArea, unsorted: { high: 0, medium: 2, low: 0 } };
    quality.historyOverview.mockResolvedValue(
      overview({ latest, newerNotCounted: true, rulesDiffer: { security: true, health: false, efficiency: false } }),
    );
    render(<Overview workspaceId="w" active />);
    expect(await card("Security")).toHaveTextContent("The rules differ between these two checks.");
    expect(await card("Health")).not.toHaveTextContent("The rules differ");
    expect(screen.getByText(/2 findings come from rules with no area/)).toBeInTheDocument();
    expect(screen.getByText(/A newer whole-project check was stopped or had parts fail/)).toBeInTheDocument();
  });

  it("R9: with no check that counts the cards are Not measured and say how to measure", async () => {
    quality.historyOverview.mockResolvedValue(overview({ latest: null, previous: null, newerNotCounted: true }));
    render(<Overview workspaceId="w" active />);
    for (const name of ["Security", "Health", "Efficiency"]) {
      const found = await card(name);
      expect(found).toHaveTextContent("Not measured");
      expect(found).toHaveTextContent("choose “Whole project (baseline)” and press Run check");
      expect(found).not.toHaveTextContent("Checked");
    }
    expect(screen.getByText("No whole-project check is counted yet.")).toBeInTheDocument();
    expect(screen.getByText(/is not counted here/)).toBeInTheDocument();
  });

  it("R11: a history that cannot be read is said, with no cards, and can be tried again", async () => {
    quality.historyOverview.mockRejectedValueOnce("damaged");
    render(<Overview workspaceId="w" active />);
    expect(await screen.findByRole("alert")).toHaveTextContent("The overview could not be read: damaged");
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    act(() => screen.getByRole("button", { name: "Try again" }).click());
    expect(await card("Security")).toBeInTheDocument();
  });

  it("R9: a check that finishes updates the cards without reopening, and nothing is read while hidden", async () => {
    const { rerender } = render(<Overview workspaceId="w" active={false} />);
    expect(quality.historyOverview).not.toHaveBeenCalled();
    rerender(<Overview workspaceId="w" active />);
    expect(await card("Security")).toHaveTextContent("3 fewer");

    quality.historyOverview.mockResolvedValue(overview({ latest: entry(6), previous: entry(1) }));
    quality.runCheck.mockResolvedValue({ status: "done", truncated: false });
    const release = holdCheckRun("w");
    act(() => startCheck("w", { mode: "baseline", commit: null }, false, ""));
    await waitFor(() =>
      expect(screen.getByRole("listitem", { name: "Security overview" })).toHaveTextContent("5 more"),
    );
    release();
  });
});
