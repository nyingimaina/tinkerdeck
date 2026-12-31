import ZestButton from "jattac.libs.web.zest-button";
import { stepText, useTasks, type Task } from "../../shared/tasks/taskRegistry";
import styles from "./TaskStrip.module.css";

// Stop is shown by the task's own text; the button's checkmark would claim the work had finished.
const STOP_BUTTON = {
  buttonStyle: "outline" as const,
  busyOptions: { handleInternally: false },
  successOptions: { showCheckmark: false },
};

interface Props {
  workspaces: readonly { id: string; name: string }[];
}

function outcome(task: Task): string | null {
  if (task.state === "failed") return `Failed: ${task.text ?? "no reason given."}`;
  if (task.state === "cancelled") return "Stopped";
  if (task.state === "done") return task.text ?? "Finished";
  return task.text;
}

/** Every task that has run long enough to be worth showing, with Stop where it can be stopped (R14). */
export function TaskStrip({ workspaces }: Props) {
  const shown = useTasks().filter((t) => t.visible);
  if (shown.length === 0) return null;
  return (
    <div className={styles.tasks} role="status" aria-label="Background tasks">
      {shown.length > 1 && <p className={styles.count}>{shown.length} tasks</p>}
      <ul className={styles.list}>
        {shown.map((task) => {
          const where =
            task.workspaceId === null
              ? "App"
              : (workspaces.find((w) => w.id === task.workspaceId)?.name ?? "Removed workspace");
          const step = task.state === "running" ? stepText(task.step) : null;
          const said = outcome(task);
          return (
            <li key={task.id} className={`${styles.task} ${task.state === "failed" ? styles.failed : ""}`}>
              <span className={styles.where}>{where}</span>
              <span>{task.label}</span>
              {step && <span>{step}</span>}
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
