// Session-only per-workspace state for the Git workspace tab (R3, R4, R5, A2).
//
// Every workspace can have at most one Git tab: it is either open (present in the strip), closed,
// or never opened, and the last view it showed is remembered for the session. The selected flag
// tracks whether it is the workspace's selected tab. Once opened, `mounted` stays true so the
// caller keeps the one Git tab body mounted hidden after closing it, preserving a typed commit
// message and the controller's last status/message without mounting a second Git UI (A2). Nothing
// here is persisted to the workspace config.
import { useCallback, useMemo, useState } from "react";
import { gitTabId, type GitTabView } from "./gitTab";

export interface WorkspaceGitTabState {
  /** True while the workspace's Git tab is in its tab strip. */
  open: boolean;
  /** True while the Git tab is the selected workspace tab. */
  selected: boolean;
  /** The Changes/History view last shown; changes for a workspace never opened. */
  view: GitTabView;
  /** True after the workspace's Git tab has been opened once, so its body stays mounted hidden. */
  mounted: boolean;
}

const CLOSED: WorkspaceGitTabState = { open: false, selected: false, view: "changes", mounted: false };

export interface WorkspaceGitTabs {
  /** The state of a workspace's Git tab; a null or unknown workspace is closed and unmounted. */
  stateOf: (workspaceId: string | null | undefined) => WorkspaceGitTabState;
  /**
   * Open and select the workspace's single Git tab, creating or revealing it if absent. An
   * optional view switches the tab to that view; reusing the tab never creates a duplicate.
   */
  open: (workspaceId: string, view?: GitTabView) => void;
  /** Select an already-open Git tab; does nothing while it is closed. */
  select: (workspaceId: string) => void;
  /** Close the workspace's Git tab, keeping its view and mounted state for a later reopen. */
  close: (workspaceId: string) => void;
  /** Another tab became selected, so the Git tab is no longer selected; open/mounted/view stay. */
  clear: (workspaceId: string) => void;
  /** Change the Git tab's remembered view without opening or selecting it. */
  setView: (workspaceId: string, view: GitTabView) => void;
  /** Forget a deleted workspace's session state. */
  forget: (workspaceId: string) => void;
  /** The stable workspace-namespaced id of the workspace's one Git tab. */
  tabId: (workspaceId: string) => string;
}

function same(a: WorkspaceGitTabState, b: WorkspaceGitTabState): boolean {
  return a.open === b.open && a.selected === b.selected && a.view === b.view && a.mounted === b.mounted;
}

export function useWorkspaceGitTab(): WorkspaceGitTabs {
  const [states, setStates] = useState<Record<string, WorkspaceGitTabState>>({});

  const update = useCallback(
    (workspaceId: string, change: (current: WorkspaceGitTabState) => WorkspaceGitTabState) => {
      setStates((all) => {
        const current = all[workspaceId] ?? CLOSED;
        const next = change(current);
        if (same(current, next)) return all;
        return { ...all, [workspaceId]: next };
      });
    },
    [],
  );

  const stateOf = useCallback(
    (workspaceId: string | null | undefined): WorkspaceGitTabState =>
      workspaceId ? (states[workspaceId] ?? CLOSED) : CLOSED,
    [states],
  );

  const open = useCallback(
    (workspaceId: string, view?: GitTabView) => {
      update(workspaceId, (current) => ({
        open: true,
        selected: true,
        view: view ?? current.view,
        mounted: true,
      }));
    },
    [update],
  );

  const select = useCallback(
    (workspaceId: string) => {
      setStates((all) => {
        const current = all[workspaceId];
        if (!current || !current.open || current.selected) return all;
        return { ...all, [workspaceId]: { ...current, selected: true } };
      });
    },
    [],
  );

  const close = useCallback((workspaceId: string) => {
    setStates((all) => {
      const current = all[workspaceId];
      if (!current || (!current.open && !current.selected)) return all;
      return { ...all, [workspaceId]: { ...current, open: false, selected: false } };
    });
  }, []);

  const clear = useCallback(
    (workspaceId: string) => {
      setStates((all) => {
        const current = all[workspaceId];
        if (!current || !current.selected) return all;
        return { ...all, [workspaceId]: { ...current, selected: false } };
      });
    },
    [],
  );

  const setView = useCallback(
    (workspaceId: string, view: GitTabView) => {
      update(workspaceId, (current) => ({ ...current, view }));
    },
    [update],
  );

  const forget = useCallback((workspaceId: string) => {
    setStates((all) => {
      if (!(workspaceId in all)) return all;
      const next = { ...all };
      delete next[workspaceId];
      return next;
    });
  }, []);

  const tabId = useCallback((workspaceId: string) => gitTabId(workspaceId), []);

  return useMemo(
    () => ({ stateOf, open, select, close, clear, setView, forget, tabId }),
    [stateOf, open, select, close, clear, setView, forget, tabId],
  );
}
