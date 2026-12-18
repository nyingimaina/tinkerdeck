// Connects one Files panel to the core filesystem watcher (R1, R2, R3, R4, R5, R6, R7, R8, A3, A4).
//
// A visible panel contributes its current shown-folder set to the window-side union registry so
// every visible Files row shares one core watch set. A watcher notice is filtered against this
// panel's own shown folders and asks the explorer to re-read only the named level in place. When
// the panel is hidden its folders are released and on return the shown levels are read fresh.
// A missing or failing watcher API is ignored, leaving manual Refresh fully usable.
import { useEffect, useRef } from "react";
import { explorerApi, type ExplorerFsChanged } from "../../api/explorer";
import type { ExplorerController } from "./useExplorer";
import { watchKey } from "./watchScope";
import { sharedWatchRegistry } from "./watchRegistry";

let nextPanelId = 0;

export interface ExplorerWatchOptions {
  explorer: ExplorerController;
  active: boolean;
}

export function useExplorerWatch({ explorer, active }: ExplorerWatchOptions): void {
  const idRef = useRef<string | null>(null);
  if (idRef.current === null) idRef.current = `explorer-watch-${++nextPanelId}`;
  const id = idRef.current;

  const explorerRef = useRef(explorer);
  explorerRef.current = explorer;

  const paths = explorer.watchPaths;
  const watchSetRef = useRef<Set<string>>(new Set());
  watchSetRef.current = active ? new Set(paths.map(watchKey)) : new Set();

  // One main-window listener for this panel's lifetime; released on unmount (R7).
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    const subscribe = (
      explorerApi as { onFsChanged?: (cb: (changed: ExplorerFsChanged) => void) => Promise<() => void> }
    ).onFsChanged;
    if (typeof subscribe !== "function") return;

    const handle = (changed: ExplorerFsChanged) => {
      if (cancelled) return;
      const set = watchSetRef.current;
      if (set.size === 0) return;
      const changes = changed && Array.isArray(changed.changes) ? changed.changes : [];
      const accepted = new Map<string, { path: string; gone: boolean }>();
      for (const change of changes) {
        if (!change || typeof change.path !== "string") continue;
        const key = watchKey(change.path);
        if (!set.has(key)) continue;
        const existing = accepted.get(key);
        if (!existing) accepted.set(key, { path: change.path, gone: !!change.gone });
        else if (change.gone) existing.gone = true;
      }
      if (accepted.size > 0) explorerRef.current.applyExternalChanges([...accepted.values()]);
    };

    try {
      const pending = subscribe(handle);
      Promise.resolve(pending)
        .then((fn) => {
          if (typeof fn !== "function") return;
          if (cancelled) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // Watching is unavailable; the explorer keeps working with manual Refresh (R8).
    }
    return () => {
      cancelled = true;
      watchSetRef.current = new Set();
      if (typeof unlisten === "function") {
        try {
          unlisten();
        } catch {
          // Already gone.
        }
        unlisten = null;
      }
    };
  }, []);

  // Contribute the shown folders while visible; hiding releases them without affecting other
  // visible panels (R2, A4). An unchanged union is ignored by the registry.
  useEffect(() => {
    if (active) sharedWatchRegistry.set(id, paths);
    else sharedWatchRegistry.release(id);
  }, [active, id, paths]);

  useEffect(
    () => () => {
      sharedWatchRegistry.release(id);
    },
    [id],
  );

  // Coming back on screen re-reads the root and visible expanded folders in place (A3). Initial
  // mount is already handled by the explorer's normal first read, so it does not read again.
  const wasActive = useRef(active);
  useEffect(() => {
    const becameActive = active && !wasActive.current;
    wasActive.current = active;
    if (becameActive) explorerRef.current.reexplore();
  }, [active]);
}
