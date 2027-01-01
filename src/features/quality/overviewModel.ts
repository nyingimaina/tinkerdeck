// The sentences on the overview cards (R9). No React, no calls.
import type { Area, HistoryEntry, HistoryOverview, SeverityCounts } from "../../api/quality";

export const AREA_SENTENCES: Record<Area, string> = {
  security: "Security is about keeping your data, passwords and access away from people who should not have them.",
  health: "Health is about code that is correct, easy to read and easy to change.",
  efficiency: "Efficiency is about code that does not waste time, memory or other resources.",
};

const totalOf = ({ high, medium, low }: SeverityCounts) => high + medium + low;

export interface Change {
  text: string;
  /** What to bear in mind when comparing the two totals. */
  cautions: string[];
}

/** The change in an area's total since the check that counts before; null when it is not measured now. */
export function areaChange({ latest, previous, rulesDiffer }: HistoryOverview, area: Area): Change | null {
  if (!latest || latest.rulesByArea[area] === 0) return null;
  if (!previous || previous.rulesByArea[area] === 0) {
    return { text: "No earlier check to compare with", cautions: [] };
  }
  const more = totalOf(latest.byArea[area]) - totalOf(previous.byArea[area]);
  const cautions: string[] = [];
  if (rulesDiffer[area]) cautions.push("The rules differ between these two checks.");
  if (latest.partly || previous.partly) cautions.push("One of these two checks was only partly checked.");
  const text = more === 0 ? "No change" : `${Math.abs(more)} ${more < 0 ? "fewer" : "more"}`;
  return { text: `${text} since the check before`, cautions };
}

const MINUTE = 60_000;
/** Largest first; each age is said in the largest unit it fills. */
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 60 * MINUTE],
  ["month", 30 * 24 * 60 * MINUTE],
  ["day", 24 * 60 * MINUTE],
  ["hour", 60 * MINUTE],
  ["minute", MINUTE],
];
const relative = new Intl.RelativeTimeFormat("en");

function ago(milliseconds: number): string {
  const unit = UNITS.find(([, size]) => milliseconds >= size);
  return unit ? relative.format(-Math.floor(milliseconds / unit[1]), unit[0]) : "just now";
}

/** How old the check is and how many rules of the area it used. */
export function checkedText(entry: HistoryEntry, area: Area, now: number): string {
  const rules = entry.rulesByArea[area];
  return `Checked ${ago(now - entry.finishedAt)} against ${rules} ${rules === 1 ? "rule" : "rules"}`;
}
