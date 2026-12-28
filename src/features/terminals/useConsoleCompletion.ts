// Attach the shell-integration OSC handler to one Console for the completion card (R5, R6).
// All parsing and state is in shellMarks.ts; this hook only wires it to xterm for display and
// never delivers a finish notification — the Rust core owns that path (R5).

import { useCallback, useRef, useState } from "react";
import {
  initialCompletion,
  parseShellMark,
  reduceShellMark,
  type ConsoleCompletionState,
} from "./shellMarks";

export interface ConsoleCompletion {
  state: ConsoleCompletionState;
  /** xterm OSC callback: returns true when this was a shell-integration mark. */
  onOsc: (ident: number, data: string) => boolean;
}

export function useConsoleCompletion(): ConsoleCompletion {
  const [state, setState] = useState<ConsoleCompletionState>(initialCompletion);
  const stateRef = useRef(state);
  stateRef.current = state;

  const onOsc = useCallback((ident: number, data: string) => {
    const mark = parseShellMark(ident, data);
    if (!mark) return false;

    const before = stateRef.current;
    const next = reduceShellMark(before, mark, Date.now());
    if (next !== before) {
      stateRef.current = next;
      setState(next);
    }
    return true;
  }, []);

  return { state, onOsc };
}
