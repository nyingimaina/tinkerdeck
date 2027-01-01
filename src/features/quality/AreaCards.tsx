import { memo, useMemo, useRef, type ReactNode } from "react";
import type { Area, AreaCounts, AreaRules, Severity } from "../../api/quality";
import { AREAS } from "./chartStyle";
import { areaRating, severityText, type Selection } from "./reportModel";
import { SeverityBar } from "./SeverityBar";
import styles from "./Quality.module.css";

interface Props {
  /** Null when no check measured them. */
  byArea: AreaCounts | null;
  rulesByArea: AreaRules | null;
  /** Whether part of the range was not checked. */
  partly: boolean;
  /** Without it the cards only show. */
  onSelect?: (selection: Selection) => void;
  /** Names the list of cards. */
  label?: string;
  /** Added to each card's name, to tell these cards from another set on the same screen. */
  cardName?: string;
  /** More to say on an area's card. */
  detail?: (area: Area) => ReactNode;
}

/**
 * Security, Health and Efficiency, each with its rating in words, its numbers and one bar (R5, R6).
 * An area that was not measured shows no number that could pass for a result.
 */
export const AreaCards = memo(function AreaCards(props: Props) {
  const { byArea, rulesByArea, partly, onSelect, label: listName = "Areas", cardName, detail } = props;
  // Stable handlers, so a parent re-render does not redraw the memoized bars.
  const latest = useRef({ byArea, onSelect });
  latest.current = { byArea, onSelect };
  const handlers = useMemo(() => {
    const pick = (area: Area) => (severity: Severity) => {
      const { byArea, onSelect } = latest.current;
      if (byArea) onSelect?.({ severity, area, total: byArea[area][severity] });
    };
    return { security: pick("security"), health: pick("health"), efficiency: pick("efficiency") };
  }, []);

  const unsorted = byArea ? byArea.unsorted.high + byArea.unsorted.medium + byArea.unsorted.low : 0;

  return (
    <div className={styles.stack}>
      <ul className={styles.areas} aria-label={listName}>
        {AREAS.map(({ value, label }) => {
          const ruleCount = rulesByArea?.[value] ?? 0;
          const counts = byArea && ruleCount > 0 ? byArea[value] : null;
          const { verdict, word } = areaRating(counts, ruleCount, partly);
          const found = counts !== null && counts.high + counts.medium + counts.low > 0;
          return (
            <li key={value} className={`${styles.card} ${styles.areaCard} ${verdict ? styles[verdict] : ""}`} aria-label={cardName ? `${label} ${cardName}` : label}>
              <h3 className={styles.heading}>{label}</h3>
              <p className={styles.areaWord}>{word}</p>
              {counts && (!found || !onSelect) && <p>{severityText(counts)}</p>}
              {counts && found && (
                <div className={styles.areaBar}>
                  <SeverityBar counts={counts} label={label} onSelect={onSelect && handlers[value]} />
                </div>
              )}
              {counts && !found && (
                <>
                  <span className={styles.emptyTrack} aria-hidden="true" />
                  <span className={styles.hint}>No findings</span>
                </>
              )}
              {detail?.(value)}
            </li>
          );
        })}
      </ul>
      {unsorted > 0 && (
        <p className={styles.hint}>
          {unsorted} {unsorted === 1 ? "finding comes" : "findings come"} from rules with no area and{" "}
          {unsorted === 1 ? "counts" : "count"} only in the whole rating.
        </p>
      )}
    </div>
  );
});
