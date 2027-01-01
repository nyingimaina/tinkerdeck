import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckResult, RulesView } from "../../api/quality";

const { quality, tauri, progress } = vi.hoisted(() => ({
  progress: { say: (_done: number, _total: number) => {} },
  quality: {
    availability: vi.fn(),
    rules: vi.fn(),
    saveRule: vi.fn(),
    deleteRule: vi.fn(),
    setDefaultEnabled: vi.fn(),
    runCheck: vi.fn(),
    starterRules: vi.fn(),
    sortRules: vi.fn(),
    historyPage: vi.fn(),
    historyReport: vi.fn(),
    historyOverview: vi.fn(),
  },
  tauri: { gitLog: vi.fn(), hakiriCancelGenerate: vi.fn() },
}));
vi.mock("../../api/quality", () => ({ qualityApi: quality }));
vi.mock("../../api/tauri", () => ({ api: tauri, errorText: (e: unknown) => String(e) }));
vi.mock("../../api/tasks", () => ({
  withTaskProgress: (_id: string, onProgress: (done: number, total: number) => void, run: () => unknown) => {
    progress.say = onProgress;
    return run();
  },
}));

import { TASK_SHOW_DELAY_MS, taskRegistry } from "../../shared/tasks/taskRegistry";
import { resetCheckRuns } from "./checkRuns";
import { QualityTab } from "./QualityTab.tsx";
// The report is lazy and brings recharts; load it up front so no test's time limit pays for that.
import "./QualityReport";

const rule = (id: string, text: string) => ({ id, text, severity: "low" as const, check: `check ${id}`, area: "health" as const });

const RULES: RulesView = {
  notice: null,
  defaults: [{ rule: rule("shipped", "Shipped words."), enabled: true, overridden: true }],
  global: [{ rule: rule("glob", "Global words."), overridden: false }],
  workspace: [rule("mine", "Workspace words.")],
  starterDone: true,
};

const result = (over: Partial<CheckResult>): CheckResult => ({
  status: "done",
  message: null,
  findings: [],
  counts: { high: 0, medium: 0, low: 0 },
  verdict: "good",
  fileCounts: [],
  files: [],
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
    unsorted: { high: 0, medium: 0, low: 0 },
  },
  rulesByArea: { security: 1, health: 1, efficiency: 1, unsorted: 0 },
  included: "",
  ...over,
});

