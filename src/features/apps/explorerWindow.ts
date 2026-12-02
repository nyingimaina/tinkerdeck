// The sliding window of Files explorers the sidebar keeps loaded (R12). Pure and disk-free: it
// only moves keys around, so the sidebar can decide which row to unload without reading a folder.

/** Most Files explorers the sidebar keeps loaded at once, counting the Home row (R12). */
export const EXPLORER_WINDOW_LIMIT = 10;

/** The key the Home row uses in the shared window, so it counts as one of the ten (R12). */
export const HOME_EXPLORER_KEY = "home";

const WORKSPACE_PREFIX = "workspace:";

/** The window key for one workspace's Files row (R12). */
export function workspaceExplorerKey(workspaceId: string): string {
  return `${WORKSPACE_PREFIX}${workspaceId}`;
}

/** The workspace a window key belongs to, or null for the Home key (R12). */
export function workspaceIdFromExplorerKey(key: string): string | null {
  return key.startsWith(WORKSPACE_PREFIX) ? key.slice(WORKSPACE_PREFIX.length) : null;
}

export interface ExplorerWindowChange {
  /** Loaded keys, most recently expanded first. */
  order: string[];
  /** Keys that no longer fit and must be unloaded, least recently used first. */
  evicted: string[];
}

/**
 * Record that a row was expanded (R12): move its key to the front as the most recent use and, only
 * when that admits a new key past the limit, drop the least recently used key. Expanding a key that
 * is already loaded only moves it forward, so it is kept and evicts nothing.
 */
export function expandedKey(
  order: readonly string[],
  key: string,
  limit = EXPLORER_WINDOW_LIMIT,
): ExplorerWindowChange {
  const next = [key, ...order.filter((existing) => existing !== key)];
  const evicted = next.length > limit ? next.slice(limit) : [];
  return { order: next.slice(0, limit), evicted };
}
