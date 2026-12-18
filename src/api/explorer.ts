// Thin wrappers for the Files explorer commands. Nothing else in the UI imports Tauri for these.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface ExplorerEntry {
  name: string;
  path: string;
  isDir: boolean;
  /** A folder that could not be read; the tree shows it locked instead of failing. */
  locked: boolean;
}

export interface ExplorerListing {
  path: string;
  entries: ExplorerEntry[];
  /** Visible entries found, even when more than the returned 1000. */
  total: number;
  /** True when the level was capped and does not hold everything. */
  truncated: boolean;
  /** True when the requested folder itself could not be read. */
  locked: boolean;
}

/** An open editor tab re-pointed at a renamed or moved item's new path (A3). */
export interface ExplorerRepath {
  id: string;
  path: string;
  title: string;
}

/**
 * The result of a rename, move or delete: the item's new path (unchanged for a delete), the open
 * tabs re-pointed at the new path, and the tabs closed because the item went away (R9).
 */
export interface ExplorerOp {
  path: string;
  repaths: ExplorerRepath[];
  closed: string[];
}

export type ExplorerItemKind = "file" | "folder";

/** One watched folder whose level may need re-reading; `gone` means it no longer exists (R5, R6). */
export interface ExplorerChange {
  path: string;
  gone: boolean;
}

/** The only event the explorer emits, to the main webview only (R6). */
export interface ExplorerFsChanged {
  changes: ExplorerChange[];
}

export const EXPLORER_FS_CHANGED_EVENT = "explorer-fs-changed";

/** One indexed file and the workspace root it was found under (R1). */
export interface FinderFile {
  root: string;
  path: string;
}

/** The quick-file index, bounded and attributed to its workspace roots (R1, A1). */
export interface FinderFiles {
  files: FinderFile[];
  /** True when the index cap stopped the walk before it saw every file. */
  truncated: boolean;
  /** Workspace roots that could not be read at all. */
  unreadable: string[];
  /** True when the request was cancelled while it ran. */
  cancelled: boolean;
}

/** One matching line and the workspace it came from (R2). */
export interface FinderHit {
  root: string;
  path: string;
  /** One-based line number. */
  line: number;
  /** The matching line shortened in the core; the whole line is never sent. */
  snippet: string;
}

/** The content-search reply, bounded and attributed to its workspace roots (R2, A2). */
export interface FinderFind {
  hits: FinderHit[];
  /** True when a match or byte cap stopped the search early. */
  truncated: boolean;
  /** Workspace roots that could not be read at all. */
  unreadable: string[];
  /** True when the request was cancelled while it ran. */
  cancelled: boolean;
}

export const explorerApi = {
  /** One directory level. The noisy build and VCS folders stay hidden unless `showHidden`. */
  list: (path: string, showHidden: boolean) => invoke<ExplorerListing>("explorer_list", { path, showHidden }),
  /** The Windows drive roots, the level above every folder hierarchy. */
  drives: () => invoke<ExplorerEntry[]>("explorer_drives"),
  /** The user's home folder, or null when the core cannot determine one (R13, A1). */
  home: () => invoke<string | null>("explorer_home"),
  /** Reveal an item in File Explorer with that item selected (R8). */
  reveal: (path: string) => invoke<void>("explorer_reveal", { path }),
  /** Create an empty file or folder inside `path`; returns the new item's path (R9). */
  create: (path: string, name: string, kind: ExplorerItemKind) =>
    invoke<string>("explorer_create", { path, name, kind }),
  /** Rename an item in place and re-point any open tab at its new path (R9, A3). */
  rename: (path: string, name: string) => invoke<ExplorerOp>("explorer_rename", { path, name }),
  /** Move an item into another folder and re-point the open tabs under it (R9, A3). */
  move: (path: string, into: string) => invoke<ExplorerOp>("explorer_move", { path, into }),
  /** Send an item to the Recycle Bin and close the open tabs for it or files inside it (R9). */
  remove: (path: string) => invoke<ExplorerOp>("explorer_delete", { path }),
  /** Index every file under the workspace roots, current first (R1, A1). */
  files: (roots: string[], requestId: number) => invoke<FinderFiles>("explorer_files", { roots, requestId }),
  /** Search the text of every file under the workspace roots, current first (R2, A2). */
  find: (roots: string[], term: string, requestId: number) =>
    invoke<FinderFind>("explorer_find", { roots, term, requestId }),
  /** Stop a running file index or content search (A4). */
  cancel: (requestId: number) => invoke<void>("explorer_cancel", { requestId }),
  /** Replace the set of folders the core watches (R1, R2, A1). */
  watch: (paths: string[]) => invoke<void>("explorer_watch", { paths }),
  /** Listen for external filesystem change notices for watched folders (R1, R6). */
  onFsChanged: (cb: (changed: ExplorerFsChanged) => void): Promise<UnlistenFn> =>
    listen<ExplorerFsChanged>(EXPLORER_FS_CHANGED_EVENT, (event) => cb(event.payload)),
};
