import { lazy, Suspense, useCallback } from "react";
import type { CheckResult } from "../../api/quality";
import type { Selection } from "./reportModel";
import styles from "./Quality.module.css";

// The chart library is only loaded once there is a finished check to draw (A2).
const QualityReport = lazy(() => import("./QualityReport").then((m) => ({ default: m.QualityReport })));

const FindingDetail = lazy(() => import("./FindingDetail").then((m) => ({ default: m.FindingDetail })));

/** What was clicked in a report, for the detail pane. */
export interface Detail {
  result: CheckResult;
  selection: Selection;
}

interface Props {
  result: CheckResult;
  workspaceName: string;
  onDetail: (detail: Detail) => void;
}

/** The pane for what was clicked in a report, when anything was. */
export function DetailPane({ detail, onClose }: { detail: Detail | null; onClose: () => void }) {
  if (!detail) return null;
  return (
    <Suspense fallback={null}>
      <FindingDetail result={detail.result} selection={detail.selection} onClose={onClose} />
    </Suspense>
  );
}

/** One check's result, live or saved. */
export function Outcome({ result, workspaceName, onDetail }: Props) {
  const bad = result.status === "failed" || result.status === "notReady";
  const select = useCallback((selection: Selection) => onDetail({ result, selection }), [result, onDetail]);
  return (
    <section className={styles.stack} aria-label="Check result">
      {/* A done result's message only says it was truncated, which the banner states, and the banner comes first. */}
      {result.message && result.status !== "done" && (
        <p className={bad ? styles.error : undefined} role={bad ? "alert" : "status"}>
          {bad ? `Check failed: ${result.message}` : result.message}
        </p>
      )}
      {result.notSaved && (
        <p className={styles.error} role="alert">
          This check was not saved to history: {result.notSaved}
        </p>
      )}
      {result.status === "done" && (
        <Suspense fallback={<p role="status">Drawing the report…</p>}>
          <QualityReport result={result} workspaceName={workspaceName} onSelect={select} />
        </Suspense>
      )}
      {/* A finished report states these itself. */}
      {result.status !== "done" && result.notes.length > 0 && (
        <ul className={styles.notes} aria-label="Not checked">
          {result.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {result.files.length > 0 && (
        <details>
          <summary>Files checked ({result.files.length})</summary>
          <ul className={styles.list}>
            {result.files.map((file) => (
              <li key={file} className={styles.path}>
                {file}
              </li>
            ))}
          </ul>
        </details>
      )}
      {result.skippedBinary.length > 0 && (
        <p className={styles.hint}>Skipped binary files: {result.skippedBinary.join(", ")}</p>
      )}
    </section>
  );
}