beforeEach(() => {
  resetCheckRuns();
  taskRegistry.reset();
  Object.values(quality).forEach((f) => f.mockReset());
  Object.values(tauri).forEach((f) => f.mockReset());
  quality.availability.mockResolvedValue({ reason: null, included: "Untracked files are included." });
  quality.starterRules.mockResolvedValue({ status: "notNeeded", message: null, rules: [] });
  quality.sortRules.mockResolvedValue({ status: "notNeeded", message: null, sorted: 0 });
  quality.rules.mockResolvedValue(RULES);
  quality.saveRule.mockResolvedValue(RULES);
  quality.deleteRule.mockResolvedValue(RULES);
  quality.setDefaultEnabled.mockResolvedValue(RULES);
  quality.runCheck.mockResolvedValue(result({}));
  quality.historyPage.mockResolvedValue({ entries: [], page: 1, pages: 1, total: 0 });
  quality.historyOverview.mockResolvedValue({
    latest: null,
    previous: null,
    newerNotCounted: false,
    rulesDiffer: { security: false, health: false, efficiency: false },
  });
  tauri.gitLog.mockResolvedValue([{ hash: "abc123", short: "abc", subject: "first" }]);
  tauri.hakiriCancelGenerate.mockResolvedValue(undefined);
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function open() {
  render(<QualityTab workspaceId="w" workspaceName="Shop" />);
  await waitFor(() => expect(button("Run check")).toBeEnabled());
}

async function openRules() {
  await open();
  fireEvent.click(screen.getByRole("tab", { name: "Rules" }));
  await screen.findByText("Workspace words.");
}

describe("quality tab: running a check", () => {
  it("R1: runs on uncommitted changes, says which kinds are included and shows nothing-to-check", async () => {
    quality.runCheck.mockResolvedValue(result({ status: "nothing", message: "Nothing to check." }));
    await open();
    expect(screen.getByText(/Untracked files are included\./)).toBeInTheDocument();
    fireEvent.click(button("Run check"));
    expect(await screen.findByText("Nothing to check.")).toBeInTheDocument();
    expect(quality.runCheck).toHaveBeenCalledWith("w", "uncommitted", null, expect.any(String), false);
  });

  it("R1: checks since the commit picked from the recent list", async () => {
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Changed since a commit I pick" }));
    expect(button("Run check")).toBeDisabled();
    await screen.findByRole("option", { name: "abc first" });
    fireEvent.change(screen.getByLabelText("Recent commit"), { target: { value: "abc123" } });
    fireEvent.click(button("Run check"));
    await waitFor(() =>
      expect(quality.runCheck).toHaveBeenCalledWith("w", "since", "abc123", expect.any(String), false),
    );
  });

  it("R1: a workspace with no code shows no check, says why and asks Hakiri for nothing", async () => {
    quality.availability.mockResolvedValue({ reason: "This workspace holds no code.", included: "" });
    render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    expect(await screen.findByText("This workspace holds no code.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run check" })).not.toBeInTheDocument();
    expect(quality.starterRules).not.toHaveBeenCalled();
  });

  it("R2: shows each finding, and no rule name when the rule is unknown", async () => {
    quality.runCheck.mockResolvedValue(
      result({
        verdict: "blocking",
        counts: { high: 1, medium: 0, low: 0 },
        findings: [{ ruleId: "x", ruleName: null, ruleCheck: null, file: "a.rs", line: 3, severity: "high", reason: "Code leaks a key.", fix: null, area: null }],
        files: ["a.rs"],
        skippedBinary: ["i.png"],
      }),
    );
    await open();
    fireEvent.click(button("Run check"));
    const list = await screen.findByRole("list", { name: "Findings" });
    expect(within(list).getByText("a.rs:3")).toBeInTheDocument();
    expect(within(list).getByText("Code leaks a key.")).toBeInTheDocument();
    expect(within(list).queryByText(/Rule:/)).not.toBeInTheDocument();
    expect(screen.getByText(/Skipped binary files: i\.png/)).toBeInTheDocument();
  });

  it("R1/R2: a failed check never reads as clean", async () => {
    quality.runCheck.mockRejectedValue("Hakiri stopped.");
    await open();
    fireEvent.click(button("Run check"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Check failed: Hakiri stopped.");
    expect(screen.queryByText(/No broken rules/)).not.toBeInTheDocument();
  });

  it("R1: possible secrets are sent only after the user confirms", async () => {
    quality.runCheck.mockResolvedValueOnce(
      result({ status: "needsConfirmation", message: "Send them?", secretFiles: [".env"] }),
    );
    await open();
    fireEvent.click(button("Run check"));
    expect(await screen.findByText(".env")).toBeInTheDocument();
    fireEvent.click(button("Send anyway"));
    expect(await screen.findByText("No broken rules found in the changed lines.")).toBeInTheDocument();
    expect(quality.runCheck).toHaveBeenLastCalledWith("w", "uncommitted", null, expect.any(String), true);
  });

  it("R12: Stop cancels the running check's request", async () => {
    quality.runCheck.mockReturnValue(new Promise(() => {}));
    await open();
    fireEvent.click(button("Run check"));
    fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
    expect(tauri.hakiriCancelGenerate).toHaveBeenCalledWith(quality.runCheck.mock.calls[0][3]);
  });

  it("A4: closing the tab stops nothing; opened again it shows the run, its batch and then its result", async () => {
    let finish: (value: CheckResult) => void = () => {};
    quality.runCheck.mockReturnValue(new Promise<CheckResult>((resolve) => (finish = resolve)));
    const view = render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await waitFor(() => expect(button("Run check")).toBeEnabled());
    fireEvent.click(screen.getByRole("radio", { name: "Whole project (baseline)" }));
    fireEvent.click(button("Run check"));
    view.unmount();
    expect(tauri.hakiriCancelGenerate).not.toHaveBeenCalled();
    act(() => progress.say(1, 3));

    render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    expect(await screen.findByText("Checking the project… batch 2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Whole project (baseline)" })).toBeChecked();
    expect(taskRegistry.getSnapshot()).toMatchObject([
      { key: "quality:w", workspaceId: "w", state: "running", step: { done: 1, total: 3 } },
    ]);
    await act(async () => finish(result({ baseline: true })));
    expect(await screen.findByText("baseline: whole files")).toBeInTheDocument();
    expect(tauri.hakiriCancelGenerate).not.toHaveBeenCalled();
  });

  it("A4: a result that arrives while the tab is closed is dropped", async () => {
    let finish: (value: CheckResult) => void = () => {};
    quality.runCheck.mockReturnValue(new Promise<CheckResult>((resolve) => (finish = resolve)));
    const view = render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await waitFor(() => expect(button("Run check")).toBeEnabled());
    fireEvent.click(button("Run check"));
    view.unmount();
    await act(async () => finish(result({ status: "nothing", message: "Old answer." })));
    await open();
    expect(screen.queryByText("Old answer.")).not.toBeInTheDocument();
  });

  // A task is listed only once it has run a while, so each run here is held until then.
  const slowCheck = () => {
    let finish: (value: CheckResult) => void = () => {};
    quality.runCheck.mockReturnValue(new Promise<CheckResult>((resolve) => (finish = resolve)));
    return async (value: CheckResult) => {
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, TASK_SHOW_DELAY_MS + 50)));
      await act(async () => finish(value));
    };
  };
  const NOT_SAVED_TASK = [{ key: "quality:w", state: "failed", text: "The check finished but was not saved." }];

  it("R11: a check that could not be saved still shows its report, and says it was not saved", async () => {
    const finish = slowCheck();
    await open();
    fireEvent.click(button("Run check"));
    await finish(result({ baseline: true, notSaved: "The history file is damaged." }));
    expect(await screen.findByText("baseline: whole files")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This check was not saved to history: The history file is damaged.",
    );
    expect(taskRegistry.getSnapshot()).toMatchObject(NOT_SAVED_TASK);
  });

  it("R11, A1: an unsaved result survives a tab closed during or after its run, until the next check", async () => {
    const finish = slowCheck();
    const first = render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await waitFor(() => expect(button("Run check")).toBeEnabled());
    fireEvent.click(button("Run check"));
    first.unmount();
    await finish(result({ baseline: true, notSaved: "Disk full." }));
    expect(taskRegistry.getSnapshot()).toMatchObject(NOT_SAVED_TASK);

    // Opened and closed again: releasing the tab does not drop it either.
    for (let visit = 0; visit < 2; visit++) {
      const view = render(<QualityTab workspaceId="w" workspaceName="Shop" />);
      expect(await screen.findByText("baseline: whole files")).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("not saved to history: Disk full.");
      view.unmount();
    }

    quality.runCheck.mockResolvedValue(result({ status: "nothing", message: "Nothing to check." }));
    const next = render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await waitFor(() => expect(button("Run check")).toBeEnabled());
    await act(async () => void fireEvent.click(button("Run check")));
    next.unmount();
    await open();
    expect(screen.queryByText("Nothing to check.")).not.toBeInTheDocument();
    expect(screen.queryByText(/not saved to history/)).not.toBeInTheDocument();
  });

  it("R11: the baseline is a third mode that only Run check starts", async () => {
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Whole project (baseline)" }));
    expect(screen.getByText(/Tracked files are sent whole/)).toBeInTheDocument();
    expect(quality.runCheck).not.toHaveBeenCalled();
    fireEvent.click(button("Run check"));
    await waitFor(() =>
      expect(quality.runCheck).toHaveBeenCalledWith("w", "baseline", null, expect.any(String), false),
    );
  });

  it("R12: one batch shows no batch line", async () => {
    quality.runCheck.mockReturnValue(new Promise(() => {}));
    await open();
    fireEvent.click(button("Run check"));
    act(() => progress.say(0, 1));
    expect(screen.getByText("Checking the changes…")).toBeInTheDocument();
    expect(screen.queryByText(/batch \d of/)).not.toBeInTheDocument();
  });

  it("R12: when every batch fails each is named and there is no verdict", async () => {
    quality.runCheck.mockResolvedValue(
      result({
        status: "failed",
        message: "All 2 batches failed.",
        verdict: null,
        notes: ["Batch 1 of 2 failed: x.", "Batch 2 of 2 failed: y."],
      }),
    );
    await open();
    fireEvent.click(button("Run check"));
    const notes = await screen.findByRole("list", { name: "Not checked" });
    expect(within(notes).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("region", { name: "Report" })).not.toBeInTheDocument();
  });

  it("A6: one warning lists every suspicious file, and Do not send makes no further request", async () => {
    quality.runCheck.mockResolvedValue(
      result({ status: "needsConfirmation", message: "Send them?", secretFiles: ["first.env", "last.env"] }),
    );
    await open();
    fireEvent.click(button("Run check"));
    const files = await screen.findByRole("list", { name: "Files that may hold secrets" });
    expect(within(files).getAllByRole("listitem")).toHaveLength(2);
    // A question on the tab is not a task to announce.
    expect(taskRegistry.getSnapshot()).toEqual([]);
    fireEvent.click(button("Do not send"));
    expect(screen.queryByRole("list", { name: "Files that may hold secrets" })).not.toBeInTheDocument();
    expect(quality.runCheck).toHaveBeenCalledTimes(1);
    expect(quality.runCheck.mock.calls[0][4]).toBe(false);
  });
});

