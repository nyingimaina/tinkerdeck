// Each repository's commit-message run, held outside the screen so leaving it stops nothing (R13, A4).
// Only Stop cancels. A suggestion waits here until the commit box takes it or a commit drops it (A1).
// What the developer typed waits here too, so a returning view never mistakes the box for empty.
import { useCallback, useState, useSyncExternalStore } from "react";
import { api, errorText, type CommitMessageSuggestion } from "../../api/tauri";
import { withTaskProgress } from "../../api/tasks";
import { taskRegistry, type TaskHandle } from "../../shared/tasks/taskRegistry";

export interface CommitRun {
  status: CommitMessageSuggestion["status"] | "idle" | "pending";
  text: string | null;
  message: string | null;
  nextSteps: string | null;
  files: string[];
  note: string | null;
  pending: boolean;
  /** A suggestion the commit box has not taken yet. */
  offer: string | null;
  /** What the commit box held when the run started; a box still holding it is untouched (A1). */
  boxAtStart: string;
  /** The exact paths screened last, so a confirmation never sends ones the secret guard has not seen. */
  paths: string[];
}

export const IDLE_RUN: CommitRun = {
  status: "idle",
  text: null,
  message: null,
  nextSteps: null,
  files: [],
  note: null,
  pending: false,
  offer: null,
  boxAtStart: "",
  paths: [],
};

export interface CommitRequest {
  repoPath: string | null;
  workspaceId: string | null;
  paths: string[];
  acceptSecrets: boolean;
  boxText: string;
}

// One entry per repository the developer has generated in, never one per render or per run.
const runs = new Map<string, CommitRun>();
/** The id of the request whose answer each repository still wants. */
const current = new Map<string, string>();
/** The unsent commit message of each repository; an emptied box keeps no entry. */
const drafts = new Map<string, string>();
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((listener) => listener());

function put(repo: string, run: CommitRun) {
  runs.set(repo, run);
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCommitRun(repoPath: string | null): CommitRun {
  return useSyncExternalStore(subscribe, () => runs.get(repoPath ?? "") ?? IDLE_RUN);
}

/**
 * The commit box's text, kept per repository so it outlives the view (A1, A4). The view holds only
 * what was typed while no repository was known, so no repository's text can follow it to another.
 */
export function useCommitDraft(repoPath: string | null): [string, (text: string) => void] {
  const [own, setOwn] = useState("");
  const draft = useSyncExternalStore(subscribe, () => drafts.get(repoPath ?? ""));
  const set = useCallback(
    (text: string) => {
      setOwn(repoPath ? "" : text);
      if (!repoPath) return;
      if (text) drafts.set(repoPath, text);
      else drafts.delete(repoPath);
      notify();
    },
    [repoPath],
  );
  return [draft ?? own, set];
}

function newRequestId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `hakiri-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const answer = (status: CommitMessageSuggestion["status"], message: string | null): CommitMessageSuggestion => ({
  status,
  text: null,
  message,
  nextSteps: null,
  files: [],
  note: null,
});

function endTask(task: TaskHandle, suggestion: CommitMessageSuggestion) {
  if (suggestion.status === "ready") task.done(suggestion.note ?? undefined);
  else if (suggestion.status === "failed" || suggestion.status === "notReady")
    task.failed(suggestion.message ?? "No message was written.");
  else if (suggestion.status === "cancelled") task.cancelled();
  // Nothing to describe, or a question to answer on the Git tab: nothing to announce.
  else task.quiet();
}

/**
 * Start writing a message; resolves to null when one is already being written for this repository, or
 * when the answer is no longer wanted.
 */
export function startCommitMessage({
  repoPath,
  workspaceId,
  paths,
  acceptSecrets,
  boxText,
}: CommitRequest): Promise<CommitMessageSuggestion | null> {
  const repo = repoPath ?? "";
  const base = { ...IDLE_RUN, paths, boxAtStart: boxText };
  if (!repoPath) {
    const failure = answer("failed", "This folder is not a git repository.");
    put(repo, { ...base, status: "failed", message: failure.message });
    return Promise.resolve(failure);
  }

  const id = newRequestId();
  let stopped = false;
  let task: TaskHandle | null = null;
  const stop = () => {
    stopped = true;
    task?.say("Stopping…");
    void api.hakiriCancelGenerate(id).catch(() => {});
  };
  const spec = { key: `commit-message:${repo}`, label: "Commit message", workspaceId, cancel: stop };
  const run = taskRegistry.run(spec, async (handle) => {
    task = handle;
    current.set(repo, id);
    put(repo, { ...base, status: "pending", pending: true });
    let suggestion: CommitMessageSuggestion;
    try {
      suggestion = await withTaskProgress(id, handle.step, () =>
        api.hakiriGenerateCommitMessage(repoPath, id, paths, acceptSecrets),
      );
    } catch (e) {
      suggestion = answer("failed", errorText(e));
    }
    // A stopped run leaves no message behind, even when the answer beat the Stop (R14).
    if (stopped) suggestion = answer("cancelled", null);
    endTask(handle, suggestion);
    if (current.get(repo) !== id) {
      // A commit made this answer stale while it was on its way.
      runs.delete(repo);
      notify();
      return null;
    }
    current.delete(repo);
    const text = suggestion.text ?? null;
    put(repo, {
      ...base,
      status: suggestion.status,
      text,
      message: suggestion.message ?? null,
      nextSteps: suggestion.nextSteps ?? null,
      files: suggestion.files ?? [],
      note: suggestion.note ?? null,
      offer: suggestion.status === "ready" ? text : null,
    });
    return suggestion;
  });
  return run ?? Promise.resolve(null);
}

/** The commit box took the suggestion. */
export function takeOffer(repoPath: string | null): void {
  const run = runs.get(repoPath ?? "");
  if (run?.offer != null) put(repoPath ?? "", { ...run, offer: null });
}

/**
 * Forget the outcome: the secret warning's Cancel, or a commit. An answer still on its way will be
 * dropped, but the work is not stopped, so it still shows as running.
 */
export function discardCommitRun(repoPath: string | null): void {
  const repo = repoPath ?? "";
  current.delete(repo);
  if (runs.get(repo)?.pending) return;
  runs.delete(repo);
  notify();
}

/** Forget everything; for tests. */
export function resetCommitRuns(): void {
  runs.clear();
  current.clear();
  drafts.clear();
  notify();
}
