// Which workspace each open editor belongs to, and which tab a strip shows (R2, R3, R4, A2).
//
// The partition is derived from the existing groupTabs/ownerOf rule: the deepest registered
// workspace root that contains a path wins, the first saved workspace wins a depth tie, and a
// path outside every root (or an unsaved document) has no owner. Because both tab strips read
// this one partition, an editor can only ever be in one strip (R4).
import type { AppDef } from "./model";
import { groupTabs } from "./editorGroups";
import { isConsoleId } from "./console";

export interface EditorTabOwnership<T> {
  /** Open editors per registered workspace id, in the order they were opened. */
  byWorkspace: Record<string, T[]>;
  /** Editors with no workspace home: unowned files and unsaved documents. */
  unowned: T[];
}

/**
 * Split the open editors by owner once: the workspace strips read `byWorkspace` and the global strip
 * reads `unowned`. Workspaces with nothing open are simply absent (look them up with `?? []`).
 */
export function partitionTabs<T extends { path: string | null; homeWorkspaceId?: string | null }>(
  tabs: T[],
  workspaces: Pick<AppDef, "id" | "name" | "root">[],
): EditorTabOwnership<T> {
  const byWorkspace: Record<string, T[]> = {};
  const unowned: T[] = [];
  for (const group of groupTabs(tabs, workspaces)) {
    if (group.workspaceId === null) unowned.push(...group.tabs);
    else byWorkspace[group.workspaceId] = group.tabs;
  }
  return { byWorkspace, unowned };
}

export function editorsOf<T>(ownership: EditorTabOwnership<T>, workspaceId: string): T[] {
  return ownership.byWorkspace[workspaceId] ?? [];
}

export interface WorkspaceTabSelection {
  /** The editor tab this workspace last selected (session state), if any. */
  editorId: string | null;
  /** Ids of the editor tabs currently filed under the workspace. */
  editorIds: readonly string[];
  /** The workspace's Console group id, when it has one. */
  consoleTabId?: string;
  /** The launcher's selected terminal, which may be one of the Console's instances. */
  selectedTerminalId: string | null;
}

/**
 * The one value a workspace's strip shows as selected: a still-open editor wins, then the
 * Console group when a Console instance is selected, otherwise the selected terminal (R1).
 */
export function selectedWorkspaceTab({
  editorId,
  editorIds,
  consoleTabId,
  selectedTerminalId,
}: WorkspaceTabSelection): string | null {
  if (editorId && editorIds.includes(editorId)) return editorId;
  if (selectedTerminalId && isConsoleId(selectedTerminalId)) return consoleTabId ?? null;
  return selectedTerminalId ?? null;
}

export interface WorkspaceTabOrderParts {
  terminalIds: readonly string[];
  consoleTabId?: string;
  editorIds: readonly string[];
  browserTabId?: string;
}

/** The workspace strip's tabs in display order: terminals, Console, editors, Browser (R1, R3). */
export function workspaceTabOrder({
  terminalIds,
  consoleTabId,
  editorIds,
  browserTabId,
}: WorkspaceTabOrderParts): string[] {
  return [
    ...terminalIds,
    ...(consoleTabId ? [consoleTabId] : []),
    ...editorIds,
    ...(browserTabId ? [browserTabId] : []),
  ];
}

/**
 * Which tab the strip selects after closing tabs: the selected tab stays unless it closed, then the
 * nearest remaining tab to its right, then to its left, else none (R1, R3, A2).
 */
export function selectionAfterClose(
  tabIds: readonly string[],
  selectedId: string | null,
  closedIds: readonly string[],
): string | null {
  if (selectedId === null) return null;
  const closed = new Set(closedIds);
  if (!closed.has(selectedId)) return selectedId;
  const remaining = tabIds.filter((id) => !closed.has(id));
  if (remaining.length === 0) return null;
  const at = tabIds.indexOf(selectedId);
  if (at === -1) return remaining[0] ?? null;
  for (let i = at + 1; i < tabIds.length; i++) {
    const id = tabIds[i];
    if (id !== undefined && !closed.has(id)) return id;
  }
  for (let i = at - 1; i >= 0; i--) {
    const id = tabIds[i];
    if (id !== undefined && !closed.has(id)) return id;
  }
  return null;
}

/**
 * The unowned tab the global view shows: the active one when it really is unowned, else the first
 * unowned tab, so a workspace-owned file is never shown there merely because it was active (A2).
 */
export function globalActiveTab<T extends { id: string }>(unowned: T[], activeId: string | null): string | null {
  if (activeId && unowned.some((t) => t.id === activeId)) return activeId;
  return unowned[0]?.id ?? null;
}
