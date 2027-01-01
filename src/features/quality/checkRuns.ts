// Each workspace's check, held outside the screen so leaving it stops nothing (R12, A4). A result is
// kept while the workspace's Quality tab is open, and dropped if that tab was closed, unless it could
// not be saved: then this is its only copy and it stays until the next check (A1).
import { useSyncExternalStore } from "react";
import { qualityApi, type CheckMode, type CheckResult } from "../../api/quality";
import { withTaskProgress } from "../../api/tasks";
import { api, errorText } from "../../api/tauri";
import { taskRegistry, type TaskHandle, type TaskStep } from "../../shared/tasks/taskRegistry";
import { newRequestId } from "./requestId";

export const MODE_LABELS: Record<CheckMode, string> = {
  uncommitted: "Uncommitted changes",
  since: "Changed since a commit I pick",
  baseline: "Whole project (baseline)",
};

export interface CheckRange {
  mode: CheckMode;
  commit: string | null;
}

/** The last check that finished, kept when a later one does not (R10). */
export interface Finished {
  result: CheckResult;
  when: string;
}

export interface CheckRun {
  running: boolean;
  step: TaskStep | null;
  result: CheckResult | null;
  finished: Finished | null;
  /** What the latest run checked, so confirming a secret warning never sends a different range. */
  range: CheckRange;
}

const IDLE: CheckRun = {
  running: false,
  step: null,
  result: null,
  finished: null,
  range: { mode: "uncommitted", commit: null },
};

const runs = new Map<string, CheckRun>();
/** How many open tabs show each workspace's check. */
const holds = new Map<string, number>();
const stops = new Map<string, () => void>();
const listeners = new Set<() => void>();
/** How many checks of each workspace have ended with a report, which the core has saved. */
const savedCounts = new Map<string, number>();

const notify = () => listeners.forEach((listener) => listener());

function patch(workspaceId: string, change: Partial<CheckRun>) {
  runs.set(workspaceId, { ...(runs.get(workspaceId) ?? IDLE), ...change });
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCheckRun(workspaceId: string): CheckRun {
  return useSyncExternalStore(subscribe, () => runs.get(workspaceId) ?? IDLE);
}

/** Changes when a check has been saved, so a view of the history reads it again (R1). */
export function useSavedCount(workspaceId: string): number {
  return useSyncExternalStore(subscribe, () => savedCounts.get(workspaceId) ?? 0);
}

/** Held by an open Quality tab. Releasing the last hold forgets a run that is over. */
export function holdCheckRun(workspaceId: string): () => void {
  holds.set(workspaceId, (holds.get(workspaceId) ?? 0) + 1);
  return () => {
    const left = (holds.get(workspaceId) ?? 1) - 1;
    if (left > 0) {
      holds.set(workspaceId, left);
      return;
    }
    holds.delete(workspaceId);
    const run = runs.get(workspaceId);
    if (!run?.running && !run?.result?.notSaved) runs.delete(workspaceId);
  };
}

const NONE = { high: 0, medium: 0, low: 0 };

const failure = (message: string, included: string): CheckResult => ({
  status: "failed",
  message,
  findings: [],
  counts: { high: 0, medium: 0, low: 0 },
  verdict: null,
  fileCounts: [],
  files: [],
  skippedBinary: [],
  secretFiles: [],
  truncated: false,
  baseline: false,
  notes: [],
  partlyChecked: [],
  byArea: { security: NONE, health: NONE, efficiency: NONE, unsorted: NONE },
  rulesByArea: { security: 0, health: 0, efficiency: 0, unsorted: 0 },
  included,
});

function endTask(task: TaskHandle, result: CheckResult) {
  // A failure, so it is told even with the tab closed (R11).
  if (result.notSaved) task.failed("The check finished but was not saved.");
  else if (result.status === "done") task.done(result.truncated ? "Finished, partly checked" : undefined);
  else if (result.status === "failed" || result.status === "notReady") task.failed(result.message ?? "The check failed.");
  else if (result.status === "cancelled") task.cancelled();
  // Nothing to check, or a question to answer on the tab: nothing to announce.
  else task.quiet();
}

/** Start a check. A second one for the same workspace is refused while the first runs. */
export function startCheck(workspaceId: string, range: CheckRange, acceptSecrets: boolean, included: string): void {
  const id = newRequestId();
  let task: TaskHandle | null = null;
  const stop = () => {
    task?.say("Stopping…");
    void api.hakiriCancelGenerate(id).catch(() => {});
  };
  const label = range.mode === "baseline" ? "Quality check (whole project)" : "Quality check";
  void taskRegistry.run({ key: `quality:${workspaceId}`, label, workspaceId, cancel: stop }, async (handle) => {
    task = handle;
    stops.set(workspaceId, stop);
    patch(workspaceId, { running: true, step: null, result: null, range });
    let result: CheckResult;
    try {
      result = await withTaskProgress(
        id,
        (done, total) => {
          handle.step(done, total);
          patch(workspaceId, { step: { done, total } });
        },
        () => qualityApi.runCheck(workspaceId, range.mode, range.commit, id, acceptSecrets),
      );
    } catch (e) {
      result = failure(errorText(e), included);
    }
    stops.delete(workspaceId);
    endTask(handle, result);
    if (result.status === "done") savedCounts.set(workspaceId, (savedCounts.get(workspaceId) ?? 0) + 1);
    if (!holds.has(workspaceId) && !result.notSaved) {
      runs.delete(workspaceId);
      return;
    }
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    patch(workspaceId, {
      running: false,
      step: null,
      result,
      ...(result.status === "done" && { finished: { result, when: `${MODE_LABELS[range.mode]}, ${time}` } }),
    });
  });
}

export function stopCheck(workspaceId: string): void {
  stops.get(workspaceId)?.();
}

/** "Do not send": drop the secret warning. */
export function dismissResult(workspaceId: string): void {
  patch(workspaceId, { result: null });
}

/** Forget everything; for tests. */
export function resetCheckRuns(): void {
  runs.clear();
  holds.clear();
  stops.clear();
  savedCounts.clear();
  notify();
}
