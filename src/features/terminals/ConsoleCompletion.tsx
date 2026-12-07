// The per-command completion report for a Console (R6, A2). It renders nothing until the shell
// has emitted a start mark, so a Console whose shell supplies no marks looks exactly as before.

import { useAutoDismiss } from "../../shared/useAutoDismiss";
import styles from "./ConsoleCompletion.module.css";
import type { ConsoleCompletionState, ConsoleReport } from "./shellMarks";

function verdict(report: ConsoleReport): string {
  if (report.status === "succeeded") return "Succeeded";
  if (report.status === "failed") {
    return report.exitCode === null ? "Failed" : `Failed (exit code ${report.exitCode})`;
  }
  return "Finished";
}

function duration(ms: number): string {
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

export function ConsoleCompletion({ completion }: { completion: ConsoleCompletionState }) {
  const { running, reports } = completion;
  // The completion object is a new identity on every start or finish mark, so each mark restarts
  // the ~12s delay and the card reappears; dismissing hides this mark only (R1, R2). The hook is
  // called above the early return to keep hook order stable.
  const { visible, dismiss } = useAutoDismiss(completion);
  if (!visible) return null;
  if (!running && reports.length === 0) return null;

  return (
    <div className={styles.completion} data-console-completion>
      <div className={styles.header}>
        <div className={running ? styles.running : styles.done} role="status">
          {running ? "Command running…" : "Command finished"}
        </div>
        <button
          type="button"
          className={styles.close}
          onClick={dismiss}
          aria-label="Close command completion"
          title="Close"
        >
          ×
        </button>
      </div>
      {reports.length > 0 && (
        <ol className={styles.reports} aria-label="Finished commands">
          {reports.slice(-5).map((report, index) => (
            <li key={`${report.startedAt}-${index}`} className={`${styles.report} ${styles[report.status]}`}>
              <span className={styles.verdict}>{verdict(report)}</span>
              {report.durationMs !== undefined && <span className={styles.time}>{duration(report.durationMs)}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
