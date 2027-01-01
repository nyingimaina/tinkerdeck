// The Files explorer's state (R2, R5, A1): one directory level at a time, expanded folders loaded
// lazily and cached, the noisy names hidden unless asked, and Up walking to the drive list.
//
// It never walks the disk by itself: every request is one level for one folder the user opened.
// Levels are cached per folder and capped (least recently used eviction), so memory stays bounded
// even after browsing for a long time. A folder that cannot be read becomes a locked level rather
// than a thrown error, so the rest of the tree keeps working.
//
// The visible folder set (root plus visibly expanded folders) is what the watcher watches, and a
// watcher notice re-reads only the affected level in place through the same explorer_list path
// (R1, R2, R3, R5, R8).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  explorerApi,
  type ExplorerChange,
  type ExplorerEntry,
  type ExplorerListing,
} from "../../api/explorer";
import { trackTask } from "../../shared/tasks/trackTask";
import { parentFolder, type ExplorerRootSource } from "./root";
import { isHiddenName, watchKey, watchPathsFor } from "./watchScope";

/** One folder level, as the panel renders it. */
export interface ExplorerLevelState {
  listing: ExplorerListing | null;
  loading: boolean;
  /** True when this folder itself could not be read; it is shown locked, not thrown (R2). */
  locked: boolean;
}

const EMPTY_LEVEL: ExplorerLevelState = { listing: null, loading: false, locked: false };
/** A level that is about to be read, so its first paint shows Loading instead of a blank gap (R3). */
const LOADING_LEVEL: ExplorerLevelState = { listing: null, loading: true, locked: false };

/** Keep at most this many expanded folder levels cached; older ones are evicted (A1/USR-003). */
export const MAX_CACHED_LEVELS = 100;

export interface ExploreOptions {
  /** The folder to browse; null when nothing applies, so no request is made (R13). */
  root: string | null;
  /** "misc" and "home" roots climb with Up; a "workspace" root is the top folder and offers no Up (R4, R5, R13). */
  source?: ExplorerRootSource;
  /**
   * Changes when the view, selected workspace or active tab changes. Any Up navigation is discarded and
   * the explorer returns to the automatic root (R4, R5). Defaults to the root itself.
   */
  resetKey?: string;
}

export interface ExplorerController {
  /** The folder on screen, or null when nothing applies. */
  currentRoot: string | null;
  /** True when the drive list is shown (the level above a drive root). */
  atDrives: boolean;
  showHidden: boolean;
  /** Turn the hidden build/VCS names on or off; any level shown is refreshed (R2). */
  setShowHidden: (show: boolean) => void;
  /** True for Misc and home roots, so a workspace-rooted explorer keeps the workspace root as its top (R4, R13). */
  canGoUp: boolean;
  /** Climb one folder, or to the drive list from a drive root (R5, R13). */
  up: () => void;
  /** Browse a drive chosen from the drive list. */
  openDrive: (drive: ExplorerEntry) => void;
  /** The current root folder's level. */
  rootLevel: ExplorerLevelState;
  /** The drive list, loaded only while it is shown. */
  drives: ExplorerEntry[];
  drivesLoading: boolean;
  isExpanded: (path: string) => boolean;
  toggleFolder: (path: string) => void;
  /** The loaded level for an expanded folder, if any. */
  levelOf: (path: string) => ExplorerLevelState;
  /** Ask for a folder's children; called the first time it is shown expanded (R2). */
  ensure: (path: string) => void;
  /** Re-read the levels on screen without changing the root. */
  refresh: () => void;
  /**
   * Re-read one folder level after a file operation; only the affected folder is asked for again,
   * never every folder on screen (R9).
   */
  reloadFolder: (path: string) => void;
  /** Drop cached levels at or under an item that was renamed, moved or deleted (R9). */
  forgetUnder: (path: string) => void;
  /** The folders currently shown that the core must watch, root first (R2, A1). */
  watchPaths: string[];
  /** Re-read the root and visible expanded folders in place after being hidden (A3). */
  reexplore: () => void;
  /** A core notice named one folder whose level changed externally (R1, R3, R5, R8). */
  applyExternalChange: (path: string, gone?: boolean) => void;
  /** Process one notice batch, re-reading each affected shown folder only once (R3, R5). */
  applyExternalChanges: (changes: readonly ExplorerChange[]) => void;
}

/** One level read. A read the user waits on goes on the task list; a background re-read stays silent (R6). */
function listLevel(path: string, show: boolean, background: boolean): Promise<ExplorerListing> {
  if (background) return explorerApi.list(path, show);
  const name = pathParts(path).pop() ?? path;
  return trackTask({ key: `explorer:list:${path}`, label: `Listing ${name}` }, () => explorerApi.list(path, show));
}

