// Switch motion decision (R6, R7, R8).
//
// Switching workspaces animates the main view wrapper; switching tabs animates the workspace tab
// content wrapper. Both are driven by the browser's View Transitions API and are skipped when the
// matching in-app toggle is off, the OS prefers reduced motion, the browser has no View Transitions
// API, or the switch would not change the view or tab. Pure logic only.

/** The two view-transition names used by the motion styles in src/styles/global.css. */
export const WORKSPACE_TRANSITION = "td-workspace-view";
export const TAB_TRANSITION = "td-tab-content";

/** The live in-app animation preferences; absent means on, so older configs keep animating. */
export interface SwitchMotionFlags {
  workspaceSwitchAnimation?: boolean;
  tabSwitchAnimation?: boolean;
}

export interface SwitchMotionPosition {
  /** Identifies the main view: Home, editor, or a workspace. */
  viewKey: string;
  /** The selected workspace tab id, or null outside a workspace or when no tab is selected. */
  tabId: string | null;
}

export type SwitchMotionKind = "workspace" | "tab" | "none";

/** The key for a workspace view in the main view area (Home and the editor keep their own keys). */
export function workspaceViewKey(workspaceId: string): string {
  return `workspace:${workspaceId}`;
}

/** True when the OS asks for reduced motion, read live so a change applies to the next switch. */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** True when the browser exposes the View Transitions API. */
export function hasViewTransition(): boolean {
  return (
    typeof document !== "undefined" &&
    typeof (document as Document & { startViewTransition?: unknown }).startViewTransition === "function"
  );
}

/** Choose which animation (if any) a switch between two positions should play. */
export function decideSwitchMotion(
  previous: SwitchMotionPosition,
  next: SwitchMotionPosition,
  flags: SwitchMotionFlags,
  reducedMotion: boolean = prefersReducedMotion(),
  viewTransitionAvailable: boolean = hasViewTransition(),
): SwitchMotionKind {
  if (!viewTransitionAvailable || reducedMotion) return "none";
  if (previous.viewKey !== next.viewKey) {
    return flags.workspaceSwitchAnimation !== false ? "workspace" : "none";
  }
  if (
    previous.tabId !== next.tabId &&
    previous.tabId !== null &&
    next.tabId !== null &&
    flags.tabSwitchAnimation !== false
  ) {
    return "tab";
  }
  return "none";
}
