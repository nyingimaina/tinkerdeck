// Which folder the Files explorer shows (R4, R5, R13). Pure and disk-free: it only works out the
// folder, so it can be tested without a window.
//
// - workspace view: the selected workspace's root;
// - editor view: the root of the workspace that owns the active tab, found with the same
//   deepest-root lookup the tab groups use, or that loose (Misc) file's parent folder;
// - home view, no tab or an unsaved tab: no workspace root or file path applies, so the explorer
//   roots at the user's home folder (R13). Only when the core cannot report a home folder does
//   nothing apply.
import { ownerOf } from "../../state/editorGroups";
import { normalizeSlashes, type AppDef } from "../../state/model";

export type ExplorerView = "home" | "app" | "editor";

/** "workspace" is a workspace's root, "misc" a loose file's parent folder, "home" the user's home folder, "none" nothing applies. */
export type ExplorerRootSource = "workspace" | "misc" | "home" | "none";

export interface ExplorerRoot {
  /** The absolute folder to browse, or null when nothing applies. */
  root: string | null;
  /** The workspace that owns this root, or null for a Misc root and when nothing applies. */
  workspaceId: string | null;
  source: ExplorerRootSource;
}

export interface ExplorerRootOptions {
  view: ExplorerView;
  workspaces: Pick<AppDef, "id" | "name" | "root">[];
  selectedWorkspaceId: string | null;
  activePath: string | null;
  /** The user's home folder from the core, or null when it cannot be determined (R13, A1). */
  homeFolder?: string | null;
}

const tidy = (path: string) => normalizeSlashes(path).replace(/\\+$/, "");

/** A folder path as the explorer passes it to the core, with a drive root written as "C:\". */
function folderOf(path: string): string {
  const t = tidy(path);
  return /^[a-zA-Z]:$/.test(t) ? `${t}\\` : t;
}

/** True when this is the top of a Windows drive; Up from it shows the drive list (R5). */
export function isDriveRoot(folder: string): boolean {
  return /^[a-zA-Z]:$/.test(tidy(folder));
}

/** The folder one level up, or null at a drive root, where the level above is the drive list (R5). */
export function parentFolder(folder: string): string | null {
  const p = tidy(folder);
  if (!p || /^\\+$/.test(p) || /^[a-zA-Z]:$/.test(p)) return null;
  const cut = p.lastIndexOf("\\");
  if (cut < 0) return null;
  const parent = p.slice(0, cut);
  if (/^[a-zA-Z]:$/.test(parent)) return `${parent}\\`;
  if (/^\\+$/.test(parent)) return null;
  return parent;
}

export interface HomeRowRootOptions {
  view: ExplorerView;
  workspaces: Pick<AppDef, "id" | "name" | "root">[];
  /** The front editor tab's path while the editor view is active, else null. */
  activePath: string | null;
  /** The user's home folder from the core, or null when it cannot be determined (A1). */
  homeFolder?: string | null;
}

/**
 * The folder the Home row's explorer shows (R6, R7): a loose file's parent folder only while the
 * editor view is active and its front tab is that loose file; the user's home folder otherwise.
 * It reuses explorerRoot's Misc and home branches, so the two rows never disagree.
 */
export function homeRowRoot({ view, workspaces, activePath, homeFolder = null }: HomeRowRootOptions): ExplorerRoot {
  if (view === "editor" && activePath && !ownerOf(activePath, workspaces)) {
    const misc = explorerRoot({ view: "editor", workspaces, selectedWorkspaceId: null, activePath, homeFolder });
    if (misc.source === "misc") return misc;
  }
  return explorerRoot({ view: "home", workspaces, selectedWorkspaceId: null, activePath: null, homeFolder });
}

export function explorerRoot({
  view,
  workspaces,
  selectedWorkspaceId,
  activePath,
  homeFolder = null,
}: ExplorerRootOptions): ExplorerRoot {
  const none: ExplorerRoot = { root: null, workspaceId: null, source: "none" };

  if (view === "app") {
    const workspace = workspaces.find((a) => a.id === selectedWorkspaceId);
    if (!workspace) return none;
    const root = folderOf(workspace.root);
    return root ? { root, workspaceId: workspace.id, source: "workspace" } : none;
  }

  if (view === "editor" && activePath) {
    const owner = ownerOf(activePath, workspaces);
    if (owner) return { root: folderOf(owner.root), workspaceId: owner.id, source: "workspace" };
    // No workspace owns it (the Misc group): root at the file's own parent folder, never the home folder.
    const root = parentFolder(activePath);
    return root ? { root, workspaceId: null, source: "misc" } : none;
  }

  // Home view, an editor with no tab, or an unsaved tab: no workspace root or file path applies, so
  // the explorer roots at the user's home folder (R13), and only when the core cannot report one is
  // nothing shown.
  const home = homeFolder ? folderOf(homeFolder) : null;
  return home ? { root: home, workspaceId: null, source: "home" } : none;
}
