import { lazy, Suspense, useMemo, useState } from "react";
import ResponsiveTable from "jattac.libs.web.responsive-table";
import ZestButton from "jattac.libs.web.zest-button";
import { qualityApi, type TrendPoint } from "../../api/quality";
import { PLAIN_CLICK } from "./chartStyle";
import { savedTime } from "./SavedReport";
import { AREAS, areaText, chartRows, missedText, notOnGraphs, pointChanges, windowOf } from "./trendModel";
import { ReadProblem, useSavedRead } from "./useSavedRead";
import styles from "./Quality.module.css";

// The chart library is only loaded once there is a point to draw.
const TrendChart = lazy(() => import("./TrendChart").then((m) => ({ default: m.TrendChart })));
const AreaCards = lazy(() => import("./AreaCards").then((m) => ({ default: m.AreaCards })));

const COLUMNS = [
  { displayLabel: "Date and time", cellRenderer: (p: TrendPoint) => savedTime(p.finishedAt) },
  ...AREAS.map(({ value, label }) => ({ displayLabel: label, cellRenderer: (p: TrendPoint) => areaText(p[value]) })),
  {
    displayLabel: "Coverage",
    cellRenderer: (p: TrendPoint) => (p.partly ? `Partly checked. ${missedText(p.missed)}` : "Whole project"),
  },
  { displayLabel: "Rules changed", cellRenderer: pointChanges },
];

const sameIds = (old: TrendPoint[], next: TrendPoint[]) =>
  old.length === next.length && old.every((point, i) => point.id === next[i].id);

interface Props {
  workspaceId: string;
  /** False while hidden; nothing is read then. */
  active: boolean;
}

/** One graph each for Security, Health and Efficiency, from the saved whole-project checks (R3). */
export function TrendsView({ workspaceId, active }: Props) {
  const { data: points, problem, loading, retry } = useSavedRead<TrendPoint[]>({
    workspaceId,
    active,
    kind: "history-trends",
    label: "Loading trends",
    read: () => qualityApi.historyTrends(workspaceId),
    same: sameIds,
  });
  const [back, setBack] = useState(0);
  const [tabled, setTabled] = useState(false);
  const drawn = useMemo(() => windowOf(points ?? [], back), [points, back]);
  const rows = useMemo(() => AREAS.map((a) => ({ ...a, rows: chartRows(drawn.shown, a.value) })), [drawn]);

  if (problem) return <ReadProblem what="Trends could not be read" problem={problem} onRetry={retry} />;
  if (loading || !points) return <p role="status">Loading trends…</p>;
  if (points.length === 0) {
    return (
      <div className={styles.stack}>
        <Suspense fallback={null}>
          <AreaCards byArea={null} rulesByArea={null} partly={false} />
        </Suspense>
        <p role="status">Run a whole-project check to see trends here.</p>
      </div>
    );
  }

  const unsorted = notOnGraphs(points);
  return (
    <div className={styles.stack}>
      {points.length === 1 && <p role="status">A second check is needed to see a trend.</p>}
      {unsorted > 0 && (
        <p>
          {unsorted} {unsorted === 1 ? "finding" : "findings"} in the newest plotted check, from rules with no area,{" "}
          {unsorted === 1 ? "is" : "are"} not on any graph.
        </p>
      )}
      {(drawn.earlier || drawn.later) && (
        <nav className={styles.actions} aria-label="Graph range">
          <ZestButton
            type="button"
            zest={{ buttonStyle: "outline", ...PLAIN_CLICK }}
            disabled={!drawn.earlier}
            onClick={() => setBack(drawn.back + 1)}
          >
            Earlier
          </ZestButton>
          <span>
            Checks {drawn.start + 1} to {drawn.end} of {points.length}
          </span>
          <ZestButton
            type="button"
            zest={{ buttonStyle: "outline", ...PLAIN_CLICK }}
            disabled={!drawn.later}
            onClick={() => setBack(drawn.back - 1)}
          >
            Later
          </ZestButton>
        </nav>
      )}
      <Suspense fallback={<p role="status">Drawing the graphs…</p>}>
        <div className={styles.charts}>
          {rows.map((area) => (
            // Keyed by range too, so a point's statement does not outlive the points drawn.
            <TrendChart key={`${area.value}-${drawn.start}`} title={area.label} rows={area.rows} />
          ))}
        </div>
      </Suspense>
      <div className={styles.actions}>
        <ZestButton
          type="button"
          zest={{ buttonStyle: "outline", ...PLAIN_CLICK }}
          aria-expanded={tabled}
          onClick={() => setTabled((shown) => !shown)}
        >
          {tabled ? "Hide the values" : "Show the values as a table"}
        </ZestButton>
      </div>
      {tabled && (
        <div className={styles.table}>
          <ResponsiveTable data={drawn.shown} columnDefinitions={COLUMNS} mobileBreakpoint={720} />
        </div>
      )}
    </div>
  );
}
