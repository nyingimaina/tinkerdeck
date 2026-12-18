// The Files explorer panel (R2, R3, R4, R5, R9, R13). One directory level at a time: a folder is
// only expanded (and only then read) when clicked, and a file is handed to the editor's existing
// open path so preview, duplicate and error handling stay exactly as the picker already does it.
//
// When the window supplies its editor bridge the panel also becomes a file manager: a wrapping
// action toolbar, row selection, drag-and-drop onto folders, and the create/rename/delete prompts.
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type UIEvent,
} from "react";
import type { ExplorerEntry } from "../../api/explorer";
import { detectKind } from "../../state/fileKinds";
import { nameFromPath, type AppDef } from "../../state/model";
import { useExplorer, type ExplorerLevelState } from "./useExplorer";
import { useExplorerWatch } from "./useExplorerWatch";
import { useExplorerOps, type ExplorerEditorBridge } from "./useExplorerOps";
import { ExplorerActionsMenu } from "./ExplorerActionsMenu";
import { ExplorerDialogs } from "./ExplorerDialogs";
import { ExplorerContextMenu } from "./ExplorerContextMenu";
import { parentFolder, type ExplorerRootSource } from "./root";
import styles from "./ExplorerPanel.module.css";

export interface ExplorerPanelProps {
  /** The folder the explorer follows; null when no workspace root, file path or home folder applies (R13). */
  root: string | null;
  /** "misc" and "home" roots offer Up; a "workspace" root is the top folder (R4, R5, R13). */
  source?: ExplorerRootSource;
  /** Whose folder this is: a workspace's name, "Misc" or "Home"; null when no root applies (R6). */
  context?: string | null;
  /** Registered workspaces, so a folder's owning workspace is found by deepest root (R10). */
  workspaces?: Pick<AppDef, "id" | "name" | "root">[];
  /** False while the Files tab is hidden, so the scroll position is put back on return (R10). */
  active?: boolean;
  /** Changes with the view, selected workspace and active tab, discarding temporary Up navigation. */
  resetKey?: string;
  /** Open a file through the editor's existing open path (R3). */
  onOpenFile: (path: string) => void;
  /**
   * The window's editor hooks for the file operations (R9). Without it the panel keeps showing the
   * read-only tree it had before, so it can still be used on its own.
   */
  editor?: ExplorerEditorBridge;
  /** Open a Console in `folder`, filed under its owning workspace (R10). */
  onOpenTerminalHere?: (folder: string, workspaceId: string) => void;
}

/** The tree's read helpers, shared down the levels. */
interface Nav {
  isExpanded: (path: string) => boolean;
  levelOf: (path: string) => ExplorerLevelState;
  ensure: (path: string) => void;
  toggleFolder: (path: string) => void;
}

/** Selection and drag-and-drop, only meaningful when the file operations are available (R9). */
interface RowActions {
  interactive: boolean;
  selectedPath: string | null;
  onSelect: (entry: ExplorerEntry) => void;
  onDragStart: (entry: ExplorerEntry) => void;
  onDrop: (into: string) => void;
  onRename: (entry: ExplorerEntry) => void;
  onRemove: (entry: ExplorerEntry) => void;
}

/** Shift+F10 or the Menu key opens the same context menu on the focused row (R8). */
function openMenuFromKey(e: ReactKeyboardEvent<HTMLButtonElement>) {
  if (!((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu")) return false;
  e.preventDefault();
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + 8,
      clientY: rect.top + 8,
    }),
  );
  return true;
}

/** F2 and Del act on the focused row, matching the toolbar's rename and delete (R8). */
function rowKeyDown(
  e: ReactKeyboardEvent<HTMLButtonElement>,
  entry: ExplorerEntry,
  actions: RowActions,
) {
  if (openMenuFromKey(e)) return;
  if (!actions.interactive) return;
  if (e.key === "F2") {
    e.preventDefault();
    actions.onRename(entry);
  } else if (e.key === "Delete") {
    e.preventDefault();
    actions.onRemove(entry);
  }
}

function dragStarted(e: DragEvent, entry: ExplorerEntry, onDragStart: (entry: ExplorerEntry) => void) {
  e.dataTransfer?.setData("text/plain", entry.path);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  onDragStart(entry);
}

