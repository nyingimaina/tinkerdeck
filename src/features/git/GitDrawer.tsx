import { useEffect } from "react";
import type { GitController } from "../../state/useGit";
import { SidePane } from "../apps/SidePane";
import { ChangesView } from "./ChangesView";
import type { GitDialogRequest } from "./GitDialogs";
import { HistoryView } from "./HistoryView";
import { useGitOperations } from "./useGitOperations";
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
  /** Opens the shared git dialog host for branch and tag requests. */
  onRequest?: (request: GitDialogRequest) => void;
  /** Called only after a commit succeeds; the shell closes the drawer and offers Sync (R2, R3). */
  onCommitted?: () => void;
}

/**
 * The Git drawer, now on the app's shared Zest side pane in its non-blocking mode: no dimming
 * overlay, and the app behind stays visible, undimmed and clickable (R8, A5). Its tab strip,
 * commit form, History and Console links are unchanged, and the pane's named Close control and
 * Escape both close it.
 */
export function GitDrawer({ git, tab, onTab, onClose, active = true, onSwitch, onRequest, onCommitted }: Props) {
  const ops = useGitOperations(git);
  const { loadChanges, loadHistory, loadBranches } = git;
  const mergeInProgress = !!git.info?.mergeInProgress;
  useEffect(() => {
    if (!active) return;
    if (tab === "changes") {
      void loadChanges();
      return;
    }
    void loadHistory();
    // One bounded for-each-ref read when History opens, so each label can be classified as a
    // local branch or a remote/tag label. No timer: the branch poll stays with the branch pane (R7).
    void loadBranches();
  }, [active, tab, loadChanges, loadHistory, loadBranches]);

  // A merge already in progress when History opens still lists its conflicted files, so that one
  // existing status read is loaded on demand. It stays a single bounded read, not a new poll (R10).
  useEffect(() => {
    if (!active || tab !== "history" || !mergeInProgress) return;
    void loadChanges();
  }, [active, tab, mergeInProgress, loadChanges]);

  // The conflicted files come from the same status rows the Changes tab already shows, so the
  // notice never needs a second command and the rows cannot disagree with it (R9, R10).
  const conflicted = (git.changes ?? []).filter((f) => f.conflict).map((f) => f.path);

  return (
    <aside className={styles.gitPane} aria-label="Git" aria-busy={ops.busy}>
      <SidePane title="Git" onClose={onClose} closeLabel="Close git panel" nonBlocking active={active}>
        <div className={styles.drawerBody}>
        {ops.busy && (
          <p className={styles.busy} role="status">
            {ops.label ?? "Git operation"}…
          </p>
        )}
        <div role="tablist" className={styles.tabs}>
          <button role="tab" aria-selected={tab === "changes"} onClick={() => onTab("changes")}>
            Changes
          </button>
          <button role="tab" aria-selected={tab === "history"} onClick={() => onTab("history")}>
            History
          </button>
        </div>
        {mergeInProgress && (
          <div className={styles.mergeNotice} role="status">
            <p className={styles.noticeText}>
              A merge is in progress. Resolve the conflicted files, then commit to finish the merge.
            </p>
            {conflicted.length > 0 && (
              <ul className={styles.noticeFiles} aria-label="Conflicted files">
                {conflicted.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            )}
            {conflicted.length === 0 && git.changes !== null && (
              <p className={styles.noticeText}>All conflicts are resolved. Commit to finish the merge.</p>
            )}
          </div>
        )}
        {tab === "changes" ? (
          <ChangesView
            files={git.changes}
            busy={ops.busy}
            onCommit={ops.git.commit}
            repoPath={git.info?.toplevel ?? null}
            active={active}
            onStage={(path) => void ops.git.stage(path)}
            onUnstage={(path) => void ops.git.unstage(path)}
            onRequest={onRequest}
            onCommitted={onCommitted}
            proposal={git.proposal}
            onAskProposal={(path, acceptSecrets) => void ops.git.askProposal(path, acceptSecrets)}
            onDismissProposal={git.dismissProposal}
            onCancelProposal={git.cancelProposal}
            onAcceptProposal={ops.git.acceptProposal}
          />
        ) : (
          <HistoryView
            commits={git.commits}
            loadFiles={git.loadCommitFiles}
            branches={git.branches}
            detached={!!git.info?.detached}
            head={git.info?.head ?? null}
            busy={ops.busy}
            onBranchAction={(action, name) => {
              if (action === "switch") onSwitch?.(name);
              else if (action === "merge") void ops.git.merge(name);
              else onRequest?.({ kind: action === "rename" ? "rename-branch" : "delete-branch", name });
            }}
            onCommitAction={(action, hash) => {
              if (action === "tag") onRequest?.({ kind: "tag", commit: hash });
              else if (action === "branch-here")
                onRequest?.({ kind: "create-branch", startPoint: hash, label: "New branch here", switchTo: true });
              else if (action === "checkout") onRequest?.({ kind: "checkout-commit", commit: hash });
              else if (action === "merge") void ops.git.merge(hash);
              else onRequest?.({ kind: "create-branch", startPoint: hash, label: "New branch from this commit" });
            }}
            onTagAction={(action, name) => {
              if (action === "push") onRequest?.({ kind: "push-tag", name });
              else if (action === "delete") onRequest?.({ kind: "delete-tag", name });
              else onRequest?.({ kind: "delete-remote-tag", name });
            }}
          />
        )}
        </div>
      </SidePane>
    </aside>
  );
}
