import ZestButton from "jattac.libs.web.zest-button";
import { formatElapsed, useNow } from "../../shared/tasks/elapsed";
import { stepText, taskRegistry, useTasks } from "../../shared/tasks/taskRegistry";
import { MovingBar } from "./MovingBar";
import { outcome, whereName } from "./taskText";
import styles from "./TaskStrip.module.css";

// Also for "Show progress". Stop is shown by the task's own text; the button's checkmark would claim the work had finished.
const STOP_BUTTON = {
  buttonStyle: "outline" as const,
  busyOptions: { handleInternally: false },
  successOptions: { showCheckmark: false },
};

interface Props {
  workspaces: readonly { id: string; name: string }[];
}

/**
 * Every task that has run long enough to be worth showing, with Stop where it can be stopped (R14).
 * When all of them are hidden from the progress dialog, it can be brought back from here (R4).
 */
export function TaskStrip({ workspaces }: Props) {
  const shown = useTasks().filter((t) => t.visible && !t.expired);
  const now = useNow(shown.some((t) => t.state === "running"));
  // Strip-only tasks are never in the dialog, so they neither call for "Show progress" nor stand in its way.
  const inDialog = shown.filter((t) => !t.stripOnly);
  if (shown.length === 0) return null;
  return (
    <div className={styles.tasks} role="status" aria-label="Background tasks">
      {shown.length > 1 && <p className={styles.count}>{shown.length} tasks</p>}
      {inDialog.length > 0 && inDialog.every((t) => t.tucked) && (
        <ZestButton type="button" className={styles.stop} zest={STOP_BUTTON} onClick={() => taskRegistry.untuck()}>
          Show progress
        </ZestButton>
      )}
      <ul className={styles.list}>
        {shown.map((task) => {
          const where = whereName(task, workspaces);
          const running = task.state === "running";
          const step = running ? stepText(task.step) : null;
          const said = outcome(task);
          return (
            <li key={task.id} className={`${styles.task} ${task.state === "failed" ? styles.failed : ""}`}>
              <span className={styles.where}>{where}</span>
              <span>{task.label}</span>
              {step && <span>{step}</span>}
              {/* Hidden from screen readers: the strip is a live region and would say it every second. */}
              <span className={styles.elapsed} aria-hidden="true">
                {formatElapsed((task.endedAt ?? now) - task.startedAt)}
              </span>
              {running && (
                <span className={styles.sign}>
                  <MovingBar />
                </span>
              )}
              {step && task.step && (
                <progress
                  className={styles.progress}
                  aria-label={`${task.label} progress, ${where}`}
                  value={task.step.done}
                  max={task.step.total}
                />
              )}
              {said && <span className={styles.said}>{said}</span>}
              {task.cancel && (
                <ZestButton
                  type="button"
                  className={styles.stop}
                  aria-label={`Stop ${task.label}, ${where}`}
                  zest={STOP_BUTTON}
                  onClick={task.cancel}
                >
                  Stop
                </ZestButton>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
