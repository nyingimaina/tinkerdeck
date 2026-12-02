// Pure mapping from the core's attributed replies to rows the surfaces can draw (R1, R2).
import type { FinderFile, FinderHit } from "../../api/explorer";
import type { AppDef } from "../../state/model";
import { relativePath, samePath } from "../explorer/relative";

/** How many matches a surface shows before it says the list was limited (decided). */
export const RESULT_LIMIT = 200;

export interface FinderRow {
  /** Stable React key; the same path can appear in two workspaces. */
  key: string;
  root: string;
  workspaceName: string;
  /** The path relative to the workspace root, which is its own folder for a root file. */
  relative: string;
  /** The absolute path, used to open the file. */
  path: string;
}

export interface SearchRow extends FinderRow {
  line: number;
  snippet: string;
}

function workspaceOf(apps: readonly AppDef[], root: string): AppDef | undefined {
  return apps.find((app) => samePath(app.root, root));
}

function workspaceName(apps: readonly AppDef[], root: string): string {
  return workspaceOf(apps, root)?.name ?? root;
}

/** Attribute a quick-open file to its workspace and relative path. */
export function fileRow(file: FinderFile, apps: readonly AppDef[]): FinderRow {
  return {
    key: `${file.root}\n${file.path}`,
    root: file.root,
    workspaceName: workspaceName(apps, file.root),
    relative: relativePath(file.path, file.root) ?? file.path,
    path: file.path,
  };
}

/** Attribute a content-search match to its workspace, relative path and line. */
export function searchRow(hit: FinderHit, apps: readonly AppDef[]): SearchRow {
  return {
    ...fileRow(hit, apps),
    key: `${hit.root}\n${hit.path}\n${hit.line}`,
    line: hit.line,
    snippet: hit.snippet,
  };
}

/**
 * Filter the quick-open rows by the typed text, case-insensitively, against the relative path
 * (which includes the file name). A blank query matches nothing, so the whole tree is never dumped.
 */
export function filterFileRows(
  rows: readonly FinderRow[],
  query: string,
  limit: number = RESULT_LIMIT,
): { rows: FinderRow[]; limited: boolean } {
  const q = query.trim().toLowerCase();
  if (!q) return { rows: [], limited: false };
  const matches = rows.filter((row) => row.relative.toLowerCase().includes(q));
  return { rows: matches.slice(0, limit), limited: matches.length > limit };
}
