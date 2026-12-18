// The window-wide union of the folders shown by every visible Files panel (R2, R6, R7, A4).
// Several workspace Files rows and the Home row can be open at once; they share one core watch
// set so the same folder is never watched twice and one panel closing never stops another panel's
// watch. Only an actual change of the union is sent, and a missing or failed watch command is
// ignored so the explorer keeps working with manual Refresh.
import { explorerApi } from "../../api/explorer";
import { watchKey } from "./watchScope";

export type WatchSender = (paths: string[]) => void | Promise<void>;

export interface WatchRegistry {
  /** Replace one panel's contribution; an empty list removes it without affecting other panels. */
  set: (id: string, paths: readonly string[]) => void;
  /** Remove a panel's contribution entirely (hiding or unmounting its explorer). */
  release: (id: string) => void;
  /** The paths most recently sent to the core (for lifecycle checks and tests). */
  watched: () => string[];
}

export function createWatchRegistry(send: WatchSender): WatchRegistry {
  const contributions = new Map<string, string[]>();
  let lastKeys: string[] = [];
  let lastPaths: string[] = [];
  let inFlight = false;

  const union = (): { keys: string[]; paths: string[] } => {
    const byKey = new Map<string, string>();
    for (const paths of contributions.values()) {
      for (const path of paths) {
        const key = watchKey(path);
        if (!byKey.has(key)) byKey.set(key, path);
      }
    }
    const keys = [...byKey.keys()].sort();
    return { keys, paths: keys.map((key) => byKey.get(key)!) };
  };

  // Sends one watch set at a time and always recomputes the current union once the in-flight
  // request settles, so a newer shown set can never be overtaken by an older one and superseded
  // intermediate sets produce no extra requests (A1).
  const flush = () => {
    if (inFlight) return;
    const { keys, paths } = union();
    const unchanged = keys.length === lastKeys.length && keys.every((key, i) => key === lastKeys[i]);
    if (unchanged) return;
    lastKeys = keys;
    lastPaths = paths;
    let result: void | Promise<void>;
    try {
      result = send(paths);
    } catch {
      // Watching is unavailable; the explorer degrades silently to manual Refresh (R8).
      return;
    }
    if (result && typeof (result as Promise<void>).then === "function") {
      inFlight = true;
      const settle = () => {
        inFlight = false;
        flush();
      };
      Promise.resolve(result).then(settle, settle);
    }
  };

  return {
    set(id, paths) {
      if (paths.length === 0) {
        if (contributions.delete(id)) flush();
        return;
      }
      contributions.set(id, [...paths]);
      flush();
    },
    release(id) {
      if (contributions.delete(id)) flush();
    },
    watched() {
      return [...lastPaths];
    },
  };
}

function sendToCore(paths: string[]): void | Promise<void> {
  const watch = (explorerApi as { watch?: (paths: string[]) => Promise<void> }).watch;
  if (typeof watch !== "function") return;
  try {
    return watch(paths);
  } catch {
    return;
  }
}

/** The one shared registry every visible Files panel contributes its shown folders to (A4). */
export const sharedWatchRegistry: WatchRegistry = createWatchRegistry(sendToCore);
