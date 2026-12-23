// Pure rules for opt-in stdin prompts: the bounded arrival-order queue (A3, A7) and answer
// validation/line encoding (R11, R13, A4). The hook and pane hold no policy of their own.
import type { StdinPromptEvent, StdinPromptInputType } from "../../api/tauri";
import type { TermState } from "../../state/model";

/**
 * Whether a terminal can still receive a stdin prompt answer (R11, A7). A detached program has
 * already exited and its PTY is gone, so an open prompt must close without sending anything.
 */
export function acceptsStdinInput(state: TermState): boolean {
  return state.kind === "running" || state.kind === "starting";
}

/** At most this many pending prompts are kept for one terminal (R17, A1). */
export const MAX_PENDING_PROMPTS_PER_TERMINAL = 10;

/** One pending prompt with its window-only arrival id (A3). */
export interface PendingStdinPrompt extends StdinPromptEvent {
  id: string;
}

/** Pending prompts in arrival order across terminals, bounded per terminal (A3). */
export interface StdinPromptQueue {
  pending: PendingStdinPrompt[];
  nextId: number;
}

export const initialStdinPromptQueue = (): StdinPromptQueue => ({ pending: [], nextId: 1 });

/** Add one request at the end of the arrival order unless its terminal is already at the cap. */
export function enqueueStdinPrompt(queue: StdinPromptQueue, event: StdinPromptEvent): StdinPromptQueue {
  let forTerminal = 0;
  for (const item of queue.pending) {
    if (item.terminalId === event.terminalId) forTerminal += 1;
  }
  if (forTerminal >= MAX_PENDING_PROMPTS_PER_TERMINAL) return queue;
  const item: PendingStdinPrompt = {
    ...event,
    options: Array.isArray(event.options) ? event.options : [],
    id: `stdin-prompt-${queue.nextId}`,
  };
  return { pending: [...queue.pending, item], nextId: queue.nextId + 1 };
}

/** Remove one prompt by id; a removed prompt can never be shown or answered again (A3). */
export function removeStdinPrompt(queue: StdinPromptQueue, id: string): StdinPromptQueue {
  if (!queue.pending.some((item) => item.id === id)) return queue;
  return { ...queue, pending: queue.pending.filter((item) => item.id !== id) };
}

/**
 * Close the earliest pending prompt of a terminal whose hooked input wait just ended (for
 * example when the answer was typed directly in the terminal instead of the side-pane form).
 */
export function completeStdinPrompt(queue: StdinPromptQueue, terminalId: string): StdinPromptQueue {
  const index = queue.pending.findIndex((item) => item.terminalId === terminalId);
  if (index < 0) return queue;
  return {
    ...queue,
    pending: [...queue.pending.slice(0, index), ...queue.pending.slice(index + 1)],
  };
}

/** Drop every prompt whose terminal is no longer up (R11, A7). */
export function pruneStdinPrompts(
  queue: StdinPromptQueue,
  isAlive: (terminalId: string) => boolean,
): StdinPromptQueue {
  if (queue.pending.every((item) => isAlive(item.terminalId))) return queue;
  return { ...queue, pending: queue.pending.filter((item) => isAlive(item.terminalId)) };
}

/** The one form shown at a time: the earliest arrival across all terminals (A3). */
export function currentStdinPrompt(queue: StdinPromptQueue): PendingStdinPrompt | null {
  return queue.pending[0] ?? null;
}

/** Terminals with at least one queued prompt, for the FAB/footer status marks (A7). */
export function pendingInputIdsOf(queue: StdinPromptQueue): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const item of queue.pending) ids.add(item.terminalId);
  return ids;
}

export interface AnswerValidation {
  ok: boolean;
  message?: string;
}

/** Validate an answer for its declared control before anything is written (A4, R11, R13). */
export function validateAnswer(
  inputType: StdinPromptInputType,
  value: string,
  options: readonly string[] = [],
): AnswerValidation {
  if (/[\r\n]/.test(value)) {
    return { ok: false, message: "An answer cannot contain line breaks." };
  }
  switch (inputType) {
    case "text":
      return { ok: true };
    case "number": {
      if (value.trim() === "") return { ok: false, message: "Enter a number." };
      if (!Number.isFinite(Number(value))) return { ok: false, message: "Enter a valid number." };
      return { ok: true };
    }
    case "date": {
      if (value.trim() === "") return { ok: false, message: "Choose a date." };
      if (!isCalendarDate(value.trim())) {
        return { ok: false, message: "Enter a valid date as YYYY-MM-DD." };
      }
      return { ok: true };
    }
    case "select": {
      if (value === "" || !options.includes(value)) {
        return { ok: false, message: "Choose one of the options." };
      }
      return { ok: true };
    }
    default:
      return { ok: false, message: "Unsupported answer type." };
  }
}

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * The exact stdin bytes for a line-based answer: the answer unchanged plus exactly one Enter
 * (CR, 0x0D — the same line terminator xterm sends when the user presses Enter in the terminal,
 * and the one ConPTY submits a console line on; a bare LF does not submit a line).
 */
export function stdinAnswerBytes(answer: string): number[] {
  return Array.from(new TextEncoder().encode(`${answer}\r`));
}
