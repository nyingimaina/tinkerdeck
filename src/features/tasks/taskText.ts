// The words the task strip and the progress dialog share, so the two never disagree (R3, R4).
import type { Task } from "../../shared/tasks/taskRegistry";

/** The workspace a task belongs to, or "App" for work of the whole app. */
export function whereName(task: Task, workspaces: readonly { id: string; name: string }[]): string {
  if (task.workspaceId === null) return "App";
  return workspaces.find((w) => w.id === task.workspaceId)?.name ?? "Removed workspace";
}

/** How an ended task ended, or what a running one last said. */
export function outcome(task: Task): string | null {
  if (task.state === "failed") return `Failed: ${task.text ?? "no reason given."}`;
  if (task.state === "cancelled") return "Stopped";
  if (task.state === "done") return task.text ?? "Finished";
  return task.text;
}
