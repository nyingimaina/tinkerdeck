import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText, type CommitMessageSuggestion } from "../../api/tauri";

interface Options {
  /** The repository root the drawer already holds; null while none is known. */
  repoPath: string | null;
  /** False while the drawer is hidden, so an in-flight request is cancelled. */
  active: boolean;
}

export interface GenerateState {
  status: CommitMessageSuggestion["status"] | "idle" | "pending";
  text: string | null;
  message: string | null;
  nextSteps: string | null;
  files: string[];
  pending: boolean;
}

export interface GenerateController extends GenerateState {
  /** Ask for a message for the current selection; null when the answer was stale. */
  run: (paths: string[]) => Promise<CommitMessageSuggestion | null>;
  /** Re-send the selection that was screened (not the live one) after the developer accepts the warning. */
  confirm: () => Promise<CommitMessageSuggestion | null>;
  /** Clear the last outcome (the secret warning's Cancel). */
  dismiss: () => void;
}

const IDLE: GenerateState = {
  status: "idle",
  text: null,
  message: null,
  nextSteps: null,
  files: [],
  pending: false,
};

function newRequestId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `hakiri-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Own the window side of one Generate request (R1, R4, A1, A4).
 *
 * It keeps only the outcome and the in-flight id: a reply whose id is no longer current, or that
 * arrives after unmount, is ignored so it can never overwrite the message box. Hiding the drawer,
 * changing repository or unmounting cancels the in-flight request through the core.
 */
export function useCommitMessageGenerate({ repoPath, active }: Options): GenerateController {
  const [state, setState] = useState<GenerateState>(IDLE);
  const requestRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const repoRef = useRef(repoPath);
  // The exact paths that were screened last, so a later confirmation re-sends them and never
  // silently sends a selection the secret guard has not seen (REV-2).
  const screenedRef = useRef<string[]>([]);

  const cancelInFlight = useCallback(() => {
    const id = requestRef.current;
    if (!id) return;
    requestRef.current = null;
    void api.hakiriCancelGenerate(id).catch(() => {});
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelInFlight();
    };
  }, [cancelInFlight]);

  useEffect(() => {
    if (active && repoRef.current === repoPath) return;
    cancelInFlight();
    repoRef.current = repoPath;
    screenedRef.current = [];
    setState(IDLE);
  }, [active, repoPath, cancelInFlight]);

  const send = useCallback(
    async (paths: string[], acceptSecrets: boolean): Promise<CommitMessageSuggestion | null> => {
      if (!repoPath) {
        const failure: CommitMessageSuggestion = {
          status: "failed",
          text: null,
          message: "This folder is not a git repository.",
          nextSteps: null,
          files: [],
        };
        setState({ status: "failed", text: null, message: failure.message, nextSteps: null, files: [], pending: false });
        return failure;
      }

      cancelInFlight();
      const id = newRequestId();
      requestRef.current = id;
      setState({ ...IDLE, status: "pending", pending: true });

      try {
        const suggestion = await api.hakiriGenerateCommitMessage(repoPath, id, paths, acceptSecrets);
        if (!mountedRef.current || requestRef.current !== id) return null;
        requestRef.current = null;
        setState({
          status: suggestion.status,
          text: suggestion.text ?? null,
          message: suggestion.message ?? null,
          nextSteps: suggestion.nextSteps ?? null,
          files: suggestion.files ?? [],
          pending: false,
        });
        return suggestion;
      } catch (e) {
        if (!mountedRef.current || requestRef.current !== id) return null;
        requestRef.current = null;
        const message = errorText(e);
        const failure: CommitMessageSuggestion = {
          status: "failed",
          text: null,
          message,
          nextSteps: null,
          files: [],
        };
        setState({ status: "failed", text: null, message, nextSteps: null, files: [], pending: false });
        return failure;
      }
    },
    [repoPath, cancelInFlight],
  );

  const run = useCallback(
    (paths: string[]) => {
      screenedRef.current = paths;
      return send(paths, false);
    },
    [send],
  );
  const confirm = useCallback(() => send(screenedRef.current, true), [send]);
  const dismiss = useCallback(() => setState(IDLE), []);

  return { ...state, run, confirm, dismiss };
}
