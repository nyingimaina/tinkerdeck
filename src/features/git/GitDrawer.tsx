import { useEffect } from "react";
import type { GitController } from "../../state/useGit";
import { ChangesView } from "./ChangesView";
import type { GitDialogRequest } from "./GitDialogs";
import { HistoryView } from "./HistoryView";
import styles from "./Git.module.css";

export type GitTab = "changes" | "history";

interface Props {
  git: GitController;
  tab: GitTab;
  onTab: (t: GitTab) => void;
  onClose: () => void;
  /** False while App keeps the drawer mounted but hidden; nothing is read then. */
  active?: boolean;
  /** The parent's branch switch, so a History label switch keeps its running-terminal warning. */
  onSwitch?: (branch: string) => void;
  /** Opens the shared git dialog host for rename, delete, create and tag. */
  onRequest?: (request: GitDialogRequest) => void;
}

export function GitDrawer({ git, tab, onTab, onClose, active = true, onSwitch, onRequest }: Props) {
  const { loadChanges, loadHistory, loadBranches } = git;
  useEffect(() => {
    if (!active) return;
    if (tab === "changes") {
      void loadChanges();
      return;
    }
    void loadHistory();
    // One bounded for-each-ref read when History opens, so each label can be classified as a
    // local branch or a remote/tag label. No timer: the branch poll stays with the branch pane (A4).
    void loadBranches();
  }, [active, tab, loadChanges, loadHistory, loadBranches]);

  return (
    <aside className={styles.drawer} aria-label="Git">
      <div className={styles.drawerHead}>
        <div role="tablist" className={styles.tabs}>
          <button role="tab" aria-selected={tab === "changes"} onClick={() => onTab("changes")}>
            Changes
          </button>
          <button role="tab" aria-selected={tab === "history"} onClick={() => onTab("history")}>
            History
          </button>
        </div>
        <button onClick={onClose} aria-label="Close git panel">
          ✕
        </button>
      </div>
      <div className={styles.drawerBody}>
        {tab === "changes" ? (
          <ChangesView files={git.changes} busy={!!git.busy} onCommit={git.commit} />
        ) : (
          <HistoryView
            commits={git.commits}
            loadFiles={git.loadCommitFiles}
            branches={git.branches}
            onBranchAction={(action, name) => {
              if (action === "switch") onSwitch?.(name);
              else onRequest?.({ kind: action === "rename" ? "rename-branch" : "delete-branch", name });
            }}
            onCommitAction={(action, hash) => {
              onRequest?.(
                action === "tag"
                  ? { kind: "tag", commit: hash }
                  : { kind: "create-branch", startPoint: hash, label: "New branch from this commit" },
              );
            }}
          />
        )}
      </div>
    </aside>
  );
}