/** A file row. Memoised because a large folder is mostly files (A1). */
const FileRow = memo(function FileRow({
  entry,
  onOpenFile,
  selectedPath,
  interactive,
  onSelect,
  onDragStart,
  onRename,
  onRemove,
}: {
  entry: ExplorerEntry;
  onOpenFile: (path: string) => void;
  selectedPath: string | null;
  interactive: boolean;
  onSelect: (entry: ExplorerEntry) => void;
  onDragStart: (entry: ExplorerEntry) => void;
  onRename: (entry: ExplorerEntry) => void;
  onRemove: (entry: ExplorerEntry) => void;
}) {
  const kind = detectKind(entry.name);
  const selected = selectedPath === entry.path;
  return (
    <li>
      <button
        type="button"
        className={styles.fileRow}
        title={entry.path}
        data-explorer-path={entry.path}
        data-explorer-name={entry.name}
        data-selected={selected ? "true" : undefined}
        aria-current={selected ? "true" : undefined}
        draggable={interactive}
        onDragStart={(e) => dragStarted(e, entry, onDragStart)}
        onKeyDown={(e) => {
          if (openMenuFromKey(e)) return;
          if (!interactive) return;
          if (e.key === "F2") {
            e.preventDefault();
            onRename(entry);
          } else if (e.key === "Delete") {
            e.preventDefault();
            onRemove(entry);
          }
        }}
        onClick={() => {
          onSelect(entry);
          onOpenFile(entry.path);
        }}
      >
        <span className={styles.icon} role="img" aria-label={kind.label}>
          {kind.icon}
        </span>
        <span className={styles.name}>{entry.name}</span>
      </button>
    </li>
  );
});

export function EntryList({
  level,
  nav,
  actions,
  onOpenFile,
}: {
  level: ExplorerLevelState;
  nav: Nav;
  actions: RowActions;
  onOpenFile: (path: string) => void;
}) {
  if (level.loading && !level.listing) {
    return (
      <p className={styles.status} role="status">
        Loading…
      </p>
    );
  }
  if (level.locked) {
    return (
      <p className={styles.locked} role="status">
        <span role="img" aria-label="Locked folder">
          🔒
        </span>{" "}
        This folder can&apos;t be read.
      </p>
    );
  }
  const listing = level.listing;
  if (!listing) {
    // A level with no listing and no read running still says so, never a silent blank gap (R3).
    return (
      <p className={styles.empty} role="status">
        No files to show.
      </p>
    );
  }

  return (
    <>
      <ul className={styles.list}>
        {listing.entries.map((entry) =>
          entry.isDir ? (
            <FolderRow
              key={entry.path}
              entry={entry}
              open={nav.isExpanded(entry.path)}
              nav={nav}
              actions={actions}
              onOpenFile={onOpenFile}
            />
          ) : (
            <FileRow
              key={entry.path}
              entry={entry}
              onOpenFile={onOpenFile}
              selectedPath={actions.selectedPath}
              interactive={actions.interactive}
              onSelect={actions.onSelect}
              onDragStart={actions.onDragStart}
              onRename={actions.onRename}
              onRemove={actions.onRemove}
            />
          ),
        )}
      </ul>
      {listing.entries.length === 0 && (
        <p className={styles.empty} role="status">
          Empty folder
        </p>
      )}
      {listing.truncated && (
        <p className={styles.more}>
          Showing first {listing.entries.length} of {listing.total}
        </p>
      )}
    </>
  );
}

