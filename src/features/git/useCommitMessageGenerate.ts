import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  errorText,
  type CommitMessageSuggestion,
  type HakiriToolModels,
} from "../../api/tauri";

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
  /** Whether a Hakiri executable was found; null until the core has answered (R9). */
  available: boolean | null;
  /** The models Hakiri reported, grouped by AI tool (R10). */
  models: HakiriToolModels[];
  /** True once the model listing has been attempted (R10). */
  modelsLoaded: boolean;
  /** True only when Hakiri returned a usable list; false offers a typed identifier (R10). */
  listed: boolean;
  /** The saved commit-message model, or null when generation uses Hakiri's own model (R5, R10). */
  model: string | null;
  /** The saved tool that owns the model, or null when the choice has no known tool (R5). */
  tool: string | null;
  savingModel: boolean;
  modelError: string | null;
}

export interface GenerateController extends GenerateState {
  /** Ask for a message for the current selection; null when the answer was stale. */
  run: (paths: string[]) => Promise<CommitMessageSuggestion | null>;
  /** Re-send the selection that was screened (not the live one) after the developer accepts the warning. */
  confirm: () => Promise<CommitMessageSuggestion | null>;
  /** Clear the last outcome (the secret warning's Cancel). */
  dismiss: () => void;
  /**
   * Save the tool and model the developer picked together (R5). A blank model clears both to
   * Hakiri's default; a typed model with no known tool passes a null tool. State changes only on
   * success, so a failed save keeps the previous choice in effect.
   */
  chooseSelection: (tool: string | null, model: string | null) => Promise<void>;
}

const IDLE: GenerateState = {
  status: "idle",
  text: null,
  message: null,
  nextSteps: null,
  files: [],
  pending: false,
  available: null,
  models: [],
  modelsLoaded: false,
  listed: false,
  model: null,
  tool: null,
  savingModel: false,
  modelError: null,
};

/** Clear only the generation outcome, keeping the availability and model state the drawer owns. */
function resetGeneration(prev: GenerateState): GenerateState {
  return {
    ...prev,
    status: "idle",
    text: null,
    message: null,
    nextSteps: null,
    files: [],
    pending: false,
  };
}

function newRequestId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `hakiri-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Own the window side of one Generate request and the Hakiri controls beside it (R1, R4, R6, R9, R10).
 *
 * It keeps only the outcome and the in-flight id: a reply whose id is no longer current, or that
 * arrives after unmount, is ignored so it can never overwrite the message box. Hiding the drawer,
 * changing repository or unmounting cancels the in-flight request through the core. Availability
 * and the reported models are loaded once per mount (never a timer, never a sidecar) and are kept
 * while the drawer is hidden, so re-showing it does not repeat the model listing.
 */
export function useCommitMessageGenerate({ repoPath, active }: Options): GenerateController {
  const [state, setState] = useState<GenerateState>(IDLE);
  const requestRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const repoRef = useRef(repoPath);
  // The exact paths that were screened last, so a later confirmation re-sends them and never
  // silently sends a selection the secret guard has not seen (REV-2).
  const screenedRef = useRef<string[]>([]);
  // One shared load per mount, so React StrictMode's double effect cannot run the listing twice.
  const loadRef = useRef<Promise<void> | null>(null);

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
    setState(resetGeneration);
  }, [active, repoPath, cancelInFlight]);

  useEffect(() => {
    if (!loadRef.current) {
      loadRef.current = (async () => {
        try {
          const status = await api.hakiriStatus();
          if (!mountedRef.current) return;
          setState((prev) => ({
            ...prev,
            available: status.available,
            model: status.commitMessageModel ?? null,
            tool: status.commitMessageTool ?? null,
          }));
          if (!status.available) {
            setState((prev) => ({ ...prev, modelsLoaded: true }));
            return;
          }
          const listing = await api.hakiriModels();
          if (!mountedRef.current) return;
          setState((prev) => ({
            ...prev,
            models: listing.tools ?? [],
            listed: listing.listed,
            modelsLoaded: true,
          }));
        } catch {
          // A failed status check is treated as "no controls"; manual committing stays usable (R9).
          if (!mountedRef.current) return;
          setState((prev) => ({ ...prev, available: false, modelsLoaded: true }));
        }
      })();
    }
  }, []);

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
        setState((prev) => ({
          ...resetGeneration(prev),
          status: "failed",
          message: failure.message,
        }));
        return failure;
      }

      cancelInFlight();
      const id = newRequestId();
      requestRef.current = id;
      setState((prev) => ({ ...resetGeneration(prev), status: "pending", pending: true }));

      try {
        const suggestion = await api.hakiriGenerateCommitMessage(repoPath, id, paths, acceptSecrets);
        if (!mountedRef.current || requestRef.current !== id) return null;
        requestRef.current = null;
        setState((prev) => ({
          ...resetGeneration(prev),
          status: suggestion.status,
          text: suggestion.text ?? null,
          message: suggestion.message ?? null,
          nextSteps: suggestion.nextSteps ?? null,
          files: suggestion.files ?? [],
        }));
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
        setState((prev) => ({
          ...resetGeneration(prev),
          status: "failed",
          message,
        }));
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
  const dismiss = useCallback(() => setState(resetGeneration), []);

  const chooseSelection = useCallback(async (tool: string | null, model: string | null) => {
    const nextModel = model?.trim() ? model.trim() : null;
    // A blank model means Hakiri's own default, so no tool is needed to steer it (R5).
    const nextTool = nextModel === null ? null : tool?.trim() ? tool.trim() : null;
    setState((prev) => ({ ...prev, savingModel: true, modelError: null }));
    try {
      await api.setHakiriCommitMessageSelection(nextTool, nextModel);
      if (!mountedRef.current) return;
      setState((prev) => ({ ...prev, savingModel: false, model: nextModel, tool: nextTool }));
    } catch (e) {
      if (!mountedRef.current) return;
      setState((prev) => ({ ...prev, savingModel: false, modelError: errorText(e) }));
    }
  }, []);

  return { ...state, run, confirm, dismiss, chooseSelection };
}
