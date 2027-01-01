import { lazy, Suspense } from "react";
import { qualityApi, type Area, type HistoryOverview } from "../../api/quality";
import { MODE_LABELS } from "./checkRuns";
import { AREA_SENTENCES, areaChange, checkedText } from "./overviewModel";
import { savedTime } from "./SavedReport";
import { ReadProblem, useSavedRead } from "./useSavedRead";
import styles from "./Quality.module.css";

// The cards draw charts, so the chart library is still loaded apart from the app.
const AreaCards = lazy(() => import("./AreaCards").then((m) => ({ default: m.AreaCards })));

interface Props {
  workspaceId: string;
  /** False while hidden; nothing is read then. */
  active: boolean;
}

function detail(overview: HistoryOverview, area: Area, now: number) {
  const { latest } = overview;
  const change = areaChange(overview, area);
  return (
    <>
      {change && <p>{change.text}</p>}
      {change?.cautions.map((caution) => (
        <p key={caution} className={styles.hint}>
          {caution}
        </p>
      ))}
      {latest && (
        <p className={styles.hint}>
          {checkedText(latest, area, now)} ({savedTime(latest.finishedAt)})
        </p>
      )}
      <p className={styles.hint}>{AREA_SENTENCES[area]}</p>
      {!latest && (
        <p className={styles.hint}>To measure it, choose “{MODE_LABELS.baseline}” and press Run check.</p>
      )}
    </>
  );
}

/** Security, Health and Efficiency as the latest whole-project check that counts found them (R9). */
export function Overview({ workspaceId, active }: Props) {
  const { data, problem, loading, retry } = useSavedRead<HistoryOverview>({
    workspaceId,
    active,
    kind: "history-overview",
    label: "Loading the overview",
    read: () => qualityApi.historyOverview(workspaceId),
  });

  if (problem) return <ReadProblem what="The overview could not be read" problem={problem} onRetry={retry} />;
  if (loading || !data) return <p role="status">Loading the overview…</p>;

  const { latest, newerNotCounted } = data;
  const now = Date.now();
  return (
    <section className={styles.stack} aria-label="Code quality overview">
      <p>
        {latest
          ? `The code as it was at the latest whole-project check, ${savedTime(latest.finishedAt)}. Later changes are not in these cards.`
          : "No whole-project check is counted yet."}
      </p>
      {newerNotCounted && (
        <p>A newer whole-project check was stopped or had parts fail, so it is not counted here.</p>
      )}
      <Suspense fallback={<p role="status">Drawing the overview…</p>}>
        <AreaCards
          byArea={latest?.byArea ?? null}
          rulesByArea={latest?.rulesByArea ?? null}
          partly={latest?.partly ?? false}
          label="Overview"
          cardName="overview"
          detail={(area) => detail(data, area, now)}
        />
      </Suspense>
    </section>
  );
}
