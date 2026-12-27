// Controller for opt-in stdin prompts (R10, R11, R13, A3, A4, A7). It subscribes once through
// the typed API wrapper, keeps the bounded arrival-order queue pruned to up terminals, and
// writes a validated answer plus one Enter (CR) through the same api.writeInput path keystrokes use.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, onStdinPrompt, type StdinPromptEvent } from "../../api/tauri";
import type { TermState } from "../../state/model";
import { detectionOnFor } from "./stdinDetectionPrefs";
import {
  acceptsStdinInput,
  completeStdinPrompt,
  effectivePromptControl,
  enqueueStdinPrompt,
  initialStdinPromptQueue,
  pendingInputIdsOf,
  pruneStdinPrompts,
  removeStdinPrompt,
  stdinAnswerBytes,
  validateAnswer,
  type PendingStdinPrompt,
  type StdinPromptQueue,
} from "./stdinPrompt";

export interface UseStdinPromptsOptions {
  /** Current process state of a terminal; its identity changes when states update (A7). */
  stateOf: (terminalId: string) => TermState;
}

export interface StdinPromptController {
  /** Pending prompts in arrival order, bounded per terminal (A3). */
  queue: StdinPromptQueue;
  /** The earliest pending prompt, or null; only this one form is shown (A3). */
  current: PendingStdinPrompt | null;
  /** Terminals with at least one pending prompt (A7). */
  pendingInputIds: ReadonlySet<string>;
  /**
   * Validate and write an answer to that terminal's stdin once. Resolves to an inline error
   * message when the answer is invalid or delivery failed, or null when sent or ignored stale.
   */
  submit: (promptId: string, answer: string) => Promise<string | null>;
  /** Cancel or dismiss one prompt without sending anything (R11). */
  dismiss: (promptId: string) => void;
}

export function useStdinPrompts({ stateOf }: UseStdinPromptsOptions): StdinPromptController {
  const [queue, setQueue] = useState<StdinPromptQueue>(initialStdinPromptQueue);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const stateRef = useRef(stateOf);
  stateRef.current = stateOf;
  const sendingRef = useRef<Set<string>>(new Set());

  const applyQueue = useCallback((updater: (q: StdinPromptQueue) => StdinPromptQueue) => {
    const next = updater(queueRef.current);
    if (next === queueRef.current) return next;
    queueRef.current = next;
    setQueue(next);
    return next;
  }, []);

  useEffect(() => {
    let live = true;
    let unlisten: (() => void) | null = null;
    try {
      onStdinPrompt((event: StdinPromptEvent) => {
        if (!live) return;
        if (event.inputType === "clear") {
          // A hooked input wait ended (including when answered directly in the terminal):
          // close that terminal's earliest pending prompt and clear its status mark.
          applyQueue((q) => completeStdinPrompt(q, event.terminalId));
          return;
        }
        if (!acceptsStdinInput(stateRef.current(event.terminalId))) return;
        applyQueue((q) => enqueueStdinPrompt(q, event));
      })
        .then((off) => {
          if (live) unlisten = off;
          else off();
        })
        .catch(() => {});
    } catch {
      /* no listener available: no prompt can arrive */
    }
    return () => {
      live = false;
      unlisten?.();
    };
  }, [applyQueue]);

  // A program that stops, exits (including detached), or fails to start loses its pending prompts without a send (R11, A7).
  useEffect(() => {
    applyQueue((q) => pruneStdinPrompts(q, (terminalId) => acceptsStdinInput(stateOf(terminalId))));
  }, [applyQueue, stateOf]);

  const dismiss = useCallback(
    (promptId: string) => {
      applyQueue((q) => removeStdinPrompt(q, promptId));
    },
    [applyQueue],
  );

  const submit = useCallback(
    async (promptId: string, answer: string): Promise<string | null> => {
      const item = queueRef.current.pending.find((p) => p.id === promptId);
      if (!item) return null; // already closed or superseded: never send (A3, R11)
      if (sendingRef.current.has(promptId)) return null; // one write per submit (A4)
      if (!acceptsStdinInput(stateRef.current(item.terminalId))) {
        applyQueue((q) => removeStdinPrompt(q, promptId));
        return null; // program stopped: close without sending (R11)
      }
      const hasDetectedChoices =
        item.inputType === "text" && item.detectedOptions.length > 0;
      const control = effectivePromptControl(
        item,
        hasDetectedChoices ? detectionOnFor(item) : true,
      );
      const checked = validateAnswer(control.inputType, answer, control.options);
      if (!checked.ok) return checked.message ?? "Enter a valid answer.";
      sendingRef.current.add(promptId);
      try {
        await api.writeInput(item.terminalId, stdinAnswerBytes(answer));
        applyQueue((q) => removeStdinPrompt(q, promptId));
        return null;
      } catch {
        // Only a generic message: no answer content or backend detail can leak (R16, A2).
        return "Could not send the answer.";
      } finally {
        sendingRef.current.delete(promptId);
      }
    },
    [applyQueue],
  );

  const pendingInputIds = useMemo(() => pendingInputIdsOf(queue), [queue]);
  return { queue, current: queue.pending[0] ?? null, pendingInputIds, submit, dismiss };
}
