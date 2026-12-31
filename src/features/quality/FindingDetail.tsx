import { SidePane } from "../apps/SidePane";
import type { CheckResult } from "../../api/quality";
import { findingKey, selected, severityOf, type Selection } from "./reportModel";
import styles from "./Quality.module.css";

interface Props {
  result: CheckResult;
  selection: Selection;
  onClose: () => void;
}

/** What was clicked, in plain words: rule, place, why it matters and the suggested fix (R6, A1). */
export function FindingDetail({ result, selection, onClose }: Props) {
  const { title, shown, more } = selected(result, selection);
  return (
    <SidePane nonBlocking title={title} onClose={onClose} closeLabel="Close detail">
      <div className={styles.detail}>
        {/* A finding the core did not send can still be counted. */}
        {shown.length === 0 && <p>These findings are beyond the ones listed.</p>}
        <ul className={styles.findings} aria-label="Detail">
          {shown.map((finding) => (
            <li key={findingKey(finding)} className={styles.card}>
              <strong>
                {severityOf(finding.severity)?.label}
                {finding.ruleName !== null && ` · ${finding.ruleId}`}
              </strong>
              <span className={styles.path}>
                {finding.file}:{finding.line}
              </span>
              <span>{finding.reason}</span>
              {finding.ruleName !== null && <span>Rule: {finding.ruleName}</span>}
              {finding.ruleCheck !== null && <span>How it is judged: {finding.ruleCheck}</span>}
              <span>Suggested fix: {finding.fix ?? "No fix suggested"}</span>
            </li>
          ))}
        </ul>
        {more > 0 && <p className={styles.hint}>and {more} more</p>}
      </div>
    </SidePane>
  );
}
