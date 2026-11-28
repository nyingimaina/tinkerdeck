// The explorer tree's context menu (R8, R10, A1).
//
// One Radix ContextMenu Root wraps the whole tree body: a single capture-phase listener works out
// which row (or the empty space) was right-clicked, so there is one menu for the panel rather than a
// listener and a mounted menu per row. Every item calls the operations the toolbar already uses, so
// validation, delete confirmation and editor-tab re-pointing stay identical.
import * as ContextMenu from "@radix-ui/react-context-menu";
import { useCallback, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement } from "react";
import type { ExplorerEntry } from "../../api/explorer";
import { ownerOf } from "../../state/editorGroups";
import type { AppDef } from "../../state/model";
import { copyText } from "./clipboard";
import { relativePath } from "./relative";
import styles from "./ExplorerPanel.module.css";

export interface ExplorerContextMenuProps {
  /** The folder on screen, used for empty-space items and relative paths with no owning workspace. */
  root: string | null;
  /** Registered workspaces, so a folder's owning workspace is the deepest matching root (R10). */
  workspaces: Pick<AppDef, "id" | "name" | "root">[];
  showHidden: boolean;
  /** True while another explorer operation is running; every item is then disabled (A1). */
  busy: boolean;
  onOpenFile: (path: string) => void;
  onReveal: (path: string) => void;
  onCreateFile: (parent: string) => void;
  onCreateFolder: (parent: string) => void;
  onRename: (entry: ExplorerEntry) => void;
  onMove: (entry: ExplorerEntry) => void;
  onDelete: (entry: ExplorerEntry) => void;
  onRefresh: () => void;
  onToggleHidden: () => void;
  /** Absent when the panel is read-only; "Open terminal here" is hidden too. */
  onOpenTerminalHere?: (folder: string, workspaceId: string) => void;
  /** The tree body; right-clicking anywhere inside it opens this one menu. */
  children: ReactElement;
}

function entryFrom(row: HTMLElement): ExplorerEntry | null {
  const path = row.dataset.explorerPath;
  const name = row.dataset.explorerName;
  if (!path || !name) return null;
  return { name, path, isDir: row.dataset.explorerDir === "true", locked: false };
}

function Item({
  label,
  disabled,
  onSelect,
}: {
  label: string;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <ContextMenu.Item className={styles.menuItem} disabled={disabled} onSelect={onSelect}>
      {label}
    </ContextMenu.Item>
  );
}

/**
 * The menu for a row or the empty tree space. The target is read from the DOM at the moment the
 * context menu opens, so the menu always belongs to the item under the pointer (R8).
 */
export function ExplorerContextMenu({
  root,
  workspaces,
  showHidden,
  busy,
  onOpenFile,
  onReveal,
  onCreateFile,
  onCreateFolder,
  onRename,
  onMove,
  onDelete,
  onRefresh,
  onToggleHidden,
  onOpenTerminalHere,
  children,
}: ExplorerContextMenuProps) {
  const [target, setTarget] = useState<ExplorerEntry | null>(null);
  const lastRow = useRef<HTMLElement | null>(null);

  const capture = useCallback((e: ReactMouseEvent) => {
    const row = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-explorer-path]") : null;
    lastRow.current = row;
    setTarget(row ? entryFrom(row) : null);
  }, []);

  const restoreRowFocus = useCallback((e: Event) => {
    const row = lastRow.current;
    if (!row || !row.isConnected) return;
    // Escape, an outside click or an action closes the menu; focus goes back to the tree row (R8).
    e.preventDefault();
    row.focus();
  }, []);

  const copyAbsolute = (path: string) => {
    void copyText(path);
  };
  const copyRelative = (path: string) => {
    const owning = ownerOf(path, workspaces);
    const base = owning?.root ?? root;
    void copyText(relativePath(path, base) ?? path);
  };

  const owner = target?.isDir ? ownerOf(target.path, workspaces) : null;
  const terminalHere = !!(owner && onOpenTerminalHere);

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild onContextMenuCapture={capture}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={styles.menu}
          aria-label="Explorer actions"
          onCloseAutoFocus={restoreRowFocus}
        >
          {target === null ? (
            <>
              <Item
                label="New file"
                disabled={busy || !root}
                onSelect={() => root && onCreateFile(root)}
              />
              <Item
                label="New folder"
                disabled={busy || !root}
                onSelect={() => root && onCreateFolder(root)}
              />
              <ContextMenu.Separator className={styles.menuSeparator} />
              <Item label="Refresh" disabled={busy} onSelect={onRefresh} />
              <Item
                label={showHidden ? "Hide hidden files" : "Show hidden files"}
                disabled={busy}
                onSelect={onToggleHidden}
              />
            </>
          ) : target.isDir ? (
            <>
              <Item label="New file" disabled={busy} onSelect={() => onCreateFile(target.path)} />
              <Item label="New folder" disabled={busy} onSelect={() => onCreateFolder(target.path)} />
              <ContextMenu.Separator className={styles.menuSeparator} />
              <Item label="Reveal in File Explorer" disabled={busy} onSelect={() => onReveal(target.path)} />
              {terminalHere && owner && (
                <Item
                  label="Open terminal here"
                  disabled={busy}
                  onSelect={() => onOpenTerminalHere?.(target.path, owner.id)}
                />
              )}
              <Item label="Copy path" disabled={busy} onSelect={() => copyAbsolute(target.path)} />
              <ContextMenu.Separator className={styles.menuSeparator} />
              <Item label="Rename" disabled={busy} onSelect={() => onRename(target)} />
              <Item label="Move" disabled={busy} onSelect={() => onMove(target)} />
              <Item label="Delete" disabled={busy} onSelect={() => onDelete(target)} />
            </>
          ) : (
            <>
              <Item label="Open" disabled={busy} onSelect={() => onOpenFile(target.path)} />
              <ContextMenu.Separator className={styles.menuSeparator} />
              <Item label="Reveal in File Explorer" disabled={busy} onSelect={() => onReveal(target.path)} />
              <Item label="Copy path" disabled={busy} onSelect={() => copyAbsolute(target.path)} />
              <Item label="Copy relative path" disabled={busy} onSelect={() => copyRelative(target.path)} />
              <ContextMenu.Separator className={styles.menuSeparator} />
              <Item label="Rename" disabled={busy} onSelect={() => onRename(target)} />
              <Item label="Move" disabled={busy} onSelect={() => onMove(target)} />
              <Item label="Delete" disabled={busy} onSelect={() => onDelete(target)} />
            </>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
