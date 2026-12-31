import { useCallback, useRef } from "react";
import ZestButton from "jattac.libs.web.zest-button";
import type { CheckResult, Severity } from "../../api/quality";
import { PLAIN_CLICK, SEVERITIES } from "./chartStyle";
import { FileChart } from "./FileChart";
import { findingKey, severityOf, SHOWN_FINDINGS, verdictWord, type Selection } from "./reportModel";
import { SeverityBar } from "./SeverityBar";
import styles from "./Quality.module.css";

interface Props {
  result: CheckResult;
  workspaceName: string;
  onSelect: (selection: Selection) => void;
}

/**
 * A finished check: the verdict, then the severity bar, the files and the findings worst first, in
 * the order the core sends them. Any other result has no verdict, so nothing is drawn (R7).
 */
export function QualityReport({ result, workspaceName, onSelect }: Props) {
  // Stable handlers, so a parent re-render does not redraw the memoized charts.
  const select = useRef(onSelect);
  select.current = onSelect;
  const bySeverity = useCallback((severity: Severity) => select.current({ severity }), []);
  const byFile = useCallback((file: string) => select.current({ file }), []);

  const { status, verdict, counts, findings, fileCounts, files, truncated, baseline, notes, partlyChecked } = result;
  if (status !== "done" || !verdict) return null;

  const total = counts.high + counts.medium + counts.low;
  const shown = findings.slice(0, SHOWN_FINDINGS);
  const more = total - shown.length;

  return (
    <section className={styles.stack} aria-label="Report">
      <div className={`${styles.verdict} ${styles[verdict]}`} role="status">
        <p className={styles.verdictWord}>{verdictWord(verdict, truncated)}</p>
        {baseline && <p>baseline: whole files</p>}
        {verdict === "clean" && <p>Hakiri found no broken rule{truncated ? " in the part checked" : ""}.</p>}
        {truncated && (
          <p>{baseline ? "Partly checked: only part of the project was checked." : "Only part of the change was checked."}</p>
        )}
        <p>
          {workspaceName} · {SEVERITIES.map((s) => `${s.label} ${counts[s.value]}`).join(" · ")} · {files.length}{" "}
          {files.length === 1 ? "file" : "files"} checked
        </p>
      </div>

      {(notes.length > 0 || partlyChecked.length > 0) && (
        <ul className={styles.notes} aria-label="Not checked">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
          {partlyChecked.map((file) => (
            <li key={`cut ${file}`}>Partly checked (too big to send whole): {file}</li>
          ))}
        </ul>
      )}

      {total === 0 ? (
        <p>No broken rules found in the {baseline ? "files checked" : "changed lines"}.</p>
      ) : (
        <>
          <SeverityBar counts={counts} onSelect={bySeverity} />
          <FileChart files={fileCounts} onSelect={byFile} />
          <ul className={styles.findings} aria-label="Findings">
            {shown.map((finding) => {
              const severity = severityOf(finding.severity);
              return (
                <li key={findingKey(finding)}>
                  <ZestButton
                    type="button"
                    className={styles.finding}
                    zest={{ buttonStyle: "text", visualOptions: { stretch: true }, ...PLAIN_CLICK }}
                    onClick={() => onSelect({ finding })}
                  >
                    <span className={styles.findingLine}>
                      <span className={styles.dot} style={{ background: severity?.color }} aria-hidden="true" />
                      <span>{severity?.label}</span>
                      {finding.ruleName !== null && <span>{finding.ruleId}</span>}
                      <span className={styles.path}>
                        {finding.file}:{finding.line}
                      </span>
                      <span>{finding.reason}</span>
                    </span>
                  </ZestButton>
                </li>
              );
            })}
          </ul>
          {more > 0 && <p className={styles.hint}>and {more} more</p>}
        </>
      )}
    </section>
  );
}
