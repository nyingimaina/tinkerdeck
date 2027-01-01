// One call, one task: wraps a single long call so the strip and the progress dialog can show it,
// without changing what the caller gets back.
import { taskRegistry, type TaskHandle, type TaskSpec } from "./taskRegistry";

export interface TrackSpec extends Omit<TaskSpec, "key"> {
  /** Give one where only the latest call matters: it takes the place of the one still running. */
  key?: string;
}

let made = 0;

/** The text `errorText` gives; written here so tests that mock the api module are not affected. */
const reason = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));

/**
 * Run `work` at once as a task, and give back its value or error unchanged. `failureOf` says why an
 * answer that did arrive still counts as a failure. Never start a key with "git:": those block Git
 * actions.
 */
export function trackTask<T>(
  spec: TrackSpec,
  work: (task: TaskHandle | null) => Promise<T>,
  failureOf?: (result: T) => string | null,
): Promise<T> {
  if (spec.key !== undefined) taskRegistry.drop(spec.key);
  const task = taskRegistry.start({ ...spec, key: spec.key ?? `track:${++made}` });
  const fail = (e: unknown): never => {
    task?.failed(reason(e));
    throw e;
  };
  let answer: Promise<T>;
  try {
    answer = work(task);
  } catch (e) {
    return fail(e);
  }
  return Promise.resolve(answer).then((result) => {
    const why = failureOf?.(result) ?? null;
    if (why === null) task?.done();
    else task?.failed(why);
    return result;
  }, fail);
}
