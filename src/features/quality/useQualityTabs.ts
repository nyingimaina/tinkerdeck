// Session-only state of each workspace's one Quality tab (R1): closed, open, or open and selected.
import { useCallback, useMemo, useState } from "react";

type TabState = "open" | "selected";

export function useQualityTabs() {
  const [states, setStates] = useState<Record<string, TabState>>({});

  const set = useCallback((workspaceId: string, next: TabState | null, onlyIfPresent = false) => {
    setStates((all) => {
      const current = all[workspaceId] ?? null;
      if (current === next || (onlyIfPresent && current === null)) return all;
      const copy = { ...all };
      if (next) copy[workspaceId] = next;
      else delete copy[workspaceId];
      return copy;
    });
  }, []);

  return useMemo(
    () => ({
      /** Workspaces whose Quality tab is in their strip; its body stays mounted while listed. */
      openIds: Object.keys(states),
      isOpen: (workspaceId: string) => workspaceId in states,
      isSelected: (workspaceId: string) => states[workspaceId] === "selected",
      /** Open (or reveal) and select the workspace's single Quality tab. */
      open: (workspaceId: string) => set(workspaceId, "selected"),
      /** Another tab became selected. */
      clear: (workspaceId: string) => set(workspaceId, "open", true),
      /** Close the tab; a check still running carries on, and its result is dropped (A4). */
      close: (workspaceId: string) => set(workspaceId, null),
    }),
    [states, set],
  );
}
