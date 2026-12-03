// OSC 133/633 shell-integration marks become a per-command completion report (R6, A2).
// The shell is the only source of truth: a command is reported only after its own finish mark,
// and a verdict appears only when that mark carried an exit code.

export type ShellMarkKind = "prompt" | "commandStart" | "commandFinished";

export interface ShellMark {
  kind: ShellMarkKind;
  /** The real exit code when the shell supplied one; null when it did not. */
  exitCode: number | null;
}

export type ConsoleReportStatus = "running" | "succeeded" | "failed" | "finished";

export interface ConsoleReport {
  status: ConsoleReportStatus;
  exitCode: number | null;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
}

export interface ConsoleCompletionState {
  /** The command currently executing, or null when the shell is at a prompt. */
  running: { startedAt: number } | null;
  /** Finished commands, oldest first, bounded so a very long session keeps no more than this. */
  reports: ConsoleReport[];
}

/** At most this many finished reports are kept; the view only has room to show a few. */
export const MAX_REPORTS = 20;

export function initialCompletion(): ConsoleCompletionState {
  return { running: null, reports: [] };
}

function parseExitCode(token: string | undefined): number | null {
  if (token === undefined || token.trim() === "") return null;
  const code = Number.parseInt(token, 10);
  return Number.isFinite(code) ? code : null;
}

/**
 * Read one OSC payload. xterm hands the data after the ident, e.g. `D;0` for `ESC ] 133 ; D ; 0 BEL`.
 * Only 133 and 633 are shell integration; anything else is left to xterm.
 */
export function parseShellMark(ident: number, data: string): ShellMark | null {
  if (ident !== 133 && ident !== 633) return null;
  const parts = data.split(";");
  switch (parts[0]) {
    case "A":
      return { kind: "prompt", exitCode: null };
    case "B":
    case "C":
      return { kind: "commandStart", exitCode: null };
    case "D":
      return { kind: "commandFinished", exitCode: parseExitCode(parts[1]) };
    default:
      return null;
  }
}

function statusFor(exitCode: number | null): ConsoleReportStatus {
  if (exitCode === null) return "finished";
  return exitCode === 0 ? "succeeded" : "failed";
}

/**
 * Fold a mark into the report. A finish mark with no running command is ignored, so a shell that
 * writes a finish-looking prompt before any command does not invent a completed command.
 */
export function reduceShellMark(
  state: ConsoleCompletionState,
  mark: ShellMark,
  now: number
): ConsoleCompletionState {
  if (mark.kind === "prompt") return state;

  if (mark.kind === "commandStart") {
    if (state.running) return state;
    return { running: { startedAt: now }, reports: state.reports };
  }

  if (!state.running) return state;
  const durationMs = Math.max(0, now - state.running.startedAt);
  const report: ConsoleReport = {
    status: statusFor(mark.exitCode),
    exitCode: mark.exitCode,
    startedAt: state.running.startedAt,
    endedAt: now,
    durationMs,
  };
  const reports = [...state.reports, report].slice(-MAX_REPORTS);
  return { running: null, reports };
}
