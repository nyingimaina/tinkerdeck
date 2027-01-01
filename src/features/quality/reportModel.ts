// What the report says and which findings a click means (R6, R7, R8). No React, no calls.
import type { Area, CheckResult, Finding, Severity, SeverityCounts, Verdict } from "../../api/quality";
import { AREAS, SEVERITIES } from "./chartStyle";

/** Findings listed; the rest are counted in words (R8). */
export const SHOWN_FINDINGS = 20;

const MAX_PATH_CHARS = 22;

/**
 * What was clicked, for the detail view. A segment of an area's bar names the area and carries that
 * area's total, which also covers findings the core did not send.
 */
export type Selection = { severity: Severity; area?: Area; total?: number } | { file: string } | { finding: Finding };

const VERDICTS: Record<Verdict, string> = {
  good: "Good",
  needsAttention: "Needs attention",
  blocking: "Blocking",
};

/** A partly checked run never reads as a plain Good (R6). */
export function verdictWord(verdict: Verdict, truncated: boolean): string {
  return truncated && verdict === "good" ? "Good in the part checked" : VERDICTS[verdict];
}

/** The rating of one area. With no counts or no rules it was not measured, never Good (R6). */
export function areaRating(
  counts: SeverityCounts | null,
  ruleCount: number,
  partly: boolean,
): { verdict: Verdict | null; word: string } {
  if (!counts || ruleCount === 0) return { verdict: null, word: "Not measured" };
  const verdict = counts.high > 0 ? "blocking" : counts.medium + counts.low > 0 ? "needsAttention" : "good";
  return { verdict, word: verdictWord(verdict, partly) };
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
    const { severity, area } = selection;
    const label = severityOf(severity)?.label;
    title = area ? `${AREAS.find((a) => a.value === area)?.label}: ${label} findings` : `${label} findings`;
    total = selection.total ?? result.counts[severity];
    matches = (f) => f.severity === severity && (!area || f.area === area);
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
