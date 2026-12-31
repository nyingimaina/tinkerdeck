import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  errorText,
  type CommitMessageSuggestion,
  type HakiriToolModels,
} from "../../api/tauri";
import { discardCommitRun, startCommitMessage, takeOffer, useCommitRun, type CommitRun } from "./commitRuns";

interface Options {
  /** The repository root the drawer already holds; null while none is known. */
  repoPath: string | null;
  /** The workspace the repository belongs to, named on the task strip. */
  workspaceId?: string | null;
}

/** What the drawer owns: availability and the model choice. The outcome of a run lives in commitRuns. */
export interface GenerateState {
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

export interface GenerateController extends GenerateState, CommitRun {
  /** Ask for a message for the current selection; null when refused or no longer wanted. */
  run: (paths: string[], boxText?: string) => Promise<CommitMessageSuggestion | null>;
  /** Re-send the selection that was screened (not the live one) after the developer accepts the warning. */
  confirm: (boxText?: string) => Promise<CommitMessageSuggestion | null>;
  /** The commit box took the suggestion. */
  take: () => void;
  /** Clear the last outcome (the secret warning's Cancel, or a commit). */
  dismiss: () => void;
  /**
   * Save the tool and model the developer picked together (R5). A blank model clears both to
   * Hakiri's default; a typed model with no known tool passes a null tool. State changes only on
   * success, so a failed save keeps the previous choice in effect.
   */
  chooseSelection: (tool: string | null, model: string | null) => Promise<void>;
}

const IDLE: GenerateState = {
  available: null,
  models: [],
  modelsLoaded: false,
  listed: false,
  model: null,
  tool: null,
  savingModel: false,
  modelError: null,
};

/**
 * Own the Hakiri controls beside the commit box (R9, R10) and read this repository's run (R1, R13).
 *
 * The run itself is held in commitRuns, so hiding the drawer, switching workspace or unmounting
 * stops nothing; only Stop does (A4). Availability and the reported models are loaded once per mount
 * (never a timer, never a sidecar) and are kept while the drawer is hidden.
 */
export function useCommitMessageGenerate({ repoPath, workspaceId = null }: Options): GenerateController {
  const [state, setState] = useState<GenerateState>(IDLE);
  const mountedRef = useRef(true);
  const run = useCommitRun(repoPath);
  // One shared load per mount, so React StrictMode's double effect cannot run the listing twice.
  const loadRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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
    (paths: string[], acceptSecrets: boolean, boxText: string) =>
      startCommitMessage({ repoPath, workspaceId, paths, acceptSecrets, boxText }),
    [repoPath, workspaceId],
  );
  const start = useCallback((paths: string[], boxText = "") => send(paths, false, boxText), [send]);
  const confirm = useCallback((boxText = "") => send(run.paths, true, boxText), [send, run.paths]);
  const take = useCallback(() => takeOffer(repoPath), [repoPath]);
  const dismiss = useCallback(() => discardCommitRun(repoPath), [repoPath]);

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

  return { ...state, ...run, run: start, confirm, take, dismiss, chooseSelection };
}
