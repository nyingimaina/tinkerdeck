// Git work as tasks on the one registry (R14). It keeps today's one-operation rule: an operation
// blocks every other one in every workspace, and a Hakiri conflict request blocks its own repository.
import { taskRegistry, type Task, type TaskHandle } from "../../shared/tasks/taskRegistry";

/** The one label whose task blocks only its own repository and can be stopped. */
export const ASK_HAKIRI = "Ask Hakiri";

/** Why the running operation failed, noted by useGit and applied when the operation has ended. */
let failure: string | null = null;
export function reportGitFailure(text: string): void {
  failure = text;
}

/** How to stop each repository's conflict request, and which of them were stopped. */
const stops = new Map<string, () => void>();
const stopped = new Set<string>();
export function offerProposalStop(repo: string, stop: () => void): void {
  stops.set(`git:${repo}`, stop);
}

/** The running git task that stops a new action on `key`, if any. */
export function blockingGitTask(tasks: readonly Task[], key: string): Task | undefined {
  return tasks.find(
    (t) => t.state === "running" && t.key.startsWith("git:") && (t.key === key || t.label !== ASK_HAKIRI),
  );
}

type Answer = { status?: string; message?: string | null } | null | undefined;

function settle(task: TaskHandle, result: unknown) {
  const status = (result as Answer)?.status;
  if (failure !== null) task.failed(failure);
  // An unmerged branch is a question on the panel, not an outcome.
  else if (status === "unmerged") task.quiet();
  else task.done();
}

function settleProposal(task: TaskHandle, key: string, result: unknown) {
  const answer = result as Answer;
  if (stopped.delete(key) || answer?.status === "cancelled") task.cancelled();
  else if (answer?.status === "ready") task.done();
  else if (answer?.status === "failed" || answer?.status === "notReady")
    task.failed(answer.message ?? "Hakiri gave no proposal.");
  else task.quiet();
}

/** Run one git action as a task; resolves to `refused` when another one holds the slot. */
export function runGitTask<T>(
  key: string,
  label: string,
  workspaceId: string | null,
  work: () => Promise<T>,
  refused: T,
): Promise<T> {
  if (blockingGitTask(taskRegistry.getSnapshot(), key)) return Promise.resolve(refused);
  const asking = label === ASK_HAKIRI;
  const cancel = asking
    ? () => {
        stopped.add(key);
        stops.get(key)?.();
      }
    : undefined;
  const run = taskRegistry.run({ key, label, workspaceId, cancel }, async (task) => {
    if (asking) stopped.delete(key);
    else failure = null;
    const result = await work();
    if (asking) {
      stops.delete(key);
      settleProposal(task, key, result);
    } else settle(task, result);
    return result;
  });
  return run ?? Promise.resolve(refused);
}
