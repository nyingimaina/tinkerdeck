// What a background terminal's status icon says (R9, A1). Status comes only from the terminal's
// reported process state plus a session-only pending-input mark, so an undetermined state never
// claims error, working or requires-user-input.
import type { TermState } from "../../state/model";

export type BackgroundStatusKind = "error" | "working" | "finished" | "stopped" | "input";

export interface BackgroundStatus {
  kind: BackgroundStatusKind;
  /** Accessible text label shown in shape-adjacent aria-label/title, never colour alone. */
  label: string;
}

const STATUS = {
  error: { kind: "error", label: "Error" },
  working: { kind: "working", label: "Working" },
  finished: { kind: "finished", label: "Finished" },
  stopped: { kind: "stopped", label: "Stopped" },
  input: { kind: "input", label: "Requires user input" },
} as const satisfies Record<BackgroundStatusKind, BackgroundStatus>;

/**
 * Map one background terminal's reported state and pending prompt mark to its status icon
 * (R9, A1): error for a failed start or non-zero exit, working/active for starting, running,
 * detached or stopping, finished for a clean exit, stopped otherwise. Requires user input only
 * while a terminal is actually running with a prompt pending, so a stop or exit returns its
 * process status instead.
 */
export function backgroundStatus(
  state: TermState | null | undefined,
  pendingInput = false,
): BackgroundStatus {
  if (!state) return STATUS.stopped;
  switch (state.kind) {
    case "failedToStart":
      return STATUS.error;
    case "exited":
      return state.code === 0 ? STATUS.finished : STATUS.error;
    case "running":
      return pendingInput ? STATUS.input : STATUS.working;
    case "starting":
    case "detached":
    case "stopping":
      return STATUS.working;
    case "stopped":
      return STATUS.stopped;
    default:
      return STATUS.stopped;
  }
}
