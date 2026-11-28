// Which workspace an editor belongs to (BRS 7.14): the workspace whose root folder holds the file.
import type { AppDef } from "./model";

export const MISC = "Misc";

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/** The workspace that owns a path: the deepest workspace root that contains it, or null. */
export function ownerOf<W extends Pick<AppDef, "root">>(path: string | null, workspaces: W[]): W | null {
  if (!path) return null;
  const p = norm(path);
  let best: W | null = null;
  let bestLen = -1;
  for (const w of workspaces) {
    if (!w.root.trim()) continue;
    const r = norm(w.root);
    if ((p === r || p.startsWith(r + "/")) && r.length > bestLen) {
      best = w;
      bestLen = r.length;
    }
  }
  return best;
}

export interface TabGroup<T> {
  /** Workspace id, or null for Misc. */
  workspaceId: string | null;
  name: string;
  tabs: T[];
}

/** An editor's two ways of belonging: its path once saved, or its home until the first save. */
export interface OwnedTab {
  path: string | null;
  homeWorkspaceId?: string | null;
}

/**
 * The workspace that owns one open editor: a saved file's path always decides (the deepest root
 * wins, as before), and only a path-less document falls back to the home workspace recorded when
 * it was created (R13, A1). A home that no longer exists leaves the document unowned.
 */
export function ownerIdOf<W extends Pick<AppDef, "id" | "name" | "root">>(
  tab: OwnedTab,
  workspaces: W[],
): string | null {
  const byPath = ownerOf(tab.path, workspaces);
  if (byPath) return byPath.id;
  if (tab.path) return null;
  const home = tab.homeWorkspaceId;
  if (!home) return null;
  return workspaces.some((w) => w.id === home) ? home : null;
}

/** Editors grouped by owning workspace, in the workspaces' order; whatever has no owner goes last, under Misc. */
export function groupTabs<T extends OwnedTab>(
  tabs: T[],
  workspaces: Pick<AppDef, "id" | "name" | "root">[],
): TabGroup<T>[] {
  const by = new Map<string | null, T[]>();
  for (const t of tabs) {
    const id = ownerIdOf(t, workspaces);
    by.set(id, [...(by.get(id) ?? []), t]);
  }
  const groups: TabGroup<T>[] = workspaces
    .filter((w) => by.has(w.id))
    .map((w) => ({ workspaceId: w.id, name: w.name, tabs: by.get(w.id)! }));
  if (by.has(null)) groups.push({ workspaceId: null, name: MISC, tabs: by.get(null)! });
  return groups;
}
