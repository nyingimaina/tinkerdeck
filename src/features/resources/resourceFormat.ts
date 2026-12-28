// Formatting and breakdown rows for the resource readout (R6, R9, R10).
// Pure helpers only: the footer, the slide-up pane and their tests share one source of truth.
import type { GroupUsage, ResourceUsage, UsageFigures, UsageState } from "../../api/resources";
import type { AppDef } from "../../state/model";

export const RESOURCE_BREAKDOWN_PANE_ID = "resource-breakdown-pane";
export const MEASURING_TEXT = "Measuring…";
export const UNAVAILABLE_TEXT = "Usage unavailable";
export const BASE_GROUP_NAME = "Tinkerdeck";
export const BROKEN_DOWN_SEPARATOR = "·";

const ZERO: UsageFigures = { cpuPercent: 0, memoryBytes: 0 };

/** The short muted state message shown before a sample or after a failed one (R10). */
export function usageStateText(state: UsageState): string | null {
  if (state === "measuring") return MEASURING_TEXT;
  if (state === "unavailable") return UNAVAILABLE_TEXT;
  return null;
}

/** A bounded CPU percentage label; negative or non-finite input reads as zero. */
export function formatCpuPercent(percent: number): string {
  const value = Number.isFinite(percent) && percent > 0 ? percent : 0;
  return `${value.toFixed(1)}%`;
}

/** A compact memory size label using binary units; negative or non-finite input reads as zero. */
export function formatMemory(bytes: number): string {
  const value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${Math.round(value)} B`;
}

/** The pair as one readable line, used for accessible names and tests. */
export function formatFigures(figures: UsageFigures): string {
  return `${formatCpuPercent(figures.cpuPercent)} CPU, ${formatMemory(figures.memoryBytes)} memory`;
}

/** The workspace's core config display name, falling back to its id when blank (R9). */
export function workspaceDisplayName(workspace: Pick<AppDef, "id" | "name">): string {
  const name = workspace.name.trim();
  return name.length > 0 ? name : workspace.id;
}

export type BreakdownRowKind = "workspace" | "base";

/** One row in the slide-up breakdown pane. */
export interface BreakdownRow extends UsageFigures {
  key: string;
  label: string;
  kind: BreakdownRowKind;
  workspaceId: string | null;
  current: boolean;
}

const addFigures = (a: UsageFigures, b: UsageFigures): UsageFigures => ({
  cpuPercent: a.cpuPercent + b.cpuPercent,
  memoryBytes: a.memoryBytes + b.memoryBytes,
});

/** Split the core breakdown by workspace id, keeping the separate base group apart (R6, R9). */
function splitBreakdown(breakdown: readonly GroupUsage[]): {
  byWorkspace: Map<string, UsageFigures>;
  base: UsageFigures;
} {
  const byWorkspace = new Map<string, UsageFigures>();
  let base: UsageFigures = { ...ZERO };
  for (const group of breakdown) {
    if (group.workspaceId === null) {
      base = addFigures(base, group);
    } else {
      const previous = byWorkspace.get(group.workspaceId) ?? ZERO;
      byWorkspace.set(group.workspaceId, addFigures(previous, group));
    }
  }
  return { byWorkspace, base };
}

/**
 * Order the breakdown rows for the pane (R9): the current workspace always first (zero usage when
 * it has no running processes), then the other workspaces present in the core breakdown in config
 * order labelled by display name, and the separate 'Tinkerdeck' base row last.
 */
export function buildBreakdownRows(
  usage: ResourceUsage,
  currentWorkspaceId: string | null,
  workspaces: readonly AppDef[],
): BreakdownRow[] {
  const { byWorkspace, base } = splitBreakdown(usage.breakdown);
  const rows: BreakdownRow[] = [];

  if (currentWorkspaceId) {
    const workspace = workspaces.find((w) => w.id === currentWorkspaceId);
    rows.push({
      key: `workspace:${currentWorkspaceId}`,
      label: workspace ? workspaceDisplayName(workspace) : currentWorkspaceId,
      kind: "workspace",
      workspaceId: currentWorkspaceId,
      current: true,
      ...(byWorkspace.get(currentWorkspaceId) ?? ZERO),
    });
  }

  for (const workspace of workspaces) {
    if (workspace.id === currentWorkspaceId) continue;
    const figures = byWorkspace.get(workspace.id);
    if (!figures) continue;
    rows.push({
      key: `workspace:${workspace.id}`,
      label: workspaceDisplayName(workspace),
      kind: "workspace",
      workspaceId: workspace.id,
      current: false,
      ...figures,
    });
  }

  rows.push({
    key: "base",
    label: BASE_GROUP_NAME,
    kind: "base",
    workspaceId: null,
    current: false,
    ...base,
  });

  return rows;
}
