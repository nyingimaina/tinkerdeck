// Each repository's Hakiri conflict proposal, held outside the screen so leaving it loses nothing (A4).
// Only Cancel, Stop or Reject drop a request. The proposal text lives only in memory (R7).
import { useSyncExternalStore } from "react";
import { api, errorText } from "../../api/tauri";
import type { GitProposal } from "../../state/git";
import { offerProposalStop } from "./gitTask";

// At most one entry per repository the developer has asked in.
const proposals = new Map<string, GitProposal>();
/** The id of the request whose answer each repository still wants. */
const requests = new Map<string, string>();
const listeners = new Set<() => void>();
let seq = 0;

const notify = () => listeners.forEach((listener) => listener());

function put(repo: string, proposal: GitProposal) {
  proposals.set(repo, proposal);
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useProposalRun(repo: string | null): GitProposal | null {
  return useSyncExternalStore(subscribe, () => proposals.get(repo ?? "") ?? null);
}

function markCancelled(repo: string) {
  requests.delete(repo);
  const open = proposals.get(repo);
  if (open) put(repo, { ...open, status: "cancelled", message: "The request was cancelled." });
}

/** Ask about one conflicted file; resolves to null when the answer is no longer wanted. */
export async function askForProposal(
  repo: string,
  path: string,
  acceptSecrets: boolean,
): Promise<GitProposal | null> {
  const id = `conflict-${++seq}`;
  requests.set(repo, id);
  // Stop on the task strip reaches this request wherever the developer is by then.
  offerProposalStop(repo, () => {
    void api.hakiriCancelGenerate(id).catch(() => undefined);
    if (requests.get(repo) === id) markCancelled(repo);
  });
  const asking: GitProposal = {
    status: "asking",
    path,
    text: null,
    rationale: null,
    digest: null,
    message: null,
    nextSteps: null,
  };
  put(repo, asking);
  let next: GitProposal;
  try {
    const answer = await api.hakiriProposeConflictResolution(repo, id, path, acceptSecrets);
    next = {
      status: answer.status,
      path: answer.path,
      text: answer.text,
      rationale: answer.rationale,
      digest: answer.digest,
      message: answer.message,
      nextSteps: answer.nextSteps,
    };
  } catch (e) {
    next = { ...asking, status: "failed", message: errorText(e) };
  }
  if (requests.get(repo) !== id) return null;
  requests.delete(repo);
  put(repo, next);
  return next;
}

/** Stop the request in flight but keep the panel open. */
export function cancelProposalRun(repo: string): void {
  const id = requests.get(repo);
  if (!id) return;
  void api.hakiriCancelGenerate(id).catch(() => undefined);
  markCancelled(repo);
}

/** Close the panel, cancelling the request if it is still running. */
export function dismissProposalRun(repo: string): void {
  const id = requests.get(repo);
  requests.delete(repo);
  if (id) void api.hakiriCancelGenerate(id).catch(() => undefined);
  if (proposals.delete(repo)) notify();
}

/** Forget everything; for tests. */
export function resetProposalRuns(): void {
  proposals.clear();
  requests.clear();
  notify();
}
