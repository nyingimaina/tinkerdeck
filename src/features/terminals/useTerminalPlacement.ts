// Saves terminal placement changes through the launcher's existing saveWorkspaces path (R1, R2,
// R4, R5, A1, A2, R14). Every action sends the complete workspace list, runs one at a time,
// ignores a repeat of the same action while it is in flight or already applied, and runs
// navigation only after the save succeeds, so a failed or rejected save leaves both placement
// and selection untouched.
import { useCallback, useEffect, useRef } from "react";
import { terminalPlacement, type AppDef, type TerminalPlacement } from "../../state/model";
import {
  placementChanges,
  setTerminalPlacement,
  setTerminalsPlacement,
  type PlacementChange,
} from "./placement";

export interface PlacementSaveResult {
  /** The complete workspace list that was saved. */
  apps: AppDef[];
  /** Placement transitions in saved workspace then terminal order. */
  changes: PlacementChange[];
}

export interface TerminalPlacementOptions {
  apps: readonly AppDef[] | undefined;
  saveWorkspaces: (apps: AppDef[]) => Promise<boolean>;
}

export interface TerminalPlacementController {
  /** Move one terminal to Show in FAB; resolves true only when the save succeeded. */
  moveToFab: (
    workspaceId: string,
    terminalId: string,
    after?: (result: PlacementSaveResult) => void,
  ) => Promise<boolean>;
  /**
   * Move every named terminal to Show in FAB in one workspace save (A2); resolves true only when
   * the save succeeded.
   */
  moveManyToFab: (
    workspaceId: string,
    terminalIds: readonly string[],
    after?: (result: PlacementSaveResult) => void,
  ) => Promise<boolean>;
  /** Move one FAB terminal back to Show In Tab; resolves true only when the save succeeded. */
  restoreToTab: (
    workspaceId: string,
    terminalId: string,
    after?: (result: PlacementSaveResult) => void,
  ) => Promise<boolean>;
  /**
   * Save a complete edited workspace list (names, commands, placements and all other settings)
   * through the same serialized path; placement transitions reach `after` only after success.
   */
  commitWorkspaces: (
    next: AppDef[],
    after?: (result: PlacementSaveResult) => void,
  ) => Promise<boolean>;
}

/**
 * Run one save, treating a rejected promise as a clean failed save (R14). The caller keeps its
 * previous workspaces and skips navigation; the error itself is reported by the saver.
 */
async function attemptSave(
  saveWorkspaces: (apps: AppDef[]) => Promise<boolean>,
  next: AppDef[],
): Promise<boolean> {
  try {
    return await saveWorkspaces(next);
  } catch {
    return false;
  }
}

export function useTerminalPlacement({
  apps,
  saveWorkspaces,
}: TerminalPlacementOptions): TerminalPlacementController {
  const appsRef = useRef<AppDef[]>(apps ? [...apps] : []);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const inflightRef = useRef(new Map<string, Promise<boolean>>());

  // Keep the latest saved list for the next queued action; a stale re-render with the old array
  // does not fire this effect, so a just-saved list is never clobbered before its re-render.
  useEffect(() => {
    if (apps) appsRef.current = [...apps];
  }, [apps]);

  const enqueue = useCallback((key: string | null, task: () => Promise<boolean>): Promise<boolean> => {
    if (key) {
      const running = inflightRef.current.get(key);
      if (running) return running;
    }
    const run = queueRef.current.then(task, task);
    queueRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    if (!key) return run;
    const tracked = run.then(
      (value) => {
        inflightRef.current.delete(key);
        return value;
      },
      (error) => {
        inflightRef.current.delete(key);
        throw error;
      },
    );
    inflightRef.current.set(key, tracked);
    return tracked;
  }, []);

  const runPlacement = useCallback(
    (
      key: string,
      workspaceId: string,
      terminalId: string,
      placement: TerminalPlacement,
      after?: (result: PlacementSaveResult) => void,
    ): Promise<boolean> =>
      enqueue(key, async () => {
        const current = appsRef.current;
        const workspace = current.find((a) => a.id === workspaceId);
        const terminal = workspace?.terminals.find((t) => t.id === terminalId);
        if (!workspace || !terminal) return false;
        const from = terminalPlacement(terminal);
        if (from === placement) return false;
        const next = setTerminalPlacement(current, workspaceId, terminalId, placement);
        if (next === current) return false;
        if (!(await attemptSave(saveWorkspaces, next))) return false;
        appsRef.current = next;
        const change: PlacementChange = { workspaceId, terminalId, from, to: placement };
        after?.({ apps: next, changes: [change] });
        return true;
      }),
    [enqueue, saveWorkspaces],
  );

  const moveToFab = useCallback(
    (workspaceId: string, terminalId: string, after?: (result: PlacementSaveResult) => void) =>
      runPlacement(`move:${workspaceId}:${terminalId}`, workspaceId, terminalId, "fab", after),
    [runPlacement],
  );

  const moveManyToFab = useCallback(
    (
      workspaceId: string,
      terminalIds: readonly string[],
      after?: (result: PlacementSaveResult) => void,
    ): Promise<boolean> => {
      const ids = [...new Set(terminalIds)];
      if (ids.length === 0) return Promise.resolve(false);
      const key = `move-many:${workspaceId}:${[...ids].sort().join(",")}`;
      return enqueue(key, async () => {
        const current = appsRef.current;
        const workspace = current.find((a) => a.id === workspaceId);
        if (!workspace) return false;
        const hasTab = ids.some((id) => {
          const terminal = workspace.terminals.find((t) => t.id === id);
          return !!terminal && terminalPlacement(terminal) !== "fab";
        });
        if (!hasTab) return false;
        const next = setTerminalsPlacement(current, workspaceId, ids, "fab");
        if (!(await attemptSave(saveWorkspaces, next))) return false;
        appsRef.current = next;
        after?.({ apps: next, changes: placementChanges(current, next) });
        return true;
      });
    },
    [enqueue, saveWorkspaces],
  );

  const restoreToTab = useCallback(
    (workspaceId: string, terminalId: string, after?: (result: PlacementSaveResult) => void) =>
      runPlacement(`restore:${workspaceId}:${terminalId}`, workspaceId, terminalId, "tab", after),
    [runPlacement],
  );

  const commitWorkspaces = useCallback(
    (next: AppDef[], after?: (result: PlacementSaveResult) => void): Promise<boolean> =>
      enqueue(null, async () => {
        const changes = placementChanges(appsRef.current, next);
        if (!(await attemptSave(saveWorkspaces, next))) return false;
        appsRef.current = next;
        after?.({ apps: next, changes });
        return true;
      }),
    [enqueue, saveWorkspaces],
  );

  return { moveToFab, moveManyToFab, restoreToTab, commitWorkspaces };
}
