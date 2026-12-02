// The one shared scope for quick open and workspace search (R3). No React, no disk access.
import type { AppDef } from "../../state/model";
import { samePath } from "../explorer/relative";

/** A registered workspace, ready to become a walk root. */
export interface FinderRoot {
  id: string;
  name: string;
  root: string;
}

/**
 * The roots a surface searches: the current workspace by default, or every registered workspace
 * when `all` is on. Roots are deduped (a workspace may share a folder with another), and when the
 * scope is widened the current workspace stays first so its results remain at the top.
 */
export function finderRoots(
  apps: readonly AppDef[],
  currentId: string | null,
  all: boolean,
): FinderRoot[] {
  const ordered = all
    ? [...apps].sort((a, b) => (a.id === currentId ? -1 : b.id === currentId ? 1 : 0))
    : apps.filter((a) => a.id === currentId);
  const out: FinderRoot[] = [];
  for (const app of ordered) {
    if (!out.some((seen) => samePath(seen.root, app.root))) {
      out.push({ id: app.id, name: app.name, root: app.root });
    }
  }
  return out;
}

/** The absolute paths the core walks, in the same order. */
export function rootPaths(roots: readonly FinderRoot[]): string[] {
  return roots.map((r) => r.root);
}
