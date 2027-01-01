import { lazy, Suspense } from "react";
import type { HistoryEntry, SavedReport as Saved } from "../../api/quality";
import { MODE_LABELS } from "./checkRuns";
import { Outcome, type Detail } from "./Outcome";
import { severityText, verdictWord } from "./reportModel";
import styles from "./Quality.module.css";

// Both draw charts, so the chart library is still only loaded once there is one to draw.
const AreaCards = lazy(() => import("./AreaCards").then((m) => ({ default: m.AreaCards })));
const SeverityBar = lazy(() => import("./SeverityBar").then((m) => ({ default: m.SeverityBar })));

/** The type of a saved check, naming the commit of a `since` check. */
export function checkType({ mode, commit }: HistoryEntry): string {
  const name = commit && /^[0-9a-f]{40}$/.test(commit) ? commit.slice(0, 10) : commit;
  return name ? `${MODE_LABELS[mode]} (${name})` : MODE_LABELS[mode];
}

export const savedTime = (finishedAt: number): string =>
  new Date(finishedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** What kept a check from covering everything, in words. */
export function checkLabels({ partly, stopped, failed }: HistoryEntry): string[] {
  return [stopped && "Stopped", failed && "Some parts failed", partly && "Partly checked"].filter(
    (label): label is string => Boolean(label),
  );
}

const partlyOf = (entry: HistoryEntry): boolean => checkLabels(entry).length > 0;

/** The rating of a saved check; a run that missed something never reads as a plain Good. */
export const ratingOf = (entry: HistoryEntry): string => verdictWord(entry.verdict, partlyOf(entry));

interface Props {
  saved: Saved;
  workspaceName: string;
  onDetail: (detail: Detail) => void;
}

/** One saved check: its report while that is kept, otherwise what its summary still says (R1, R2). */
export function SavedReport({ saved, workspaceName, onDetail }: Props) {
  const { state, entry, result } = saved;
  if (state === "gone" || !entry) return <p role="status">This check is no longer kept.</p>;

  const labels = checkLabels(entry);
  const { counts, byArea, rulesByArea } = entry;
  const found = counts.high + counts.medium + counts.low > 0;
  return (
    <section className={styles.stack} aria-label="Saved result">
      <p className={styles.hint}>
        Saved result: {checkType(entry)}, {savedTime(entry.finishedAt)}
        {labels.length > 0 && ` · ${labels.join(" · ")}`}
      </p>
      {result ? (
        // The numbers saved with the check, never ones worked out from today's rules.
        <Outcome result={{ ...result, byArea, rulesByArea }} workspaceName={workspaceName} onDetail={onDetail} />
      ) : (
        <>
          <div className={`${styles.verdict} ${styles[entry.verdict]}`}>
            <p className={styles.verdictWord}>{ratingOf(entry)}</p>
            <p>{severityText(counts)}</p>
          </div>
          <Suspense fallback={<p role="status">Drawing the charts…</p>}>
            <AreaCards byArea={byArea} rulesByArea={rulesByArea} partly={partlyOf(entry)} />
            {found && <SeverityBar counts={counts} />}
          </Suspense>
          {entry.missed && <p>Not checked: {entry.missed}</p>}
          <p className={styles.hint}>The findings and files of this check are no longer stored.</p>
        </>
      )}
    </section>
  );
}
