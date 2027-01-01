// The one list of long-running work in the window (R14). A key runs once at a time, a task shows only
// after about a second, and a shown task that ended stays briefly. The progress dialog lists the shown
// tasks that are not tucked away (R2-R4); a failed one it lists stays until tucked. Nothing is saved.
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
  /** When the work started and, once it ended, when it ended (epoch milliseconds). */
  startedAt: number;
  endedAt: number | null;
  /** Hidden from the progress dialog by the user; the task strip still lists it. */
  tucked: boolean;
  /** A failed task whose time in the strip is over, kept for the dialog until dismissed. */
  expired: boolean;
  /** Listed in the task strip only: never in the progress dialog. */
  stripOnly: boolean;
}

export interface TaskSpec {
  key: string;
  label: string;
  workspaceId?: string | null;
  cancel?: () => void;
  stripOnly?: boolean;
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

/** A task is worth showing: list it, and bring every running task back into the dialog (R4). */
function reveal(id: string) {
  // A strip-only task has nothing to show in the dialog, so what the user hid there stays hidden.
  const reopens = !tasks.find((t) => t.id === id)?.stripOnly;
  publish(
    tasks.map((t) => {
      if (t.id === id) return { ...t, visible: true, tucked: false };
      return reopens && t.tucked && t.state === "running" ? { ...t, tucked: false } : t;
    }),
  );
}

/** The strip's time for an ended task is over: a failure the dialog still lists is kept for it (R3). */
function expire(id: string) {
  const task = tasks.find((t) => t.id === id);
  if (task?.state !== "failed" || task.tucked || task.stripOnly) return remove(id);
  clearTimer(id);
  publish(tasks.map((t) => (t.id === id ? { ...t, expired: true } : t)));
}

/** Hide one shown task, or all of them, from the dialog. No work is stopped (R4). */
function tuck(id?: string) {
  const hit = (t: Task) => t.visible && (id === undefined || t.id === id);
  if (!tasks.some((t) => hit(t) && (t.expired || !t.tucked))) return;
  publish(tasks.filter((t) => !(hit(t) && t.expired)).map((t) => (hit(t) ? { ...t, tucked: true } : t)));
}

/** List every shown task in the dialog again. */
function untuck() {
  if (tasks.some((t) => t.tucked)) publish(tasks.map((t) => (t.tucked ? { ...t, tucked: false } : t)));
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
  patch(id, { state, text, cancel: null, endedAt: Date.now() });
  timers.set(id, window.setTimeout(() => expire(id), AUTO_DISMISS_MS));
}

/** Take away the running task with this key, without an outcome; its handle is ignored from then on. */
function drop(key: string) {
  const task = tasks.find((t) => t.key === key && t.state === "running");
  if (task) remove(task.id);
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
    startedAt: Date.now(),
    endedAt: null,
    tucked: false,
    expired: false,
    stripOnly: spec.stripOnly ?? false,
  };
  timers.set(id, window.setTimeout(() => reveal(id), TASK_SHOW_DELAY_MS));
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
  drop,
  tuck,
  untuck,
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