function FolderRow({
  entry,
  open,
  nav,
  actions,
  onOpenFile,
}: {
  entry: ExplorerEntry;
  open: boolean;
  nav: Nav;
  actions: RowActions;
  onOpenFile: (path: string) => void;
}) {
  const [over, setOver] = useState(false);
  const selected = actions.selectedPath === entry.path;
  return (
    <li>
      <button
        type="button"
        className={styles.folderRow}
        aria-expanded={open}
        title={entry.path}
        data-explorer-path={entry.path}
        data-explorer-name={entry.name}
        data-explorer-dir="true"
        data-selected={selected ? "true" : undefined}
        data-drop={over && actions.interactive ? "true" : undefined}
        aria-current={selected ? "true" : undefined}
        draggable={actions.interactive}
        onDragStart={(e) => dragStarted(e, entry, actions.onDragStart)}
        onKeyDown={(e) => rowKeyDown(e, entry, actions)}
        onDragOver={(e) => {
          if (!actions.interactive) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
          if (!over) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (actions.interactive) actions.onDrop(entry.path);
        }}
        onClick={() => {
          actions.onSelect(entry);
          nav.toggleFolder(entry.path);
        }}
      >
        <span className={styles.chevron} aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
        <span className={styles.name}>{entry.name}</span>
        {entry.locked && (
          <span className={styles.lock} role="img" aria-label="Locked folder">
            🔒
          </span>
        )}
      </button>
      {open && (
        <div className={styles.children}>
          <FolderBody path={entry.path} level={nav.levelOf(entry.path)} nav={nav} actions={actions} onOpenFile={onOpenFile} />
        </div>
      )}
    </li>
  );
}

/** Loads its folder the first time it is shown expanded, and never before (R2). */
function FolderBody({
  path,
  level,
  nav,
  actions,
  onOpenFile,
}: {
  path: string;
  level: ExplorerLevelState;
  nav: Nav;
  actions: RowActions;
  onOpenFile: (path: string) => void;
}) {
  useEffect(() => {
    nav.ensure(path);
  }, [path, nav.ensure]);
  return <EntryList level={level} nav={nav} actions={actions} onOpenFile={onOpenFile} />;
}

/**
 * True only while the panel is both allowed to be active and not inside a hidden ancestor. A
 * workspace Files row stays mounted but is hidden with the `hidden` attribute when its workspace
 * group collapses, without changing the panel's `active` prop, so the DOM is checked after each
 * commit (R2, R7, A3).
 */
function useShownActive(active: boolean, host: { readonly current: HTMLElement | null }): boolean {
  const [domHidden, setDomHidden] = useState(false);
  useLayoutEffect(() => {
    const nextHidden = !host.current || host.current.closest("[hidden]") !== null;
    if (nextHidden !== domHidden) setDomHidden(nextHidden);
  });
  return active && !domHidden;
}

