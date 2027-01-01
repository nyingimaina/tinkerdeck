// What the report charts, the area cards and the findings list share (R5, R6, R8).
import type { Area, Severity } from "../../api/quality";

export const ANIMATION_MS = 600;

export const AREAS: { value: Area; label: string }[] = [
  { value: "security", label: "Security" },
  { value: "health", label: "Health" },
  { value: "efficiency", label: "Efficiency" },
];

/** Worst first. Colour only ever accompanies the label. */
export const SEVERITIES: { value: Severity; label: string; color: string }[] = [
  { value: "high", label: "High", color: "var(--red)" },
  { value: "medium", label: "Medium", color: "var(--amber)" },
  { value: "low", label: "Low", color: "var(--grey)" },
];

/** A click only opens detail, so the button's own busy spinner and checkmark are off. */
export const PLAIN_CLICK = {
  busyOptions: { handleInternally: false },
  successOptions: { showCheckmark: false },
};
