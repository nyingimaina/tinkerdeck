import { useEffect, useState } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import { errorText } from "../../api/tauri";
import { trackTask } from "../../shared/tasks/trackTask";
import { PLAIN_CLICK } from "./chartStyle";
import { useSavedCount } from "./checkRuns";
import styles from "./Quality.module.css";

interface Options<T> {
  workspaceId: string;
  /** False while hidden; nothing is read then. */
  active: boolean;
  /** Names the task and, with the workspace, makes its key. */
  kind: string;
  label: string;
  read: () => Promise<T>;
  /** Read again when this changes, such as a page number. */
  arg?: number;
  /** True when a new answer shows nothing new, so the old one is kept and charts are not redrawn. */
  same?: (old: T, next: T) => boolean;
}

/** Reads the saved history while its view is shown, and again whenever a check has been saved (R1). */
export function useSavedRead<T>({ workspaceId, active, kind, label, read, arg = 0, same }: Options<T>) {
  const count = useSavedCount(workspaceId);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ data: T; arg: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let current = true;
    // Listed as a task, so a slow disk is shown like any other wait.
    trackTask({ key: `${kind}:${workspaceId}`, label, workspaceId }, read).then(
      (data) => {
        if (!current) return;
        setProblem(null);
        setAnswer((old) => (old && old.arg === arg && same?.(old.data, data) ? old : { data, arg }));
      },
      (e) => current && setProblem(errorText(e)),
    );
    return () => {
      current = false;
    };
    // `read`, `label` and `same` are made anew each render; `arg` stands for what they read.
  }, [workspaceId, count, active, arg, attempt]);

  return {
    data: answer ? answer.data : null,
    problem,
    /** True until the answer for `arg` is in. */
    loading: !problem && answer?.arg !== arg,
    retry: () => {
      setProblem(null);
      setAttempt((n) => n + 1);
    },
  };
}

/** A history that could not be read is said, never shown as no checks (A2). */
export function ReadProblem({ what, problem, onRetry }: { what: string; problem: string; onRetry: () => void }) {
  return (
    <div className={styles.stack}>
      <p className={styles.error} role="alert">
        {what}: {problem}
      </p>
      <div className={styles.actions}>
        <ZestButton type="button" zest={{ buttonStyle: "outline", ...PLAIN_CLICK }} onClick={onRetry}>
          Try again
        </ZestButton>
      </div>
    </div>
  );
}
