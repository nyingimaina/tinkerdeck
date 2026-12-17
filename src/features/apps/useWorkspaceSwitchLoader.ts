// The delayed show/hide state for the workspace-switch loading indication (R5).
//
// The indication never appears for a switch that finishes within the delay, and it hides in the
// same render as soon as the active tab is ready. Changing switchId releases the previous timer
// and clears the previous indication, so an older switch can never show after a newer one starts.
import { useEffect, useState } from "react";
import { WORKSPACE_SWITCH_DELAY_MS } from "./workspaceSwitch";

export interface WorkspaceSwitchLoaderOptions {
  /** Identifies the workspace/switch in progress, or null when no switch is running. */
  switchId: string | null;
  /** True when the selected workspace's active tab is ready (R5). */
  ready: boolean;
  /** Delay before the indication appears; defaults to about 150 ms (R5). */
  delayMs?: number;
}

export function useWorkspaceSwitchLoader({
  switchId,
  ready,
  delayMs = WORKSPACE_SWITCH_DELAY_MS,
}: WorkspaceSwitchLoaderOptions): boolean {
  const [shownFor, setShownFor] = useState<string | null>(null);

  useEffect(() => {
    if (switchId === null || ready) {
      // Leave no timer or stale indication behind once the switch is over (R5).
      setShownFor(null);
      return;
    }
    // A new switch always starts hidden; only its own timer can show the indication for it.
    setShownFor(null);
    const timer = window.setTimeout(() => setShownFor(switchId), delayMs);
    return () => window.clearTimeout(timer);
  }, [switchId, ready, delayMs]);

  return switchId !== null && !ready && shownFor === switchId;
}
