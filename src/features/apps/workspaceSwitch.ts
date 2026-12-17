// Readiness rules for the workspace-switch loading indication (R5, A4).
//
// A switch snapshots the target workspace's active tab when it begins, before openedTerminalIds
// grows during the switch. The indication is then hidden as soon as that tab is ready:
// - no tab or a tab with no asynchronous loading (git, browser, ...) is ready at once;
// - an editor tab is ready when its text has finished loading (or failed);
// - a terminal or console already mounted before the switch is ready when shown;
// - a newly opened running/starting terminal is ready on its first output after attaching;
// - a newly opened stopped/exited/failed terminal is ready once mounted with its status banner.
// Git status is deliberately not part of readiness (R5).
import { isUp, type TermState } from "../../state/model";

/** How long a workspace switch may take before the loading indication appears (R5). */
export const WORKSPACE_SWITCH_DELAY_MS = 150;

export type SwitchTabKind = "none" | "editor" | "terminal" | "console" | "other";

export interface ActiveTabSnapshot {
  kind: SwitchTabKind;
  /** The active tab's id; empty when there is no active tab. */
  id: string;
  /** Only for terminal/console: true when it was already mounted before the switch began (A4). */
  alreadyMounted: boolean;
  /** Only for terminal/console: the session state when the switch began. */
  state: TermState | null;
}

export interface SnapshotInput {
  /** The target workspace's active tab at the moment the switch begins, or null. */
  tabId: string | null;
  /** What kind of tab `tabId` is. */
  kind: Exclude<SwitchTabKind, "none">;
  /** The terminal states when the switch begins. */
  stateOf?: (terminalId: string) => TermState;
  /** The ids mounted before the switch begins (openedTerminalIds), for terminal/console tabs. */
  openedTerminalIds?: readonly string[];
}

/**
 * Capture the target workspace's active tab once at the start of a switch (A4). Whether a
 * terminal was already mounted is frozen here, so a terminal opened during this switch cannot
 * look ready merely because openedTerminalIds gained its id.
 */
export function snapshotActiveTab({
  tabId,
  kind,
  stateOf,
  openedTerminalIds,
}: SnapshotInput): ActiveTabSnapshot {
  if (!tabId) return { kind: "none", id: "", alreadyMounted: false, state: null };
  if (kind === "terminal" || kind === "console") {
    return {
      kind,
      id: tabId,
      alreadyMounted: openedTerminalIds?.includes(tabId) ?? false,
      state: stateOf ? stateOf(tabId) : null,
    };
  }
  if (kind === "editor") return { kind: "editor", id: tabId, alreadyMounted: false, state: null };
  return { kind: "other", id: tabId, alreadyMounted: false, state: null };
}

/**
 * True when the terminal shows its status banner instead of emitting output: stopped, stopping,
 * exited or failed to start. Mirrors TerminalHost's `!up` banner condition.
 */
export function showsStatusBanner(state: TermState): boolean {
  return !isUp(state);
}

export interface SwitchSignals {
  /** True when the snapshot's editor tab has finished loading (text or error). */
  activeEditorLoaded: boolean;
  /** Terminal/console ids that produced their first output during this switch. */
  firstOutputIds: ReadonlySet<string>;
  /** Terminal/console ids whose status banner was shown during this switch. */
  bannerShownIds: ReadonlySet<string>;
}

/** Whether the switch's active tab is ready, so the loading indication can hide (R5). */
export function isActiveTabReady(snapshot: ActiveTabSnapshot, signals: SwitchSignals): boolean {
  switch (snapshot.kind) {
    case "none":
    case "other":
      return true;
    case "editor":
      return signals.activeEditorLoaded;
    case "terminal":
    case "console": {
      if (snapshot.alreadyMounted) return true;
      // Whichever readiness signal the mounted terminal actually produced counts: a terminal
      // that was running at switch start can fail/exit (banner) before any output, and one that
      // was stopped can start (first output) before mounting (R5).
      return signals.firstOutputIds.has(snapshot.id) || signals.bannerShownIds.has(snapshot.id);
    }
  }
}