export function ExplorerPanel({
  root,
  source = "none",
  context = null,
  workspaces = [],
  active = true,
  resetKey,
  onOpenFile,
  editor,
  onOpenTerminalHere,
}: ExplorerPanelProps) {
  const X = useExplorer({ root, source, resetKey });
  const panelRef = useRef<HTMLElement>(null);
  const shown = useShownActive(active, panelRef);
  useExplorerWatch({ explorer: X, active: shown });
  const [selected, setSelected] = useState<ExplorerEntry | null>(null);
  // The tree's scroll is remembered while it is on screen and put back when Files returns, so a
  // glance at Workspaces does not lose the place (R10). A genuine re-root starts at the top again.
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  const rememberScroll = (e: UIEvent<HTMLDivElement>) => {
    scrollTop.current = e.currentTarget.scrollTop;
  };
  useEffect(() => {
    if (active && bodyRef.current) bodyRef.current.scrollTop = scrollTop.current;
  }, [active]);
  useEffect(() => {
    scrollTop.current = 0;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [resetKey, root]);
  // A rename, move or delete makes the selected path point at nothing or at a different item, so
  // the selection is dropped rather than left to act on a stale path (REV-2).
  const clearSelection = useCallback(() => setSelected(null), []);
  const ops = useExplorerOps({ explorer: X, editor, onCommitted: clearSelection });
  const dragging = useRef<ExplorerEntry | null>(null);

  // A new view, workspace or active tab starts a fresh tree, so a selection from the old one is dropped.
  useEffect(() => {
    setSelected(null);
    dragging.current = null;
  }, [resetKey, root]);

  const select = useCallback((entry: ExplorerEntry) => setSelected(entry), []);
  const beginDrag = useCallback((entry: ExplorerEntry) => {
    dragging.current = entry;
  }, []);
  const dropInto = useCallback(
    (into: string) => {
      const entry = dragging.current;
      dragging.current = null;
      if (entry) ops.drop(entry, into);
    },
    [ops.drop],
  );

  const interactive = !!editor;
  const targetFolder = selected ? (selected.isDir ? selected.path : parentFolder(selected.path)) : X.currentRoot;
  const actions: RowActions = {
    interactive,
    selectedPath: selected?.path ?? null,
    onSelect: select,
    onDragStart: beginDrag,
    onDrop: dropInto,
    onRename: ops.rename,
    onRemove: ops.remove,
  };
  const nav: Nav = {
    isExpanded: X.isExpanded,
    levelOf: X.levelOf,
    ensure: X.ensure,
    toggleFolder: X.toggleFolder,
  };

  // Today's folder wording, with the context that owns it in front when one applies (R6). Both
  // parts ellipsize separately so a long context never hides the folder, and the full text is
  // available on hover. When no context applies, only today's wording is shown.
  const folderName = X.atDrives ? "Drives" : X.currentRoot ? nameFromPath(X.currentRoot) || X.currentRoot : "Files";
  const fullTitle = context ? `${context} / ${X.atDrives ? "Drives" : X.currentRoot ?? "Files"}` : X.currentRoot ?? undefined;

  return (
    <section ref={panelRef} className={styles.panel} aria-label="Files">
      <header className={styles.header}>
        <span className={styles.title} title={fullTitle}>
          {context ? (
            <>
              <span className={styles.context}>{context}</span>
              <span className={styles.separator} aria-hidden="true">
                /
              </span>
            </>
          ) : null}
          <span className={styles.folder}>{folderName}</span>
        </span>
        <ExplorerActionsMenu
          interactive={interactive}
          busy={ops.busy}
          canGoUp={X.canGoUp}
          showHidden={X.showHidden}
          hasTargetFolder={!!targetFolder}
          hasSelection={!!selected}
          onUp={X.up}
          onToggleHidden={() => X.setShowHidden(!X.showHidden)}
          onCreateFile={() => targetFolder && ops.createFile(targetFolder)}
          onCreateFolder={() => targetFolder && ops.createFolder(targetFolder)}
          onRename={() => selected && ops.rename(selected)}
          onMove={() => selected && ops.move(selected)}
          onDelete={() => selected && ops.remove(selected)}
        />
      </header>

      {ops.busy && (
        <p className={styles.status} role="status">
          Working…
        </p>
      )}
      {ops.error && (
        <p className={styles.error} role="alert">
          <span>{ops.error}</span>
          <button type="button" className={styles.action} onClick={ops.dismissError}>
            Dismiss
          </button>
        </p>
      )}

      {(() => {
        const body = X.atDrives ? (
        <div className={styles.body} ref={bodyRef} onScroll={rememberScroll}>
          {X.drivesLoading && (
            <p className={styles.status} role="status">
              Loading…
            </p>
          )}
          <ul className={styles.list}>
            {X.drives.map((drive) => (
              <li key={drive.path}>
                <button type="button" className={styles.folderRow} onClick={() => X.openDrive(drive)} title={drive.path}>
                  <span className={styles.chevron} aria-hidden="true">
                    ▸
                  </span>
                  <span className={styles.name}>{drive.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : X.currentRoot === null ? (
        <p className={styles.hint}>Open a workspace or a file to browse its folder.</p>
      ) : (
        <div className={styles.body} ref={bodyRef} onScroll={rememberScroll}>
          <EntryList level={X.rootLevel} nav={nav} actions={actions} onOpenFile={onOpenFile} />
        </div>
      );
        if (!interactive || X.currentRoot === null) return body;
        return (
          <ExplorerContextMenu
            root={X.currentRoot}
            workspaces={workspaces}
            showHidden={X.showHidden}
            busy={ops.busy}
            onOpenFile={onOpenFile}
            onReveal={ops.reveal}
            onCreateFile={ops.createFile}
            onCreateFolder={ops.createFolder}
            onRename={ops.rename}
            onMove={ops.move}
            onDelete={ops.remove}
            onRefresh={X.refresh}
            onToggleHidden={() => X.setShowHidden(!X.showHidden)}
            onOpenTerminalHere={onOpenTerminalHere}
          >
            {body}
          </ExplorerContextMenu>
        );
      })()}

      {interactive && (
        <ExplorerDialogs prompt={ops.prompt} busy={ops.busy} onSubmit={ops.submit} onCancel={ops.cancel} />
      )}
    </section>
  );
}
