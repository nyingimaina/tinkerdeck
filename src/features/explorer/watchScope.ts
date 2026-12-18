// Which folders the Files explorer should watch right now (R1, R2, R3, R8). Pure and disk-free:
// the root folder plus every folder the user has visibly expanded under it. A folder under a
// collapsed ancestor, a folder hidden by the Show hidden filter, a folder under an old root and
// anything while the drive list is shown are left out. There is no fixed count cap: every shown
// folder is watched, even when more are expanded than the listing cache holds.
import type { ExplorerListing } from "../../api/explorer";

/** Folders hidden by default; mirrors the core's HIDDEN_NAMES for watch-scope filtering only. */
export const HIDDEN_NAMES = ["node_modules", ".git", "target", "dist"] as const;

export function isHiddenName(name: string): boolean {
  const lower = name.toLowerCase();
  return HIDDEN_NAMES.some((hidden) => hidden.toLowerCase() === lower);
}

/** Case- and slash-style-independent key for a folder path, matching the core's watch key. */
export function watchKey(path: string): string {
  let key = path.replace(/\//g, "\\").toLowerCase();
  while (key.length > 3 && key.endsWith("\\") && !key.endsWith(":\\")) key = key.slice(0, -1);
  return key;
}

export interface WatchScopeLevel {
  listing: ExplorerListing | null;
}

export interface WatchScopeOptions {
  /** The explorer's current folder, or null when nothing applies. */
  root: string | null;
  /** True while the drive list is shown; no folder is watched then (R2). */
  atDrives: boolean;
  showHidden: boolean;
  rootListing: ExplorerListing | null;
  levels: Record<string, WatchScopeLevel | undefined>;
  /** Only folders whose flags are set and reachable from the root are expanded on screen. */
  expanded: Record<string, boolean | undefined>;
}

/** The shown folder set, root first, each distinct folder once (R2, A1). */
export function watchPathsFor({
  root,
  atDrives,
  showHidden,
  rootListing,
  levels,
  expanded,
}: WatchScopeOptions): string[] {
  if (atDrives || !root) return [];

  const expandedKeys = new Set<string>();
  for (const [path, open] of Object.entries(expanded)) {
    if (open) expandedKeys.add(watchKey(path));
  }
  const levelByKey = new Map<string, WatchScopeLevel | undefined>();
  for (const [path, level] of Object.entries(levels)) {
    levelByKey.set(watchKey(path), level);
  }

  const seen = new Set<string>();
  const shown: string[] = [];
  const add = (path: string): boolean => {
    const key = watchKey(path);
    if (seen.has(key)) return false;
    seen.add(key);
    shown.push(path);
    return true;
  };

  add(root);
  const visit = (listing: ExplorerListing | null) => {
    if (!listing) return;
    for (const entry of listing.entries) {
      if (!entry.isDir) continue;
      if (!showHidden && isHiddenName(entry.name)) continue;
      const key = watchKey(entry.path);
      if (!expandedKeys.has(key)) continue;
      if (!add(entry.path)) continue;
      visit(levelByKey.get(key)?.listing ?? null);
    }
  };
  visit(rootListing);

  return shown;
}
