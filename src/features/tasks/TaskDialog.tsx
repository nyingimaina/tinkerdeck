import ZestButton from "jattac.libs.web.zest-button";
import { formatElapsed, useNow } from "../../shared/tasks/elapsed";
import { stepText, taskRegistry, useTasks, type Task } from "../../shared/tasks/taskRegistry";
import { MovingBar } from "./MovingBar";
import { outcome, whereName } from "./taskText";
import styles from "./TaskDialog.module.css";

// Hiding, stopping and dismissing are not work that succeeds, so the button shows no spinner or checkmark.
const PLAIN_BUTTON = {
  buttonStyle: "outline" as const,
  busyOptions: { handleInternally: false },
  successOptions: { showCheckmark: false },
};

interface Props {
  workspaces: readonly { id: string; name: string }[];
  /** In the page flow instead of floating: the in-app browser page paints above floating HTML. */
  docked: boolean;
}

/**
 * The one floating progress dialog: a second view of the task list (R2-R4). It is not modal and never
 * takes the focus, so the rest of the app stays usable.
 */
export function TaskDialog({ workspaces, docked }: Props) {
  const listed = useTasks().filter((t) => t.visible && !t.tucked && !t.stripOnly);
  const now = useNow(listed.some((t) => t.state === "running"));
  if (listed.length === 0) return null;
  return (
    <div className={docked ? styles.docked : styles.floating}>
      <div className={styles.panel} role="dialog" aria-modal="false" aria-label="Work in progress">
        <div className={styles.header}>
          <h2 className={styles.title}>Work in progress</h2>
          <ZestButton type="button" className={styles.button} zest={PLAIN_BUTTON} onClick={() => taskRegistry.tuck()}>
            Hide
          </ZestButton>
        </div>
        <ul className={styles.list}>
          {listed.map((task) => (
            <Entry key={task.id} task={task} where={whereName(task, workspaces)} now={now} />
          ))}
        </ul>
      </div>
    </div>
  );
}

function Entry({ task, where, now }: { task: Task; where: string; now: number }) {
  const running = task.state === "running";
  const step = running ? stepText(task.step) : null;
  const said = outcome(task);
  const progressName = `${task.label} progress, ${where}`;
  return (
    <li className={`${styles.task} ${task.state === "failed" ? styles.failed : ""}`}>
      <span className={styles.where}>{where}</span>
      <span>{task.label}</span>
      {said && <span className={styles.said}>{said}</span>}
      <span className={styles.meta}>
        <span>{formatElapsed((task.endedAt ?? now) - task.startedAt)}</span>
        {step && <span>{step}</span>}
      </span>
      {running &&
        (step && task.step ? (
          <progress className={styles.progress} aria-label={progressName} value={task.step.done} max={task.step.total} />
        ) : (
          <MovingBar name={progressName} />
        ))}
      {task.cancel && (
        <ZestButton
          type="button"
          className={styles.button}
          aria-label={`Stop ${task.label}, ${where}`}
          zest={PLAIN_BUTTON}
          onClick={task.cancel}
        >
          Stop
        </ZestButton>
      )}
      {task.state === "failed" && (
        <ZestButton
          type="button"
          className={styles.button}
          aria-label={`Dismiss ${task.label}, ${where}`}
          zest={PLAIN_BUTTON}
          onClick={() => taskRegistry.tuck(task.id)}
        >
          Dismiss
        </ZestButton>
      )}
    </li>
  );
}
