import { useEffect, useRef, useState } from "react";
import type { GitController } from "../../state/useGit";
import { BranchMenu } from "./BranchMenu";
import { ChangesView } from "./ChangesView";
import type { GitDialogRequest } from "./GitDialogs";
import { HistoryView } from "./HistoryView";
import { SyncOffer } from "./SyncOffer";
import { useGitOperations } from "./useGitOperations";
import type { GitTabView } from "./gitTab";
import styles from "./Git.module.css";

interface Props {
  git: GitController;
  /** The Changes/History view on show; owned by the workspace's Git tab state. */
  tab: GitTabView;
  onTab: (tab: GitTabView) => void;
  /** Called with the chosen branch; the parent decides whether running terminals need a warning first. */
  onSwitch: (branch: string) => void;
  onOpenConsole: () => void;
  /** Opens the shared branch dialog host for create, rename, delete and tag requests (R3). */
  onRequest?: (request: GitDialogRequest) => void;
  /** Manual refresh of everything now; the controller refreshes when no parent refresh is given. */
  onRefresh?: () => void;
  /** Called after a commit succeeds, beside the in-tab Sync offer. */
  onCommitted?: () => void;
  /** False while the tab is hidden or closed: it then loads nothing and polls nothing, keeping its mounted state (A2). */
  active?: boolean;
}

/**
 * The workspace's full-width Git tab (R3): branch pill and BranchMenu, refresh, Fetch/Pull/Push/
 * Sync, the Changes/History/Console actions, busy and message display, the merge notice and the
 * Changes and History views, all in one body replacing the old side-pane drawer and Git bar. It
 * reuses the existing Git controller, one-operation gate, views and dialogs, and stays mounted
 * hidden while inactive so typed text and operation state survive (A2).
 */
