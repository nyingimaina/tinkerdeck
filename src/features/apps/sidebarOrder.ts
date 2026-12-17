import type { AppDef } from "../../state/model";

/** How many most-recently-used workspaces are listed ahead of the alphabetical remainder (R1). */
export const RECENT_WORKSPACE_LIMIT = 3;

function compareByNameThenId(a: AppDef, b: AppDef): number {
  const byName = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  if (byName !== 0) return byName;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

function hasLastOpened(workspace: AppDef): boolean {
  return typeof workspace.lastOpened === "number" && Number.isFinite(workspace.lastOpened);
}

/**
 * The expanded side pane's workspace order (R1): the three most recently used workspaces first,
 * newest `lastOpened` first (equal timestamps and the top-three boundary broken alphabetically),
 * then every remaining workspace alphabetically by name. Returns a new array and never mutates or
 * reorders the configuration's stored workspaces.
 */
export function orderWorkspaces(workspaces: readonly AppDef[]): AppDef[] {
  const recent = workspaces
    .filter(hasLastOpened)
    .sort((a, b) => {
      const byTime = (b.lastOpened as number) - (a.lastOpened as number);
      return byTime !== 0 ? byTime : compareByNameThenId(a, b);
    })
    .slice(0, RECENT_WORKSPACE_LIMIT);
  const recentIds = new Set(recent.map((workspace) => workspace.id));
  const remainder = workspaces
    .filter((workspace) => !recentIds.has(workspace.id))
    .sort(compareByNameThenId);
  return [...recent, ...remainder];
}
