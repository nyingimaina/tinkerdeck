// What the report says and which findings a click means (R6, R7, R8). No React, no calls.
import type { CheckResult, Finding, Severity, SeverityCounts, Verdict } from "../../api/quality";
import { SEVERITIES } from "./chartStyle";

/** Findings listed; the rest are counted in words (R8). */
export const SHOWN_FINDINGS = 20;

const MAX_PATH_CHARS = 22;

/** What was clicked, for the detail view. */
export type Selection = { severity: Severity } | { file: string } | { finding: Finding };

const VERDICTS: Record<Verdict, string> = {
  clean: "Clean",
  needsAttention: "Needs attention",
  blocking: "Blocking",
};

/** A partly checked run never reads as a plain Clean (R7). */
export function verdictWord(verdict: Verdict, truncated: boolean): string {
  return truncated && verdict === "clean" ? "Clean in the part checked" : VERDICTS[verdict];
}

/** The counts by severity in words. */
export const severityText = (counts: SeverityCounts): string =>
  SEVERITIES.map((s) => `${s.label} ${counts[s.value]}`).join(" · ");

export const severityOf = (severity: Severity) => SEVERITIES.find((s) => s.value === severity);

/** The end of a long path, which holds the file name. */
export function shortPath(path: string): string {
  return path.length <= MAX_PATH_CHARS ? path : `…${path.slice(1 - MAX_PATH_CHARS)}`;
}

export const findingKey = (f: Finding) => `${f.file}:${f.line}:${f.ruleId}`;

/**
 * The first findings a selection means, in the core's order, and how many more there are. The
 * totals come from the counts, which cover findings the core did not send.
 */
export function selected(result: CheckResult, selection: Selection) {
  if ("finding" in selection) {
    return { title: `${selection.finding.file}:${selection.finding.line}`, shown: [selection.finding], more: 0 };
  }
  let title: string;
  let total: number;
  let matches: (f: Finding) => boolean;
  if ("severity" in selection) {
    title = `${severityOf(selection.severity)?.label} findings`;
    total = result.counts[selection.severity];
    matches = (f) => f.severity === selection.severity;
  } else {
    const counts = result.fileCounts.find((c) => c.file === selection.file);
    title = selection.file;
    total = counts ? counts.high + counts.medium + counts.low : 0;
    matches = (f) => f.file === selection.file;
  }
  const shown: Finding[] = [];
  for (const finding of result.findings) {
    if (shown.length === SHOWN_FINDINGS) break;
    if (matches(finding)) shown.push(finding);
  }
  return { title, shown, more: total - shown.length };
}
