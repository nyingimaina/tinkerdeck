// Remembered per-question detection choices (R3, A1): the exact question text of prompts whose
// detection was turned off is stored under one dedicated localStorage key, bounded to the newest
// 500 texts. Reads and writes follow the app's defensive td.* pattern: missing, malformed or
// unreadable storage falls back to detection on, and a blocked or full storage never blocks the
// prompt or the switch. A live per-prompt override keeps the pane and submit in agreement even
// when a storage write fails (A2).
import type { PendingStdinPrompt } from "./stdinPrompt";

/** Local storage key holding the exact question texts whose detection was turned off (R3). */
export const STDIN_DETECTION_OFF_KEY = "td.stdinPromptDetectionOff";

/** At most this many switched-off question texts are remembered; oldest are evicted first (A1). */
export const MAX_DETECTION_OFF_TEXTS = 500;

/** Live per-prompt switch state set by an explicit toggle, valid even if storage fails (A2). */
const liveOverrides = new WeakMap<PendingStdinPrompt, boolean>();

/**
 * Parse stored switched-off texts defensively: only non-empty strings are kept, duplicate
 * entries collapse to their newest position, newest last, capped at the newest 500 (A1).
 */
export function parseDetectionOff(raw: string | null): string[] {
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const newestFirst: string[] = [];
  for (
    let index = parsed.length - 1;
    index >= 0 && newestFirst.length < MAX_DETECTION_OFF_TEXTS;
    index -= 1
  ) {
    const entry = parsed[index];
    if (typeof entry !== "string" || entry.length === 0 || seen.has(entry)) continue;
    seen.add(entry);
    newestFirst.push(entry);
  }
  return newestFirst.reverse();
}

/** Read the stored switched-off question texts; unreadable storage yields none (A1). */
export function readDetectionOffTexts(): string[] {
  try {
    return parseDetectionOff(localStorage.getItem(STDIN_DETECTION_OFF_KEY));
  } catch {
    return [];
  }
}

/** Write the bounded list, newest last; a failing write is swallowed (A1). */
export function writeDetectionOffTexts(texts: readonly string[]): void {
  const valid: string[] = [];
  for (const text of texts) {
    if (typeof text !== "string" || text.length === 0) continue;
    valid.push(text);
  }
  const newest = valid.slice(-MAX_DETECTION_OFF_TEXTS);
  try {
    localStorage.setItem(STDIN_DETECTION_OFF_KEY, JSON.stringify(newest));
  } catch {
    // Storage can be unavailable; the switch still applies to the open prompt for this visit.
  }
}

/** True when detection is remembered as turned off for this exact question text (R3). */
export function isDetectionOff(promptText: string): boolean {
  if (typeof promptText !== "string" || promptText.length === 0) return false;
  return readDetectionOffTexts().includes(promptText);
}

/** Remember one question text as switched off or back on, keeping at most 500 newest (R3, A1). */
export function setDetectionOff(promptText: string, off: boolean): void {
  if (typeof promptText !== "string" || promptText.length === 0) return;
  const current = readDetectionOffTexts();
  const without = current.filter((text) => text !== promptText);
  const next = off ? [...without, promptText].slice(-MAX_DETECTION_OFF_TEXTS) : without;
  if (next.length === current.length && next.every((text, index) => text === current[index])) {
    return;
  }
  writeDetectionOffTexts(next);
}

/**
 * Whether detection is on for this prompt: the live toggle when present, else the stored
 * preference for its exact question text (default on for unseen texts) (R3, A2).
 */
export function detectionOnFor(prompt: PendingStdinPrompt): boolean {
  const override = liveOverrides.get(prompt);
  if (override !== undefined) return override;
  return !isDetectionOff(prompt.prompt);
}

/** Remember a user's switch choice for this prompt and its exact question text (R3, A1, A2). */
export function rememberDetectionChoice(prompt: PendingStdinPrompt, detectionOn: boolean): void {
  liveOverrides.set(prompt, detectionOn);
  setDetectionOff(prompt.prompt, !detectionOn);
}