/** A path split into whole components, so a prefix never matches a sibling (`C:\foo` vs `C:\foobar`). */
function pathParts(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

function samePath(a: string, b: string): boolean {
  const left = pathParts(a);
  const right = pathParts(b);
  return left.length === right.length && left.every((part, i) => part.toLowerCase() === right[i].toLowerCase());
}

function withinPath(child: string, parent: string): boolean {
  const childParts = pathParts(child);
  const parentParts = pathParts(parent);
  return (
    childParts.length >= parentParts.length &&
    parentParts.every((part, i) => part.toLowerCase() === childParts[i].toLowerCase())
  );
}

export function useExplorer({ root, source = "none", resetKey }: ExploreOptions): ExplorerController {
  const [currentRoot, setCurrentRoot] = useState<string | null>(root);
  const [atDrives, setAtDrives] = useState(false);
  const [showHidden, setShowHiddenState] = useState(false);
  const [rootLevel, setRootLevel] = useState<ExplorerLevelState>(root ? LOADING_LEVEL : EMPTY_LEVEL);
  const [drives, setDrives] = useState<ExplorerEntry[]>([]);
  const [drivesLoading, setDrivesLoading] = useState(false);
  const [levels, setLevels] = useState<Record<string, ExplorerLevelState>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [reloadToken, setReloadToken] = useState(0);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const showHiddenRef = useRef(showHidden);
  showHiddenRef.current = showHidden;
  const currentRootRef = useRef(currentRoot);
  currentRootRef.current = currentRoot;
  const atDrivesRef = useRef(atDrives);
  atDrivesRef.current = atDrives;
  const levelsRef = useRef(levels);
  levelsRef.current = levels;
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;

  const watchPaths = useMemo(
    () =>
      watchPathsFor({
        root: currentRoot,
        atDrives,
        showHidden,
        rootListing: rootLevel.listing,
        levels,
        expanded,
      }),
    [currentRoot, atDrives, showHidden, rootLevel.listing, levels, expanded],
  );
  const watchPathsRef = useRef<string[]>([]);
  watchPathsRef.current = watchPaths;

  const rootReq = useRef(0);
  const rootInFlight = useRef(false);
  const rootPending = useRef(false);
  const drivesReq = useRef(0);
  const childReq = useRef<Map<string, number>>(new Map());
  const childInFlight = useRef<Map<string, number>>(new Map());
  const pendingChild = useRef<Set<string>>(new Set());
  const childSeq = useRef(0);
  const clock = useRef(0);
  const lastUsed = useRef<Map<string, number>>(new Map());

  const touch = useCallback((path: string) => {
    lastUsed.current.set(path, ++clock.current);
  }, []);

  /** Drop the least recently used levels once the cache is over its cap (A1). */
  const prune = useCallback((record: Record<string, ExplorerLevelState>): Record<string, ExplorerLevelState> => {
    const keys = Object.keys(record);
    if (keys.length <= MAX_CACHED_LEVELS) return record;
    keys.sort((a, b) => (lastUsed.current.get(a) ?? 0) - (lastUsed.current.get(b) ?? 0));
    const next = { ...record };
    for (const key of keys.slice(0, keys.length - MAX_CACHED_LEVELS)) {
      delete next[key];
      lastUsed.current.delete(key);
      childReq.current.delete(key);
      childInFlight.current.delete(key);
      pendingChild.current.delete(key);
    }
    return next;
  }, []);

  const clearLevels = useCallback(() => {
    setLevels({});
    childReq.current.clear();
    childInFlight.current.clear();
    pendingChild.current.clear();
    lastUsed.current.clear();
  }, []);

  /** Drop cached levels at or under `path`, cancelling their in-flight reads and pending rereads. */
  const dropCachedLevels = useCallback((path: string) => {
    for (const key of Array.from(childReq.current.keys())) {
      if (withinPath(key, path)) childReq.current.delete(key);
    }
    for (const key of Array.from(childInFlight.current.keys())) {
      if (withinPath(key, path)) childInFlight.current.delete(key);
    }
    for (const key of Array.from(pendingChild.current)) {
      if (withinPath(key, path)) pendingChild.current.delete(key);
    }
    for (const key of Array.from(lastUsed.current.keys())) {
      if (withinPath(key, path)) lastUsed.current.delete(key);
    }
    setLevels((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const key of Object.keys(next)) {
        if (withinPath(key, path)) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  // A renamed, moved or deleted item's own cached level is no longer the truth; forget it and
  // anything cached below it so the tree cannot keep showing the old subtree (R9).
  const forgetUnder = useCallback((path: string) => {
    dropCachedLevels(path);
    setExpanded((prev) => {
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(prev)) {
        if (withinPath(key, path)) {
          changed = true;
          continue;
        }
        next[key] = value;
      }
      return changed ? next : prev;
    });
  }, [dropCachedLevels]);

  // After a refreshed listing arrives, an expanded folder that is no longer in its parent's rows
  // (deleted, renamed or case-renamed externally) loses its cached subtree and expansion (R5).
  // A locked or truncated listing is not proof a child is missing, so it prunes nothing (R8).
  const pruneMissingChildren = useCallback(
    (parentPath: string, listing: ExplorerListing) => {
      if (listing.locked || listing.truncated) return;
      const present = new Map<string, string>();
      for (const entry of listing.entries) {
        if (entry.isDir) present.set(watchKey(entry.path), entry.path);
      }
      const stale: string[] = [];
      for (const [expandedPath, open] of Object.entries(expandedRef.current)) {
        if (!open) continue;
        const parent = parentFolder(expandedPath);
        if (!parent || !samePath(parent, parentPath)) continue;
        const name = pathParts(expandedPath).pop() ?? "";
        if (!showHiddenRef.current && isHiddenName(name)) continue;
        const match = present.get(watchKey(expandedPath));
        if (!match || match !== expandedPath) stale.push(expandedPath);
      }
      for (const path of stale) forgetUnder(path);
    },
    [forgetUnder],
  );

  const loadChildrenRef = useRef<(path: string, show: boolean, background?: boolean) => void>(() => {});

  const finishChildLoad = useCallback((path: string, token: number) => {
    if (childInFlight.current.get(path) !== token) return;
    childInFlight.current.delete(path);
    if (!alive.current) return;
    if (!pendingChild.current.has(path)) return;
    pendingChild.current.delete(path);
    if (atDrivesRef.current) return;
    const shown = watchPathsRef.current.find((p) => samePath(p, path));
    if (!shown) return;
    loadChildrenRef.current(shown, showHiddenRef.current, true);
  }, []);

  const loadChildren = useCallback(
    (path: string, show: boolean, background = false) => {
      if (!alive.current) return;
      pendingChild.current.delete(path);
      const token = ++childSeq.current;
      childReq.current.set(path, token);
      childInFlight.current.set(path, token);
      touch(path);
      if (background) {
        setLevels((prev) => {
          if (prev[path]) return prev;
          return prune({ ...prev, [path]: { ...LOADING_LEVEL } });
        });
      } else {
        setLevels((prev) =>
          prune({ ...prev, [path]: { listing: prev[path]?.listing ?? null, loading: true, locked: false } }),
        );
      }
      listLevel(path, show, background)
        .then((listing) => {
          if (!alive.current || childReq.current.get(path) !== token) return;
          if (pendingChild.current.has(path)) {
            finishChildLoad(path, token);
            return;
          }
          touch(path);
          setLevels((prev) =>
            prev[path]
              ? prune({ ...prev, [path]: { listing, loading: false, locked: listing.locked } })
              : prev,
          );
          pruneMissingChildren(path, listing);
          finishChildLoad(path, token);
        })
        .catch(() => {
          if (!alive.current || childReq.current.get(path) !== token) return;
          if (pendingChild.current.has(path)) {
            finishChildLoad(path, token);
            return;
          }
          touch(path);
          setLevels((prev) => prune({ ...prev, [path]: { listing: null, loading: false, locked: true } }));
          finishChildLoad(path, token);
        });
    },
    [prune, touch, pruneMissingChildren, finishChildLoad],
  );
  loadChildrenRef.current = loadChildren;

  const startRootLoadRef = useRef<(rootPath: string, show: boolean, background: boolean) => void>(() => {});

  const continueRootLoad = useCallback(() => {
    if (!alive.current || !rootPending.current) return;
    rootPending.current = false;
    const rootNow = currentRootRef.current;
    if (!rootNow || atDrivesRef.current) return;
    startRootLoadRef.current(rootNow, showHiddenRef.current, true);
  }, []);

  const startRootLoad = useCallback(
    (rootPath: string, show: boolean, background: boolean) => {
      if (!alive.current) return;
      const token = ++rootReq.current;
      rootInFlight.current = true;
      if (!background) setRootLevel({ listing: null, loading: true, locked: false });
      listLevel(rootPath, show, background)
        .then((listing) => {
          if (token !== rootReq.current) return;
          rootInFlight.current = false;
          if (!alive.current) return;
          if (rootPending.current) {
            continueRootLoad();
            return;
          }
          setRootLevel({ listing, loading: false, locked: listing.locked });
          pruneMissingChildren(rootPath, listing);
          continueRootLoad();
        })
        .catch(() => {
          if (token !== rootReq.current) return;
          rootInFlight.current = false;
          if (!alive.current) return;
          if (rootPending.current) {
            continueRootLoad();
            return;
          }
          setRootLevel({ listing: null, loading: false, locked: true });
          continueRootLoad();
        });
    },
    [pruneMissingChildren, continueRootLoad],
  );
  startRootLoadRef.current = startRootLoad;

  // A change of view, selected workspace, active tab or root discards any temporary Up navigation
  // (R4, R5); the automatic root is shown again.
  const resetSignature = `${resetKey ?? ""}\u0000${root ?? ""}`;
  const lastSignature = useRef(resetSignature);
  useEffect(() => {
    if (lastSignature.current === resetSignature) return;
    lastSignature.current = resetSignature;
    rootReq.current += 1;
    rootInFlight.current = false;
    rootPending.current = false;
    setCurrentRoot(root);
    setAtDrives(false);
    setExpanded({});
    clearLevels();
    // Seed the new root as loading so the first paint after the reset is not a blank gap (R3).
    setRootLevel(root ? LOADING_LEVEL : EMPTY_LEVEL);
    setReloadToken((t) => t + 1);
  }, [resetSignature, root, clearLevels]);

  // One directory read per root change, hidden toggle or explicit refresh (R2: one level at a time).
  useEffect(() => {
    if (atDrives || !currentRoot) {
      rootReq.current += 1;
      rootInFlight.current = false;
      rootPending.current = false;
      setRootLevel(EMPTY_LEVEL);
      return;
    }
    rootPending.current = false;
    startRootLoad(currentRoot, showHidden, false);
  }, [currentRoot, showHidden, atDrives, reloadToken, startRootLoad]);

  // The drive list is asked for only while it is on screen (R5).
  useEffect(() => {
    if (!atDrives) return;
    const token = ++drivesReq.current;
    setDrivesLoading(true);
    trackTask({ key: "explorer:drives", label: "Listing drives" }, () => explorerApi.drives())
      .then((list) => {
        if (!alive.current || token !== drivesReq.current) return;
        setDrives(list);
        setDrivesLoading(false);
      })
      .catch(() => {
        if (!alive.current || token !== drivesReq.current) return;
        setDrives([]);
        setDrivesLoading(false);
      });
  }, [atDrives, reloadToken]);

  const ensure = useCallback(
    (path: string) => {
      if (childReq.current.has(path) || levelsRef.current[path]?.listing) return;
      loadChildren(path, showHiddenRef.current);
    },
    [loadChildren],
  );

  // Seed a newly expanded folder as loading in the same update that opens it, so the first paint of
  // its children is a real Loading state instead of a blank gap (R3). Collapsing drops the cached
  // subtree and expanding again always reads the folder fresh (R1).
  const toggleFolder = useCallback(
    (path: string) => {
      const expanding = !expandedRef.current[path];
      if (!expanding) {
        setExpanded((prev) => {
          if (!prev[path]) return prev;
          const next = { ...prev };
          delete next[path];
          return next;
        });
        dropCachedLevels(path);
        return;
      }
      // Drop any older listing for this folder and its subtree so the reopened folder is fresh.
      dropCachedLevels(path);
      setExpanded((prev) => ({ ...prev, [path]: true }));
      setLevels((prev) => prune({ ...prev, [path]: { ...LOADING_LEVEL } }));
    },
    [dropCachedLevels, prune],
  );

  const reloadShown = useCallback(
    (show: boolean) => {
      rootReq.current += 1;
      rootInFlight.current = false;
      rootPending.current = false;
      clearLevels();
      for (const path of Object.keys(expandedRef.current)) loadChildren(path, show);
      setReloadToken((t) => t + 1);
    },
    [clearLevels, loadChildren],
  );

  const setShowHidden = useCallback(
    (show: boolean) => {
      if (show === showHiddenRef.current) return;
      showHiddenRef.current = show;
      setShowHiddenState(show);
      reloadShown(show);
    },
    [reloadShown],
  );

  const refresh = useCallback(() => reloadShown(showHiddenRef.current), [reloadShown]);

  // After an operation only the folder it touched is read again (R9): the root gets a fresh read,
  // an expanded child is reloaded in place, and any level that was not shown is left alone.
  const reloadFolder = useCallback(
    (path: string) => {
      if (atDrivesRef.current) return;
      const rootNow = currentRootRef.current;
      if (rootNow && samePath(path, rootNow)) {
        rootPending.current = false;
        rootReq.current += 1;
        setReloadToken((t) => t + 1);
        return;
      }
      const known = levelsRef.current[path];
      const wanted = known?.listing || expandedRef.current[path];
      if (wanted) {
        pendingChild.current.delete(path);
        loadChildren(path, showHiddenRef.current);
      }
    },
    [loadChildren],
  );

  const reexplore = useCallback(() => {
    if (!alive.current || atDrivesRef.current) return;
    const rootNow = currentRootRef.current;
    if (!rootNow) return;
    if (rootInFlight.current) rootPending.current = true;
    else {
      rootPending.current = false;
      startRootLoadRef.current(rootNow, showHiddenRef.current, true);
    }
    for (const path of watchPathsRef.current) {
      if (samePath(path, rootNow)) continue;
      if (childInFlight.current.has(path)) pendingChild.current.add(path);
      else loadChildrenRef.current(path, showHiddenRef.current, true);
    }
  }, []);

  const applyExternalChanges = useCallback(
    (changes: readonly ExplorerChange[]) => {
      if (!alive.current || atDrivesRef.current) return;
      const rootNow = currentRootRef.current;
      if (!rootNow) return;
      const shown = watchPathsRef.current;
      const wanted = new Map<string, { path: string; gone: boolean }>();
      for (const change of changes) {
        const canonical = shown.find((p) => samePath(p, change.path));
        if (!canonical) continue;
        const key = watchKey(canonical);
        const existing = wanted.get(key);
        if (!existing) wanted.set(key, { path: canonical, gone: change.gone });
        else if (change.gone) existing.gone = true;
      }
      if (wanted.size === 0) return;

      const reloads: string[] = [];
      const forgets: string[] = [];
      const goneKeys = new Set<string>();
      for (const [key, item] of wanted) if (item.gone) goneKeys.add(key);
      const scheduleReload = (path: string) => {
        if (!reloads.some((p) => samePath(p, path))) reloads.push(path);
      };
      for (const item of wanted.values()) {
        if (!item.gone) {
          scheduleReload(item.path);
          continue;
        }
        if (samePath(item.path, rootNow)) {
          forgets.push(item.path);
          scheduleReload(rootNow);
          continue;
        }
        forgets.push(item.path);
        const parent = parentFolder(item.path);
        if (parent) {
          const parentShown = shown.find((p) => samePath(p, parent));
          if (parentShown && !goneKeys.has(watchKey(parentShown))) scheduleReload(parentShown);
        }
      }
      for (const path of forgets) forgetUnder(path);
      for (const path of reloads) {
        // A folder reported gone in this batch already dropped its cached subtree; never re-list
        // a path inside it (R5, R8).
        if (forgets.some((gone) => !samePath(path, gone) && withinPath(path, gone))) continue;
        if (samePath(path, rootNow)) {
          if (rootInFlight.current) rootPending.current = true;
          else {
            rootPending.current = false;
            startRootLoadRef.current(rootNow, showHiddenRef.current, true);
          }
        } else if (childInFlight.current.has(path)) {
          pendingChild.current.add(path);
        } else {
          loadChildrenRef.current(path, showHiddenRef.current, true);
        }
      }
    },
    [forgetUnder],
  );

  const applyExternalChange = useCallback(
    (path: string, gone = false) => {
      applyExternalChanges([{ path, gone }]);
    },
    [applyExternalChanges],
  );

  const canGoUp = (source === "misc" || source === "home") && !atDrives;
  const up = useCallback(() => {
    if ((source !== "misc" && source !== "home") || atDrives) return;
    const parent = currentRoot ? parentFolder(currentRoot) : null;
    if (parent) setCurrentRoot(parent);
    else setAtDrives(true);
  }, [source, atDrives, currentRoot]);

  const openDrive = useCallback((drive: ExplorerEntry) => {
    setCurrentRoot(drive.path);
    setAtDrives(false);
  }, []);

  const isExpanded = useCallback((path: string) => !!expanded[path], [expanded]);
  const levelOf = useCallback(
    (path: string) => {
      touch(path);
      return levels[path] ?? EMPTY_LEVEL;
    },
    [levels, touch],
  );

  return {
    currentRoot,
    atDrives,
    showHidden,
    setShowHidden,
    canGoUp,
    up,
    openDrive,
    rootLevel,
    drives,
    drivesLoading,
    isExpanded,
    toggleFolder,
    levelOf,
    ensure,
    refresh,
    reloadFolder,
    forgetUnder,
    watchPaths,
    reexplore,
    applyExternalChange,
    applyExternalChanges,
  };
}
