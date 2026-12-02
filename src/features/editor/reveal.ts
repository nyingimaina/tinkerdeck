// A one-shot "show this line" request for the editor (R2, A3). No React, no CodeMirror import.

export interface EditorReveal {
  /** The open document the line belongs to. */
  id: string;
  /** The one-based line to show. */
  line: number;
  /** Changes for every reveal, so the same line can be shown twice and applied only once. */
  nonce: number;
}

/** Clamp a requested line to a real line of the document, so a stale hit can never throw. */
export function clampLine(line: number, lineCount: number): number {
  if (!Number.isFinite(line)) return 1;
  const whole = Math.floor(line);
  if (whole < 1 || lineCount < 1) return 1;
  return Math.min(whole, lineCount);
}
