// What the trend graphs show: which points, their values and their words (R3, R10, A2, A3, A6). No React.
import type { Area, ChangeList, RuleChange, SeverityCounts, TrendPoint } from "../../api/quality";
import { AREAS, SEVERITIES } from "./chartStyle";
import { severityText } from "./reportModel";

export { AREAS };

/** Checks drawn at once (A6). */
export const WINDOW = 50;

/** The checks drawn when `back` windows before the newest are wanted, oldest first. */
export function windowOf(points: TrendPoint[], back: number) {
  const furthest = Math.max(0, Math.ceil(points.length / WINDOW) - 1);
  const at = Math.min(Math.max(back, 0), furthest);
  const end = points.length - at * WINDOW;
  const start = Math.max(0, end - WINDOW);
  return { shown: points.slice(start, end), start, end, back: at, earlier: start > 0, later: at > 0 };
}

export interface ChartRow {
  id: string;
  time: number;
  /** Null, a gap, when the area had no rules: never a zero. */
  high: number | null;
  medium: number | null;
  low: number | null;
  /** Where the partly checked marker sits: at the highest value. Null for any other point. */
  partly: number | null;
  missed: string;
  /** Which rules changed since the point before; empty when none did (R10). */
  changes: string;
  /** Gives the rule-change mark its place along the graph. Null for any other point. */
  flag: 0 | null;
}

const NAMES = new Map<string, string>([...AREAS, ...SEVERITIES].map(({ value, label }) => [value, label]));
const named = (value: string | null): string => (value && NAMES.get(value)) || "no area";

function phrase({ what, from, to }: RuleChange): string {
  switch (what) {
    case "added":
      return "Added or switched on";
    case "removed":
      return "Removed or switched off";
    case "movedIn":
      return `Moved here from ${named(from)}`;
    case "movedOut":
      return `Moved to ${named(to)}`;
    case "severity":
      return "Severity changed";
  }
}

/** One area's rule changes as sentences, rules of one kind together; empty when there are none. */
export function changeText(list: ChangeList | undefined): string {
  if (!list?.items.length) return "";
  const kinds = new Map<string, string[]>();
  for (const change of list.items) {
    const kind = phrase(change);
    const rule =
      change.what === "severity" ? `${change.rule} (${named(change.from)} to ${named(change.to)})` : change.rule;
    const rules = kinds.get(kind);
    if (rules) rules.push(rule);
    else kinds.set(kind, [rule]);
  }
  const sentences = [...kinds].map(([kind, rules]) => `${kind}: ${rules.join(", ")}.`);
  if (list.more > 0) sentences.push(`And ${list.more} more.`);
  return sentences.join(" ");
}

/** The rule changes of one point for every area that has some (A2). */
export function pointChanges(point: TrendPoint): string {
  return AREAS.flatMap(({ value, label }) => {
    const text = changeText(point.changes?.[value]);
    return text ? [`${label}: ${text}`] : [];
  }).join(" ");
}

/** What a partly checked run left out. */
export const missedText = (missed: string): string => `Not checked: ${missed || "part of the project."}`;

export function chartRows(points: TrendPoint[], area: Area): ChartRow[] {
  return points.map((point) => {
    const counts = point[area];
    const changes = changeText(point.changes?.[area]);
    return {
      id: point.id,
      time: point.finishedAt,
      high: counts?.high ?? null,
      medium: counts?.medium ?? null,
      low: counts?.low ?? null,
      partly: point.partly && counts ? Math.max(counts.high, counts.medium, counts.low) : null,
      missed: point.missed,
      changes,
      flag: changes ? 0 : null,
    };
  });
}

export const areaText = (counts: SeverityCounts | null): string => (counts ? severityText(counts) : "Not measured");

/** How many findings of the newest plotted check come from rules with no area (A3). */
export function notOnGraphs(points: TrendPoint[]): number {
  const unsorted = points[points.length - 1]?.unsorted;
  return unsorted ? unsorted.high + unsorted.medium + unsorted.low : 0;
}
