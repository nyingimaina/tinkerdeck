// What the trend graphs show: which points, their values and their words (R3, A3, A6). No React.
import type { SeverityCounts, TrendPoint } from "../../api/quality";
import { severityText } from "./reportModel";

/** Checks drawn at once (A6). */
export const WINDOW = 50;

export type Area = "security" | "health" | "efficiency";

export const AREAS: { value: Area; label: string }[] = [
  { value: "security", label: "Security" },
  { value: "health", label: "Health" },
  { value: "efficiency", label: "Efficiency" },
];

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
}

/** What a partly checked run left out. */
export const missedText = (missed: string): string => `Not checked: ${missed || "part of the project."}`;

export function chartRows(points: TrendPoint[], area: Area): ChartRow[] {
  return points.map((point) => {
    const counts = point[area];
    return {
      id: point.id,
      time: point.finishedAt,
      high: counts?.high ?? null,
      medium: counts?.medium ?? null,
      low: counts?.low ?? null,
      partly: point.partly && counts ? Math.max(counts.high, counts.medium, counts.low) : null,
      missed: point.missed,
    };
  });
}

export const areaText = (counts: SeverityCounts | null): string => (counts ? severityText(counts) : "No rules");

/** How many findings of the newest plotted check come from rules with no area (A3). */
export function notOnGraphs(points: TrendPoint[]): number {
  const unsorted = points[points.length - 1]?.unsorted;
  return unsorted ? unsorted.high + unsorted.medium + unsorted.low : 0;
}
