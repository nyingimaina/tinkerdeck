// Persisted side-pane fold state (R2, R3), stored alongside td.sidebarCollapsed using the same
// defensive read/write handling as useSidebarWidth. Missing, malformed or unreadable values always
// fall back to collapsed for workspaces and Home.

/** Workspace group fold state keyed by workspace id: true = collapsed, false = expanded (R3). */
export const WORKSPACE_FOLDS_KEY = "td.sidebarFolds";
/** Home's separate fold state: "1" = open/expanded, "0" = collapsed (R3). */
export const HOME_OPEN_KEY = "td.sidebarHomeOpen";

/** Workspace id -> collapsed. */
export type StoredWorkspaceFolds = Record<string, boolean>;

/** Read the saved workspace folds. Missing, malformed or unreadable storage yields no entries. */
export function readWorkspaceFolds(): StoredWorkspaceFolds {
  try {
    const raw = localStorage.getItem(WORKSPACE_FOLDS_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const entries: [string, boolean][] = [];
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "boolean") entries.push([id, value]);
    }
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

export function writeWorkspaceFolds(folds: StoredWorkspaceFolds): void {
  try {
    localStorage.setItem(WORKSPACE_FOLDS_KEY, JSON.stringify(folds));
  } catch {
    // Storage can be unavailable; the folds still apply for this visit.
  }
}

/** Home is open only when explicitly saved as "1"; anything else falls back to collapsed. */
export function readHomeOpen(): boolean {
  try {
    return localStorage.getItem(HOME_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeHomeOpen(open: boolean): void {
  try {
    localStorage.setItem(HOME_OPEN_KEY, open ? "1" : "0");
  } catch {
    // Storage can be unavailable; the fold still applies for this visit.
  }
}

/** Missing fold state is collapsed, exactly like an explicitly saved collapsed state (R2). */
export function isCollapsedFold(collapsed: boolean | undefined): boolean {
  return collapsed !== false;
}
