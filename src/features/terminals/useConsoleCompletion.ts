// Attach the shell-integration OSC handler to one Console and hand a finished long command to
// Rust once (R6, R8, A2, A5). All parsing and state is in shellMarks.ts; this hook only wires it
// to xterm and the typed notification call.

import { useCallback, useRef, useState } from "react";
import { notificationsApi, type ConsoleFinishNames } from "../../api/notifications";
import {
  initialCompletion,
  parseShellMark,
  reduceShellMark,
  type ConsoleCompletionState,
} from "./shellMarks";

/** A Console command must have run at least this long for its finish to raise a notification. */
export const LONG_COMMAND_MS = 60_000;

export interface ConsoleCompletion {
  state: ConsoleCompletionState;
  /** xterm OSC callback: returns true when this was a shell-integration mark. */
  onOsc: (ident: number, data: string) => boolean;
}

export function useConsoleCompletion(
  terminalId: string,
  names?: ConsoleFinishNames
): ConsoleCompletion {
  const [state, setState] = useState<ConsoleCompletionState>(initialCompletion);
  const stateRef = useRef(state);
  stateRef.current = state;
  // The display names the window already holds travel with the finish (R10, A1). Keep the latest
  // in a ref so a rename does not recreate the OSC callback the host registered once per terminal.
  const namesRef = useRef(names);
  namesRef.current = names;

  const onOsc = useCallback(
    (ident: number, data: string) => {
      const mark = parseShellMark(ident, data);
      if (!mark) return false;

      const before = stateRef.current;
      const next = reduceShellMark(before, mark, Date.now());
      if (next !== before) {
        stateRef.current = next;
        setState(next);
      }

      // Only a finish that actually appended a report may notify, once per command. Detect the
      // new report by identity, not array length: the list is capped, so length stops growing.
      const report = next.reports[next.reports.length - 1];
      const previousReport = before.reports[before.reports.length - 1];
      if (mark.kind === "commandFinished" && report && report !== previousReport) {
        if ((report.durationMs ?? 0) >= LONG_COMMAND_MS) {
          const duration = report.durationMs ?? 0;
          const finishNames = namesRef.current;
          const call = finishNames
            ? notificationsApi.consoleFinished(terminalId, duration, report.exitCode, finishNames)
            : notificationsApi.consoleFinished(terminalId, duration, report.exitCode);
          void call.catch(() => {});
        }
      }
      return true;
    },
    [terminalId]
  );

  return { state, onOsc };
}
