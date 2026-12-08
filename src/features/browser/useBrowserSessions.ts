// Which workspace's Browser tab is selected, and the offload lifecycle for every visited one
// (R1, R2, R3, A2).
//
// Selection is kept per workspace for the whole session, so a workspace that had its Browser tab
// in front keeps it in front when the developer returns (R1, R2). A workspace's page is torn down
// only after a grace delay once its Browser tab is no longer on screen; returning first cancels it
// and leaves the live page untouched. There is exactly one pending timer per workspace, so rapid
// hops cancel or restart that one teardown instead of stacking several (R2, A2). Hiding the pane
// for an overlay is the browser view's own job, not this hook's, so an overlay never starts a timer
// (A4).

import { useCallback, useEffect, useRef, useState } from "react";
import { browserApi } from "../../api/browser";

/** How long a Browser tab may stay off screen before its page is torn down. */
export const BROWSER_GRACE_MS = 60_000;

export interface BrowserSessionsOptions {
  /** The workspace on screen (`view === "app"`), or `null` when no workspace is showing. */
  activeWorkspaceId: string | null;
  /** Override the grace delay; only a test needs this. */
  graceMs?: number;
}

export interface BrowserSessions {
  /** True when this workspace's Browser tab is the selected tab. */
  isBrowserTab: (workspaceId: string) => boolean;
  /** Select a workspace's Browser tab; the first call is the tab's first visit (R1). */
  selectBrowserTab: (workspaceId: string) => void;
  /** A non-Browser tab was chosen in the workspace, so its Browser tab is no longer in front. */
  clearBrowserTab: (workspaceId: string) => void;
  /** The workspace whose Browser tab is on screen right now, else `null`. */
  activeBrowserWorkspaceId: string | null;
  /** Forget a deleted workspace's browser and its pending teardown (A2). */
  forgetWorkspace: (workspaceId: string) => void;
}

export function useBrowserSessions({
  activeWorkspaceId,
  graceMs = BROWSER_GRACE_MS,
}: BrowserSessionsOptions): BrowserSessions {
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  // One pending offload per workspace; a workspace without a timer has no pending teardown.
  const timers = useRef<Map<string, number>>(new Map());
  // Workspaces whose Browser tab has ever been visited; only those can have a page to tear down.
  const visited = useRef<Set<string>>(new Set());

  const activeBrowserWorkspaceId =
    activeWorkspaceId && selected[activeWorkspaceId] ? activeWorkspaceId : null;

  const cancel = useCallback((workspaceId: string) => {
    const timer = timers.current.get(workspaceId);
    if (timer === undefined) return;
    window.clearTimeout(timer);
    timers.current.delete(workspaceId);
  }, []);

  const schedule = useCallback(
    (workspaceId: string) => {
      if (!visited.current.has(workspaceId) || timers.current.has(workspaceId)) return;
      const timer = window.setTimeout(() => {
        timers.current.delete(workspaceId);
        // Offload is silent: a failure must never raise a dialog or banner (R2).
        void browserApi.offload(workspaceId).catch(() => {});
      }, graceMs);
      timers.current.set(workspaceId, timer);
    },
    [graceMs],
  );

  // Keep exactly one timer for every visited workspace that is not showing, and none for the one
  // that is. An overlay does not change these values, so it never starts a timer (A4).
  useEffect(() => {
    for (const workspaceId of visited.current) {
      if (workspaceId === activeBrowserWorkspaceId) cancel(workspaceId);
      else schedule(workspaceId);
    }
  }, [activeBrowserWorkspaceId, cancel, schedule]);

  // Release every pending timer when the window half goes away (A2).
  useEffect(
    () => () => {
      for (const timer of timers.current.values()) window.clearTimeout(timer);
      timers.current.clear();
    },
    [],
  );

  const selectBrowserTab = useCallback((workspaceId: string) => {
    visited.current.add(workspaceId);
    setSelected((current) => (current[workspaceId] ? current : { ...current, [workspaceId]: true }));
  }, []);

  const clearBrowserTab = useCallback((workspaceId: string) => {
    setSelected((current) => {
      if (!current[workspaceId]) return current;
      const next = { ...current };
      delete next[workspaceId];
      return next;
    });
  }, []);

  const forgetWorkspace = useCallback(
    (workspaceId: string) => {
      visited.current.delete(workspaceId);
      cancel(workspaceId);
      setSelected((current) => {
        if (!current[workspaceId]) return current;
        const next = { ...current };
        delete next[workspaceId];
        return next;
      });
      void browserApi.forget(workspaceId).catch(() => {});
    },
    [cancel],
  );

  const isBrowserTab = useCallback((workspaceId: string) => !!selected[workspaceId], [selected]);

  return {
    isBrowserTab,
    selectBrowserTab,
    clearBrowserTab,
    activeBrowserWorkspaceId,
    forgetWorkspace,
  };
}