const blocking = result({
  verdict: "blocking",
  counts: { high: 2, medium: 0, low: 0 },
  findings: [
    { ruleId: "x", ruleName: "No secrets.", ruleCheck: "A key is in the code.", file: "a.rs", line: 3, severity: "high", reason: "Code leaks a key.", fix: "Read it from the environment.", area: "security" },
    { ruleId: "y", ruleName: null, ruleCheck: null, file: "b.rs", line: 9, severity: "high", reason: "Input joins a query.", fix: null, area: null },
  ],
  fileCounts: [
    { file: "a.rs", high: 1, medium: 0, low: 0 },
    { file: "b.rs", high: 1, medium: 0, low: 0 },
  ],
  files: ["a.rs", "b.rs"],
});

/** The report is loaded on demand, so the first one takes longer to appear. */
const report = () => screen.findByRole("region", { name: "Report" });

describe("quality tab: the report", () => {
  it("R7/R8: a finished check shows the verdict with its workspace", async () => {
    quality.runCheck.mockResolvedValue(blocking);
    await open();
    fireEvent.click(button("Run check"));
    expect((await report()).firstElementChild).toHaveTextContent("BlockingShop · High 2");
  });

  it("R8: on a partly checked run the verdict banner still comes first, saying so once", async () => {
    const message = "The change was large, so only its first part was checked.";
    quality.runCheck.mockResolvedValue({ ...blocking, truncated: true, message });
    await open();
    fireEvent.click(button("Run check"));
    await report();
    const banner = screen.getByRole("region", { name: "Check result" }).firstElementChild?.firstElementChild;
    expect(banner).toHaveTextContent("Only part of the change was checked.");
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it("A1: a finding's detail shows the rule, place, explanation and suggested fix, and closes", async () => {
    quality.runCheck.mockResolvedValue(blocking);
    await open();
    fireEvent.click(button("Run check"));
    await report();
    fireEvent.click(within(screen.getByRole("list", { name: "Findings" })).getAllByRole("button")[0]);
    const detail = await screen.findByRole("list", { name: "Detail" });
    expect(detail).toHaveTextContent("High · x");
    expect(detail).toHaveTextContent("a.rs:3");
    expect(detail).toHaveTextContent("Rule: No secrets.");
    expect(detail).toHaveTextContent("How it is judged: A key is in the code.");
    expect(detail).toHaveTextContent("Suggested fix: Read it from the environment.");
    expect(detail).not.toHaveTextContent("b.rs");
    fireEvent.click(button("Close detail"));
    expect(screen.queryByRole("list", { name: "Detail" })).not.toBeInTheDocument();
  });

  it("A1/R6: a severity lists its findings, says when there is no fix, and hides with the view", async () => {
    quality.runCheck.mockResolvedValue({ ...blocking, counts: { high: 5, medium: 0, low: 0 } });
    await open();
    fireEvent.click(button("Run check"));
    await report();
    fireEvent.click(button("High 5"));
    const detail = await screen.findByRole("list", { name: "Detail" });
    expect(within(detail).getAllByRole("listitem")).toHaveLength(2);
    expect(detail).toHaveTextContent("Suggested fix: No fix suggested");
    // Once under the findings list and once in the detail pane.
    expect(screen.getAllByText("and 3 more")).toHaveLength(2);
    fireEvent.click(screen.getByRole("tab", { name: "Rules" }));
    expect(screen.queryByRole("list", { name: "Detail" })).not.toBeInTheDocument();
  });

  it("R10: a double click starts one run, and no charts show while it runs", async () => {
    quality.runCheck.mockReturnValue(new Promise(() => {}));
    await open();
    const run = button("Run check");
    act(() => {
      run.click();
      run.click();
    });
    expect(quality.runCheck).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Checking the changes…")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Report" })).not.toBeInTheDocument();
  });

  it("R10: a failed run keeps the last report only behind a labelled button", async () => {
    quality.runCheck.mockResolvedValueOnce(blocking).mockRejectedValueOnce("Hakiri stopped.");
    await open();
    fireEvent.click(button("Run check"));
    await report();
    expect(screen.queryByRole("button", { name: /earlier result/ })).not.toBeInTheDocument();
    fireEvent.click(button("Run check"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Check failed: Hakiri stopped.");
    expect(screen.queryByRole("region", { name: "Report" })).not.toBeInTheDocument();
    fireEvent.click(button(/^Show earlier result \(Uncommitted changes, /));
    expect(await report()).toHaveTextContent("Blocking");
    expect(screen.getByText(/not the latest run/)).toBeInTheDocument();
    fireEvent.click(button(/^Hide earlier result/));
    expect(screen.queryByRole("region", { name: "Report" })).not.toBeInTheDocument();
  });

  it("R10: opening the tab starts no check", async () => {
    await open();
    expect(quality.runCheck).not.toHaveBeenCalled();
  });

  it("R9: two workspaces' tabs never mix results, and a closed tab's late answer is dropped", async () => {
    let finish: (value: CheckResult) => void = () => {};
    quality.runCheck.mockReturnValue(new Promise<CheckResult>((resolve) => (finish = resolve)));
    const view = render(
      <>
        <QualityTab workspaceId="w" workspaceName="Shop" />
        <QualityTab workspaceId="v" workspaceName="Blog" />
      </>,
    );
    const [shop, blog] = screen.getAllByRole("region", { name: "Code quality" });
    await waitFor(() => expect(within(shop).getByRole("button", { name: "Run check" })).toBeEnabled());
    fireEvent.click(within(shop).getByRole("button", { name: "Run check" }));
    await act(async () => finish(blocking));
    expect(await within(shop).findByRole("region", { name: "Report" })).toHaveTextContent("Shop");
    expect(within(blog).queryByRole("region", { name: "Report" })).not.toBeInTheDocument();

    fireEvent.click(within(blog).getByRole("button", { name: "Run check" }));
    view.unmount();
    await act(async () => finish(blocking));
    expect(screen.queryByRole("region", { name: "Report" })).not.toBeInTheDocument();
  });
});

describe("quality tab: starting rules", () => {
  it("R5: the first open asks once, even in strict mode, and reads the saved rules again", async () => {
    quality.starterRules.mockResolvedValue({ status: "generated", message: null, rules: [], saved: true });
    render(
      <StrictMode>
        <QualityTab workspaceId="w" workspaceName="Shop" />
      </StrictMode>,
    );
    expect(await screen.findByText(/Hakiri wrote rules/)).toBeInTheDocument();
    expect(quality.starterRules).toHaveBeenCalledTimes(1);
    expect(tauri.hakiriCancelGenerate).not.toHaveBeenCalled();
    await waitFor(() => expect(button("Run check")).toBeEnabled());
  });

  it("R5: when Hakiri fails the user is told and the check still runs", async () => {
    quality.starterRules.mockResolvedValue({ status: "failed", message: "Hakiri was not found.", rules: [], saved: false });
    await open();
    expect(screen.getByText("Hakiri was not found. The check still runs on the other rules.")).toBeInTheDocument();
  });
});

describe("quality tab: rule writing as a task", () => {
  const FALLBACK = "The check still runs on the other rules.";
  let answer: (value: unknown) => void = () => {};
  let refuse: (reason: unknown) => void = () => {};
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    quality.starterRules.mockReturnValue(
      new Promise((resolve, reject) => {
        answer = resolve;
        refuse = reject;
      }),
    );
  });
  afterEach(() => {
    act(() => taskRegistry.reset());
    vi.useRealTimers();
  });

  /** The tab with its rule writing shown as a task. */
  async function writing() {
    const view = render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await waitFor(() => expect(quality.starterRules).toHaveBeenCalled());
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    return view;
  }

  it("R1: lists the writing for the workspace, with Run check disabled until it finishes", async () => {
    await writing();
    expect(taskRegistry.getSnapshot()).toMatchObject([
      {
        key: "rules:w",
        label: "Writing workspace rules",
        workspaceId: "w",
        state: "running",
        visible: true,
        text: "Run check becomes available when this finishes.",
      },
    ]);
    expect(button("Run check")).toBeDisabled();
    await act(async () => answer({ status: "generated", message: null, rules: [], saved: true }));
    expect(taskRegistry.getSnapshot()).toMatchObject([{ state: "done" }]);
    expect(button("Run check")).toBeEnabled();
  });

  it.each([
    ["failed", { status: "failed", message: "No Hakiri.", rules: [] }, "failed", `No Hakiri. ${FALLBACK}`],
    ["notReady", { status: "notReady", message: "Not ready.", rules: [] }, "failed", `Not ready. ${FALLBACK}`],
    ["skipped", { status: "skipped", message: "No code.", rules: [] }, "done", `No code. ${FALLBACK}`],
    ["cancelled", { status: "cancelled", message: null, rules: [] }, "cancelled", null],
  ])("R1/R3: a %s answer ends the task and Run check is enabled", async (_name, value, state, text) => {
    await writing();
    await act(async () => answer(value));
    expect(taskRegistry.getSnapshot()).toMatchObject([{ state, text }]);
    expect(button("Run check")).toBeEnabled();
  });

  it("R1: a thrown error fails the task with what the tab says", async () => {
    await writing();
    await act(async () => refuse("Hakiri stopped."));
    const said = `Hakiri stopped. ${FALLBACK}`;
    expect(taskRegistry.getSnapshot()).toMatchObject([{ state: "failed", text: said }]);
    expect(screen.getByText(said)).toBeInTheDocument();
  });

  const stop = () => act(() => taskRegistry.getSnapshot()[0].cancel?.());

  it("R5: Stop cancels the call, shows stopped only once it ends, and is asked again on the next open", async () => {
    const view = await writing();
    stop();
    stop();
    const id = quality.starterRules.mock.calls[0][1];
    expect(tauri.hakiriCancelGenerate).toHaveBeenLastCalledWith(id);
    // Not yet stopped: the work may still finish.
    expect(taskRegistry.getSnapshot()).toMatchObject([{ state: "running", text: "Stopping…" }]);
    expect(button("Run check")).toBeDisabled();
    await act(async () => answer({ status: "cancelled", message: null, rules: [], saved: false }));
    expect(taskRegistry.getSnapshot()).toMatchObject([{ state: "cancelled", cancel: null }]);
    expect(button("Run check")).toBeEnabled();
    view.unmount();
    act(() => taskRegistry.reset());
    await writing();
    await waitFor(() => expect(quality.starterRules).toHaveBeenCalledTimes(2));
  });

  it("R5: a Stop that arrives too late shows the writing as finished", async () => {
    tauri.hakiriCancelGenerate.mockRejectedValue("Already finished.");
    await writing();
    stop();
    await act(async () => answer({ status: "generated", message: null, rules: [], saved: true }));
    expect(taskRegistry.getSnapshot()).toMatchObject([{ state: "done" }]);
    expect(screen.getByText(/Hakiri wrote rules/)).toBeInTheDocument();
  });

  it("R1: closing the tab cancels the writing and leaves no task", async () => {
    const view = await writing();
    view.unmount();
    expect(tauri.hakiriCancelGenerate).toHaveBeenCalledTimes(1);
    expect(taskRegistry.getSnapshot()).toEqual([]);
  });

  it("R12: one task covers the whole wait and the rules reload whenever anything was saved, also after a failed step", async () => {
    await writing();
    expect(taskRegistry.getSnapshot()).toMatchObject([{ label: "Writing workspace rules", workspaceId: "w" }]);
    expect(quality.rules).toHaveBeenCalledTimes(1);
    await act(async () =>
      answer({ status: "failed", message: "Security rules were not written.", rules: [], saved: true }),
    );
    expect(taskRegistry.getSnapshot()).toMatchObject([
      { state: "failed", text: `Security rules were not written. ${FALLBACK}` },
    ]);
    await waitFor(() => expect(quality.rules).toHaveBeenCalledTimes(2));
  });

  it("R12: a generated answer shows the new rules beside the old ones unchanged", async () => {
    quality.rules
      .mockResolvedValueOnce(RULES)
      .mockResolvedValue({ ...RULES, workspace: [...RULES.workspace, rule("stack-rule", "Stack mistake rule.")] });
    await writing();
    await act(async () => answer({ status: "generated", message: null, rules: [], saved: true }));
    expect(
      screen.getByText("Hakiri wrote rules for this workspace. Read or change them under Rules."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Rules" }));
    expect(await screen.findByText("Stack mistake rule.")).toBeInTheDocument();
    expect(screen.getByText("Workspace words.")).toBeInTheDocument();
  });
});

describe("quality tab: rules", () => {
  it("R3/R5: lists all layers in plain words and marks a shipped rule the workspace replaces", async () => {
    await openRules();
    expect(screen.getByText("Global words.")).toBeInTheDocument();
    const shipped = screen.getByRole("region", { name: "Shipped rules" });
    expect(within(shipped).getByText(/Replaced in this workspace/)).toBeInTheDocument();
    expect(within(shipped).queryByRole("button", { name: /Edit|Delete/ })).not.toBeInTheDocument();
  });

  it("R3: adds a rule with a suggested id and switches a shipped rule off", async () => {
    await openRules();
    fireEvent.click(button("Add rule"));
    type("Rule wording", "No magic numbers!");
    type("Rule check", "A literal number appears.");
    fireEvent.change(screen.getByLabelText("Applies to"), { target: { value: "global" } });
    type("Area (required)", "health");
    fireEvent.click(button("Save rule"));
    await waitFor(() =>
      expect(quality.saveRule).toHaveBeenCalledWith("global", "w", null, {
        id: "no-magic-numbers",
        text: "No magic numbers!",
        severity: "medium",
        check: "A literal number appears.",
        area: "health",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("form")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("checkbox", { name: "Use shipped rule shipped" }));
    await waitFor(() => expect(quality.setDefaultEnabled).toHaveBeenCalledWith("w", "shipped", false));
  });

  it("R3: edits under the original id and deletes only after a second press", async () => {
    await openRules();
    fireEvent.click(button("Edit workspace rule mine"));
    type("Rule id", "renamed");
    fireEvent.click(button("Save rule"));
    await waitFor(() =>
      expect(quality.saveRule).toHaveBeenCalledWith("workspace", "w", "mine", expect.objectContaining({ id: "renamed" })),
    );
    await waitFor(() => expect(button("Delete global rule glob")).toBeEnabled());
    fireEvent.click(button("Delete global rule glob"));
    expect(quality.deleteRule).not.toHaveBeenCalled();
    fireEvent.click(button("Confirm delete global rule glob"));
    await waitFor(() => expect(quality.deleteRule).toHaveBeenCalledWith("global", "w", "glob"));
  });

  it("A1: a shipped rule replaced by a global rule says so, while a workspace replacement keeps its wording", async () => {
    quality.rules.mockResolvedValue({
      ...RULES,
      defaults: [
        { rule: rule("small-server-limits", "Shipped limit."), enabled: true, overridden: true },
        { rule: rule("global-replaced", "Other shipped."), enabled: true, overridden: true },
      ],
      global: [{ rule: rule("SMALL-SERVER-LIMITS", "My global limit."), overridden: false }],
      workspace: [rule("global-replaced", "My workspace replacement.")],
    });
    render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await waitFor(() => expect(button("Run check")).toBeEnabled());
    fireEvent.click(screen.getByRole("tab", { name: "Rules" }));
    const shipped = await screen.findByRole("region", { name: "Shipped rules" });
    const cards = within(shipped).getAllByRole("listitem");
    expect(within(cards[0]).getByText("Replaced by your global rule with the same id.")).toBeInTheDocument();
    expect(
      within(cards[1]).getByText("Replaced in this workspace by the workspace rule with the same id."),
    ).toBeInTheDocument();
  });

  it("R4: shows the core's message naming what is missing and keeps what was typed", async () => {
    quality.saveRule.mockRejectedValue("This rule is missing a check (how it is judged).");
    await openRules();
    fireEvent.click(button("Add rule"));
    type("Rule wording", "Something");
    type("Area (required)", "health");
    fireEvent.click(button("Save rule"));
    expect(await screen.findByRole("alert")).toHaveTextContent("missing a check");
    expect(screen.getByLabelText("Rule wording")).toHaveValue("Something");
  });
});

describe("quality tab: rule areas", () => {
  const AREA = "Area (required)";
  const unsortedMine = { ...RULES, workspace: [{ ...rule("mine", "Workspace words."), area: null }] };

  it("R7: every rule shows its area, and one without says No area yet", async () => {
    quality.rules.mockResolvedValue(unsortedMine);
    await openRules();
    const shipped = screen.getByRole("region", { name: "Shipped rules" });
    expect(within(shipped).getByText("Area: Health")).toBeInTheDocument();
    const own = screen.getByRole("region", { name: "This workspace's rules" });
    expect(within(own).getByText("Area: No area yet")).toBeInTheDocument();
  });

  it("R7: saving without an area says so beside the field and saves nothing, until one is picked", async () => {
    await openRules();
    fireEvent.click(button("Add rule"));
    type("Rule wording", "Something");
    fireEvent.click(button("Save rule"));
    expect(screen.getByRole("alert")).toHaveTextContent("Pick an area");
    expect(screen.getByLabelText(AREA)).toHaveAttribute("aria-invalid", "true");
    expect(quality.saveRule).not.toHaveBeenCalled();
    type(AREA, "efficiency");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(button("Save rule"));
    await waitFor(() =>
      expect(quality.saveRule).toHaveBeenCalledWith("workspace", "w", null, expect.objectContaining({ area: "efficiency" })),
    );
  });

  it("R7: a rule replacing a shipped one starts in its area, which the developer can change", async () => {
    await openRules();
    fireEvent.click(button("Add rule"));
    type("Rule id", "SHIPPED");
    expect(screen.getByLabelText(AREA)).toHaveValue("health");
    type("Rule id", "other");
    expect(screen.getByLabelText(AREA)).toHaveValue("");
    type(AREA, "security");
    type("Rule id", "shipped");
    expect(screen.getByLabelText(AREA)).toHaveValue("security");
  });

  it("R8: a rule with no area can be given one by hand", async () => {
    quality.rules.mockResolvedValue(unsortedMine);
    await openRules();
    fireEvent.click(button("Edit workspace rule mine"));
    type(AREA, "security");
    fireEvent.click(button("Save rule"));
    await waitFor(() =>
      expect(quality.saveRule).toHaveBeenCalledWith("workspace", "w", "mine", expect.objectContaining({ area: "security" })),
    );
  });
});

describe("quality tab: sorting rules into areas", () => {
  const SORTING = "Sorting your rules into areas…";
  let answer: (value: unknown) => void = () => {};
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // The core says there is work, then leaves the answer open.
    quality.sortRules.mockImplementation(() => {
      progress.say(0, 1);
      return new Promise((resolve) => {
        answer = resolve;
      });
    });
  });
  afterEach(() => {
    act(() => taskRegistry.reset());
    vi.useRealTimers();
  });

  async function sortingShown() {
    const view = render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await screen.findByText(SORTING);
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    return view;
  }
  const sortTask = () => taskRegistry.getSnapshot().filter((task) => task.key === "sort:w");

  it("R8: shows the sorting, holds Run check, then reads the sorted rules and writes starting rules", async () => {
    await sortingShown();
    expect(button("Run check")).toBeDisabled();
    expect(quality.starterRules).not.toHaveBeenCalled();
    expect(sortTask()).toMatchObject([{ state: "running" }]);
    const reads = quality.rules.mock.calls.length;
    await act(async () => answer({ status: "sorted", message: null, sorted: 2 }));
    expect(screen.queryByText(SORTING)).not.toBeInTheDocument();
    expect(sortTask()).toMatchObject([{ state: "done" }]);
    await waitFor(() => expect(button("Run check")).toBeEnabled());
    expect(quality.rules.mock.calls.length).toBe(reads + 1);
    expect(quality.starterRules).toHaveBeenCalledTimes(1);
  });

  it("R8: with nothing to sort nothing is shown and the rules are not read again", async () => {
    quality.sortRules.mockResolvedValue({ status: "notNeeded", message: null, sorted: 0 });
    await open();
    expect(quality.sortRules).toHaveBeenCalledWith("w", expect.any(String));
    expect(screen.queryByText(SORTING)).not.toBeInTheDocument();
    expect(screen.queryByText(/No area yet; checks still run/)).not.toBeInTheDocument();
    expect(quality.rules).toHaveBeenCalledTimes(1);
    expect(sortTask()).toEqual([]);
  });

  it.each([
    ["failed", "Hakiri was not found."],
    ["notReady", "Hakiri is not set up."],
  ])("R8: a %s answer says why and that No area yet stays, and checks can still run", async (status, message) => {
    await sortingShown();
    await act(async () => answer({ status, message, sorted: 0 }));
    expect(screen.getByText(new RegExp(`^${message} These rules show No area yet; checks still run`))).toBeInTheDocument();
    expect(sortTask()).toMatchObject([{ state: "failed" }]);
    await waitFor(() => expect(button("Run check")).toBeEnabled());
  });

  it("R8: a thrown error is said too", async () => {
    quality.sortRules.mockRejectedValue("Core stopped.");
    await open();
    expect(screen.getByText(/^Core stopped\. These rules show No area yet/)).toBeInTheDocument();
  });

  it("R8: Stop cancels the request", async () => {
    await sortingShown();
    act(() => sortTask()[0].cancel?.());
    expect(tauri.hakiriCancelGenerate).toHaveBeenCalledWith(quality.sortRules.mock.calls[0][1]);
    await act(async () => answer({ status: "cancelled", message: "Sorting was cancelled.", sorted: 0 }));
    expect(sortTask()).toMatchObject([{ state: "cancelled" }]);
  });

  it("R8: closing the tab during sorting cancels it and leaves nothing shown as running", async () => {
    const view = await sortingShown();
    view.unmount();
    expect(tauri.hakiriCancelGenerate).toHaveBeenCalledWith(quality.sortRules.mock.calls[0][1]);
    expect(sortTask()).toEqual([]);
    await act(async () => answer({ status: "cancelled", message: null, sorted: 0 }));
    expect(quality.starterRules).not.toHaveBeenCalled();
  });

  it("R8: rules are sorted also where no check can run", async () => {
    quality.availability.mockResolvedValue({ reason: "This workspace holds no code.", included: "" });
    render(<QualityTab workspaceId="w" workspaceName="Shop" />);
    await waitFor(() => expect(quality.sortRules).toHaveBeenCalledTimes(1));
    expect(quality.starterRules).not.toHaveBeenCalled();
  });
});

describe("quality tab: rules and commit list calls as tasks (R6)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    act(() => taskRegistry.reset());
    vi.useRealTimers();
  });

  it("R6: loading rules is listed for the workspace and ends done", async () => {
    let answer!: (view: RulesView) => void;
    quality.rules.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    render(<QualityTab workspaceId="w" workspaceName="Shop" />);

    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Loading rules", workspaceId: "w", state: "running", visible: true }),
      ]),
    );
    await act(async () => answer(RULES));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Loading rules", workspaceId: "w", state: "done" }),
      ]),
    );
    expect(screen.getByText("Workspace words.")).toBeInTheDocument();
  });

  it("R6: saving rules is listed and a refused save fails the task with the same reason shown", async () => {
    let refuse!: (reason: string) => void;
    quality.saveRule.mockReturnValue(
      new Promise((_, reject) => {
        refuse = reject;
      }),
    );
    await openRules();
    fireEvent.click(button("Add rule"));
    type("Rule wording", "No magic numbers!");
    type("Rule check", "A literal number appears.");
    type("Area (required)", "health");
    fireEvent.click(button("Save rule"));
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Saving rules", workspaceId: "w", state: "running", visible: true }),
      ]),
    );

    const reason = "This rule is missing a check (how it is judged).";
    await act(async () => refuse(reason));
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Saving rules", workspaceId: "w", state: "failed", text: reason }),
      ]),
    );
  });

  it("R6: loading the recent commits for the picker is listed as a task and ends done", async () => {
    let answer!: (v: { hash: string; short: string; subject: string }[]) => void;
    tauri.gitLog.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await open();
    fireEvent.click(screen.getByRole("radio", { name: "Changed since a commit I pick" }));
    act(() => void vi.advanceTimersByTime(TASK_SHOW_DELAY_MS));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "commits:w",
          label: "Loading commits",
          workspaceId: "w",
          state: "running",
          visible: true,
        }),
      ]),
    );
    await act(async () => answer([{ hash: "abc123", short: "abc", subject: "first" }]));
    expect(taskRegistry.getSnapshot()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "commits:w", state: "done" }),
      ]),
    );
    expect(tauri.gitLog).toHaveBeenCalledWith("w", 50);
  });
});
