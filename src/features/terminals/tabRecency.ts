// Per-workspace session recency for the workspace tab strip (R6).
//
// Newest first, one list across every tab kind. The helpers are pure so the strip, the close
// actions and selection all read the same order; only open tab ids are kept.

/** The per-workspace recency lists, keyed by workspace id. */
export type WorkspaceTabRecency = Record<string, readonly string[]>;

/** Move an activated or newly opened tab to the front of its workspace list. */
export function touchRecency(list: readonly string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)];
}

/**
 * The visible strip order: open tabs that have been touched in recency order, then any untouched
 * open tabs in the order the caller supplies (the old kind order). Closed ids are ignored.
 */
export function orderTabs(openIds: readonly string[], recency: readonly string[]): string[] {
  const open = new Set(openIds);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of recency) {
    if (open.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  for (const id of openIds) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** Keep only still-open ids in a recency list, preserving order. */
export function pruneRecency(list: readonly string[], openIds: readonly string[]): string[] {
  const open = new Set(openIds);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of list) {
    if (open.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Prune every workspace's recency list against the tabs that are still open, dropping workspaces
 * with nothing left. Returns the same object when nothing changed so state updates are cheap.
 */
export function pruneRecencies(
  recency: WorkspaceTabRecency,
  openByWorkspace: Record<string, readonly string[]>,
): WorkspaceTabRecency {
  let changed = false;
  const next: Record<string, readonly string[]> = {};
  for (const [workspaceId, list] of Object.entries(recency)) {
    const pruned = pruneRecency(list, openByWorkspace[workspaceId] ?? []);
    if (pruned.length !== list.length) changed = true;
    if (pruned.length > 0) {
      next[workspaceId] = pruned;
      if (pruned.some((id, i) => id !== list[i])) changed = true;
    } else {
      changed = true;
    }
  }
  return changed ? next : recency;
}
