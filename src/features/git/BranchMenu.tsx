import { useEffect, useRef, useState } from "react";
import { filterBranches, type Branches } from "../../state/git";
import { SidePane } from "../apps/SidePane";
import { GitContextMenu, type GitMenuItem, type GitMenuTarget } from "./GitContextMenu";
import { copyText } from "../explorer/clipboard";
import styles from "./Git.module.css";

interface Props {
  branches: Branches | null;
  onPick: (branch: string) => void;
  onClose: () => void;
  /** The detached HEAD's short hash, so the pane can create a branch at the current commit (R2). */
  head?: string | null;
  /** Create a branch at a start point (the current branch, or HEAD when detached) (R2, R7). */
  onCreate?: (startPoint: string, label: string) => void;
  onRename?: (name: string) => void;
  onDelete?: (name: string) => void;
  /** Merge a local branch into the checked-out branch; not offered for the current branch or on a detached HEAD (R1). */
  onMerge?: (name: string) => void;
  /** True while a Git operation or proposal request runs for this repository, so no branch action starts (R15). */
  busy?: boolean;
  /** What is running, named on screen instead of leaving the pane silent (R16). */
  busyLabel?: string | null;
}

/**
 * The branch picker, presented as the app's responsive side pane like every other dialog. It
 * keeps its filter box, local/remote sections, per-branch buttons and Escape close; the pane's
 * named close control runs the same close action (R8, R7). When the parent passes the action
 * callbacks, the same New branch, Rename and Delete actions are visible controls here too, so a
 * keyboard-only developer reaches them without opening a menu (R2, R7).
 */
export function BranchMenu({ branches, onPick, onClose, head = null, onCreate, onRename, onDelete, onMerge, busy = false, busyLabel = null }: Props) {
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const local = filterBranches(branches?.local ?? [], q);
  const remote = filterBranches(branches?.remote ?? [], q);
  const newStart = branches?.current ?? head;
  const off = busy;

  const itemsFor = (target: GitMenuTarget): GitMenuItem[] => {
    if (target.kind === "remote-branch") {
      return [
        {
          id: "copy-branch",
          label: "Copy branch name",
          onSelect: () => void copyText(target.name),
        },
      ];
    }
    if (target.kind !== "branch") return [];
    const name = target.name;
    const items: GitMenuItem[] = [
      { id: "switch", label: "Switch", disabled: off || name === branches?.current, onSelect: () => onPick(name) },
    ];
    if (onRename) items.push({ id: "rename", label: "Rename", disabled: off, onSelect: () => onRename(name) });
    if (onDelete && name !== branches?.current) {
      items.push({ id: "delete", label: "Delete", disabled: off, onSelect: () => onDelete(name) });
    }
    // Merging the checked-out branch into itself, or on a detached HEAD, does not apply (R1).
    if (onMerge && !head && name !== branches?.current) {
      items.push({
        id: "merge",
        label: "Merge into current branch",
        disabled: off,
        onSelect: () => onMerge(name),
      });
    }
    items.push({
      id: "copy-branch",
      label: "Copy branch name",
      onSelect: () => void copyText(name),
    });
    return items;
  };

  return (
    <SidePane title="Switch branch" onClose={onClose} closeLabel="Close Switch branch">
      <div className={styles.menu} role="dialog" aria-label="Switch branch" aria-busy={off}>
        <input
          ref={input}
          className={styles.filter}
          placeholder="Find a branch…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Filter branches"
        />
        {off && (
          <p className={styles.busy} role="status">
            {busyLabel ?? "A Git operation"} is running. Branch actions are disabled until it finishes.
          </p>
        )}
        {onCreate && newStart && (
          <button
            className={styles.item}
            onClick={() => onCreate(newStart, branches?.current ? "New branch" : "New branch here")}
            disabled={off}
          >
            {branches?.current ? "New branch" : "New branch here"}
          </button>
        )}
        {!branches && <p className={styles.muted}>Loading…</p>}
        {branches && local.length === 0 && remote.length === 0 && <p className={styles.muted}>No branch matches.</p>}
        {local.length > 0 && <p className={styles.menuHead}>Local</p>}
        {local.length > 0 && (
          <GitContextMenu label="Branch actions" itemsFor={itemsFor}>
            <div className={styles.branchList}>
              {local.map((b) => (
                <div
                  key={`l-${b}`}
                  className={styles.branchRow}
                  data-git-kind="branch"
                  data-git-name={b}
                >
                  <button
                    className={styles.item}
                    data-git-kind="branch"
                    data-git-name={b}
                    disabled={off || b === branches?.current}
                    onClick={() => onPick(b)}
                  >
                    {b === branches?.current ? "✓ " : ""}
                    {b}
                  </button>
                  {onRename && (
                    <button
                      className={styles.rowAction}
                      onClick={() => onRename(b)}
                      aria-label={`Rename ${b}`}
                      disabled={off}
                    >
                      Rename
                    </button>
                  )}
                  {onDelete && b !== branches?.current && (
                    <button
                      className={styles.rowAction}
                      onClick={() => onDelete(b)}
                      aria-label={`Delete ${b}`}
                      disabled={off}
                    >
                      Delete
                    </button>
                  )}
                </div>
              ))}
            </div>
          </GitContextMenu>
        )}
        {remote.length > 0 && <p className={styles.menuHead}>On the remote (creates a local branch)</p>}
        {remote.length > 0 && (
          <GitContextMenu label="Branch actions" itemsFor={itemsFor}>
            <div className={styles.branchList}>
              {remote.map((b) => (
                <button
                  key={`r-${b}`}
                  className={styles.item}
                  data-git-kind="remote-branch"
                  data-git-name={b}
                  onClick={() => onPick(b)}
                  disabled={off}
                >
                  ⇣ {b}
                </button>
              ))}
            </div>
          </GitContextMenu>
        )}
      </div>
    </SidePane>
  );
}
