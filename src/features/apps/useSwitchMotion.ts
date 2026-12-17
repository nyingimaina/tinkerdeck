// The window hook that plays a view-transition switch animation (R6, R7, R8).
//
// The switch's update always runs synchronously (inside flushSync in the transition callback) so the
// incoming workspace or tab is in the DOM and usable immediately; the animation never waits on
// readiness or delays the R5 loading indicator, which lives outside both named wrappers.
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import {
  decideSwitchMotion,
  TAB_TRANSITION,
  WORKSPACE_TRANSITION,
  type SwitchMotionFlags,
  type SwitchMotionKind,
  type SwitchMotionPosition,
} from "./switchMotion";

export interface SwitchMotionOptions extends SwitchMotionFlags {
  /** Identifies the main view currently on screen (Home, editor or workspace). */
  viewKey: string;
  /** The selected workspace tab id, or null outside a workspace or with no tab selected. */
  tabId: string | null;
}

export interface SwitchMotionNext {
  /** The main view the update will show; omitted means unchanged. */
  viewKey?: string;
  /** The tab the update will select; omitted means unchanged, null means no tab. */
  tabId?: string | null;
}

export interface SwitchMotionController {
  /** Attach to the stable wrapper around the main view area. */
  viewRef: RefObject<HTMLDivElement>;
  /** Attach to the stable wrapper around the workspace tab bodies and the editor stage. */
  tabContentRef: RefObject<HTMLDivElement>;
  /** Run an update that may change the view or tab, animating it when allowed. */
  runSwitch: (next: SwitchMotionNext, update: () => void) => void;
  /** Run a workspace-view change (open a workspace, go Home, open the editor). */
  runWorkspace: (viewKey: string, update: () => void) => void;
  /** Run a tab selection within the current workspace. */
  runTab: (tabId: string | null, update: () => void) => void;
}

interface ActiveTransition {
  token: number;
  name: string;
  element: HTMLElement;
  transition: ViewTransition;
}

const clearName = (element: HTMLElement, name: string) => {
  if (element.style.getPropertyValue("view-transition-name") === name) {
    element.style.removeProperty("view-transition-name");
  }
};

export function useSwitchMotion({
  viewKey,
  tabId,
  workspaceSwitchAnimation,
  tabSwitchAnimation,
}: SwitchMotionOptions): SwitchMotionController {
  const viewRef = useRef<HTMLDivElement>(null);
  const tabContentRef = useRef<HTMLDivElement>(null);
  const positionRef = useRef<SwitchMotionPosition>({ viewKey, tabId });
  positionRef.current = { viewKey, tabId };
  const flagsRef = useRef<SwitchMotionFlags>({ workspaceSwitchAnimation, tabSwitchAnimation });
  flagsRef.current = { workspaceSwitchAnimation, tabSwitchAnimation };
  const activeRef = useRef<ActiveTransition | null>(null);
  const tokenRef = useRef(0);
  // True while a transition callback is applying its update, so nested switch helpers run their
  // update directly instead of starting a second transition.
  const inUpdateRef = useRef(false);

  const skipActive = useCallback(() => {
    const active = activeRef.current;
    if (!active) return;
    activeRef.current = null;
    try {
      active.transition.skipTransition?.();
    } catch {
      /* the transition already finished or was never started */
    }
    clearName(active.element, active.name);
  }, []);

  useEffect(
    () => () => {
      skipActive();
      if (viewRef.current) viewRef.current.style.removeProperty("view-transition-name");
      if (tabContentRef.current) tabContentRef.current.style.removeProperty("view-transition-name");
    },
    [skipActive],
  );

  const runSwitch = useCallback(
    (next: SwitchMotionNext, update: () => void) => {
      if (inUpdateRef.current) {
        update();
        return;
      }
      const current = positionRef.current;
      const nextPosition: SwitchMotionPosition = {
        viewKey: next.viewKey ?? current.viewKey,
        tabId: next.tabId !== undefined ? next.tabId : current.tabId,
      };
      const kind: SwitchMotionKind = decideSwitchMotion(current, nextPosition, flagsRef.current);
      positionRef.current = nextPosition;
      if (kind !== "none") skipActive();
      if (kind === "none") {
        update();
        return;
      }
      const target = kind === "workspace" ? viewRef.current : tabContentRef.current;
      if (!target) {
        update();
        return;
      }
      const name = kind === "workspace" ? WORKSPACE_TRANSITION : TAB_TRANSITION;
      target.style.setProperty("view-transition-name", name);

      let applied = false;
      const applyUpdate = () => {
        if (applied) return;
        applied = true;
        inUpdateRef.current = true;
        try {
          flushSync(update);
        } finally {
          inUpdateRef.current = false;
        }
      };

      let transition: ViewTransition;
      try {
        transition = document.startViewTransition(applyUpdate);
      } catch {
        clearName(target, name);
        if (!applied) update();
        return;
      }

      const token = ++tokenRef.current;
      activeRef.current = { token, name, element: target, transition };
      const finish = () => {
        if (activeRef.current?.token !== token) return;
        activeRef.current = null;
        clearName(target, name);
      };
      Promise.resolve(transition.finished).then(finish, finish);
      if (transition.ready) Promise.resolve(transition.ready).catch(() => {});
    },
    [skipActive],
  );

  const runWorkspace = useCallback(
    (nextViewKey: string, update: () => void) => runSwitch({ viewKey: nextViewKey }, update),
    [runSwitch],
  );

  const runTab = useCallback(
    (nextTabId: string | null, update: () => void) => runSwitch({ tabId: nextTabId }, update),
    [runSwitch],
  );

  return { viewRef, tabContentRef, runSwitch, runWorkspace, runTab };
}