export function GitTab({
  git,
  tab,
  onTab,
  onSwitch,
  onOpenConsole,
  onRequest,
  onRefresh,
  onCommitted,
  active = true,
}: Props) {
  const [menu, setMenu] = useState(false);
  const [offerSync, setOfferSync] = useState(false);
  const ops = useGitOperations(git);
  const { loadChanges, loadHistory, loadBranches, watchBranches } = git;
  const mergeInProgress = !!ops.git.info?.mergeInProgress;

  useEffect(() => {
    if (!active) return;
    if (tab === "changes") {
      void loadChanges();
      return;
    }
    void loadHistory();
    void loadBranches();
  }, [active, tab, loadChanges, loadHistory, loadBranches]);

  useEffect(() => {
    if (!active || tab !== "history" || !mergeInProgress) return;
    void loadChanges();
  }, [active, tab, mergeInProgress, loadChanges]);

  const wasActive = useRef(active);
  useEffect(() => {
    const previous = wasActive.current;
    wasActive.current = active;
    if (active || !previous) return;
    setMenu(false);
    watchBranches(false);
  }, [active, watchBranches]);

  const conflicted = (ops.git.changes ?? []).filter((f) => f.conflict).map((f) => f.path);
  const info = ops.git.info;
  const message = ops.git.message;
  const off = ops.busy;
  const onBranch = !!info?.branch;

  const refreshNow = () => {
    if (onRefresh) onRefresh();
    else void ops.git.refresh();
  };

  const closeMenu = () => {
    setMenu(false);
    ops.git.watchBranches(false);
  };

  return (
    <section className={styles.gitTab} aria-label="Git" aria-busy={off} hidden={!active}>
      {offerSync && (
        <SyncOffer
          onSync={() => {
            setOfferSync(false);
            void ops.git.sync();
          }}
          busy={off}
        />
      )}

      {info && (
        <div className={styles.row}>
          <div className={styles.pillWrap}>
            <button
              className={styles.pill}
              aria-label={`Switch branch, current ${info.branch ?? "none"}`}
              aria-expanded={menu}
              disabled={off}
              onClick={() => {
                setMenu((m) => !m);
                ops.git.watchBranches(!menu);
                if (!menu) void ops.git.loadBranches();
              }}
            >
              <span className={styles.pillIcon}>⎇</span>
              {`${info.branch ?? (info.detached ? `detached @ ${info.head ?? "?"}` : "no commits yet")}${info.dirty ? " ●" : ""}`}
            </button>
            {menu && active && (
              <BranchMenu
                branches={ops.git.branches}
                head={info.detached ? info.head : null}
                busy={off}
                busyLabel={ops.label}
                onClose={closeMenu}
                onPick={(b) => {
                  closeMenu();
                  onSwitch(b);
                }}
                onCreate={
                  onRequest
                    ? (startPoint, label) => {
                        closeMenu();
                        onRequest({ kind: "create-branch", startPoint, label, switchTo: !onBranch });
                      }
                    : undefined
                }
                onRename={
                  onRequest
                    ? (name) => {
                        closeMenu();
                        onRequest({ kind: "rename-branch", name });
                      }
                    : undefined
                }
                onDelete={
                  onRequest
                    ? (name) => {
                        closeMenu();
                        onRequest({ kind: "delete-branch", name });
                      }
                    : undefined
                }
                onMerge={(name) => {
                  closeMenu();
                  void ops.git.merge(name);
                }}
              />
            )}
          </div>

          <span className={styles.counts} aria-label="Ahead and behind">
            {info.hasUpstream ? `↑${info.ahead} ↓${info.behind}` : "no upstream"}
          </span>

          <button onClick={refreshNow} aria-label="Refresh" title="Refresh now">
            ⟳
          </button>
          <button onClick={() => void ops.git.fetch()} disabled={off}>
            Fetch
          </button>
          <button
            onClick={() => void ops.git.pull()}
            disabled={off || !onBranch || !info.hasUpstream}
            title="Fast-forward only"
          >
            ↓ Pull
          </button>
          <button onClick={() => void ops.git.push()} disabled={off || !onBranch}>
            ↑ Push
          </button>
          <button onClick={() => void ops.git.sync()} disabled={off || !onBranch}>
            ⇅ Sync
          </button>
          <span className={styles.spacer} />
          <button onClick={() => onTab("changes")}>Changes{info.dirty ? " ●" : ""}</button>
          <button onClick={() => onTab("history")}>History</button>
          <button onClick={onOpenConsole} title="Run git or anything else in a terminal">
            &gt;_ Console
          </button>
        </div>
      )}

      {off && (
        <p className={styles.busy} role="status">
          {ops.label ?? "Git operation"}…
        </p>
      )}
      {message && (
        <p
          className={`${styles.message} ${message.kind === "error" ? styles.error : styles.ok}`}
          role={message.kind === "error" ? "alert" : "status"}
        >
          <span className={styles.msgText}>{message.text}</span>
          <button onClick={ops.git.dismiss} aria-label="Dismiss message">
            ✕
          </button>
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
          {conflicted.length === 0 && ops.git.changes !== null && (
            <p className={styles.noticeText}>All conflicts are resolved. Commit to finish the merge.</p>
          )}
        </div>
      )}

      {tab === "changes" ? (
        <ChangesView
          files={ops.git.changes}
          busy={off}
          onCommit={ops.git.commit}
          repoPath={ops.git.info?.toplevel ?? null}
          workspaceId={git.workspaceId}
          onStage={(path) => void ops.git.stage(path)}
          onUnstage={(path) => void ops.git.unstage(path)}
          onRequest={onRequest}
          onCommitted={() => {
            setOfferSync(true);
            onCommitted?.();
          }}
          proposal={ops.git.proposal}
          onAskProposal={(path, acceptSecrets) => void ops.git.askProposal(path, acceptSecrets)}
          onDismissProposal={ops.git.dismissProposal}
          onCancelProposal={ops.git.cancelProposal}
          onAcceptProposal={ops.git.acceptProposal}
        />
      ) : (
        <HistoryView
          commits={ops.git.commits}
          loadFiles={ops.git.loadCommitFiles}
          branches={ops.git.branches}
          detached={!!info?.detached}
          head={info?.head ?? null}
          busy={off}
          onBranchAction={(action, name) => {
            if (action === "switch") onSwitch(name);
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
    </section>
  );
}
