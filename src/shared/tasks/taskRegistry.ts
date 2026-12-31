// The one list of long-running work in the window (R14). A key runs once at a time, a task shows only
// after about a second, and a shown task that ended stays briefly. Nothing is saved.
import { useSyncExternalStore } from "react";
import { AUTO_DISMISS_MS } from "../useAutoDismiss";

/** How long a task runs before it is worth showing. */
export const TASK_SHOW_DELAY_MS = 1_000;

export type TaskState = "running" | "done" | "failed" | "cancelled";

/** Batches finished so far, out of how many. */
export interface TaskStep {
  done: number;
  total: number;
}

export interface Task {
  id: string;
  key: string;
  label: string;
  /** Null for work that belongs to the whole app. */
  workspaceId: string | null;
  state: TaskState;
  step: TaskStep | null;
  text: string | null;
  /** Null when the task cannot be stopped, or has ended. */
  cancel: (() => void) | null;
  visible: boolean;
}

export interface TaskSpec {
  key: string;
  label: string;
  workspaceId?: string | null;
  cancel?: () => void;
}

/** How the code doing the work reports on its task. Calls after the task ended are ignored. */
export interface TaskHandle {
  step: (done: number, total: number) => void;
  say: (text: string) => void;
  done: (text?: string) => void;
  failed: (text: string) => void;
  cancelled: () => void;
  /** End without showing anything more. */
  quiet: () => void;
}

/** "batch N of M", or nothing when there is only one batch. */
export function stepText(step: TaskStep | null): string | null {
  return step && step.total > 1 ? `batch ${Math.min(step.done + 1, step.total)} of ${step.total}` : null;
}

let tasks: readonly Task[] = [];
let last = 0;
/** Each task has at most one timer: showing it, then removing it. */
const timers = new Map<string, number>();
const listeners = new Set<() => void>();

function publish(next: readonly Task[]) {
  tasks = next;
  listeners.forEach((listener) => listener());
}

function clearTimer(id: string) {
  window.clearTimeout(timers.get(id));
  timers.delete(id);
}

function remove(id: string) {
  clearTimer(id);
  publish(tasks.filter((t) => t.id !== id));
}

const running = (id: string) => tasks.find((t) => t.id === id && t.state === "running");

function patch(id: string, change: Partial<Task>) {
  if (running(id)) publish(tasks.map((t) => (t.id === id ? { ...t, ...change } : t)));
}

function end(id: string, state: TaskState, text: string | null) {
  const task = running(id);
  if (!task) return;
  if (!task.visible) return remove(id);
  clearTimer(id);
  patch(id, { state, text, cancel: null });
  timers.set(id, window.setTimeout(() => remove(id), AUTO_DISMISS_MS));
}

/** A handle on a new task, or null when one with this key is already running. */
function start(spec: TaskSpec): TaskHandle | null {
  if (tasks.some((t) => t.key === spec.key && t.state === "running")) return null;
  // An ended task with the same key makes way for the new one.
  tasks.filter((t) => t.key === spec.key).forEach((t) => remove(t.id));
  const id = `task-${++last}`;
  const task: Task = {
    id,
    key: spec.key,
    label: spec.label,
    workspaceId: spec.workspaceId ?? null,
    state: "running",
    step: null,
    text: null,
    cancel: spec.cancel ?? null,
    visible: false,
  };
  timers.set(id, window.setTimeout(() => patch(id, { visible: true }), TASK_SHOW_DELAY_MS));
  publish([...tasks, task]);
  return {
    step: (done, total) => patch(id, { step: { done, total } }),
    say: (text) => patch(id, { text }),
    done: (text) => end(id, "done", text ?? null),
    failed: (text) => end(id, "failed", text),
    cancelled: () => end(id, "cancelled", null),
    quiet: () => {
      if (running(id)) remove(id);
    },
  };
}

/**
 * Run `work` as a task; null when its key is already running. Work that ends without giving the task a
 * final state has failed it.
 */
function run<T>(spec: TaskSpec, work: (task: TaskHandle) => Promise<T>): Promise<T> | null {
  const task = start(spec);
  if (!task) return null;
  return (async () => {
    try {
      return await work(task);
    } catch (e) {
      task.failed(e instanceof Error ? e.message : String(e));
      throw e;
    } finally {
      task.failed("It ended without a result.");
    }
  })();
}

export const taskRegistry = {
  start,
  run,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => tasks,
  /** Forget every task and its timer; for tests. */
  reset() {
    [...timers.keys()].forEach(clearTimer);
    publish([]);
  },
};

export function useTasks(): readonly Task[] {
  return useSyncExternalStore(taskRegistry.subscribe, taskRegistry.getSnapshot);
}
