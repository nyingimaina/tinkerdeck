// The Files tree's one action menu (R6, A1): a horizontal-ellipsis trigger in the tree header that
// holds the seven actions the wrapping toolbar and the two header buttons used to show, so the tree
// spends no vertical space on a button row. It follows the in-house UtilitiesMenu pattern (trigger
// with aria-haspopup/aria-expanded, a role=menu popup, Escape and outside-click close, a trailing
// check mark for the toggle) rather than adding the unusable overflow-menu package.
import { useEffect, useRef, useState } from "react";
import styles from "./ExplorerActionsMenu.module.css";

export interface ExplorerActionsMenuProps {
  /** True when the panel has the editor bridge, so the five file operations apply. */
  interactive: boolean;
  /** One operation is running; every file operation is disabled while it is. */
  busy: boolean;
  /** Up is offered only when the tree can climb to a parent folder (R6). */
  canGoUp: boolean;
  /** The Show hidden toggle's current state, marked in the menu (R6). */
  showHidden: boolean;
  /** There is a folder to create into (the root or a selected folder). */
  hasTargetFolder: boolean;
  /** A row is selected, so Rename, Move and Delete have a target. */
  hasSelection: boolean;
  onUp: () => void;
  onToggleHidden: () => void;
  onCreateFile: () => void;
  onCreateFolder: () => void;
  onRename: () => void;
  onMove: () => void;
  onDelete: () => void;
}

export function ExplorerActionsMenu({
  interactive,
  busy,
  canGoUp,
  showHidden,
  hasTargetFolder,
  hasSelection,
  onUp,
  onToggleHidden,
  onCreateFile,
  onCreateFolder,
  onRename,
  onMove,
  onDelete,
}: ExplorerActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // Listeners exist only while the menu is open, so the tree costs nothing the rest of the time.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  // Choosing closes the menu before the action runs, so it never stays open over the tree (R6).
  const run = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div className={styles.menu} ref={box}>
      <button
        type="button"
        className={styles.trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="File actions"
        title="File actions"
        onClick={() => setOpen((v) => !v)}
      >
        ⋯
      </button>
      {open && (
        <div role="menu" aria-label="File actions" className={styles.popup}>
          {interactive && (
            <>
              <button
                type="button"
                role="menuitem"
                disabled={busy || !hasTargetFolder}
                onClick={() => run(onCreateFile)}
              >
                New file
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={busy || !hasTargetFolder}
                onClick={() => run(onCreateFolder)}
              >
                New folder
              </button>
              <div role="separator" className={styles.separator} />
              <button type="button" role="menuitem" disabled={busy || !hasSelection} onClick={() => run(onRename)}>
                Rename
              </button>
              <button type="button" role="menuitem" disabled={busy || !hasSelection} onClick={() => run(onMove)}>
                Move
              </button>
              <button type="button" role="menuitem" disabled={busy || !hasSelection} onClick={() => run(onDelete)}>
                Delete
              </button>
              <div role="separator" className={styles.separator} />
            </>
          )}
          {canGoUp && (
            <button type="button" role="menuitem" onClick={() => run(onUp)}>
              Up
            </button>
          )}
          <button type="button" role="menuitem" aria-label="Show hidden" onClick={() => run(onToggleHidden)}>
            Show hidden
            {showHidden ? (
              <span className={styles.check} aria-hidden="true">
                {" "}
                ✓
              </span>
            ) : null}
          </button>
        </div>
      )}
    </div>
  );
}
