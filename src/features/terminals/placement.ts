// Terminal placement rules and the one background-terminal catalog for the FAB and footer menus
// (R1, R2, R4, R5, A2). Placement is always derived from the saved terminal field; there is no
// second hidden list.
import { terminalPlacement, type AppDef, type TerminalPlacement } from "../../state/model";

export interface PlacementChange {
  workspaceId: string;
  terminalId: string;
  from: TerminalPlacement;
  to: TerminalPlacement;
}

export interface BackgroundTerminalEntry {
  workspaceId: string;
  workspaceName: string;
  terminalId: string;
  terminalName: string;
}

export interface BackgroundWorkspaceGroup {
  workspaceId: string;
  workspaceName: string;
  terminals: BackgroundTerminalEntry[];
}

export interface BackgroundCatalog {
  /** Workspaces that have at least one FAB terminal, in saved order; empty workspaces omitted. */
  groups: BackgroundWorkspaceGroup[];
  /** Every FAB terminal across all workspaces, flat, in saved workspace then terminal order. */
  entries: BackgroundTerminalEntry[];
  /** True when more than one workspace has FAB terminals, so entries carry workspace labels. */
  showWorkspaceLabels: boolean;
}

export type BackgroundWorkspaceSource = Pick<AppDef, "id" | "name" | "terminals">;

/**
 * A new workspace list with one terminal's placement set to `placement`; every other terminal
 * field, workspace and terminal is preserved unchanged (R4, A1). Returns the same array when the
 * terminal is missing or already has that effective placement, so repeating an action is a no-op.
 */
export function setTerminalPlacement(
  apps: AppDef[],
  workspaceId: string,
  terminalId: string,
  placement: TerminalPlacement,
): AppDef[] {
  const workspace = apps.find((a) => a.id === workspaceId);
  const terminal = workspace?.terminals.find((t) => t.id === terminalId);
  if (!workspace || !terminal || terminalPlacement(terminal) === placement) return apps;
  return apps.map((a) =>
    a.id !== workspaceId
      ? a
      : {
          ...a,
          terminals: a.terminals.map((t) => (t.id === terminalId ? { ...t, placement } : t)),
        },
  );
}

/**
 * A new workspace list with every named terminal's placement set to `placement`, touching each
 * terminal at most once and preserving every other field, workspace and terminal (A2). Returns
 * the same array when nothing changes.
 */
export function setTerminalsPlacement(
  apps: AppDef[],
  workspaceId: string,
  terminalIds: readonly string[],
  placement: TerminalPlacement,
): AppDef[] {
  let next = apps;
  const seen = new Set<string>();
  for (const terminalId of terminalIds) {
    if (seen.has(terminalId)) continue;
    seen.add(terminalId);
    next = setTerminalPlacement(next, workspaceId, terminalId, placement);
  }
  return next;
}

/**
 * The placement transitions between two saved workspace lists, in saved workspace then terminal
 * order. A terminal with no saved placement counts as Show In Tab (R4, A1).
 */
export function placementChanges(previous: readonly AppDef[], next: readonly AppDef[]): PlacementChange[] {
  const changes: PlacementChange[] = [];
  for (const workspace of next) {
    const before = previous.find((a) => a.id === workspace.id);
    for (const terminal of workspace.terminals) {
      const old = before?.terminals.find((t) => t.id === terminal.id);
      const from: TerminalPlacement = old ? terminalPlacement(old) : "tab";
      const to = terminalPlacement(terminal);
      if (from !== to) changes.push({ workspaceId: workspace.id, terminalId: terminal.id, from, to });
    }
  }
  return changes;
}

/** The one background-terminal catalog both the FAB menu and the footer menu read (A2). */
export function backgroundCatalog(apps: readonly BackgroundWorkspaceSource[]): BackgroundCatalog {
  const groups: BackgroundWorkspaceGroup[] = [];
  for (const workspace of apps) {
    const terminals: BackgroundTerminalEntry[] = [];
    for (const terminal of workspace.terminals) {
      if (terminalPlacement(terminal) !== "fab") continue;
      terminals.push({
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        terminalId: terminal.id,
        terminalName: terminal.name,
      });
    }
    if (terminals.length > 0) {
      groups.push({ workspaceId: workspace.id, workspaceName: workspace.name, terminals });
    }
  }
  return {
    groups,
    entries: groups.flatMap((group) => group.terminals),
    showWorkspaceLabels: groups.length > 1,
  };
}

/** The footer menu's view of the same catalog: only the current workspace's FAB terminals (A2). */
export function workspaceBackgroundTerminals(
  workspace: BackgroundWorkspaceSource | null | undefined,
): BackgroundTerminalEntry[] {
  return workspace ? backgroundCatalog([workspace]).entries : [];
}
